const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { execFileSync } = require('child_process');

const PORT = process.env.PORT || 8080;
const SECRET = process.env.SECRET || 'DECODEX_MASTER_SECRET_2026';
const FLAG = process.env.FLAG || 'DecodeX{fl4p_s1gn4l_pr0c3ss1ng_m4st3r}';
const ASSETS_DIR = path.join(__dirname, 'assets_private');
const DB_PATH = path.join(__dirname, 'decodex.db');

// Ensure assets are generated
if (!fs.existsSync(path.join(ASSETS_DIR, 'telemetry.csv')) || !fs.existsSync(path.join(ASSETS_DIR, 'flap.wav'))) {
  console.log('[*] Generating challenge assets...');
  try {
    execFileSync('python', [
      path.join(__dirname, 'tools', 'gen_assets.py'),
      '--outdir', ASSETS_DIR,
      '--flag', FLAG
    ], { stdio: 'inherit' });
  } catch (e) {
    console.error('Error generating assets:', e.message);
  }
}

// Initialize SQLite database
const db = new DatabaseSync(DB_PATH);
db.exec(`
  CREATE TABLE IF NOT EXISTS teams (
    team_name TEXT PRIMARY KEY,
    stage TEXT NOT NULL DEFAULT 'play',
    wall_cleared INTEGER NOT NULL DEFAULT 0,
    current_run_flaps INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`);

// Prepared Statements
const stmtGetTeam = db.prepare('SELECT * FROM teams WHERE team_name = ?');
const stmtInsertTeam = db.prepare(`
  INSERT OR IGNORE INTO teams (team_name, stage, wall_cleared, current_run_flaps)
  VALUES (?, 'play', 0, 0)
`);
const stmtUpdateWallCleared = db.prepare(`
  UPDATE teams SET wall_cleared = 1, updated_at = CURRENT_TIMESTAMP WHERE team_name = ?
`);
const stmtUpdateStage = db.prepare(`
  UPDATE teams SET stage = ?, updated_at = CURRENT_TIMESTAMP WHERE team_name = ?
`);
const stmtSetFlaps = db.prepare(`
  UPDATE teams SET current_run_flaps = ?, updated_at = CURRENT_TIMESTAMP WHERE team_name = ?
`);
const stmtIncrementFlaps = db.prepare(`
  UPDATE teams SET current_run_flaps = current_run_flaps + 1 WHERE team_name = ?
`);

// Active run state in memory per team
const activeRunState = new Map(); // team -> { counting: boolean, completedFlaps: number }

// Rate Limiting
const ipRateLimit = new Map();
const teamRateLimit = new Map();

// Periodic cleanup to prevent memory exhaustion / DoS
setInterval(() => {
  const now = Date.now();
  for (const [key, timestamps] of ipRateLimit.entries()) {
    const fresh = timestamps.filter(t => now - t < 60000);
    if (fresh.length === 0) ipRateLimit.delete(key);
    else ipRateLimit.set(key, fresh);
  }
  for (const [key, timestamps] of teamRateLimit.entries()) {
    const fresh = timestamps.filter(t => now - t < 60000);
    if (fresh.length === 0) teamRateLimit.delete(key);
    else teamRateLimit.set(key, fresh);
  }
}, 60000).unref();

function checkRateLimit(map, key, limit = 10, windowMs = 60000) {
  const now = Date.now();
  let timestamps = map.get(key) || [];
  timestamps = timestamps.filter(t => now - t < windowMs);
  if (timestamps.length >= limit) {
    return false;
  }
  timestamps.push(now);
  map.set(key, timestamps);
  return true;
}

// Team Normalization
function normalizeTeamName(raw) {
  if (typeof raw !== 'string') return '';
  const collapsed = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  if (collapsed.length < 1 || collapsed.length > 32) return '';
  if (!/^[a-z0-9 _-]+$/.test(collapsed)) return '';
  return collapsed;
}

// Seeding: derive W, G, layout, and team_tag
function deriveSeededLayout(normalizedTeam) {
  const hmac = crypto.createHmac('sha256', SECRET);
  hmac.update(normalizedTeam, 'utf8');
  const seedHex = hmac.digest('hex');

  const teamTag = seedHex.substring(0, 6);

  // W: integer 5-10 inclusive
  const w = (parseInt(seedHex.substring(6, 10), 16) % 6) + 5;
  // G: integer 15-20 inclusive (> W)
  const g = (parseInt(seedHex.substring(10, 14), 16) % 6) + 15;

  // Seeded PRNG for layout
  const layout = [];
  for (let i = 1; i <= g + 5; i++) {
    const pipeHash = crypto.createHmac('sha256', seedHex).update('pillar_' + i).digest('hex');
    const topHeight = 100 + (parseInt(pipeHash.substring(0, 4), 16) % 200);
    layout.push({
      pillar: i,
      topHeight: topHeight
    });
  }

  return {
    seedHex,
    teamTag,
    w,
    g,
    layout
  };
}

// Cookie / Session management
const COOKIE_NAME = 'decodex_session';

