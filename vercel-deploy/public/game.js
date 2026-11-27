// Flappy Bird Engine - DecodeX CTF
(function () {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  // DOM Elements
  const loginScreen = document.getElementById('loginScreen');
  const startScreen = document.getElementById('startScreen');
  const pauseScreen = document.getElementById('pauseScreen');
  const gameOverScreen = document.getElementById('gameOverScreen');
  const countdownOverlay = document.getElementById('countdownOverlay');
  const countdownNumber = document.getElementById('countdownNumber');
  const goalPromptModal = document.getElementById('goalPromptModal');
  const finalPageModal = document.getElementById('finalPageModal');

  // Login Form
  const loginForm = document.getElementById('loginForm');
  const teamInput = document.getElementById('teamInput');
  const passInput = document.getElementById('passInput');
  const loginError = document.getElementById('loginError');

  // HUD
  const scoreDisplay = document.getElementById('scoreDisplay');
  const currentTeamDisplay = document.getElementById('currentTeamDisplay');
  const switchTeamBtn = document.getElementById('switchTeamBtn');
  const welcomeTeamName = document.getElementById('welcomeTeamName');

  // Action Buttons
  const startBtn = document.getElementById('startBtn');
  const restartBtn = document.getElementById('restartBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const resumeBtn = document.getElementById('resumeBtn');
  const pauseRestartBtn = document.getElementById('pauseRestartBtn');
  const soundToggle = document.getElementById('soundToggle');
  const fullscreenToggle = document.getElementById('fullscreenToggle');

  // Goal / Telemetry Modal Elements
  const inputFlapCount = document.getElementById('inputFlapCount');
  const btnSubmitFlaps = document.getElementById('btnSubmitFlaps');
  const flapPromptError = document.getElementById('flapPromptError');
  const downloadsSection = document.getElementById('downloadsSection');
  const inputPhrase = document.getElementById('inputPhrase');
  const btnSubmitPhrase = document.getElementById('btnSubmitPhrase');
  const phraseError = document.getElementById('phraseError');
  const btnPlayAgain = document.getElementById('btnPlayAgain');

  // Final Page Elements
  const finalTeamTag = document.getElementById('finalTeamTag');
  const finalAudioContainer = document.getElementById('finalAudioContainer');

  // Game Over Details
  const finalScoreEl = document.getElementById('finalScore');

  // State Variables
  let authedTeam = '';
  let teamTag = '';
  let wallPillar = 7; // W: integer 5-10
  let goalPillar = 18; // G: integer 15-20
  let pipeLayout = [];
  let isWallCleared = false;
  let currentStage = 'play'; // 'play', 'downloads_ready', 'final'

  let isCountingDown = false;
  let isRunActive = false;
  let isAtWall = false;
  let wallBarrierX = 0;

  // Responsive Canvas Setup
  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = window.devicePixelRatio || 1;

  let groundHeight = 110;
  let pipeGap = 200;
  const pipeWidth = 72;
  const pipeSpeed = 2.8;
  const minPipeDistance = 270;

  const gravity = 0.38;
  const jumpForce = -7.8;

  function resizeCanvas() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = window.devicePixelRatio || 1;

    groundHeight = Math.max(90, Math.floor(height * 0.14));
    pipeGap = Math.max(185, Math.floor((height - groundHeight) * 0.32));

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);

    if (gameState === STATES.READY) {
      bird.x = Math.max(140, Math.floor(width * 0.2));
      bird.y = Math.floor((height - groundHeight) * 0.45);
    }
  }

  // Audio System (Synthesized in-game sounds - NOT flap.wav!)
  let audioCtx = null;
  let soundEnabled = true;

  function initAudio() {
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) audioCtx = new AudioContext();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
  }

  function playSound(type) {
    if (!soundEnabled || !audioCtx) return;
    try {
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === 'flap') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.exponentialRampToValueAtTime(700, now + 0.12);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
        osc.start(now);
        osc.stop(now + 0.13);
      } else if (type === 'score') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587, now);
        osc.frequency.setValueAtTime(880, now + 0.08);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
      } else if (type === 'hit') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(200, now);
        osc.frequency.exponentialRampToValueAtTime(40, now + 0.2);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
        osc.start(now);
        osc.stop(now + 0.21);
      }
    } catch (e) {}
  }

  // Game States
  const STATES = {
    AUTH: 'AUTH',
    READY: 'READY',
    PLAYING: 'PLAYING',
    PAUSED: 'PAUSED',
    GAMEOVER: 'GAMEOVER',
    STAGE_CLEARED: 'STAGE_CLEARED'
  };
  let gameState = STATES.AUTH;
  let score = 0;
  let frameCount = 0;
  let groundOffset = 0;
  let skylineOffset = 0;

  // Classic Yellow Flappy Bird
  const bird = {
    x: 140,
    y: 250,
    radius: 17,
    vy: 0,
    rotation: 0,
    wingAngle: 0,
    reset() {
      this.x = Math.max(140, Math.floor(width * 0.2));
      this.y = Math.floor((height - groundHeight) * 0.45);
      this.vy = 0;
      this.rotation = 0;
      this.wingAngle = 0;
    },
    jump() {
      if (isCountingDown || !isRunActive) return;
      this.vy = jumpForce;
      playSound('flap');
      createJumpParticles(this.x - 12, this.y + 4);

      // Report flap to server
      fetch('/api/flap', { method: 'POST' }).catch(() => {});
    },
    update() {
      this.vy += gravity;
      this.y += this.vy;

      if (this.vy < 0) {
        this.rotation = Math.max(-0.4, this.vy * 0.07);
      } else {
        this.rotation = Math.min(Math.PI / 2.2, (this.vy - 1) * 0.08);
      }

      this.wingAngle = Math.sin(frameCount * 0.3) * 6;

      // Cushion at wall
      if (isAtWall) {
        if (this.y + this.radius >= height - groundHeight - 10) {
          this.y = height - groundHeight - this.radius - 10;
          this.vy = -3.2;
        }
      } else {
        if (this.y + this.radius >= height - groundHeight) {
          this.y = height - groundHeight - this.radius;
          handleDeath();
        }
      }

      if (this.y - this.radius <= 64) {
        this.y = 64 + this.radius;
        this.vy = 0;
      }
    },
    draw() {
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.rotate(this.rotation);

      // Body
      ctx.fillStyle = '#ffcf00';
      ctx.beginPath();
      ctx.ellipse(0, 0, 19, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#1e293b';
      ctx.stroke();

      // Belly
      ctx.fillStyle = '#fff48d';
      ctx.beginPath();
      ctx.ellipse(-2, 3, 12, 7, 0, 0, Math.PI * 2);
      ctx.fill();

      // Wing
      ctx.fillStyle = '#f39c12';
      ctx.beginPath();
      ctx.ellipse(-8, 2 + this.wingAngle * 0.35, 9, 6, -0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Eye
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(8, -5, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(9.5, -5, 2.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(10.5, -6.5, 1, 0, Math.PI * 2);
      ctx.fill();

      // Beak
      ctx.fillStyle = '#ff5722';
      ctx.beginPath();
      ctx.moveTo(13, -2);
      ctx.lineTo(24, 2);
      ctx.lineTo(13, 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }
  };

  // Pipes System
  let pipes = [];
  let nextPillarIndex = 1;

  function spawnNextPipe() {
    const pIdx = nextPillarIndex;
    nextPillarIndex++;

    const entry = pipeLayout.find(item => item.pillar === pIdx);
    const topHeight = entry ? entry.topHeight : Math.floor(100 + Math.random() * 180);

    pipes.push({
      pillar: pIdx,
      x: width + 20,
      topHeight: topHeight,
      bottomY: topHeight + pipeGap,
      bottomHeight: height - groundHeight - (topHeight + pipeGap),
      passed: false
    });
  }

  function updatePipes() {
    if (!isAtWall) {
      if (pipes.length === 0) {
        spawnNextPipe();
      } else {
        const lastPipe = pipes[pipes.length - 1];
        if (width - lastPipe.x >= minPipeDistance) {
          spawnNextPipe();
        }
      }
    }

    for (let i = pipes.length - 1; i >= 0; i--) {
      const p = pipes[i];
      if (!isAtWall) {
        p.x -= pipeSpeed;
      }

      // Check pillar clear
      if (!p.passed && p.x + pipeWidth < bird.x) {
        p.passed = true;
        score = p.pillar;
        scoreDisplay.textContent = score;
        playSound('score');
        createScoreParticles(p.x + pipeWidth, bird.y);

        // Check if bird reached goal G
        if (score >= goalPillar) {
          handleGoalReached();
          return;
        }

        // Check if bird hits invisible wall at pillar W (only if wall not cleared and #pipe-guard exists)
        if (!isWallCleared && score >= wallPillar && document.getElementById('pipe-guard')) {
          engageWallBarrier(p.x + pipeWidth + 60);
        }
      }

      // Collision checks with pipe (only when not stuck at wall)
      if (!isAtWall) {
        const birdBox = {
          left: bird.x - 11,
          right: bird.x + 11,
          top: bird.y - 10,
          bottom: bird.y + 10
        };

        const hitsTopPipe = (
          birdBox.right > p.x &&
          birdBox.left < p.x + pipeWidth &&
          birdBox.top < p.topHeight
        );

        const hitsBottomPipe = (
          birdBox.right > p.x &&
          birdBox.left < p.x + pipeWidth &&
          birdBox.bottom > p.bottomY
        );

        if (hitsTopPipe || hitsBottomPipe) {
          handleDeath();
          return;
        }
      }

      if (p.x + pipeWidth < -40) {
        pipes.splice(i, 1);
      }
    }

    if (isAtWall) {
      bird.x = wallBarrierX - bird.radius - 2;
    }
  }

  function drawPipes() {
    const pipeGreen = '#22c55e';
    const pipeDark = '#15803d';
    const pipeHighlight = '#86efac';
    const rimHeight = 26;
    const rimOverhang = 6;

    pipes.forEach(p => {
      // Top Pipe
      ctx.fillStyle = pipeGreen;
      ctx.fillRect(p.x, 0, pipeWidth, p.topHeight);
      ctx.fillStyle = pipeHighlight;
      ctx.fillRect(p.x + 5, 0, 7, p.topHeight);
      ctx.fillStyle = pipeDark;
      ctx.fillRect(p.x + pipeWidth - 10, 0, 10, p.topHeight);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.strokeRect(p.x, -4, pipeWidth, p.topHeight + 4);

      ctx.fillStyle = pipeGreen;
      ctx.fillRect(p.x - rimOverhang, p.topHeight - rimHeight, pipeWidth + rimOverhang * 2, rimHeight);
      ctx.fillStyle = pipeHighlight;
      ctx.fillRect(p.x - rimOverhang + 5, p.topHeight - rimHeight, 7, rimHeight);
      ctx.fillStyle = pipeDark;
      ctx.fillRect(p.x + pipeWidth + rimOverhang - 10, p.topHeight - rimHeight, 10, rimHeight);
      ctx.strokeRect(p.x - rimOverhang, p.topHeight - rimHeight, pipeWidth + rimOverhang * 2, rimHeight);

      // Bottom Pipe
      ctx.fillStyle = pipeGreen;
      ctx.fillRect(p.x, p.bottomY, pipeWidth, p.bottomHeight);
      ctx.fillStyle = pipeHighlight;
      ctx.fillRect(p.x + 5, p.bottomY, 7, p.bottomHeight);
      ctx.fillStyle = pipeDark;
      ctx.fillRect(p.x + pipeWidth - 10, p.bottomY, 10, p.bottomHeight);
      ctx.strokeRect(p.x, p.bottomY, pipeWidth, p.bottomHeight);

      ctx.fillStyle = pipeGreen;
      ctx.fillRect(p.x - rimOverhang, p.bottomY, pipeWidth + rimOverhang * 2, rimHeight);
      ctx.fillStyle = pipeHighlight;
      ctx.fillRect(p.x - rimOverhang + 5, p.bottomY, 7, rimHeight);
      ctx.fillStyle = pipeDark;
      ctx.fillRect(p.x + pipeWidth + rimOverhang - 10, p.bottomY, 10, rimHeight);
      ctx.strokeRect(p.x - rimOverhang, p.bottomY, pipeWidth + rimOverhang * 2, rimHeight);
    });
  }

  // Particles
  let particles = [];

  function createJumpParticles(x, y) {
    for (let i = 0; i < 5; i++) {
      particles.push({
        x: x,
        y: y,
        vx: -1.5 - Math.random() * 2,
        vy: 1 + Math.random() * 2,
        radius: 2 + Math.random() * 3,
        alpha: 0.85,
        color: '#f8fafc'
      });
    }
  }

  function createScoreParticles(x, y) {
    for (let i = 0; i < 14; i++) {
      const angle = (Math.PI * 2 * i) / 14;
      const speed = 2 + Math.random() * 3;
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2.5 + Math.random() * 2.5,
        alpha: 1,
        color: '#facc15'
      });
    }
  }

  function updateParticles() {
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.x += pt.vx;
      pt.y += pt.vy;
      pt.alpha -= 0.025;
      if (pt.alpha <= 0) {
        particles.splice(i, 1);
      }
    }
  }

  function drawParticles() {
    particles.forEach(pt => {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.alpha);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // Background Scenery
  const clouds = [];
  function initClouds() {
    clouds.length = 0;
    const count = Math.max(5, Math.floor(width / 220));
    for (let i = 0; i < count; i++) {
      clouds.push({
        x: (width / count) * i + Math.random() * 60,
        y: 80 + Math.random() * (height * 0.35),
        size: 50 + Math.random() * 45,
        speed: 0.3 + Math.random() * 0.4
      });
    }
  }

  function drawBackground() {
    const skyGrad = ctx.createLinearGradient(0, 0, 0, height - groundHeight);
    skyGrad.addColorStop(0, '#38bdf8');
    skyGrad.addColorStop(0.6, '#7dd3fc');
    skyGrad.addColorStop(1, '#bae6fd');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    clouds.forEach(c => {
      if (gameState === STATES.PLAYING && !isAtWall && !isCountingDown) {
        c.x -= c.speed;
        if (c.x + c.size * 2 < 0) c.x = width + c.size;
      }
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.size * 0.4, 0, Math.PI * 2);
      ctx.arc(c.x + c.size * 0.35, c.y - c.size * 0.18, c.size * 0.5, 0, Math.PI * 2);
      ctx.arc(c.x + c.size * 0.75, c.y, c.size * 0.38, 0, Math.PI * 2);
      ctx.fill();
    });

    const gy = height - groundHeight;
    ctx.fillStyle = '#67e8f9';
    ctx.beginPath();
    ctx.moveTo(0, gy);
    const buildingWidth = 60;
    for (let bx = -60 + (skylineOffset * 0.4) % buildingWidth; bx < width + buildingWidth; bx += buildingWidth) {
      const bh = 50 + Math.sin(bx * 0.04) * 25 + (bx % 3) * 12;
      ctx.lineTo(bx, gy - bh);
      ctx.lineTo(bx + buildingWidth, gy - bh);
    }
    ctx.lineTo(width, gy);
    ctx.closePath();
    ctx.fill();

    if (gameState === STATES.PLAYING && !isAtWall && !isCountingDown) {
      skylineOffset -= 0.6;
    }
  }

  function drawGround() {
    const gy = height - groundHeight;

    ctx.fillStyle = '#22c55e';
    ctx.fillRect(0, gy, width, 18);
    ctx.fillStyle = '#86efac';
    ctx.fillRect(0, gy, width, 4);

    ctx.fillStyle = '#d4a373';
    ctx.fillRect(0, gy + 18, width, groundHeight - 18);

    ctx.strokeStyle = '#bc8a5f';
    ctx.lineWidth = 4;
    const spacing = 24;
    const offset = groundOffset % spacing;

    for (let x = -spacing + offset; x < width + spacing; x += spacing) {
      ctx.beginPath();
      ctx.moveTo(x, gy + 18);
      ctx.lineTo(x - 16, height);
      ctx.stroke();
    }

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();

    if (gameState === STATES.PLAYING && !isAtWall && !isCountingDown) {
      groundOffset = (groundOffset - pipeSpeed) % spacing;
    }
  }

  // --- STAGE 2: INVISIBLE WALL & REMOVAL DETECTION ---
  function engageWallBarrier(posX) {
    isAtWall = true;
    wallBarrierX = posX;
    startPipeGuardObserver();
  }

  function startPipeGuardObserver() {
    const observer = new MutationObserver(() => {
      checkPipeGuardRemoval();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function checkPipeGuardRemoval() {
    if (isWallCleared) return;
    const guardEl = document.getElementById('pipe-guard');
    if (!guardEl) {
      onPipeGuardRemoved();
    }
  }

  function onPipeGuardRemoved() {
    isWallCleared = true;
    isAtWall = false;

    // Notify server
    fetch('/api/wall-cleared', { method: 'POST' }).catch(() => {});

    // Show 3-2-1 countdown and restart from pillar 1 with wall gone!
    startCountdownAndLaunch();
  }

  // Countdown Overlay (3 - 2 - 1)
  function startCountdownAndLaunch() {
    isCountingDown = true;
    isRunActive = false;
    isAtWall = false;

    // Reset run visuals
    score = 0;
    scoreDisplay.textContent = '0';
    nextPillarIndex = 1;
    pipes = [];
    particles = [];
    bird.reset();

    gameOverScreen.classList.add('hidden');
    startScreen.classList.add('hidden');
    pauseScreen.classList.add('hidden');
    goalPromptModal.classList.add('hidden');

    countdownOverlay.classList.remove('hidden');
    countdownNumber.textContent = '3';

    let count = 3;
    const timer = setInterval(() => {
      count--;
      if (count > 0) {
        countdownNumber.textContent = String(count);
      } else if (count === 0) {
        countdownNumber.textContent = 'FLY!';
        // Reset and prime server counting ahead of the flight
        fetch('/api/start-run', { method: 'POST' }).catch(() => {});
      } else {
        clearInterval(timer);
        countdownOverlay.classList.add('hidden');
        isCountingDown = false;
        isRunActive = true;
        gameState = STATES.PLAYING;

        bird.jump();
      }
    }, 850);
  }

  // Deaths Handling
  function handleDeath() {
    if (gameState === STATES.GAMEOVER) return;
    gameState = STATES.GAMEOVER;
    isRunActive = false;
    playSound('hit');

    finalScoreEl.textContent = score;
    gameOverScreen.classList.remove('hidden');
  }

  restartBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    gameOverScreen.classList.add('hidden');
    if (isWallCleared) {
      startCountdownAndLaunch();
    } else {
      resetStandardRun();
    }
  });

  async function resetStandardRun() {
    score = 0;
    scoreDisplay.textContent = '0';
    nextPillarIndex = 1;
    pipes = [];
    particles = [];
    isAtWall = false;
    bird.reset();

    gameOverScreen.classList.add('hidden');
    startScreen.classList.add('hidden');
    pauseScreen.classList.add('hidden');

    try {
      await fetch('/api/start-run', { method: 'POST' });
    } catch (_) {}

    isRunActive = true;
    gameState = STATES.PLAYING;
    bird.jump();
  }

  // --- STAGE 3: GOAL CLEARED & FLAP PROMPT ---
  function handleGoalReached() {
    gameState = STATES.STAGE_CLEARED;
    isRunActive = false;
    playSound('score');

    // Notify server of goal clear after allowing in-flight flap requests to dispatch
    setTimeout(() => {
      fetch('/api/goal-cleared', { method: 'POST' }).catch(() => {});
    }, 100);

    // Open prompt modal without showing or pre-filling flap count
    goalPromptModal.classList.remove('hidden');
    inputFlapCount.value = '';
    flapPromptError.classList.add('hidden');
    downloadsSection.classList.add('hidden');
    inputFlapCount.focus();
  }

  btnSubmitFlaps.addEventListener('click', async () => {
    const val = parseInt(inputFlapCount.value.trim(), 10);
    if (isNaN(val)) {
      showFlapError('Please enter a valid count.');
      return;
    }

    try {
      const res = await fetch('/api/verify-flaps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count: val })
      });
      const data = await res.json();
      if (data.success) {
        currentStage = 'downloads_ready';
        flapPromptError.classList.add('hidden');
        downloadsSection.classList.remove('hidden');
        inputPhrase.focus();
        playSound('score');
      } else {
        showFlapError(data.error || 'Incorrect flap count.');
      }
    } catch (e) {
      showFlapError('Server communication error.');
    }
  });

  inputFlapCount.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnSubmitFlaps.click();
  });

  function showFlapError(msg) {
    flapPromptError.textContent = msg;
    flapPromptError.classList.remove('hidden');
  }

  btnPlayAgain.addEventListener('click', () => {
    goalPromptModal.classList.add('hidden');
    startCountdownAndLaunch();
  });

  // --- STAGE 4: PHRASE SUBMISSION ---
  btnSubmitPhrase.addEventListener('click', async () => {
    const phrase = inputPhrase.value.trim();
    if (!phrase) return;

    try {
      const res = await fetch('/api/phrase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phrase })
      });
      const data = await res.json();
      if (data.success) {
        currentStage = 'final';
        phraseError.classList.add('hidden');
        renderFinalPage(data.team_tag);
      } else {
        showPhraseError(data.error || 'Incorrect phrase.');
      }
    } catch (e) {
      showPhraseError('Server error submitting phrase.');
    }
  });

  inputPhrase.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnSubmitPhrase.click();
  });

  function showPhraseError(msg) {
    phraseError.textContent = msg;
    phraseError.classList.remove('hidden');
  }

  // --- STAGE 5: FINAL LEVEL & flap.wav INJECTION ---
  function renderFinalPage(tag) {
    goalPromptModal.classList.add('hidden');
    startScreen.classList.add('hidden');
    gameOverScreen.classList.add('hidden');

    finalPageModal.classList.remove('hidden');
    finalTeamTag.textContent = tag || 'UNKNOWN';

    // Inject hidden audio element pointing to flap.wav
    injectHiddenAudio('/media/flap.wav');
  }

  function injectHiddenAudio(audioUrl) {
    const existing = document.getElementById('flap-sound');
    if (existing) return;

    const audioEl = document.createElement('audio');
    audioEl.id = 'flap-sound';
    audioEl.src = audioUrl;
    audioEl.style.display = 'none';
    audioEl.preload = 'none';
    finalAudioContainer.appendChild(audioEl);
  }

  // --- LOGIN & GAME PARAMS INITIALIZATION ---
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const team = teamInput.value.trim();
    const pass = passInput.value.trim();

    if (!team || !pass) {
      loginError.textContent = 'Invalid credentials.';
      loginError.classList.remove('hidden');
      return;
    }

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ team, password: pass })
      });
      const data = await res.json();
      if (data.success) {
        loginError.classList.add('hidden');
        loginScreen.classList.add('hidden');
        loadGameParams();
      } else {
        loginError.textContent = data.error || 'Invalid credentials.';
        loginError.classList.remove('hidden');
      }
    } catch (err) {
      loginError.textContent = 'Invalid credentials.';
      loginError.classList.remove('hidden');
    }
  });

  async function loadGameParams() {
    try {
      const res = await fetch('/api/game-params');
      const data = await res.json();
      if (data.success) {
        authedTeam = data.team;
        teamTag = data.team_tag;
        wallPillar = data.w;
        goalPillar = data.g;
        pipeLayout = data.layout || [];
        isWallCleared = data.wall_cleared;
        currentStage = data.stage;

        if (currentTeamDisplay) currentTeamDisplay.textContent = authedTeam;
        if (welcomeTeamName) welcomeTeamName.textContent = authedTeam;

        loginScreen.classList.add('hidden');

        // Check if already in final stage
        if (currentStage === 'final') {
          renderFinalPage(teamTag);
          return;
        }

        // Check if in downloads ready stage
        if (currentStage === 'downloads_ready') {
          goalPromptModal.classList.remove('hidden');
          downloadsSection.classList.remove('hidden');
          return;
        }

        // Check if wall was previously cleared
        if (isWallCleared) {
          const guard = document.getElementById('pipe-guard');
          if (guard) guard.remove();
          startCountdownAndLaunch();
        } else {
          startScreen.classList.remove('hidden');
          gameState = STATES.READY;
        }
      } else {
        showLogin();
      }
    } catch (err) {
      showLogin();
    }
  }

  function showLogin() {
    gameState = STATES.AUTH;
    loginScreen.classList.remove('hidden');
    startScreen.classList.add('hidden');
    gameOverScreen.classList.add('hidden');
    goalPromptModal.classList.add('hidden');
    finalPageModal.classList.add('hidden');
    teamInput.value = '';
    passInput.value = '';
    loginError.classList.add('hidden');
    teamInput.focus();
  }

  switchTeamBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    document.cookie = 'decodex_session=; Path=/; Max-Age=0;';
    showLogin();
  });

  startBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    initAudio();
    if (isWallCleared) {
      startCountdownAndLaunch();
    } else {
      resetStandardRun();
    }
  });

  // --- PAUSE SYSTEM ---
  function togglePause() {
    if (gameState === STATES.PLAYING) {
      gameState = STATES.PAUSED;
      pauseScreen.classList.remove('hidden');
      if (pauseBtn) pauseBtn.textContent = '▶ RESUME [P]';
    } else if (gameState === STATES.PAUSED) {
      gameState = STATES.PLAYING;
      pauseScreen.classList.add('hidden');
      if (pauseBtn) pauseBtn.textContent = '⏸ PAUSE [P]';
    }
  }

  pauseBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePause();
  });

  resumeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePause();
  });

  if (pauseRestartBtn) {
    pauseRestartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      pauseScreen.classList.add('hidden');
      if (pauseBtn) pauseBtn.textContent = '⏸ PAUSE [P]';
      if (isWallCleared) {
        startCountdownAndLaunch();
      } else {
        resetStandardRun();
      }
    });
  }

  // Controls & Action Handling
  function handleAction() {
    if (gameState === STATES.AUTH || isCountingDown) return;
    initAudio();

    if (gameState === STATES.READY) {
      if (isWallCleared) startCountdownAndLaunch();
      else resetStandardRun();
    } else if (gameState === STATES.PLAYING) {
      bird.jump();
    }
  }

  window.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    if (active === teamInput || active === passInput || active === inputFlapCount || active === inputPhrase) {
      return;
    }

    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      handleAction();
    } else if (e.code === 'KeyP' || e.code === 'Escape') {
      e.preventDefault();
      togglePause();
    } else if (e.code === 'KeyF') {
      e.preventDefault();
      if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      else document.exitFullscreen().catch(() => {});
    } else if (e.code === 'KeyM') {
      e.preventDefault();
      soundEnabled = !soundEnabled;
      soundToggle.textContent = soundEnabled ? '🔊' : '🔇';
    }
  });

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handleAction();
  });

  soundToggle.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    soundToggle.textContent = soundEnabled ? '🔊' : '🔇';
    initAudio();
  });

  fullscreenToggle.addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  });

  window.addEventListener('resize', () => {
    resizeCanvas();
    initClouds();
  });

  // Main Loop
  function gameLoop() {
    frameCount++;

    if (!isWallCleared) {
      checkPipeGuardRemoval();
    }

    ctx.clearRect(0, 0, width, height);

    drawBackground();

    if (gameState === STATES.PLAYING) {
      updatePipes();
      bird.update();
      updateParticles();
    }

    drawPipes();
    drawGround();
    drawParticles();

    if (gameState !== STATES.AUTH) {
      bird.draw();
    }

    requestAnimationFrame(gameLoop);
  }

  // Boot
  resizeCanvas();
  initClouds();
  loadGameParams();
  requestAnimationFrame(gameLoop);

})();
