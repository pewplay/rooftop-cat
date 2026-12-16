/* Rooftop Cat — an original PewPlay game. Code, art and sounds drawn/generated here.
 * Rifacimento profondo: zero-bar HUD (mode top-left, big score
 * scoreboard top-centre, red fullscreen top-right also in menu,
 * Esc exits fullscreen without pausing), full-screen canvas with
 * sky/city filling around the logical 960-wide scene, floating
 * stick + JUMP on touch only. Gameplay and physics unchanged. */
(function () {
  'use strict';
  var W = 960, H = 600, ROW = 112;
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Full-screen view: the logical scene stays 960 wide (wrap edges
     always visible); viewH grows/shrinks with the aspect ratio and
     sky + city fill whatever is left around it. */
  var view = { vw: 960, vh: 600, dpr: 1, scale: 1, offX: 0, offY: 0, viewH: 600, top: 0 };
  function resize() {
    var vw = canvas.clientWidth || window.innerWidth;
    var vh = canvas.clientHeight || window.innerHeight;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
      canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    }
    var viewH = Math.max(560, Math.min(1180, W * vh / vw));
    var scale = Math.min(vw / W, vh / viewH);
    view = { vw: vw, vh: vh, dpr: dpr, scale: scale,
             offX: (vw - W * scale) / 2,
             offY: Math.max(0, (vh - viewH * scale) * 0.72),
             viewH: viewH, top: H - viewH };
  }
  window.addEventListener('resize', resize);

  var MODES = {
    gentle:   { label: 'Gentle',       scroll0: 36, scrollMax: 95,  roofW: [195, 285], shield: true,  crumbleFrom: 14, mult: 1 },
    classic:  { label: 'Classic',      scroll0: 58, scrollMax: 140, roofW: [160, 245], shield: false, crumbleFrom: 8,  mult: 1 },
    moonrush: { label: 'Moonrush ×1.5', scroll0: 84, scrollMax: 185, roofW: [135, 210], shield: false, crumbleFrom: 6,  mult: 1.5 }
  };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('rooftop-cat:' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('rooftop-cat:' + k, JSON.stringify(v)); } catch (e) {} }
  };
  var mode = store.get('mode', 'classic');
  if (!MODES[mode]) mode = 'classic';
  var muted = !!store.get('muted', false);

  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var rng = Math.random;

  /* ---------- audio (all synthesized) ---------- */
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(f0, f1, dur, type, vol, delay) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var t = ac.currentTime + (delay || 0);
    var o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(vol || 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(ac.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  var sfx = {
    jump: function () { tone(320, 640, 0.16, 'sine', 0.10); },
    land: function () { tone(180, 90, 0.09, 'triangle', 0.10); },
    perfect: function () { tone(880, 880, 0.09, 'sine', 0.10); tone(1320, 1320, 0.14, 'sine', 0.10, 0.07); },
    fish: function () { tone(990, 990, 0.08, 'triangle', 0.12); tone(1480, 1480, 0.12, 'triangle', 0.12, 0.06); },
    gold: function () { [880, 1175, 1568].forEach(function (f, i) { tone(f, f, 0.13, 'triangle', 0.12, i * 0.07); }); },
    milk: function () { tone(660, 990, 0.18, 'sine', 0.12); },
    bounce: function () { tone(240, 920, 0.22, 'sine', 0.13); },
    crack: function () { tone(140, 60, 0.12, 'sawtooth', 0.05); },
    shield: function () { tone(520, 1040, 0.25, 'triangle', 0.14); },
    mile: function () { tone(784, 784, 0.1, 'triangle', 0.11); tone(1047, 1047, 0.16, 'triangle', 0.11, 0.09); },
    fall: function () { tone(900, 180, 0.55, 'sine', 0.12); },
    over: function () { tone(392, 392, 0.16, 'triangle', 0.12); tone(330, 330, 0.16, 'triangle', 0.12, 0.15); tone(262, 262, 0.3, 'triangle', 0.12, 0.3); }
  };

  /* ---------- state ---------- */
  var S = null;
  function newRoof(id, y, prevCenter) {
    var m = MODES[S.mode];
    var w = id === 0 ? 340 : m.roofW[0] + rng() * (m.roofW[1] - m.roofW[0]);
    var center = id === 0 ? W / 2 : prevCenter + (rng() * 2 - 1) * 270;
    center = Math.max(w / 2 + 8, Math.min(W - w / 2 - 8, center));
    var type = 'normal';
    if (id >= m.crumbleFrom) {
      var r = rng();
      if (r < 0.16) type = 'crumble';
      else if (r < 0.28) type = 'awning';
      else if (r < 0.38 && id > 12) type = 'moving';
    }
    var treat = 'none';
    if (id > 2) {
      var t = rng();
      if (t < 0.20) treat = 'fish';
      else if (t < 0.23) treat = 'gold';
      else if (t < 0.275 && id > 6) treat = 'milk';
    }
    return {
      id: id, x: center - w / 2, baseX: center - w / 2, y: y, w: w, type: type,
      treat: treat, treatX: (rng() * 2 - 1) * Math.max(0, w / 2 - 42),
      seed: Math.floor(rng() * 1e9), phase: rng() * Math.PI * 2,
      crumbleT: 0, broken: false, fallV: 0, scored: id === 0
    };
  }
  function start(modeName, seed) {
    mode = MODES[modeName] ? modeName : 'classic';
    store.set('mode', mode);
    rng = seed != null ? mulberry(seed) : Math.random;
    S = {
      mode: mode, playing: true, paused: false, over: false, t: 0,
      score: 0, fish: 0, roofsClimbed: 0, height: 0, shield: MODES[mode].shield,
      scroll: MODES[mode].scroll0, scrollOff: 0, roofs: [], nextId: 0,
      particles: [], floaters: [], bannerT: 0, mile: 0, squash: 0, shake: 0,
      cat: { x: W / 2, y: 520, vx: 0, vy: 0, face: 1, ground: null, coyote: 0, buffer: 0, runT: 0 }
    };
    var y = 520, center = W / 2;
    while (y > view.top - 180) {
      var roof = newRoof(S.nextId++, y, center);
      center = roof.x + roof.w / 2;
      S.roofs.push(roof);
      y -= ROW;
    }
    S.cat.ground = S.roofs[0];
    $('start').classList.add('hidden');
    ['hud-mode', 'scoreboard', 'log', 'touch', 'btn-pause', 'btn-sound'].forEach(function (id) {
      $(id).classList.remove('hidden');
    });
    hideOverlay();
    log('Leap from roof to roof — fish are worth 50, the paw print 15 more.');
    syncHud(); syncModeButtons();
  }
  function topRoof() { return S.roofs[S.roofs.length - 1]; }
  function ensureRoofs() {
    while (topRoof().y > view.top - 180) {
      var prev = topRoof();
      S.roofs.push(newRoof(S.nextId++, prev.y - ROW, prev.baseX + prev.w / 2));
    }
    S.roofs = S.roofs.filter(function (r) { return r.y < H + 190; });
  }

  /* ---------- helpers ---------- */
  function log(msg) { $('log').textContent = msg; }
  function banner(msg) {
    var b = $('banner'); b.textContent = msg; b.classList.remove('hidden');
    S.bannerT = 1.5;
  }
  function addScore(base, x, y, label) {
    var pts = Math.round(base * MODES[S.mode].mult);
    S.score += pts;
    if (x != null) S.floaters.push({ x: x, y: y, text: (label || '') + '+' + pts, t: 0 });
    return pts;
  }
  function burst(x, y, color, n) {
    if (reduced) n = Math.ceil(n / 3);
    for (var i = 0; i < n; i++) {
      var a = rng() * Math.PI * 2, sp = 40 + rng() * 150;
      S.particles.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, t: 0, life: 0.45 + rng() * 0.35, color: color, r: 2 + rng() * 3 });
    }
  }
  function syncHud() {
    if (!S) return;
    $('mode-name').textContent = MODES[S.mode].label;
    $('mode-sub').textContent = 'Best ' + best(S.mode) +
      (MODES[S.mode].mult > 1 ? ' · score ×1.5' : ' · endless climb');
    $('stat-score').textContent = S.score;
    $('stat-height').textContent = S.height + ' m';
    $('stat-fish').textContent = S.fish;
    $('stat-shield').textContent = S.shield ? '◎ ready' : '—';
  }
  function best(m) { return store.get('best:' + m, 0); }
  function syncRecord() {
    var parts = Object.keys(MODES).filter(function (m) { return best(m) > 0; })
      .map(function (m) { return MODES[m].label + ' best ' + best(m); });
    $('record').textContent = parts.length ? parts.join(' · ') : 'No climbs yet — the moon is waiting.';
  }
  function syncModeButtons() {
    document.querySelectorAll('[data-mode]').forEach(function (b) {
      var on = b.getAttribute('data-mode') === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function syncSound() {
    var b = $('btn-sound');
    b.setAttribute('aria-pressed', muted ? 'false' : 'true');
    b.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    b.querySelector('.wave').style.opacity = muted ? '0.25' : '1';
  }

  /* ---------- overlay ---------- */
  var overlayKind = null;
  function showOverlay(kind) {
    overlayKind = kind;
    var ov = $('overlay');
    if (kind === 'pause') {
      $('ov-title').textContent = 'PAUSED';
      $('ov-name').textContent = 'A quiet moment on the roof';
      $('ov-text').textContent = 'The city holds its breath. Jump back in when you are ready.';
      $('ov-main').textContent = 'Keep climbing';
    } else {
      $('ov-title').textContent = MODES[S.mode].label.toUpperCase() + ' CLIMB OVER';
      $('ov-name').textContent = S.height >= 300 ? 'Legend of the rooftops!' : S.height >= 150 ? 'A very fine climb!' : 'The street claims another cat';
      $('ov-text').textContent = 'You climbed ' + S.height + ' metres and caught ' + S.fish + (S.fish === 1 ? ' fish' : ' fish') + '. The moon will still be there tomorrow night.';
      $('ov-main').textContent = 'Climb again';
    }
    $('ov-stats').innerHTML =
      '<dt>Score</dt><dd>' + S.score + '</dd>' +
      '<dt>Height</dt><dd>' + S.height + ' m</dd>' +
      '<dt>Roofs</dt><dd>' + S.roofsClimbed + '</dd>' +
      '<dt>Fish</dt><dd>' + S.fish + '</dd>' +
      '<dt>Best (' + MODES[S.mode].label + ')</dt><dd>' + best(S.mode) + '</dd>';
    ov.classList.remove('hidden');
    $('ov-main').focus();
  }
  function hideOverlay() { overlayKind = null; $('overlay').classList.add('hidden'); }
  function pause(on) {
    if (!S || !S.playing || S.over) return;
    S.paused = on == null ? !S.paused : on;
    if (S.paused) showOverlay('pause'); else hideOverlay();
  }
  function gameOver() {
    S.over = true; S.playing = false;
    if (S.score > best(S.mode)) store.set('best:' + S.mode, S.score);
    sfx.over();
    log('The climb ends at ' + S.height + ' metres with ' + S.score + ' points.');
    showOverlay('over');
    syncRecord();
  }

  /* ---------- input ---------- */
  var keys = {};
  function pressJump() {
    if (!S || !S.playing || S.paused) return;
    S.cat.buffer = 0.11;
  }
  function releaseJump() {
    if (S && S.playing && S.cat.vy < -400) S.cat.vy *= 0.45;
  }
  document.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'Escape' && fsElement()) return; /* Esc exits fullscreen, no pause */
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].indexOf(k) >= 0) e.preventDefault();
    if (e.repeat) return;
    keys[k.toLowerCase()] = true;
    if (k === ' ' || k === 'ArrowUp' || k.toLowerCase() === 'w') pressJump();
    if (k === 'Escape' || k.toLowerCase() === 'p') { if (S && S.playing) pause(); }
    if (k.toLowerCase() === 'm') { muted = !muted; store.set('muted', muted); syncSound(); }
    if (k === 'Enter' && overlayKind) $('ov-main').click();
  });
  document.addEventListener('keyup', function (e) {
    keys[e.key.toLowerCase()] = false;
    if (e.key === ' ' || e.key === 'ArrowUp' || e.key.toLowerCase() === 'w') releaseJump();
  });
  function bindHold(id, down, up) {
    var el = $(id);
    el.addEventListener('pointerdown', function (e) { e.preventDefault(); el.setPointerCapture(e.pointerId); down(); });
    ['pointerup', 'pointercancel'].forEach(function (ev) { el.addEventListener(ev, function (e) { e.preventDefault(); up(); }); });
  }
  bindHold('btn-jump', pressJump, releaseJump);
  /* floating stick: appears where the left thumb lands, drag steers */
  var stickZone = $('stick-zone'), stickBase = $('stick-base'), stickKnob = $('stick-knob');
  var stick = { id: null, cx: 0, cy: 0 };
  function stickMove(e) {
    var dx = Math.max(-36, Math.min(36, e.clientX - stick.cx));
    var dy = Math.max(-36, Math.min(36, e.clientY - stick.cy));
    stickKnob.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))';
    keys.touchleft = dx < -12;
    keys.touchright = dx > 12;
  }
  function stickEnd(e) {
    if (stick.id !== e.pointerId) return;
    stick.id = null;
    keys.touchleft = keys.touchright = false;
    stickZone.classList.remove('active');
    stickBase.style.left = ''; stickBase.style.top = '';
    stickBase.style.bottom = ''; stickBase.style.transform = '';
    stickKnob.style.transform = '';
  }
  stickZone.addEventListener('pointerdown', function (e) {
    if (stick.id !== null) return;
    e.preventDefault();
    stick.id = e.pointerId; stick.cx = e.clientX; stick.cy = e.clientY;
    try { stickZone.setPointerCapture(e.pointerId); } catch (err) {}
    stickBase.style.left = e.clientX + 'px';
    stickBase.style.top = e.clientY + 'px';
    stickBase.style.bottom = 'auto';
    stickBase.style.transform = 'translate(-50%, -50%)';
    stickZone.classList.add('active');
    stickMove(e);
  });
  stickZone.addEventListener('pointermove', function (e) {
    if (stick.id === e.pointerId) stickMove(e);
  });
  stickZone.addEventListener('pointerup', stickEnd);
  stickZone.addEventListener('pointercancel', stickEnd);
  canvas.addEventListener('pointerdown', function (e) { e.preventDefault(); pressJump(); });
  canvas.addEventListener('pointerup', releaseJump);
  document.querySelectorAll('[data-mode]').forEach(function (b) {
    b.addEventListener('click', function () { mode = b.getAttribute('data-mode'); store.set('mode', mode); syncModeButtons(); });
  });
  $('btn-play').addEventListener('click', function () { audio(); start(mode); });
  $('btn-pause').addEventListener('click', function () { pause(); });
  $('btn-sound').addEventListener('click', function () { muted = !muted; store.set('muted', muted); syncSound(); });
  $('ov-main').addEventListener('click', function () {
    if (overlayKind === 'pause') pause(false);
    else start(S ? S.mode : mode);
  });
  /* fullscreen: red button inside the game, also in menu.
     iPhone Safari has no element fullscreen: hidden there.
     If the request is refused (iframe) it hides itself. */
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); audio();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  $('ov-menu').addEventListener('click', function () {
    hideOverlay();
    ['hud-mode', 'scoreboard', 'log', 'touch', 'btn-pause', 'btn-sound'].forEach(function (id) {
      $(id).classList.add('hidden');
    });
    $('banner').classList.add('hidden');
    $('start').classList.remove('hidden');
    if (S) S.playing = false;
    syncRecord(); syncModeButtons();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && S && S.playing && !S.paused) pause(true);
  });

  /* ---------- simulation (fixed step) ---------- */
  function step(dt) {
    var c = S.cat, m = MODES[S.mode];
    S.t += dt;
    S.scroll = Math.min(m.scrollMax, m.scroll0 + S.roofsClimbed * 1.15);
    var dy = S.scroll * dt;
    S.scrollOff += dy;
    S.roofs.forEach(function (r) {
      r.y += dy;
      if (r.broken) { r.fallV += 1500 * dt; r.y += r.fallV * dt; }
      if (r.type === 'moving' && !r.broken) {
        var nx = r.baseX + Math.sin(S.t * 0.9 + r.phase) * 55;
        nx = Math.max(4, Math.min(W - r.w - 4, nx));
        if (c.ground === r) c.x += nx - r.x;
        r.x = nx;
      }
    });
    ensureRoofs();

    var left = keys.arrowleft || keys.a || keys.touchleft;
    var right = keys.arrowright || keys.d || keys.touchright;
    var accel = c.ground ? 3800 : 2600;
    if (left) { c.vx -= accel * dt; c.face = -1; }
    if (right) { c.vx += accel * dt; c.face = 1; }
    if (!left && !right && c.ground) {
      var f = 3200 * dt;
      c.vx = Math.abs(c.vx) <= f ? 0 : c.vx - Math.sign(c.vx) * f;
    }
    c.vx = Math.max(-430, Math.min(430, c.vx));
    if (c.ground && Math.abs(c.vx) > 30) c.runT += dt * Math.abs(c.vx) / 46;

    c.buffer = Math.max(0, c.buffer - dt);
    c.coyote = c.ground ? 0.1 : Math.max(0, c.coyote - dt);
    if (c.buffer > 0 && (c.ground || c.coyote > 0)) {
      c.vy = -1080; c.ground = null; c.coyote = 0; c.buffer = 0;
      S.squash = -0.35;
      sfx.jump();
      burst(c.x, c.y, '#cfd6ff', 6);
    }

    var prevY = c.y;
    if (c.ground) {
      c.y = c.ground.y;
      c.vy = 0;
      if (c.x + 12 < c.ground.x || c.x - 12 > c.ground.x + c.ground.w || c.ground.broken) c.ground = null;
    }
    if (!c.ground) {
      c.vy += 2300 * dt;
      c.y += c.vy * dt;
    }
    c.x += c.vx * dt;
    if (c.x < -22) c.x = W + 22;
    if (c.x > W + 22) c.x = -22;

    /* crumbling roofs */
    S.roofs.forEach(function (r) {
      if (r.type === 'crumble' && !r.broken && c.ground === r) {
        r.crumbleT += dt;
        if (r.crumbleT > 0.45 && r.crumbleT - dt <= 0.45) sfx.crack();
        if (r.crumbleT >= 0.85) {
          r.broken = true; r.fallV = 60;
          burst(r.x + r.w / 2, r.y + 8, '#b9a7ff', 14);
          if (c.ground === r) { c.ground = null; c.vy = 40; }
          log('The cracked roof crumbles away!');
        }
      }
    });

    /* landing */
    if (!c.ground && c.vy >= 0) {
      for (var i = 0; i < S.roofs.length; i++) {
        var r = S.roofs[i];
        if (r.broken) continue;
        if (prevY <= r.y + 3 && c.y >= r.y && c.x + 12 > r.x && c.x - 12 < r.x + r.w) {
          c.y = r.y;
          var fresh = !r.scored;
          if (fresh) {
            r.scored = true;
            S.roofsClimbed = Math.max(S.roofsClimbed, r.id);
            S.height = S.roofsClimbed * 3;
            addScore(10, null);
            var mile = Math.floor(S.height / 100);
            if (mile > S.mile) { S.mile = mile; banner(S.height + ' m!'); sfx.mile(); log(S.height + ' metres up — the roofs slide faster now.'); }
          }
          if (r.type === 'awning') {
            c.vy = -1360; c.ground = null; S.squash = -0.5;
            sfx.bounce();
            burst(c.x, c.y, '#2ee6c8', 10);
            log('Boing! The awning launches you sky-high.');
          } else {
            c.ground = r; c.vy = 0; S.squash = 0.4;
            var center = r.x + r.w / 2;
            if (fresh && Math.abs(c.x - center) <= 26) {
              addScore(15, c.x, c.y - 46, 'Purrfect ');
              sfx.perfect();
              burst(c.x, c.y - 6, '#ffe45e', 10);
            } else sfx.land();
          }
          break;
        }
      }
    }

    /* treats */
    S.roofs.forEach(function (r) {
      if (r.treat === 'none' || r.broken) return;
      var tx = r.x + r.w / 2 + r.treatX, ty = r.y - 30 + Math.sin(S.t * 3 + r.phase) * 4;
      if (Math.abs(c.x - tx) < 44 && Math.abs((c.y - 18) - ty) < 48) {
        if (r.treat === 'fish') { S.fish++; addScore(50, tx, ty - 18); sfx.fish(); burst(tx, ty, '#ff8a5e', 10); log('Fish caught! +50'); }
        else if (r.treat === 'gold') { S.fish++; addScore(150, tx, ty - 18, '★ '); sfx.gold(); burst(tx, ty, '#ffe45e', 16); log('A golden fish! +150'); }
        else if (r.treat === 'milk') { S.shield = true; addScore(25, tx, ty - 18, 'Milk '); sfx.milk(); burst(tx, ty, '#ffffff', 10); log('Milk saucer — one fall forgiven.'); }
        r.treat = 'none';
      }
    });

    /* falling off the bottom */
    if (c.y > H + 46) {
      if (S.shield) {
        S.shield = false;
        c.y = H - 26; c.vy = -1280; c.ground = null;
        banner('Milk shield!');
        sfx.shield();
        burst(c.x, H - 20, '#ffffff', 16);
        log('The milk shield bounces you back onto the roofs!');
      } else {
        sfx.fall();
        gameOver();
        return;
      }
    }

    S.squash *= Math.pow(0.0018, dt);
    if (Math.abs(S.squash) < 0.01) S.squash = 0;
    S.particles = S.particles.filter(function (p) {
      p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt + dy; p.vy += 500 * dt;
      return p.t < p.life;
    });
    S.floaters = S.floaters.filter(function (f) { f.t += dt; f.y -= 42 * dt; return f.t < 1.05; });
    if (S.bannerT > 0) { S.bannerT -= dt; if (S.bannerT <= 0) $('banner').classList.add('hidden'); }
    syncHud();
  }

  /* ---------- drawing ---------- */
  function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawSkyline(off, base, color, winColor, seedBase, hMin, hMax) {
    var bw = Math.max(62, Math.min(118, view.vw / 8)), u = bw / 118;
    var start = Math.floor(off / bw) - 1;
    for (var i = start; i < start + Math.ceil(view.vw / bw) + 3; i++) {
      var h = (hMin + hash(seedBase + i) * (hMax - hMin)) * Math.max(0.55, u);
      var x = i * bw - (off % bw) - bw;
      ctx.fillStyle = color;
      ctx.fillRect(x, base - h, bw - 14 * u, h);
      ctx.fillStyle = winColor;
      for (var wy = 0; wy < 5; wy++) for (var wx = 0; wx < 3; wx++) {
        if (hash(seedBase + i * 31 + wy * 7 + wx) > 0.55)
          ctx.fillRect(x + (14 + wx * 30) * u, base - h + (16 + wy * 34) * u, 13 * u, 17 * u);
      }
    }
  }
  function drawFish(x, y, gold, t) {
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = gold ? '#ffd23e' : '#ff8a5e';
    ctx.beginPath(); ctx.ellipse(0, 0, 21, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-18, 0); ctx.lineTo(-32, -11); ctx.lineTo(-32, 11); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(20,16,48,.45)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(2, -10); ctx.quadraticCurveTo(8, 0, 2, 10); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-8, -9); ctx.quadraticCurveTo(-3, 0, -8, 9); ctx.stroke();
    ctx.fillStyle = '#141b3d';
    ctx.beginPath(); ctx.arc(11, -3, 2.6, 0, Math.PI * 2); ctx.fill();
    if (gold) {
      ctx.fillStyle = '#fff3b0';
      ctx.font = 'bold 17px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('★', 0, -20 + Math.sin(t * 4) * 2);
    }
    ctx.restore();
  }
  function drawMilk(x, y) {
    ctx.save(); ctx.translate(x, y + 8);
    ctx.fillStyle = '#ff6b5e';
    ctx.beginPath(); ctx.ellipse(0, 6, 24, 8, 0, 0, Math.PI); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.ellipse(0, 5, 21, 6.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd9d4';
    ctx.beginPath(); ctx.ellipse(-6, 4, 6, 2.4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawRoof(r, light) {
    var shakeX = (r.type === 'crumble' && r.crumbleT > 0.4 && !r.broken && !reduced) ? (Math.random() - 0.5) * 4 : 0;
    var x = r.x + shakeX, y = r.y;
    /* building body */
    var grad = ctx.createLinearGradient(0, y, 0, y + 170);
    grad.addColorStop(0, light ? '#8a6a9e' : '#2a3368');
    grad.addColorStop(1, light ? 'rgba(138,106,158,0)' : 'rgba(42,51,104,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x + 6, y + 10, r.w - 12, 170);
    ctx.fillStyle = light ? 'rgba(255,233,168,.85)' : 'rgba(255,233,168,.8)';
    var cols = Math.max(1, Math.floor((r.w - 30) / 42));
    for (var wy = 0; wy < 3; wy++) for (var wx = 0; wx < cols; wx++) {
      if (hash(r.seed + wy * 13 + wx * 7) > 0.5) ctx.fillRect(x + 18 + wx * 42, y + 30 + wy * 40, 15, 19);
    }
    /* rooftop props by seed */
    var prop = r.seed % 3;
    ctx.fillStyle = light ? '#6d5484' : '#1d2447';
    if (prop === 0) { ctx.fillRect(x + r.w - 44, y - 34, 22, 34); ctx.fillRect(x + r.w - 48, y - 40, 30, 8); }
    else if (prop === 1) {
      ctx.strokeStyle = light ? '#6d5484' : '#1d2447'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(x + 30, y); ctx.lineTo(x + 30, y - 46); ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x + 16, y - 38); ctx.lineTo(x + 44, y - 38); ctx.moveTo(x + 20, y - 28); ctx.lineTo(x + 40, y - 28); ctx.stroke();
      ctx.fillStyle = '#ff6b5e';
      ctx.beginPath(); ctx.arc(x + 30, y - 49, 4, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillRect(x + 18, y - 26, 34, 26);
      ctx.beginPath(); ctx.moveTo(x + 14, y - 26); ctx.lineTo(x + 35, y - 42); ctx.lineTo(x + 56, y - 26); ctx.closePath(); ctx.fill();
    }
    /* slab */
    ctx.fillStyle = r.type === 'crumble' ? '#7a6bb0' : (light ? '#5d4a78' : '#39438a');
    rr(x, y, r.w, 15, 6); ctx.fill();
    ctx.fillStyle = '#ff6b5e';
    ctx.fillRect(x, y, r.w, 5);
    if (r.type === 'crumble') {
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, r.w, 15); ctx.clip();
      ctx.fillStyle = '#ffe45e';
      for (var sx = -15; sx < r.w + 15; sx += 30) {
        ctx.beginPath(); ctx.moveTo(x + sx, y + 15); ctx.lineTo(x + sx + 12, y); ctx.lineTo(x + sx + 22, y); ctx.lineTo(x + sx + 10, y + 15); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      ctx.strokeStyle = 'rgba(16,12,40,.75)'; ctx.lineWidth = 2.2;
      ctx.beginPath();
      var cx = x + r.w / 2;
      ctx.moveTo(cx - 34, y + 3); ctx.lineTo(cx - 14, y + 9); ctx.lineTo(cx - 26, y + 14);
      ctx.moveTo(cx + 8, y + 2); ctx.lineTo(cx + 24, y + 10); ctx.lineTo(cx + 40, y + 5);
      ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 15px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('✕', x + 16, y - 7); ctx.fillText('✕', x + r.w - 16, y - 7);
    }
    if (r.type === 'awning') {
      var aw = Math.min(r.w - 16, 190), ax = x + (r.w - aw) / 2;
      for (var i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 ? '#ffffff' : '#2ee6c8';
        var segW = aw / 8;
        ctx.beginPath();
        ctx.moveTo(ax + i * segW, y - 16);
        ctx.lineTo(ax + (i + 1) * segW, y - 16);
        ctx.lineTo(ax + (i + 1) * segW - 3, y + 2);
        ctx.arc(ax + i * segW + segW / 2, y + 2, segW / 2 - 1, 0, Math.PI);
        ctx.lineTo(ax + i * segW + 3, y + 2);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = '#0c5a4d'; ctx.font = 'bold 15px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('▲ ▲', x + r.w / 2, y - 23);
    }
    if (r.type === 'moving') {
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2.4; ctx.setLineDash([3, 8]);
      ctx.beginPath(); ctx.moveTo(r.baseX - 55, y + 24); ctx.lineTo(r.baseX + r.w + 55, y + 24); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 16px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('⇄', x + r.w / 2, y - 8);
    }
    /* paw print = purrfect spot */
    if (r.type !== 'awning' && !r.broken) {
      ctx.fillStyle = 'rgba(255,228,94,.9)';
      var px = x + r.w / 2, py = y + 8;
      ctx.beginPath(); ctx.ellipse(px, py + 2, 7, 5, 0, 0, Math.PI * 2); ctx.fill();
      [-9, -3, 3, 9].forEach(function (dx) {
        ctx.beginPath(); ctx.ellipse(px + dx, py - 4 - Math.abs(dx) * 0.22, 2.6, 3.4, 0, 0, Math.PI * 2); ctx.fill();
      });
    }
    if (r.treat === 'fish' || r.treat === 'gold') drawFish(x + r.w / 2 + r.treatX, y - 30 + Math.sin(S.t * 3 + r.phase) * 4, r.treat === 'gold', S.t);
    else if (r.treat === 'milk') drawMilk(x + r.w / 2 + r.treatX, y - 26 + Math.sin(S.t * 3 + r.phase) * 3);
  }
  function drawCat(c) {
    var stretch = S.squash;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.scale(c.face * (1 + stretch * 0.35), 1 - stretch * 0.45);
    var air = !c.ground;
    var legSwing = c.ground && Math.abs(c.vx) > 30 ? Math.sin(c.runT * 6) * 9 : 0;
    /* tail */
    ctx.strokeStyle = '#232a52'; ctx.lineWidth = 8; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-20, -16);
    ctx.quadraticCurveTo(-40, -22 + Math.sin(S.t * 5) * 4, -42, -42 + Math.sin(S.t * 5 + 1) * 5);
    ctx.stroke();
    /* legs */
    ctx.lineWidth = 7;
    ctx.beginPath();
    if (air) {
      ctx.moveTo(10, -10); ctx.lineTo(18, 0);
      ctx.moveTo(-12, -10); ctx.lineTo(-20, -2);
    } else {
      ctx.moveTo(11, -10); ctx.lineTo(11 + legSwing, 0);
      ctx.moveTo(-11, -10); ctx.lineTo(-11 - legSwing, 0);
    }
    ctx.stroke();
    /* body + head */
    ctx.fillStyle = '#232a52';
    ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(0, -19, 25, 16, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(20, -32, 15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    /* ears */
    ctx.beginPath();
    ctx.moveTo(9, -42); ctx.lineTo(7, -58); ctx.lineTo(19, -48); ctx.closePath();
    ctx.moveTo(24, -47); ctx.lineTo(31, -60); ctx.lineTo(35, -44); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ff8a9e';
    ctx.beginPath(); ctx.moveTo(11, -45); ctx.lineTo(10, -54); ctx.lineTo(17, -48); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(27, -48); ctx.lineTo(31, -56); ctx.lineTo(33, -46); ctx.closePath(); ctx.fill();
    /* face */
    ctx.fillStyle = '#ffe45e';
    ctx.beginPath(); ctx.ellipse(17, -33, 3, 4.2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(27, -33, 3, 4.2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#141b3d';
    ctx.fillRect(16.4, -36, 1.4, 6); ctx.fillRect(26.4, -36, 1.4, 6);
    ctx.fillStyle = '#ff8a9e';
    ctx.beginPath(); ctx.moveTo(20, -27); ctx.lineTo(25, -27); ctx.lineTo(22.5, -24); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(28, -26); ctx.lineTo(40, -28);
    ctx.moveTo(28, -23); ctx.lineTo(40, -21);
    ctx.stroke();
    /* scarf */
    ctx.strokeStyle = '#ff6b5e'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(8, -22); ctx.quadraticCurveTo(18, -16, 28, -21); ctx.stroke();
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(10, -20);
    ctx.quadraticCurveTo(-6, -14 + Math.sin(S.t * 7) * 3, -16 - Math.abs(c.vx) * 0.03, -8 + Math.sin(S.t * 7 + 1) * 4);
    ctx.stroke();
    ctx.restore();
    if (S.shield) {
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 2.4; ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(c.x, c.y - 26, 40, S.t * 1.5, S.t * 1.5 + Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  function draw() {
    resize();
    var vw = view.vw, vh = view.vh;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    var light = document.documentElement.getAttribute('data-theme') === 'light';
    var sky = ctx.createLinearGradient(0, 0, 0, vh);
    if (light) { sky.addColorStop(0, '#ffd9a0'); sky.addColorStop(0.55, '#ffb8a5'); sky.addColorStop(1, '#c9a7e8'); }
    else { sky.addColorStop(0, '#0d1233'); sky.addColorStop(0.6, '#1a2150'); sky.addColorStop(1, '#33255e'); }
    ctx.fillStyle = sky; ctx.fillRect(0, 0, vw, vh);
    if (!light) {
      ctx.fillStyle = '#ffffff';
      for (var i = 0; i < 130; i++) {
        var sx = hash(i * 3) * vw, sy = (hash(i * 7) * vh + S.scrollOff * 0.06) % vh;
        ctx.globalAlpha = reduced ? 0.8 : 0.45 + 0.55 * Math.abs(Math.sin(S.t * 1.4 + i));
        ctx.fillRect(sx, sy, 2.2, 2.2);
      }
      ctx.globalAlpha = 1;
    }
    /* moon / sun, clear of the top-right buttons */
    var moonX = vw - Math.max(96, vw * 0.1), moonY = Math.max(158, vh * 0.22);
    var moonR = Math.max(30, Math.min(52, vw * 0.045));
    var glow = ctx.createRadialGradient(moonX, moonY, moonR * 0.4, moonX, moonY, moonR * 2.6);
    glow.addColorStop(0, light ? 'rgba(255,243,176,.55)' : 'rgba(255,233,168,.4)');
    glow.addColorStop(1, 'rgba(255,233,168,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(moonX - moonR * 2.6, moonY - moonR * 2.6, moonR * 5.2, moonR * 5.2);
    ctx.fillStyle = light ? '#fff3b0' : '#ffe9a8';
    ctx.beginPath(); ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2); ctx.fill();
    if (!light) {
      ctx.fillStyle = 'rgba(214,178,110,.5)';
      [[-0.35, -0.3, 0.2], [0.3, 0.26, 0.15], [0, 0.52, 0.11]].forEach(function (cr) {
        ctx.beginPath(); ctx.arc(moonX + cr[0] * moonR, moonY + cr[1] * moonR, cr[2] * moonR, 0, Math.PI * 2); ctx.fill();
      });
    }
    var sceneBottom = view.offY + view.viewH * view.scale;
    drawSkyline(S.scrollOff * 0.12, sceneBottom, light ? 'rgba(122,90,150,.55)' : 'rgba(24,30,72,.8)', 'rgba(255,233,168,.35)', 500, 130, 300);
    drawSkyline(S.scrollOff * 0.3, vh, light ? 'rgba(93,74,120,.75)' : 'rgba(16,20,52,.95)', 'rgba(255,233,168,.55)', 900, 80, 210);
    /* street-level city below the scene band (tall screens) */
    if (sceneBottom < vh - 6) {
      var cg = ctx.createLinearGradient(0, sceneBottom, 0, vh);
      cg.addColorStop(0, light ? '#6d5484' : '#1d2447');
      cg.addColorStop(1, light ? '#4a3866' : '#0d1233');
      ctx.fillStyle = cg; ctx.fillRect(0, sceneBottom, vw, vh - sceneBottom);
      ctx.fillStyle = '#ff6b5e'; ctx.fillRect(0, sceneBottom, vw, 4);
      ctx.fillStyle = 'rgba(255,233,168,.8)';
      for (var wy = sceneBottom + 18; wy < vh - 14; wy += 34) {
        for (var wx = 18; wx < vw - 20; wx += 46) {
          if (hash(wx * 0.37 + wy * 1.13) > 0.45) ctx.fillRect(wx, wy, 15, 19);
        }
      }
    }
    /* logical scene: roofs, cat, particles */
    ctx.translate(view.offX, view.offY);
    ctx.scale(view.scale, view.scale);
    ctx.translate(0, -view.top);
    S.roofs.forEach(function (r) { drawRoof(r, light); });
    S.particles.forEach(function (p) {
      ctx.globalAlpha = 1 - p.t / p.life;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;
    drawCat(S.cat);
    ctx.font = '800 19px system-ui, sans-serif'; ctx.textAlign = 'center';
    S.floaters.forEach(function (f) {
      ctx.globalAlpha = 1 - f.t / 1.05;
      ctx.fillStyle = '#ffe45e';
      ctx.strokeStyle = 'rgba(10,8,32,.8)'; ctx.lineWidth = 4;
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillText(f.text, f.x, f.y);
    });
    ctx.globalAlpha = 1;
  }

  /* ---------- main loop ---------- */
  var last = null, acc = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!S) return;
    if (last == null) last = ts;
    var dt = Math.min(0.1, (ts - last) / 1000);
    last = ts;
    if (S.playing && !S.paused) {
      acc += dt;
      var h = 1 / 120, guard = 0;
      while (acc >= h && guard++ < 24) { step(h); acc -= h; if (!S.playing) break; }
    }
    draw();
  }
  requestAnimationFrame(frame);

  /* idle scene behind the start screen is not shown; draw one frame for safety */
  S = { mode: mode, playing: false, paused: false, over: false, t: 0, score: 0, fish: 0, roofsClimbed: 0, height: 0, shield: false, scroll: 0, scrollOff: 0, roofs: [], nextId: 0, particles: [], floaters: [], bannerT: 0, mile: 0, squash: 0, shake: 0, cat: { x: W / 2, y: 520, vx: 0, vy: 0, face: 1, ground: null, coyote: 0, buffer: 0, runT: 0 } };
  rng = mulberry(7);
  var yy = 520, cc = W / 2;
  resize();
  while (yy > view.top - 180) { var rf = newRoof(S.nextId++, yy, cc); cc = rf.x + rf.w / 2; S.roofs.push(rf); yy -= ROW; }
  S.cat.ground = S.roofs[0];

  syncModeButtons(); syncRecord(); syncSound();

  /* hooks for screenshots and headless tests */
  window.RooftopCat = {
    arrange: function (modeName) {
      start(modeName || 'classic', 20261214);
      S.score = Math.round(340 * MODES[S.mode].mult);
      S.fish = 4; S.roofsClimbed = 34; S.height = 102; S.mile = 1;
      S.shield = true;
      /* pose: cat mid-leap toward a fish roof, awning and crumble in view */
      var base = S.roofs[2];
      S.cat.x = base.x + base.w / 2 + 90;
      S.cat.y = base.y - 70;
      S.cat.vx = 260; S.cat.vy = -420; S.cat.face = 1; S.cat.ground = null;
      if (S.roofs[3]) S.roofs[3].treat = 'fish';
      if (S.roofs[4]) { S.roofs[4].type = 'awning'; S.roofs[4].treat = 'none'; }
      if (S.roofs[5]) { S.roofs[5].type = 'crumble'; S.roofs[5].treat = 'gold'; }
      if (S.roofs[1]) S.roofs[1].treat = 'milk';
      banner('102 m!');
      syncHud();
      draw();
    },
    state: function () {
      return {
        playing: S.playing, paused: S.paused, over: S.over, mode: S.mode,
        score: S.score, height: S.height, fish: S.fish, shield: S.shield,
        roofsClimbed: S.roofsClimbed, best: best(S.mode),
        cat: { x: Math.round(S.cat.x), y: Math.round(S.cat.y), vx: Math.round(S.cat.vx), vy: Math.round(S.cat.vy), grounded: !!S.cat.ground },
        roofs: S.roofs.map(function (r) { return { id: r.id, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), type: r.type, treat: r.treat, broken: r.broken }; })
      };
    },
    start: start
  };
})();
