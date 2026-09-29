/*
 * Rooftop Cat
 * Based on "Cat Rooftop Adventure" by FPSVlad (js13kGames 2025) — MIT License, see LICENSE.
 * Rebuilt for PewPlay: the world adapts to the screen shape, crisp HiDPI canvas,
 * fixed 60 Hz physics, touch controls, pause, mute and a saved best score.
 */
(() => {
  'use strict';

  const GAME_ID = 'rooftop-cat';
  const STEP = 1000 / 60;          // physics runs at a fixed 60 steps per second, like the original
  const ROW_GAP = 80;              // vertical distance between rooftops
  const BASE_H = 600;              // original canvas height
  const MIN_W = 480, MAX_W = 960;  // world width range (original was 800)
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const hud = $('hud');
  const scoreEl = $('score');
  const fishEl = $('fish-count');
  const bestEl = $('best');
  const startScreen = $('start-screen');
  const pauseScreen = $('pause-screen');
  const overScreen = $('game-over-screen');
  const finalScoreEl = $('final-score');
  const finalDetailsEl = $('final-details');
  const newBestEl = $('new-best');
  const muteBtn = $('mute-btn');
  const pauseBtn = $('pause-btn');
  const touchControls = $('touch-controls');
  const dpad = $('dpad');
  const padHalves = dpad.querySelectorAll('.pad-half');
  const jumpBtn = $('jump-btn');

  // ---------- storage (all keys prefixed) ----------
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(GAME_ID + ':' + key); return v === null ? fallback : v; } catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(GAME_ID + ':' + key, String(value)); } catch (e) { /* storage unavailable */ }
    }
  };

  // ---------- world / layout ----------
  let W = 800, H = BASE_H;   // world size in game units
  let scale = 1;             // CSS pixels per game unit
  let dpr = 1;
  let isTouch = matchMedia('(pointer: coarse)').matches || matchMedia('(hover: none)').matches;

  // ---------- game state ----------
  let state = 'menu';        // menu | playing | paused | over
  let score = 0;
  let fishCount = 0;
  let best = parseInt(store.get('best', '0'), 10) || 0;
  let gameSpeed = 2;
  let platforms = [];
  let player = null;
  let fish = null;
  let spawnTimer = 0;
  let stars = [];
  let muted = store.get('muted', '0') === '1';
  let overLockUntil = 0;

  // ---------- input ----------
  const keys = { left: false, right: false, jump: false };
  const padPointers = new Map();   // pointerId -> direction (-1 / 1)
  const jumpPointers = new Set();

  function inputDir() {
    let left = keys.left, right = keys.right;
    for (const d of padPointers.values()) { if (d < 0) left = true; else right = true; }
    if (left) return -1;           // the original gives "left" priority
    if (right) return 1;
    return 0;
  }
  const jumpHeld = () => keys.jump || jumpPointers.size > 0;

  // ---------- audio (created on the first user gesture) ----------
  let audio = null;
  function ensureAudio() {
    if (!audio) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { audio = new AC(); } catch (e) { audio = null; return; }
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }
  function tone(freq, start, dur, vol, endFreq) {
    const t = audio.currentTime + start;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(vol, t);
    if (endFreq) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
      gain.gain.exponentialRampToValueAtTime(0.01, t + dur);
    }
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + dur);
  }
  const sounds = {
    jump: () => tone(523.25, 0, 0.1, 0.2),
    fish: () => { tone(659.25, 0, 0.1, 0.2); tone(783.99, 0.1, 0.1, 0.2); },
    fall: () => tone(220, 0, 0.5, 0.3, 110)
  };
  function playSound(name) {
    if (muted || !audio || audio.state !== 'running') return;
    try { sounds[name](); } catch (e) { /* ignore audio glitches */ }
  }

  // ---------- entities ----------
  class Player {
    constructor() {
      this.width = 40;
      this.height = 50;
      this.x = W / 2 - this.width / 2;
      this.y = 0;
      this.velocityX = 0;
      this.velocityY = 0;
      this.jumping = false;   // same rule as the original: one jump until the next landing
      this.gravity = 0.5;
      this.speed = 5;
      this.shakeTimer = 0;
      this.shakeIntensity = 0;
    }

    setOnPlatform(platform) {
      this.x = platform.x + platform.width / 2 - this.width / 2;
      this.y = platform.y - this.height;
      this.velocityY = 0;
      this.jumping = false;
    }

    update() {
      this.velocityX = inputDir() * this.speed;
      if (jumpHeld() && !this.jumping) this.jump();

      this.velocityY += this.gravity;
      this.x += this.velocityX;
      this.y += this.velocityY;

      if (this.x < 0) this.x = 0;
      if (this.x + this.width > W) this.x = W - this.width;

      // land on rooftops (only when falling and coming from above)
      for (const platform of platforms) {
        if (this.velocityY > 0 &&
            this.x + this.width > platform.x &&
            this.x < platform.x + platform.width &&
            this.y + this.height > platform.y &&
            this.y < platform.y + platform.height &&
            this.y + this.height - this.velocityY <= platform.y) {
          this.y = platform.y - this.height;
          this.velocityY = 0;
          this.jumping = false;
          if (!platform.visited) {
            platform.visited = true;
            addScore(10);
          }
        }
      }

      // fish
      if (fish &&
          this.x + this.width > fish.x &&
          this.x < fish.x + fish.width &&
          this.y + this.height > fish.y &&
          this.y < fish.y + fish.height) {
        fishCount++;
        addScore(50);
        playSound('fish');
        fish = null;
      }

      if (this.y > H) gameOver();
      if (this.shakeTimer > 0) this.shakeTimer--;
    }

    jump() {
      this.velocityY = -16;
      this.jumping = true;
      this.shakeTimer = 10;
      this.shakeIntensity = 2;
      playSound('jump');
    }

    draw() {
      let sx = 0, sy = 0;
      if (this.shakeTimer > 0 && state === 'playing') {
        sx = (Math.random() - 0.5) * this.shakeIntensity;
        sy = (Math.random() - 0.5) * this.shakeIntensity;
      }
      const x = this.x + sx, y = this.y + sy, w = this.width, h = this.height;

      // body
      ctx.fillStyle = '#000';
      ctx.fillRect(x, y, w, h);
      // ears
      ctx.beginPath();
      ctx.moveTo(x - 2, y + 5); ctx.lineTo(x + 5, y - 5); ctx.lineTo(x + 12, y + 5);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x + w - 5, y - 5); ctx.lineTo(x + w + 2, y + 5); ctx.lineTo(x + w - 12, y + 5);
      ctx.fill();
      // eyes
      ctx.fillStyle = '#ffcc00';
      ctx.beginPath();
      ctx.arc(x + 12, y + 18, 5, 0, Math.PI * 2);
      ctx.arc(x + 28, y + 18, 5, 0, Math.PI * 2);
      ctx.fill();
      // pupils follow movement
      const po = Math.max(-3, Math.min(3, this.velocityX * 0.5));
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.arc(x + 12 + po, y + 18, 2, 0, Math.PI * 2);
      ctx.arc(x + 28 + po, y + 18, 2, 0, Math.PI * 2);
      ctx.fill();
      // nose
      ctx.fillStyle = '#ff3366';
      ctx.beginPath();
      ctx.arc(x + 20, y + 25, 4, 0, Math.PI * 2);
      ctx.fill();
      // whiskers
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 20, y + 25); ctx.lineTo(x + 5, y + 22);
      ctx.moveTo(x + 20, y + 25); ctx.lineTo(x + 5, y + 28);
      ctx.moveTo(x + 20, y + 25); ctx.lineTo(x + 35, y + 22);
      ctx.moveTo(x + 20, y + 25); ctx.lineTo(x + 35, y + 28);
      ctx.stroke();
      // tail swings while moving
      const tailCurve = Math.sin(performance.now() / 120) * 5 * (this.velocityX / this.speed);
      ctx.beginPath();
      ctx.moveTo(x + w, y + h - 10);
      ctx.quadraticCurveTo(x + w + 20 + tailCurve, y + h - 20, x + w + 10, y + h - 30);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#000';
      ctx.stroke();
    }
  }

  class Platform {
    constructor(x, y, width) {
      this.x = x;
      this.y = y;
      this.width = width;
      this.height = 20;
      this.visited = false;
    }
    draw() {
      ctx.fillStyle = this.visited ? '#6d4c41' : '#795548';
      ctx.fillRect(this.x, this.y, this.width, this.height);
      ctx.fillStyle = '#5d4037';
      for (let i = 0; i < this.width; i += 15) {
        ctx.fillRect(this.x + i, this.y, Math.min(7, this.width - i), this.height);
      }
    }
  }

  class Fish {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.width = 25;
      this.height = 12;
    }
    draw() {
      const wg = Math.sin(performance.now() / 200) * 3;
      const x = this.x, y = this.y + wg, w = this.width, h = this.height;
      ctx.fillStyle = '#ff5252';
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 3, y + h / 2); ctx.lineTo(x + 7, y); ctx.lineTo(x + 7, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.arc(x + 18, y + 5, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x + 22, y + 4, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------- world helpers ----------
  // Random rooftop like the original. On wide screens a roof is never placed more than
  // MAX_STEP_X away (centre to centre) from the one just below it, so every climb stays reachable.
  const MAX_STEP_X = 400;
  function createPlatform(y, below) {
    const width = Math.random() * 100 + 80;
    let x = Math.random() * (W - width);
    if (below) {
      const bc = below.x + below.width / 2;
      for (let i = 0; i < 12 && Math.abs(x + width / 2 - bc) > MAX_STEP_X; i++) x = Math.random() * (W - width);
      x = clamp(x + width / 2, bc - MAX_STEP_X, bc + MAX_STEP_X) - width / 2;
      x = clamp(x, 0, W - width);
    }
    return new Platform(x, y, width);
  }

  function fillPlatforms() {
    // keep one rooftop every ROW_GAP units, up to just above the top edge
    let topP = null;
    for (const p of platforms) if (!topP || p.y < topP.y) topP = p;
    let top = topP ? topP.y : H + ROW_GAP;
    while (top > -ROW_GAP / 2) {
      top -= ROW_GAP;
      topP = createPlatform(top, topP);
      platforms.push(topP);
    }
  }

  function makeStars() {
    const count = Math.round(100 * (W * H) / (800 * 600));
    stars = [];
    for (let i = 0; i < count; i++) {
      stars.push({ x: Math.random() * W, y: Math.random() * H, size: Math.random() * 2 + 1, speed: Math.random() * 0.5 + 0.2 });
    }
  }

  function createFish() {
    const visible = platforms.filter(p => p.y > 0 && p.y < H * 0.7);
    if (!visible.length) return null;
    const p = visible[Math.floor(Math.random() * visible.length)];
    return new Fish(p.x + Math.random() * (p.width - 25), p.y - 30);
  }

  function addScore(n) {
    score += n;
    gameSpeed = 2 + Math.floor(score / 200) * 0.2;   // same curve as the original
    updateHud();
  }

  function updateHud() {
    scoreEl.textContent = score;
    fishEl.textContent = fishCount;
    bestEl.textContent = Math.max(best, score);
  }

  function initWorld() {
    score = 0;
    fishCount = 0;
    gameSpeed = 2;
    fish = null;
    spawnTimer = 0;
    platforms = [];
    let prev = null;
    for (let y = H; y > -ROW_GAP / 2; y -= ROW_GAP) { prev = createPlatform(y, prev); platforms.push(prev); }
    // start with the same safety margin as the original (480 units above the bottom edge)
    const targetY = Math.max(120, H - 480);
    let start = platforms[0];
    for (const p of platforms) if (Math.abs(p.y - targetY) < Math.abs(start.y - targetY)) start = p;
    player = new Player();
    player.setOnPlatform(start);
    updateHud();
  }

  // ---------- update / draw ----------
  function step() {
    for (const s of stars) {
      s.y += s.speed;
      if (s.y > H) { s.y = 0; s.x = Math.random() * W; }
    }
    if (state !== 'playing') return;

    for (let i = platforms.length - 1; i >= 0; i--) {
      platforms[i].y += gameSpeed;
      if (platforms[i].y > H) platforms.splice(i, 1);
    }
    fillPlatforms();

    if (fish) {
      fish.y += gameSpeed;
      if (fish.y > H) fish = null;
    } else {
      spawnTimer += STEP;
      if (spawnTimer > 2000) {
        if (Math.random() < 0.3) fish = createFish();
        spawnTimer = 0;
      }
    }

    player.update();
  }

  function draw() {
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    ctx.fillStyle = '#0c1021';
    ctx.fillRect(0, 0, W, H);

    // moon
    const mx = W - 150, my = 80, mr = 40;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e0e0e0';
    for (const [cx, cy, cr] of [[-15, -10, mr / 4], [20, 5, mr / 5], [5, 15, mr / 3]]) {
      ctx.beginPath();
      ctx.arc(mx + cx, my + cy, cr, 0, Math.PI * 2);
      ctx.fill();
    }

    // stars
    ctx.fillStyle = '#fff';
    for (const s of stars) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const p of platforms) p.draw();
    if (fish) fish.draw();
    if (player) player.draw();
  }

  // ---------- flow ----------
  function show(el, visible) { el.classList.toggle('hidden', !visible); }

  function startGame() {
    ensureAudio();
    initWorld();
    state = 'playing';
    show(startScreen, false);
    show(overScreen, false);
    show(pauseScreen, false);
    lastTime = performance.now();
    acc = 0;
  }

  function gameOver() {
    if (state !== 'playing') return;
    state = 'over';
    playSound('fall');
    const isBest = score > best;
    if (isBest) { best = score; store.set('best', best); }
    finalScoreEl.textContent = score;
    finalDetailsEl.textContent = `Fish caught: ${fishCount} · Best: ${best}`;
    show(newBestEl, isBest && score > 0);
    show(overScreen, true);
    overLockUntil = performance.now() + 500;
    updateHud();
    $('restart-button').focus({ preventScroll: true });
  }

  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    show(pauseScreen, true);
    $('resume-button').focus({ preventScroll: true });
  }

  function resume() {
    if (state !== 'paused') return;
    ensureAudio();
    state = 'playing';
    show(pauseScreen, false);
    lastTime = performance.now();
    acc = 0;
  }

  function setMuted(m) {
    muted = m;
    store.set('muted', m ? '1' : '0');
    muteBtn.classList.toggle('muted', m);
    muteBtn.setAttribute('aria-label', m ? 'Unmute sound' : 'Mute sound');
  }

  // ---------- layout ----------
  function layout() {
    const vw = window.innerWidth, vh = window.innerHeight;
    document.body.classList.toggle('touch', isTouch);

    // reserve room for the touch buttons so they never cover the action
    let gx = 0, gy = 0, gw = vw, gh = vh;
    if (isTouch) {
      const btn = Math.round(clamp(Math.min(vw, vh) * 0.17, 60, 96));
      const gap = Math.round(clamp(btn * 0.2, 10, 18));
      document.documentElement.style.setProperty('--btn', btn + 'px');
      document.documentElement.style.setProperty('--gap', gap + 'px');
      if (vh >= vw * 0.9) {
        touchControls.className = 'bottom';
        gh = vh - (btn + gap * 2);
      } else {
        touchControls.className = 'sides';
        const left = btn * 2 + gap * 3, right = btn + gap * 2;
        gx = left;
        gw = vw - left - right;
      }
    }

    // the world keeps the original height of 600 and widens/narrows with the screen;
    // on tall screens it stays 480 wide and grows taller instead
    const aspect = gw / gh;
    const oldW = W, oldH = H;
    W = clamp(BASE_H * aspect, MIN_W, MAX_W);
    H = W === MIN_W ? MIN_W / aspect : BASE_H;
    W = Math.round(W); H = Math.round(H);
    scale = Math.min(gw / W, gh / H);

    const cssW = W * scale, cssH = H * scale;
    const left = gx + (gw - cssW) / 2, top = gy + (gh - cssH) / 2;
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.style.left = left + 'px';
    canvas.style.top = top + 'px';
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    hud.style.left = left + 'px';
    hud.style.top = top + 'px';
    hud.style.width = cssW + 'px';

    if (oldW !== W || oldH !== H) adaptWorld(oldW, oldH);
    draw();
  }

  function adaptWorld(oldW, oldH) {
    makeStars();
    if (state === 'menu' || !player) { initWorld(); return; }
    // stretch horizontally, keep everything anchored to the bottom edge
    const kx = W / oldW, dy = H - oldH;
    for (const p of platforms) {
      p.x = clamp(p.x * kx, 0, Math.max(0, W - p.width));
      p.y += dy;
    }
    platforms = platforms.filter(p => p.y <= H);
    fillPlatforms();
    player.x = clamp((player.x + player.width / 2) * kx - player.width / 2, 0, W - player.width);
    player.y += dy;
    if (fish) { fish.x = clamp(fish.x * kx, 0, W - fish.width); fish.y += dy; }
  }

  // ---------- main loop ----------
  let lastTime = performance.now();
  let acc = 0;
  function frame(now) {
    const dt = Math.min(now - lastTime, 250);
    lastTime = now;
    if (state === 'playing' || state === 'menu') {
      acc += dt;
      while (acc >= STEP) {
        step();
        acc -= STEP;
        if (state !== 'playing' && state !== 'menu') { acc = 0; break; }
      }
    }
    draw();
    requestAnimationFrame(frame);
  }

  // ---------- events ----------
  $('start-button').addEventListener('click', startGame);
  $('restart-button').addEventListener('click', () => { if (performance.now() >= overLockUntil) startGame(); });
  $('resume-button').addEventListener('click', resume);
  pauseBtn.addEventListener('click', () => { if (state === 'playing') pause(); else if (state === 'paused') resume(); });
  muteBtn.addEventListener('click', () => { ensureAudio(); setMuted(!muted); });

  const KEYMAP = {
    ArrowLeft: 'left', KeyA: 'left',
    ArrowRight: 'right', KeyD: 'right',
    Space: 'jump', ArrowUp: 'jump', KeyW: 'jump'
  };
  window.addEventListener('keydown', (e) => {
    const k = KEYMAP[e.code];
    if (k || e.code === 'Enter') e.preventDefault();
    ensureAudio();
    if (k) keys[k] = true;

    if (e.repeat) return;
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (state === 'playing') pause(); else if (state === 'paused') resume();
    } else if (e.code === 'KeyM') {
      setMuted(!muted);
    } else if (e.code === 'Space' || e.code === 'Enter') {
      if (state === 'menu') startGame();
      else if (state === 'paused') resume();
      else if (state === 'over' && performance.now() >= overLockUntil) startGame();
    }
  });
  window.addEventListener('keyup', (e) => {
    const k = KEYMAP[e.code];
    if (k) keys[k] = false;
  });
  function releaseAll() {
    keys.left = keys.right = keys.jump = false;
    padPointers.clear();
    jumpPointers.clear();
    padHalves.forEach(h => h.classList.remove('active'));
    jumpBtn.classList.remove('active');
  }
  window.addEventListener('blur', releaseAll);

  // touch pad: one finger can slide between ◀ and ▶
  function padDir(clientX) {
    const r = dpad.getBoundingClientRect();
    return clientX < r.left + r.width / 2 ? -1 : 1;
  }
  function refreshPad() {
    const dirs = new Set(padPointers.values());
    padHalves[0].classList.toggle('active', dirs.has(-1));
    padHalves[1].classList.toggle('active', dirs.has(1));
  }
  dpad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    try { dpad.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    padPointers.set(e.pointerId, padDir(e.clientX));
    refreshPad();
  });
  dpad.addEventListener('pointermove', (e) => {
    if (!padPointers.has(e.pointerId)) return;
    padPointers.set(e.pointerId, padDir(e.clientX));
    refreshPad();
  });
  const padEnd = (e) => { padPointers.delete(e.pointerId); refreshPad(); };
  dpad.addEventListener('pointerup', padEnd);
  dpad.addEventListener('pointercancel', padEnd);
  dpad.addEventListener('lostpointercapture', padEnd);

  jumpBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    try { jumpBtn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    jumpPointers.add(e.pointerId);
    jumpBtn.classList.add('active');
  });
  const jumpEnd = (e) => {
    jumpPointers.delete(e.pointerId);
    if (!jumpPointers.size) jumpBtn.classList.remove('active');
  };
  jumpBtn.addEventListener('pointerup', jumpEnd);
  jumpBtn.addEventListener('pointercancel', jumpEnd);
  jumpBtn.addEventListener('lostpointercapture', jumpEnd);

  // switch to touch layout as soon as a finger is used
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' && !isTouch) { isTouch = true; layout(); }
  }, true);

  // no context menu / long-press menu on the game
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { releaseAll(); pause(); }
  });

  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', () => setTimeout(layout, 100));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', layout);

  // ---------- boot ----------
  setMuted(muted);
  makeStars();
  layout();
  initWorld();
  updateHud();
  requestAnimationFrame((t) => { lastTime = t; frame(t); });

  // read-only hook used for automated testing/screenshots
  window.rooftopCat = {
    get state() { return state; },
    get world() { return { W, H, score, fishCount, gameSpeed }; },
    get player() { return player && { x: player.x, y: player.y, w: player.width, h: player.height, vy: player.velocityY, jumping: player.jumping }; },
    get platforms() { return platforms.map(p => ({ x: p.x, y: p.y, w: p.width, visited: p.visited })); },
    get fish() { return fish && { x: fish.x, y: fish.y }; }
  };
})();