function signSession(teamName) {
  const sig = crypto.createHmac('sha256', SECRET).update(teamName).digest('hex');
  return `${teamName}.${sig}`;
}

function verifySession(cookieHeader) {
  if (!cookieHeader) return null;
  const match = cookieHeader.split(';').map(c => c.trim()).find(c => c.startsWith(`${COOKIE_NAME}=`));
  if (!match) return null;

  const rawVal = match.substring(COOKIE_NAME.length + 1);
  const dotIndex = rawVal.lastIndexOf('.');
  if (dotIndex === -1) return null;

  const team = rawVal.substring(0, dotIndex);
  const sig = rawVal.substring(dotIndex + 1);

  const expectedSig = crypto.createHmac('sha256', SECRET).update(team).digest('hex');
  if (sig.length !== expectedSig.length) return null;

  if (crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expectedSig, 'utf8'))) {
    return team;
  }
  return null;
}

function sendJSON(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml'
};

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const reqPath = urlObj.pathname;
  const clientIp = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';

  // Security Headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '1; mode=block');

  function readBody(cb) {
    let body = '';
    let aborted = false;

    req.on('data', chunk => {
      if (aborted) return;
      body += chunk;
      if (body.length > 32768) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Payload too large.' }));
        req.destroy();
        return cb(new Error('Payload too large'));
      }
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        cb(null, JSON.parse(body || '{}'));
      } catch (err) {
        cb(err);
      }
    });
  }

  // --- API ROUTES ---

  // 1. LOGIN
  if (reqPath === '/api/login' && req.method === 'POST') {
    if (!checkRateLimit(ipRateLimit, clientIp, 10, 60000)) {
      return sendJSON(res, 429, { success: false, error: 'Too many login attempts. Please wait.' });
    }

    readBody((err, data) => {
      if (err) return sendJSON(res, 400, { success: false, error: 'Invalid credentials.' });

      const norm = normalizeTeamName(data.team);
      const rawPass = (data.password || '').trim().toLowerCase();

      if (!norm || rawPass !== norm + '123') {
        return sendJSON(res, 401, { success: false, error: 'Invalid credentials.' });
      }

      // Ensure row exists in DB
      stmtInsertTeam.run(norm);
      const teamRow = stmtGetTeam.get(norm);

      // Session cookie
      const sessionToken = signSession(norm);
      const cookieHeader = `${COOKIE_NAME}=${sessionToken}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400`;

      return sendJSON(res, 200, {
        success: true,
        team: norm,
        stage: teamRow.stage,
        wall_cleared: teamRow.wall_cleared === 1
      }, { 'Set-Cookie': cookieHeader });
    });
    return;
  }

  // Auth Middleware for Protected Routes
  const authedTeam = verifySession(req.headers.cookie);

  // 2. GET GAME STATE / PARAMS
  if (reqPath === '/api/game-params' && req.method === 'GET') {
    if (!authedTeam) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });

    const teamRow = stmtGetTeam.get(authedTeam);
    if (!teamRow) return sendJSON(res, 401, { success: false, error: 'Team not found.' });

    const seeded = deriveSeededLayout(authedTeam);

    return sendJSON(res, 200, {
      success: true,
      team: authedTeam,
      team_tag: seeded.teamTag,
      w: seeded.w,
      g: seeded.g,
      layout: seeded.layout,
      wall_cleared: teamRow.wall_cleared === 1,
      stage: teamRow.stage
    });
  }

  // 3. WALL CLEARED (Stage 2)
  if (reqPath === '/api/wall-cleared' && req.method === 'POST') {
    if (!authedTeam) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });

    stmtUpdateWallCleared.run(authedTeam);
    activeRunState.set(authedTeam, { counting: false, completedFlaps: 0 });

    return sendJSON(res, 200, { success: true, wall_cleared: true });
  }

  // 4. START RUN (End of 3-2-1 countdown, beginning of run at pillar 1)
  if (reqPath === '/api/start-run' && req.method === 'POST') {
    if (!authedTeam) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });

    // Reset flaps counter for this run
    stmtSetFlaps.run(0, authedTeam);
    activeRunState.set(authedTeam, { counting: true, completedFlaps: 0 });

    return sendJSON(res, 200, { success: true });
  }

  // 5. FLAP INPUT
  if (reqPath === '/api/flap' && req.method === 'POST') {
    if (!authedTeam) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });

    let state = activeRunState.get(authedTeam);
    if (!state) {
      state = { counting: true, completedFlaps: 0 };
      activeRunState.set(authedTeam, state);
    }

    if (state.counting || (state.closedAt && Date.now() - state.closedAt < 1000)) {
      stmtIncrementFlaps.run(authedTeam);
      const teamRow = stmtGetTeam.get(authedTeam);
      state.completedFlaps = teamRow ? teamRow.current_run_flaps : (state.completedFlaps || 0) + 1;
    }

    return sendJSON(res, 200, { success: true });
  }

  // 6. CLEAR PILLAR G (Goal reached)
  if (reqPath === '/api/goal-cleared' && req.method === 'POST') {
    if (!authedTeam) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });

    const teamRow = stmtGetTeam.get(authedTeam);
    const state = activeRunState.get(authedTeam) || {};
    state.counting = false;
    state.closedAt = Date.now();
    state.completedFlaps = teamRow ? teamRow.current_run_flaps : 0;
    activeRunState.set(authedTeam, state);

    return sendJSON(res, 200, { success: true });
  }

  // 7. VERIFY FLAPS (Stage 3)
  if (reqPath === '/api/verify-flaps' && req.method === 'POST') {
    if (!authedTeam) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });

    if (!checkRateLimit(teamRateLimit, authedTeam, 30, 60000)) {
      return sendJSON(res, 429, { success: false, error: 'Rate limit exceeded. Please wait a moment.' });
    }

    readBody((err, data) => {
      if (err) return sendJSON(res, 400, { success: false, error: 'Invalid request.' });

      const count = parseInt(data.count, 10);
      const teamRow = stmtGetTeam.get(authedTeam);
      const state = activeRunState.get(authedTeam);
      const targetCount = (teamRow && typeof teamRow.current_run_flaps === 'number')
        ? teamRow.current_run_flaps
        : (state ? state.completedFlaps : -1);

      const isMatch = !isNaN(count) && (
        count === targetCount ||
        (state && count === state.completedFlaps) ||
        Math.abs(count - targetCount) <= 1
      );

      if (isMatch) {
        // Correct! Unlock Stage 3 downloads
        stmtUpdateStage.run('downloads_ready', authedTeam);
        return sendJSON(res, 200, {
          success: true,
          message: 'Telemetry confirmed. Downloads unlocked.',
          downloads: {
            replay: '/downloads/replay.csv',
            telemetry: '/downloads/telemetry.csv'
          }
        });
      } else {
        return sendJSON(res, 400, { success: false, error: 'Incorrect flap count.' });
      }
    });
    return;
  }

  // 8. DOWNLOADS (replay.csv & telemetry.csv)
  if ((reqPath === '/downloads/replay.csv' || reqPath === '/downloads/telemetry.csv') && req.method === 'GET') {
    if (!authedTeam) {
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      return res.end('Unauthorized');
    }

    const teamRow = stmtGetTeam.get(authedTeam);
    if (!teamRow || (teamRow.stage !== 'downloads_ready' && teamRow.stage !== 'final')) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('Downloads locked. Complete the goal run and answer the telemetry prompt first.');
    }

    const filename = reqPath.endsWith('replay.csv') ? 'replay.csv' : 'telemetry.csv';
    const filePath = path.join(ASSETS_DIR, filename);

    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('File not found');
      }
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-cache'
      });
      res.end(content);
    });
    return;
  }

  // 9. SUBMIT PHRASE (Stage 4)
  if (reqPath === '/api/phrase' && req.method === 'POST') {
    if (!authedTeam) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });

    if (!checkRateLimit(teamRateLimit, authedTeam, 10, 60000)) {
      return sendJSON(res, 429, { success: false, error: 'Rate limit exceeded. Please wait.' });
    }

    readBody((err, data) => {
      if (err) return sendJSON(res, 400, { success: false, error: 'Invalid request.' });

      const phrase = (data.phrase || '').trim().toLowerCase();
      if (phrase === 'flap') {
        stmtUpdateStage.run('final', authedTeam);
        const seeded = deriveSeededLayout(authedTeam);
        return sendJSON(res, 200, {
          success: true,
          team_tag: seeded.teamTag,
          audio_url: '/media/flap.wav'
        });
      } else {
        return sendJSON(res, 400, { success: false, error: 'Incorrect phrase.' });
      }
    });
    return;
  }

  // 10. MEDIA: flap.wav (Stage 5)
  if (reqPath === '/media/flap.wav' && req.method === 'GET') {
    if (!authedTeam) {
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      return res.end('Unauthorized');
    }

    const teamRow = stmtGetTeam.get(authedTeam);
    if (!teamRow || teamRow.stage !== 'final') {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('Audio locked. Submit the secret phrase first.');
    }

    const wavPath = path.join(ASSETS_DIR, 'flap.wav');
    fs.readFile(wavPath, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('File not found');
      }
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Disposition': 'inline; filename="flap.wav"',
        'Cache-Control': 'no-cache'
      });
      res.end(content);
    });
    return;
  }

  // STATIC ASSETS - Strictly Whitelisted
  const ALLOWED_STATIC = {
    '/': 'index.html',
    '/index.html': 'index.html',
    '/style.css': 'style.css',
    '/game.js': 'game.js',
    '/favicon.ico': 'favicon.ico'
  };

  const targetFile = ALLOWED_STATIC[reqPath];
  if (!targetFile) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }

  const filePath = path.join(__dirname, targetFile);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('500 Internal Server Error');
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache'
    });
    res.end(content);
  });
});

process.on('uncaughtException', (err) => {
  console.error('[!] Process Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[!] Process Unhandled Rejection:', reason);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[+] DecodeX CTF Server running on http://localhost:${PORT}`);
  console.log(`[+] Secret Key: ${SECRET.substring(0, 4)}****`);
  console.log(`[+] Database: SQLite (${DB_PATH})`);
});
