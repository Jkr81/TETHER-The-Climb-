(function () {
  const C = TETHER.config;

  class KeyboardSource {
    constructor() {
      this.down = new Set();
      this.dist = { p1: C.KEY_HAND_START_CM, p2: C.KEY_HAND_START_CM };
      this.keys = {
        p1Up: ['KeyW'], p1Down: ['KeyS'], p1Button: ['KeyF'],
        p2Up: ['ArrowUp', 'KeyI'], p2Down: ['ArrowDown', 'KeyK'], p2Button: ['KeyJ']
      };
      const gameKeys = new Set(Object.values(this.keys).flat());
      window.addEventListener('keydown', (e) => {
        if (gameKeys.has(e.code)) e.preventDefault();
        this.down.add(e.code);
      });
      window.addEventListener('keyup', (e) => this.down.delete(e.code));
      window.addEventListener('blur', () => this.down.clear());
    }
    any(name) { return this.keys[name].some((k) => this.down.has(k)); }
    reset() { this.dist.p1 = this.dist.p2 = C.KEY_HAND_START_CM; }
    poll(dt) {
      for (const p of ['p1', 'p2']) {
        const dir = (this.any(p + 'Down') ? 1 : 0) - (this.any(p + 'Up') ? 1 : 0);
        this.dist[p] = Math.min(C.SENSOR_MAX_CM, Math.max(C.SENSOR_MIN_CM,
          this.dist[p] + dir * C.KEY_HAND_SPEED_CM_S * dt));
      }
      return {
        p1: { distanceCm: this.dist.p1, button: this.any('p1Button') },
        p2: { distanceCm: this.dist.p2, button: this.any('p2Button') },
        source: 'keyboard'
      };
    }
  }

  class SerialSource {
    constructor(ui) {
      this.ui = ui;
      this.connected = false; this.port = null; this.reader = null; this.lastPacket = 0;
      this.lastReadings = [null, null]; this.smoothed = [null, null]; this.lastValid = [0, 0];
      this.hist = [[], []];
      this.buttons = [false, false]; this.hasButtons = false;
    }
    static supported() { return 'serial' in navigator; }

    processReading(index, mm) {
      if (!Number.isFinite(mm) || mm < 20 || mm > 4500) return;
      const h = this.hist[index];
      h.push(mm); if (h.length > C.SENSOR_MEDIAN) h.shift();
      const sorted = [...h].sort((a, b) => a - b);
      const cm = sorted[sorted.length >> 1] / 10, old = this.smoothed[index];
      this.lastReadings[index] = cm;
      this.lastValid[index] = performance.now();
      this.smoothed[index] = old === null ? cm : old + (cm - old) * C.SERIAL_SMOOTHING;
    }
    stale(index) { return performance.now() - this.lastValid[index] > C.SENSOR_DROPOUT_MS; }
    get live() { return this.connected && Date.now() - this.lastPacket < C.SENSOR_TIMEOUT_MS; }

    parseLine(line) {
      const parts = line.trim().split(',');
      if (parts.length !== 2 && parts.length !== 4) return;
      const right = Number(parts[0]), left = Number(parts[1]);
      if (!Number.isFinite(left) || !Number.isFinite(right)) return;
      this.lastPacket = Date.now();
      this.processReading(0, left);
      this.processReading(1, right);
      if (parts.length === 4) {
        this.hasButtons = true;
        this.buttons[0] = parts[2].trim() === '1';
        this.buttons[1] = parts[3].trim() === '1';
      }
    }

    async connect() {
      const st = this.ui.status;
      if (!SerialSource.supported()) { st.textContent = 'needs Chrome'; return; }
      if (this.connected) return;
      try {
        this.port = await navigator.serial.requestPort();
        await this.port.open({ baudRate: 115200 });
        this.connected = true; this.lastPacket = Date.now(); this.hasButtons = false;
        this.smoothed.fill(null); this.lastReadings.fill(null); this.lastValid.fill(0); this.buttons.fill(false);
        this.hist = [[], []];
        st.textContent = 'connected';
        this.ui.connect.disabled = true;
        const decoder = new TextDecoder();
        this.reader = this.port.readable.getReader();
        let buffer = '';
        while (this.connected) {
          const { value, done } = await this.reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/); buffer = lines.pop();
          for (const line of lines) this.parseLine(line);
        }
      } catch (err) {
        st.textContent = 'error';
      } finally {
        this.connected = false; this.smoothed.fill(null); this.buttons.fill(false);
        if (this.reader) { try { this.reader.releaseLock(); } catch (e) {} this.reader = null; }
        if (this.port) { try { await this.port.close(); } catch (e) {} this.port = null; }
        this.ui.connect.disabled = false;
        if (st.textContent !== 'error') st.textContent = 'offline';
      }
    }

    distance(index) { return this.stale(index) ? null : this.smoothed[index]; }
  }

  class InputManager {
    constructor(ui) {
      this.ui = ui;
      this.keyboard = new KeyboardSource();
      this.serial = new SerialSource(ui);
      this.smoothed = { p1: null, p2: null };
      this.lastGood = { p1: C.KEY_HAND_START_CM, p2: C.KEY_HAND_START_CM };
      this.band = { p1: 0, p2: 0 };
      this.frame = null; this.mode = 'keyboard';
      if (ui.connect) ui.connect.onclick = () => this.serial.connect();
    }
    reset() { this.keyboard.reset(); this.smoothed = { p1: null, p2: null }; this.band = { p1: 0, p2: 0 }; }

    bandFor(p, d) {
      const [e1, e2] = C.BAND_EDGES_CM, h = C.BAND_HYSTERESIS_CM;
      let b = this.band[p];
      const raw = d < e1 ? 0 : d < e2 ? 1 : 2;
      if (raw > b) { if (d >= (b === 0 ? e1 : e2) + h || raw - b > 1) b = raw; }
      else if (raw < b) { if (d <= (b === 2 ? e2 : e1) - h || b - raw > 1) b = raw; }
      this.band[p] = b;
      return b;
    }

    cleanDistance(p, d) {
      if (d == null || !Number.isFinite(d)) d = this.lastGood[p];
      else if (d > C.SENSOR_VALID_MAX_CM) d = C.SENSOR_MAX_CM;
      d = Math.min(C.SENSOR_MAX_CM, Math.max(C.SENSOR_MIN_CM, d));
      this.lastGood[p] = d;
      const s = this.smoothed[p];
      this.smoothed[p] = s == null ? d : s + (d - s) * C.SENSOR_SMOOTHING;
      return this.smoothed[p];
    }

    mapControls(frame) {
      const d1 = this.cleanDistance('p1', frame.p1.distanceCm);
      const d2 = this.cleanDistance('p2', frame.p2.distanceCm);
      const b1 = 2 - this.bandFor('p1', d1), b2 = 2 - this.bandFor('p2', d2);
      const to01 = (d, b) => C.REACH_BANDS ? b / 2 : (C.SENSOR_MAX_CM - d) / (C.SENSOR_MAX_CM - C.SENSOR_MIN_CM);
      return {
        red:  { reachCm: d1, band: b1, reach01: to01(d1, b1), gripHeld: frame.p2.button },
        blue: { reachCm: d2, band: b2, reach01: to01(d2, b2), gripHeld: frame.p1.button },
        raw: frame
      };
    }

    update(dt) {
      const kb = this.keyboard.poll(dt);
      const s = this.serial;
      if (s.live) {
        const btns = s.hasButtons;
        this.frame = {
          p1: { distanceCm: s.distance(0), button: btns ? s.buttons[0] : kb.p1.button },
          p2: { distanceCm: s.distance(1), button: btns ? s.buttons[1] : kb.p2.button },
          source: btns ? 'serial' : 'serial + keyboard buttons'
        };
      } else {
        this.frame = kb;
      }
      this.mode = this.frame.source;
      const controls = this.mapControls(this.frame);
      this.updateCards(controls);
      return controls;
    }

    updateCards(controls) {
      const cards = this.ui.cards; if (!cards) return;
      const s = this.serial, f = this.frame;
      [['p1', controls.red], ['p2', controls.blue]].forEach(([p, ctl], i) => {
        const ui = cards[i];
        const raw = s.connected ? s.lastReadings[i] : f[p].distanceCm;
        const lost = s.connected && s.stale(i);
        ui.raw.textContent = raw == null || lost ? '--' : Math.round(raw);
        ui.card.dataset.band = ctl.band;
        ui.card.classList.toggle('lost', lost);
        ui.button.classList.toggle('on', f[p].button);
      });
    }
  }

  TETHER.KeyboardSource = KeyboardSource;
  TETHER.SerialSource = SerialSource;
  TETHER.InputManager = InputManager;
})();
