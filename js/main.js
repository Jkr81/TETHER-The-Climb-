(function () {
  const C = TETHER.config;
  const $ = (s) => document.querySelector(s);

  const input = new TETHER.InputManager({
    status: $('#serialStatus'), connect: $('#connect'),
    cards: ['left', 'right'].map((side) => ({
      raw: $(`#${side}Raw`),
      card: $(`#${side}Sensor`), button: $(`#${side}Button`)
    }))
  });
  const world = new TETHER.World();
  const renderer = new TETHER.Renderer($('#game'));
  TETHER.debug = { world, input, renderer };

  let actx = null, muted = false;
  function beep(freq, dur, type = 'square', vol = 0.06, slide = 0) {
    if (muted) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
      o.type = type; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
    } catch (e) {}
  }

  world.on((type, data) => {
    const c = data && data.name ? data : null;
    switch (type) {
      case 'grab': beep(260, 0.07, 'triangle', 0.09); break;
      case 'release': beep(180, 0.05, 'triangle', 0.04); break;
      case 'lost':
        beep(520, 0.35, 'sawtooth', 0.06, -380);
        renderer.floater(`${c.name} let go`, c.pos.x, c.pos.y, '#ff6b5e'); break;
      case 'slip':
        beep(480, 0.3, 'sawtooth', 0.06, -320);
        renderer.floater(`${c.name} slipped`, c.pos.x, c.pos.y, '#ff9f5e'); break;
      case 'mantle':
        if (c.mantle && c.mantle.summit) renderer.floater(`${c.name} made it`, c.pos.x, c.pos.y, '#a7ffce');
        beep(784, 0.15, 'triangle', 0.08); break;
      case 'miss': beep(140, 0.12, 'square', 0.05); break;
      case 'turn': beep(c === world.red ? 520 : 620, 0.08, 'triangle', 0.06); break;
      case 'fallStart': beep(300, 0.6, 'sine', 0.05, -220); break;
      case 'landed': {
        const x = (world.red.pos.x + world.blue.pos.x) / 2, y = (world.red.pos.y + world.blue.pos.y) / 2;
        renderer.floater(`-${data.drop.toFixed(1)} m`, x, y, '#ffe27a');
        beep(90, 0.25, 'square', 0.08); break;
      }
      case 'summit':
        [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.18, 'triangle', 0.08), i * 140));
        runTime += world.time; runFalls += world.falls;
        if (world.level < C.LEVELS.length - 1) { showSummit(false); flow = 'next'; break; }
        {
          const prevBest = Number(localStorage.getItem('tetherBestTime')) || 0;
          const record = !prevBest || runTime < prevBest;
          if (record) localStorage.setItem('tetherBestTime', String(runTime));
          showSummit(record);
        }
        break;
    }
  });

  let beepTimer = 0;
  function warnings(dt) {
    beepTimer -= dt;
    const crit = world.climbers.filter((c) => c.grip.phase === 'critical');
    if (crit.length && beepTimer <= 0) { beep(crit[0] === world.red ? 880 : 990, 0.07, 'square', 0.05); beepTimer = 0.3; }
  }

  let paused = false, showDebug = false;
  let runTime = 0, runFalls = 0;
  function reset(level = 0) { world.reset(level); input.reset(); renderer.floaters = []; $('#overlay').hidden = true; }

  let flow = 'title', holdT = 0, idleT = 0, needRelease = false, lastReach = null;
  const overlay = $('#overlay');
  function holdBar(need) {
    return `<div class="hold"><div style="width:${Math.min(100, holdT / need * 100)}%"></div></div>`;
  }
  function btnChips(f) {
    return `<div class="chips"><span class="chip red ${f.p1.button ? 'on' : ''}">RED</span>` +
      `<span class="chip blue ${f.p2.button ? 'on' : ''}">BLUE</span></div>`;
  }
  function showTitle(f) {
    overlay.hidden = false;
    const best = Number(localStorage.getItem('tetherBestTime')) || 0;
    overlay.innerHTML = `<h2>TETHER</h2>${btnChips(f)}${holdBar(C.START_HOLD_S)}` +
      (best ? `<p class="small">best ${fmt(best)}</p>` : '');
  }
  function showSummit(record) {
    flow = 'won'; holdT = 0; needRelease = true;
    overlay.hidden = false;
    overlay.dataset.record = record ? '1' : '';
  }
  function renderNext(f) {
    overlay.innerHTML = `<h2>${world.level + 2}</h2><p class="big">${fmt(runTime)}</p>` +
      btnChips(f) + (needRelease ? '' : holdBar(C.RESTART_HOLD_S));
  }
  function renderSummit(f) {
    const record = overlay.dataset.record === '1';
    overlay.innerHTML = `<h2>SUMMIT</h2><p class="big">${fmt(runTime)}</p>` +
      `<p class="small">${record ? 'new best' : 'best ' + fmt(Number(localStorage.getItem('tetherBestTime')))} &middot; falls ${runFalls}</p>` +
      btnChips(f) + holdBar(C.RESTART_HOLD_S);
  }
  function startLevel(level) { reset(level); flow = 'play'; holdT = 0; idleT = 0; beep(440, 0.08, 'triangle', 0.07); setTimeout(() => beep(880, 0.12, 'triangle', 0.07), 110); }
  function startClimb() { runTime = 0; runFalls = 0; reset(0); flow = 'play'; holdT = 0; idleT = 0; beep(440, 0.08, 'triangle', 0.07); setTimeout(() => beep(660, 0.12, 'triangle', 0.07), 110); }
  function toTitle() { reset(0); flow = 'title'; holdT = 0; }

  function updateFlow(dt, controls) {
    const f = controls.raw, both = f.p1.button && f.p2.button, any = f.p1.button || f.p2.button;
    if (flow === 'title') {
      holdT = both ? holdT + dt : 0;
      if (holdT >= C.START_HOLD_S) startClimb(); else showTitle(f);
    } else if (flow === 'won') {
      if (needRelease && !any) needRelease = false;
      holdT = both && !needRelease ? holdT + dt : 0;
      if (holdT >= C.RESTART_HOLD_S) startClimb(); else renderSummit(f);
    } else if (flow === 'next') {
      if (needRelease && !any) needRelease = false;
      holdT = both && !needRelease ? holdT + dt : 0;
      if (holdT >= C.RESTART_HOLD_S) startLevel(world.level + 1); else renderNext(f);
    } else if (flow === 'play') {
      const reach = controls.red.band + ',' + controls.blue.band;
      if (any || reach !== lastReach) idleT = 0; else idleT += dt;
      lastReach = reach;
      if (idleT >= C.IDLE_TO_TITLE_S) toTitle();
    }
  }
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    switch (e.code) {
      case 'KeyR': startClimb(); break;
      case 'Enter': if (flow === 'next') startLevel(world.level + 1); else if (flow !== 'play') startClimb(); break;
      case 'KeyN': startLevel((world.level + 1) % C.LEVELS.length); break;
      case 'KeyT': toTitle(); break;
      case 'KeyB': C.REACH_BANDS = !C.REACH_BANDS; break;
      case 'KeyP': case 'Escape': paused = !paused; break;
      case 'KeyG': C.FATIGUE_ENABLED = !C.FATIGUE_ENABLED; break;
      case 'KeyA': C.AIM_ASSIST = !C.AIM_ASSIST; break;
      case 'KeyM': muted = !muted; break;
      case 'Backquote': showDebug = !showDebug; $('#debug').hidden = !showDebug; break;
    }
  });
  $('#restart').onclick = () => { startClimb(); $('#restart').blur(); };

  const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const sides = [$('#leftSensor'), $('#rightSensor')];
  function hud(controls) {
    const playing = flow === 'play';
    sides[0].classList.toggle('turn', playing && world.turn === world.red);
    sides[1].classList.toggle('turn', playing && world.turn === world.blue);
    sides[1].classList.toggle('cue', playing && world.turn === world.red && world.red.ready);
    sides[0].classList.toggle('cue', playing && world.turn === world.blue && world.blue.ready);
    const m = (px) => (px / C.PX_PER_M).toFixed(1);
    $('#height').textContent = `${m(world.teamHeight)} / ${C.SUMMIT_M} m`;
    $('#best').textContent = fmt(runTime + (flow === 'play' ? world.time : 0));
    $('#level').textContent = `${world.level + 1}/${C.LEVELS.length}`;
    if (!showDebug) return;
    const row = (c, ctl) => {
      const g = c.grip;
      return `${c.name.padEnd(4)} reach ${ctl.reachCm.toFixed(1).padStart(4)} cm -> arm ${c.armLen.toFixed(0).padStart(3)} px | ` +
        `band ${['LOW ','MID ','HIGH'][ctl.band]} | grip btn ${ctl.gripHeld ? 'HELD' : 'up  '} ${g.phase.padEnd(8)} str ${(g.strength * 100).toFixed(0).padStart(3)}% ` +
        `${world.turn === c ? 'TURN' : '    '}${g.cooldown > 0 ? ' cd ' + g.cooldown.toFixed(1) : ''}` +
        `${c.loaded ? ' CARRYING' : ''}${c.grounded ? ' standing' : ''}`;
    };
    $('#debug').textContent =
      `input: ${input.mode} · flow ${flow}${flow === 'play' ? ' · idle ' + idleT.toFixed(0) + 's' : ''}\n${row(world.red, controls.red)}\n${row(world.blue, controls.blue)}\n` +
      `rope ${world.ropeTaut ? 'TAUT' : 'slack'} tension ${(world.ropeTension * 100).toFixed(0)}%`;
  }

  let prev = 0;
  function frame(now) {
    if (!prev) prev = now;
    const realDt = Math.min(0.5, Math.max(0, (now - prev) / 1000));
    const dt = Math.min(1 / 30, realDt);
    prev = now;
    const controls = input.update(dt);
    updateFlow(realDt, controls);
    if (!paused && flow === 'play') { world.step(dt, controls); warnings(dt); }
    renderer.draw(world, paused ? 0 : dt, now / 1000);
    hud(controls);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
