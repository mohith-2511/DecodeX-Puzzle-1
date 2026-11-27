// DecodeX CTF - Vercel serverless version of server.js
// State lives in Upstash Redis (REST) instead of SQLite + in-memory maps,
// because Vercel functions are stateless and have no persistent disk.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SECRET = process.env.SECRET || 'DECODEX_MASTER_SECRET_2026';
const ASSETS_DIR = [path.join(__dirname, '..', 'assets_private'), path.join(process.cwd(), 'assets_private')]
  .find(d => fs.existsSync(d)) || path.join(process.cwd(), 'assets_private');
const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const COOKIE_NAME = 'decodex_session';

// ---------- Redis (Upstash REST) ----------
async function redis(cmds) {
  if (!REDIS_URL || !REDIS_TOKEN) throw new Error('Redis env vars missing (KV_REST_API_URL / KV_REST_API_TOKEN)');
  const r = await fetch(`${REDIS_URL}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  if (!r.ok) throw new Error(`Redis HTTP ${r.status}`);
  const out = await r.json();
  return out.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
const tkey = t => `team:${t}`;
function toObj(arr) {
  if (!arr || !arr.length) return null;
  const o = {};
  for (let i = 0; i < arr.length; i += 2) o[arr[i]] = arr[i + 1];
  return o;
}
async function getTeam(t) { return toObj((await redis([['HGETALL', tkey(t)]]))[0]); }

async function checkRateLimit(scope, id, limit) {
  const k = `rl:${scope}:${id}:${Math.floor(Date.now() / 60000)}`;
  const [n] = await redis([['INCR', k], ['EXPIRE', k, 70]]);
  return n <= limit;
}

// ---------- Helpers (identical logic to server.js) ----------
function normalizeTeamName(raw) {
  if (typeof raw !== 'string') return '';
  const c = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  if (c.length < 1 || c.length > 32) return '';
  if (!/^[a-z0-9 _-]+$/.test(c)) return '';
  return c;
}

function deriveSeededLayout(team) {
  const seedHex = crypto.createHmac('sha256', SECRET).update(team, 'utf8').digest('hex');
  const teamTag = seedHex.substring(0, 6);
  const w = (parseInt(seedHex.substring(6, 10), 16) % 6) + 5;
  const g = (parseInt(seedHex.substring(10, 14), 16) % 6) + 15;
  const layout = [];
  for (let i = 1; i <= g + 5; i++) {
    const h = crypto.createHmac('sha256', seedHex).update('pillar_' + i).digest('hex');
    layout.push({ pillar: i, topHeight: 100 + (parseInt(h.substring(0, 4), 16) % 200) });
  }
  return { seedHex, teamTag, w, g, layout };
}

function signSession(team) {
  return `${team}.${crypto.createHmac('sha256', SECRET).update(team).digest('hex')}`;
}
function verifySession(cookieHeader) {
  if (!cookieHeader) return null;
  const m = cookieHeader.split(';').map(c => c.trim()).find(c => c.startsWith(`${COOKIE_NAME}=`));
  if (!m) return null;
  const raw = decodeURIComponent(m.substring(COOKIE_NAME.length + 1));
  const dot = raw.lastIndexOf('.');
  if (dot === -1) return null;
  const team = raw.substring(0, dot), sig = raw.substring(dot + 1);
  const exp = crypto.createHmac('sha256', SECRET).update(team).digest('hex');
  if (sig.length !== exp.length) return null;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp)) ? team : null;
}

function sendJSON(res, code, payload, extra = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ...extra });
  res.end(JSON.stringify(payload));
}
function sendText(res, code, text) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
    const s = req.body.toString();
    if (s.length > 32768) throw Object.assign(new Error('too large'), { tooLarge: true });
    return JSON.parse(s || '{}');
  }
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 32768) throw Object.assign(new Error('too large'), { tooLarge: true });
  }
  return JSON.parse(body || '{}');
}

function sendFile(res, file, headers) {
  try {
    const content = fs.readFileSync(path.join(ASSETS_DIR, file));
    res.writeHead(200, { ...headers, 'Cache-Control': 'no-store' });
    res.end(content);
  } catch {
    sendText(res, 404, 'File not found');
  }
}

// ---------- Handler ----------
module.exports = async (req, res) => {
  try {
    const reqPath = new URL(req.url, 'http://x').pathname;
    const fwd = (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const clientIp = req.headers['x-real-ip'] || fwd || 'unknown';

    // 1. LOGIN
    if (reqPath === '/api/login' && req.method === 'POST') {
      if (!(await checkRateLimit('login', clientIp, 10))) {
        return sendJSON(res, 429, { success: false, error: 'Too many login attempts. Please wait.' });
      }
      let data;
      try { data = await readBody(req); } catch { return sendJSON(res, 400, { success: false, error: 'Invalid credentials.' }); }
      const norm = normalizeTeamName(data.team);
      const pass = String(data.password || '').trim().toLowerCase();
      if (!norm || pass !== norm + '123') return sendJSON(res, 401, { success: false, error: 'Invalid credentials.' });

      const k = tkey(norm);
      const r = await redis([
        ['HSETNX', k, 'stage', 'play'],
        ['HSETNX', k, 'wall_cleared', '0'],
        ['HSETNX', k, 'flaps', '0'],
        ['HSETNX', k, 'created_at', new Date().toISOString()],
        ['HGETALL', k]
      ]);
      const row = toObj(r[4]);
      return sendJSON(res, 200, { success: true, team: norm, stage: row.stage, wall_cleared: row.wall_cleared === '1' }, {
        'Set-Cookie': `${COOKIE_NAME}=${signSession(norm)}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=86400`
      });
    }

    const team = verifySession(req.headers.cookie);

    // 2. GAME PARAMS
    if (reqPath === '/api/game-params' && req.method === 'GET') {
      if (!team) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });
      const row = await getTeam(team);
      if (!row) return sendJSON(res, 401, { success: false, error: 'Team not found.' });
      const s = deriveSeededLayout(team);
      return sendJSON(res, 200, {
        success: true, team, team_tag: s.teamTag, w: s.w, g: s.g, layout: s.layout,
        wall_cleared: row.wall_cleared === '1', stage: row.stage
      });
    }

    // 3. WALL CLEARED
    if (reqPath === '/api/wall-cleared' && req.method === 'POST') {
      if (!team) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });
      await redis([['HSET', tkey(team), 'wall_cleared', '1', 'counting', '0', 'updated_at', new Date().toISOString()], ['HDEL', tkey(team), 'closed_at']]);
      return sendJSON(res, 200, { success: true, wall_cleared: true });
    }

    // 4. START RUN
    if (reqPath === '/api/start-run' && req.method === 'POST') {
      if (!team) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });
      await redis([['HSET', tkey(team), 'flaps', '0', 'counting', '1'], ['HDEL', tkey(team), 'closed_at']]);
      return sendJSON(res, 200, { success: true });
    }

    // 5. FLAP
    if (reqPath === '/api/flap' && req.method === 'POST') {
      if (!team) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });
      const [counting, closedAt] = (await redis([['HMGET', tkey(team), 'counting', 'closed_at']]))[0];
      const isCounting = counting === null || counting === '1';
      const inGrace = closedAt && Date.now() - Number(closedAt) < 1000;
      if (isCounting || inGrace) await redis([['HINCRBY', tkey(team), 'flaps', 1]]);
      return sendJSON(res, 200, { success: true });
    }

    // 6. GOAL CLEARED
    if (reqPath === '/api/goal-cleared' && req.method === 'POST') {
      if (!team) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });
      await redis([['HSET', tkey(team), 'counting', '0', 'closed_at', String(Date.now())]]);
      return sendJSON(res, 200, { success: true });
    }

    // 7. VERIFY FLAPS
    if (reqPath === '/api/verify-flaps' && req.method === 'POST') {
      if (!team) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });
      if (!(await checkRateLimit('verify', team, 30))) {
        return sendJSON(res, 429, { success: false, error: 'Rate limit exceeded. Please wait a moment.' });
      }
      let data;
      try { data = await readBody(req); } catch { return sendJSON(res, 400, { success: false, error: 'Invalid request.' }); }
      const count = parseInt(data.count, 10);
      const row = await getTeam(team);
      const target = row ? Number(row.flaps) : -1;
      if (!isNaN(count) && target >= 0 && Math.abs(count - target) <= 1) {
        await redis([['HSET', tkey(team), 'stage', 'downloads_ready', 'updated_at', new Date().toISOString()]]);
        return sendJSON(res, 200, {
          success: true, message: 'Telemetry confirmed. Downloads unlocked.',
          downloads: { replay: '/downloads/replay.csv', telemetry: '/downloads/telemetry.csv' }
        });
      }
      return sendJSON(res, 400, { success: false, error: 'Incorrect flap count.' });
    }

    // 8. DOWNLOADS
    if ((reqPath === '/downloads/replay.csv' || reqPath === '/downloads/telemetry.csv') && req.method === 'GET') {
      if (!team) return sendText(res, 401, 'Unauthorized');
      const row = await getTeam(team);
      if (!row || (row.stage !== 'downloads_ready' && row.stage !== 'final')) {
        return sendText(res, 403, 'Downloads locked. Complete the goal run and answer the telemetry prompt first.');
      }
      const f = reqPath.endsWith('replay.csv') ? 'replay.csv' : 'telemetry.csv';
      return sendFile(res, f, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${f}"` });
    }

    // 9. PHRASE
    if (reqPath === '/api/phrase' && req.method === 'POST') {
      if (!team) return sendJSON(res, 401, { success: false, error: 'Unauthorized.' });
      if (!(await checkRateLimit('phrase', team, 10))) {
        return sendJSON(res, 429, { success: false, error: 'Rate limit exceeded. Please wait.' });
      }
      let data;
      try { data = await readBody(req); } catch { return sendJSON(res, 400, { success: false, error: 'Invalid request.' }); }
      if (String(data.phrase || '').trim().toLowerCase() === 'flap') {
        await redis([['HSET', tkey(team), 'stage', 'final', 'updated_at', new Date().toISOString()]]);
        return sendJSON(res, 200, { success: true, team_tag: deriveSeededLayout(team).teamTag, audio_url: '/media/flap.wav' });
      }
      return sendJSON(res, 400, { success: false, error: 'Incorrect phrase.' });
    }

    // 10. MEDIA
    if (reqPath === '/media/flap.wav' && req.method === 'GET') {
      if (!team) return sendText(res, 401, 'Unauthorized');
      const row = await getTeam(team);
      if (!row || row.stage !== 'final') return sendText(res, 403, 'Audio locked. Submit the secret phrase first.');
      return sendFile(res, 'flap.wav', { 'Content-Type': 'audio/wav', 'Content-Disposition': 'inline; filename="flap.wav"' });
    }

    return sendText(res, 404, '404 Not Found');
  } catch (err) {
    console.error('[!] Handler error:', err);
    if (!res.headersSent) sendJSON(res, 500, { success: false, error: 'Server error.' });
  }
};
