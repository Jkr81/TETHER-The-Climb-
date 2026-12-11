(function () {
  const C = TETHER.config;
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class Grip {
    constructor() { this.reset(); }
    reset() { this.attached = null; this.last = null; this.strength = 1; this.cooldown = 0; this.phase = 'idle'; }
    latch(rock) { this.attached = rock; this.strength = 1; this.phase = 'hold'; }
    release() { if (this.attached) this.last = this.attached; this.attached = null; this.strength = 1; this.phase = 'idle'; }
    miss() { this.cooldown = C.MISS_COOLDOWN_S; this.phase = 'cooldown'; }
    update(dt, waiting, loaded) {
      if (this.cooldown > 0) {
        this.cooldown = Math.max(0, this.cooldown - dt);
        if (!this.cooldown && this.phase === 'cooldown') this.phase = 'idle';
      }
      if (!this.attached || !waiting || !C.FATIGUE_ENABLED) return null;
      this.strength -= dt / C.HOLD_TIME_S * (loaded ? C.HOLD_LOAD_MULT : 1);
      if (this.strength <= 0) { this.attached = null; this.strength = 0; this.miss(); return 'lost'; }
      this.phase = this.strength < C.GRIP_CRITICAL ? 'critical' : 'hold';
      return null;
    }
  }

  class Climber {
    constructor(name, color, dark, side, x) {
      this.name = name; this.color = color; this.dark = dark; this.side = side;
      this.pos = { x, y: C.FOOT_OFFSET }; this.prev = { ...this.pos };
      this.armLen = this.armFrom = C.ARM_MIN_PX; this.aim = C.DEFAULT_AIM_DEG * DEG;
      this.grip = new Grip(); this.grounded = true; this.hand = { x, y: 0 };
      this.loaded = false; this.targetRock = null;
    }
    shoulder() { return { x: this.pos.x + this.side * C.SHOULDER_X, y: this.pos.y + C.SHOULDER_Y }; }
    wrist() { return { x: this.pos.x - this.side * C.WRIST_X, y: this.pos.y + C.WRIST_Y }; }
    freeHand() {
      const s = this.shoulder();
      return { x: s.x + this.side * Math.sin(this.aim) * this.armLen, y: s.y + Math.cos(this.aim) * this.armLen };
    }
    get supported() { return !!this.grip.attached || this.grounded; }
    get vy() { return this.pos.y - this.prev.y; }
  }

  class World {
    constructor() { this.listeners = []; this.reset(); }
    on(fn) { this.listeners.push(fn); }
    emit(type, data) { this.listeners.forEach((fn) => fn(type, data)); }

    reset(level = this.level || 0) {
      this.level = level;
      Object.assign(C, C.LEVELS[level]);
      const W = C.WORLD_WIDTH;
      this.rng = mulberry32(C.SEED);
      this.summitY = C.SUMMIT_M * C.PX_PER_M;
      this.generate();
      this.red = new Climber('Red', '#e8473f', '#8f1f1a', -1, W / 2 - 40);
      this.blue = new Climber('Blue', '#3f8ee8', '#1a4a8f', 1, W / 2 + 40);
      this.climbers = [this.red, this.blue];
      const a = this.red.wrist(), b = this.blue.wrist();
      this.rope = [];
      for (let i = 0; i < C.ROPE_SEGMENTS; i++) {
        const t = i / (C.ROPE_SEGMENTS - 1);
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        this.rope.push({ x: p.x, y: p.y, px: p.x, py: p.y });
      }
      this.ropeTension = 0; this.ropeTaut = false;
      for (const c of this.climbers) { c.mantle = null; c.onTop = false; c.pressed = false; }
      this.turn = this.red; this.hauling = false; this.haulT = 0;
      this.time = 0; this.best = 0; this.falls = 0;
      this.fall = null; this.state = 'play';
    }

    generate() {
      const W = C.WORLD_WIDTH, r = this.rng, cx = W / 2;
      const rand = (a, b) => a + (b - a) * r();
      this.ledges = [];
      if (C.LEDGE_EVERY_M > 0) {
        for (let m = C.LEDGE_EVERY_M; m < C.SUMMIT_M - 1; m += C.LEDGE_EVERY_M) this.ledges.push(m * C.PX_PER_M);
      }
      this.ledges.push(this.summitY);
      this.rocks = [];
      let y = 92;
      while (y < this.summitY - 30) {
        const nearLedge = this.ledges.some((ly) => Math.abs(ly - y) < 26);
        if (!nearLedge) {
          const n = Math.round(rand(C.ROCKS_PER_ROW[0], C.ROCKS_PER_ROW[1]));
          const span = C.ROCK_BAND_HALF_WIDTH * 2;
          const offset = rand(0, span / n);
          for (let i = 0; i < n; i++) {
            const x = cx - C.ROCK_BAND_HALF_WIDTH + offset + (span / n) * i + rand(-C.ROCK_JITTER_X, C.ROCK_JITTER_X);
            const rad = rand(10, 15), verts = [];
            const k = 6 + Math.floor(r() * 3);
            for (let j = 0; j < k; j++) {
              const ang = (j / k) * Math.PI * 2;
              verts.push([Math.cos(ang) * rad * rand(0.75, 1.15), Math.sin(ang) * rad * rand(0.7, 1.05)]);
            }
            this.rocks.push({ x: clamp(x, 60, W - 60), y: y + rand(-8, 8), r: rad, verts, id: this.rocks.length });
          }
        }
        y += rand(C.ROCK_ROW_GAP[0], C.ROCK_ROW_GAP[1]);
      }
      this.speckles = [];
      for (let i = 0; i < this.summitY / 6; i++) {
        this.speckles.push({ x: r() * W, y: r() * (this.summitY + 400), s: 1 + r() * 3, a: 0.05 + r() * 0.12 });
      }
    }

    rocksNear(p, radius) {
      return this.rocks.filter((k) => Math.abs(k.y - p.y) < radius && Math.abs(k.x - p.x) < radius);
    }

    aimTarget(c) {
      const def = C.DEFAULT_AIM_DEG * DEG;
      if (!C.AIM_ASSIST) return { aim: def, rock: null };
      const s = c.shoulder(), cone = C.AIM_ASSIST_CONE_DEG * DEG;
      let best = null, bestScore = Infinity;
      for (const k of this.rocksNear(s, C.ARM_MAX_PX + C.GRAB_RADIUS)) {
        if (k.y < s.y - 10 || !this.canGrab(c, k)) continue;
        const d = dist(k, s);
        if (d < C.ARM_MIN_PX * 0.8 || d > C.ARM_MAX_PX + C.GRAB_RADIUS) continue;
        const a = Math.atan2(c.side * (k.x - s.x), k.y - s.y);
        if (Math.abs(a - def) > cone) continue;
        const want = C.REACH_BANDS && c.bandLen != null ? c.bandLen : c.armLen;
        if (C.REACH_BANDS && c.bandLen != null && Math.abs(d - want) > C.BAND_SNAP_PX) continue;
        const score = Math.abs(d - want) + Math.abs(a - def) * 20;
        if (score < bestScore) { bestScore = score; best = { aim: a, rock: k }; }
      }
      return best || { aim: def, rock: null };
    }

    canGrab(c, k) {
      const other = c === this.red ? this.blue : this.red;
      return k !== c.grip.last && k !== other.grip.attached && k.y > c.shoulder().y - 10;
    }

    lipAbove(c) {
      const sy = c.shoulder().y, feet = c.pos.y - C.FOOT_OFFSET;
      for (const ly of this.ledges) if (ly > feet + 1 && ly - sy <= C.MANTLE_REACH_PX) return ly;
      return null;
    }

    startMantle(c, ly) {
      c.grip.release();
      c.mantle = { toY: ly + C.FOOT_OFFSET + 1, summit: ly === this.summitY };
      this.emit('mantle', c);
      if (c === this.turn) this.endTurn();
    }

    endTurn() {
      const next = this.turn === this.red ? this.blue : this.red;
      this.hauling = false; this.haulT = 0;
      if (next.onTop || next.mantle) return;
      this.turn = next;
      next.grip.release();
      this.emit('turn', next);
    }

    step(dt, controls) {
      if (this.state !== 'play') return;
      this.time += dt;
      const pairs = [[this.red, controls.red, this.blue], [this.blue, controls.blue, this.red]];
      const span = C.ARM_MAX_PX - C.ARM_MIN_PX;

      for (const [c, ctl, partner] of pairs) {
        const active = c === this.turn;
        const press = ctl.gripHeld && !c.pressed;
        c.pressed = ctl.gripHeld;
        c.bandLen = C.ARM_MIN_PX + clamp(ctl.reach01, 0, 1) * span;
        c.armFrom = c.armLen;

        let target, speed = C.ARM_SPEED_PX_S;
        if (active && c.grip.attached) { target = C.ARM_MIN_PX; speed = C.HAUL_SPEED_PX_S; }
        else if (active) {
          target = c.bandLen;
          if (C.REACH_BANDS && c.targetRock) {
            const d = dist(c.shoulder(), c.targetRock);
            if (Math.abs(d - target) < C.BAND_SNAP_PX) target = clamp(d, C.ARM_MIN_PX, C.ARM_MAX_PX + C.GRAB_RADIUS * 0.5);
          }
        } else target = c.grip.attached ? c.armLen : C.ARM_MIN_PX;
        c.armLen += clamp(target - c.armLen, -speed * dt, speed * dt);

        c.loaded = !!c.grip.attached && this.ropeTaut && !partner.supported;
        if (c.grip.update(dt, !active, c.loaded) === 'lost') {
          this.emit('lost', c);
          c.aim = C.DEFAULT_AIM_DEG * DEG;
          c.armLen = clamp(c.armLen, C.ARM_MIN_PX, C.ARM_MAX_PX);
        }

        if (!c.grip.attached) {
          const t = active ? this.aimTarget(c) : { aim: C.DEFAULT_AIM_DEG * DEG, rock: null };
          c.targetRock = t.rock;
          const turn = C.AIM_TURN_DEG_S * DEG * dt;
          c.aim += clamp(t.aim - c.aim, -turn, turn);
          c.ready = false;
          if (active && !c.mantle && !c.onTop) {
            const h = c.freeHand();
            let hit = null, hd = C.GRAB_RADIUS;
            for (const k of this.rocksNear(h, C.GRAB_RADIUS + 16)) {
              const d = dist(h, k);
              if (d < hd && this.canGrab(c, k)) { hd = d; hit = k; }
            }
            if (!hit && c.targetRock && dist(h, c.targetRock) < C.GRAB_FORGIVE_PX) hit = c.targetRock;
            const lip = this.lipAbove(c);
            c.ready = !!hit || lip !== null;
            if (press && c.grip.cooldown <= 0) {
              if (lip !== null) {
                this.startMantle(c, lip);
              } else if (hit) {
                c.grip.latch(hit);
                c.armLen = c.armFrom = clamp(dist(c.shoulder(), hit), C.ARM_MIN_PX, C.ARM_MAX_PX + C.GRAB_RADIUS);
                this.hauling = true; this.haulT = 0;
                this.emit('grab', c);
              } else {
                c.grip.miss();
                this.emit('miss', c);
              }
            }
          }
        } else {
          c.targetRock = c.grip.attached; c.ready = false;
        }
      }

      if (this.hauling) {
        this.haulT += dt;
        const c = this.turn;
        if (!c.grip.attached) this.hauling = false;
        else if ((c.armLen <= C.ARM_MIN_PX + 1 && this.haulT > C.HAUL_MIN_S) || this.haulT > C.HAUL_MAX_S) this.endTurn();
      }

      const n = C.SUBSTEPS, h = dt / n;
      for (let i = 0; i < n; i++) this.physics(h, (i + 1) / n);

      for (const c of this.climbers) if (c.onTop && c.pos.y < this.summitY) c.onTop = false;
      for (const c of this.climbers) {
        if (c.mantle || c.onTop || !c.grip.attached) continue;
        const ly = this.lipAbove(c);
        if (ly !== null) this.startMantle(c, ly);
      }

      for (const c of this.climbers) c.hand = c.grip.attached ? { x: c.grip.attached.x, y: c.grip.attached.y } : c.freeHand();
      this.updateRopeVisual(dt);
      this.trackProgress(dt);
    }

    physics(h, frac) {
      const W = C.WORLD_WIDTH;
      for (const c of this.climbers) {
        if (c.mantle) {
          c.prev = { ...c.pos };
          c.pos.y = Math.min(c.mantle.toY, c.pos.y + C.MANTLE_SPEED_PX_S * h);
          c.grounded = false;
          if (c.pos.y >= c.mantle.toY) { c.onTop = c.mantle.summit; c.mantle = null; c.prev = { ...c.pos }; }
          continue;
        }
        const other = c === this.red ? this.blue : this.red;
        const damp = c.grip.attached || (other.grip.attached && this.ropeTaut) ? C.HANG_DAMPING : C.AIR_DAMPING;
        const vx = (c.pos.x - c.prev.x) * damp, vy = (c.pos.y - c.prev.y) * damp;
        c.prev = { ...c.pos };
        c.pos.x += vx; c.pos.y += vy - C.GRAVITY * h * h;
        c.grounded = false;
      }
      for (let it = 0; it < C.ITERATIONS; it++) {
        for (const c of this.climbers) {
          const a = c.grip.attached; if (!a) continue;
          const arm = c.armFrom + (c.armLen - c.armFrom) * frac;
          const s = c.shoulder(), dx = s.x - a.x, dy = s.y - a.y, L = Math.hypot(dx, dy);
          if (L > arm) { const f = (L - arm) / L; c.pos.x -= dx * f; c.pos.y -= dy * f; }
        }
        const A = this.red, B = this.blue, wa = A.wrist(), wb = B.wrist();
        const dx = wb.x - wa.x, dy = wb.y - wa.y, L = Math.hypot(dx, dy);
        if (L > C.ROPE_LENGTH_PX) {
          const w = (c) => (c.mantle ? 0.02 : c.grip.attached ? C.ROPE_WEIGHT_GRIPPING : c.grounded ? C.ROPE_WEIGHT_GROUNDED : 1);
          const wA = w(A), wB = w(B), f = ((L - C.ROPE_LENGTH_PX) / L) * C.ROPE_STIFFNESS / (wA + wB);
          A.pos.x += dx * f * wA; A.pos.y += dy * f * wA;
          B.pos.x -= dx * f * wB; B.pos.y -= dy * f * wB;
        }
        {
          const ddx = B.pos.x - A.pos.x, ddy = B.pos.y - A.pos.y, d = Math.hypot(ddx, ddy) || 0.01;
          const min = C.BODY_RADIUS * 2 + 4;
          if (d < min) {
            const f = (min - d) / d / 2;
            A.pos.x -= ddx * f; A.pos.y -= ddy * f; B.pos.x += ddx * f; B.pos.y += ddy * f;
          }
        }
        for (const c of this.climbers) {
          const feet = c.pos.y - C.FOOT_OFFSET, prevFeet = c.prev.y - C.FOOT_OFFSET;
          if (feet < 0) { c.pos.y = C.FOOT_OFFSET; c.grounded = true; }
          for (const ly of this.ledges) {
            if (prevFeet >= ly - 0.5 && feet < ly) { c.pos.y = ly + C.FOOT_OFFSET; c.grounded = true; }
          }
          if (Math.abs(feet) < 0.01 || this.ledges.some((ly) => Math.abs(feet - ly) < 0.01)) c.grounded = true;
          c.pos.x = clamp(c.pos.x, 30, W - 30);
        }
      }
      for (const c of this.climbers) {
        if (c.grounded) c.prev.x += (c.pos.x - c.prev.x) * C.GROUND_FRICTION;
      }
      const wa = this.red.wrist(), wb = this.blue.wrist();
      const L = dist(wa, wb);
      this.ropeTaut = L >= C.ROPE_LENGTH_PX * 0.97;
      this.ropeTension = clamp((L - C.ROPE_LENGTH_PX * 0.85) / (C.ROPE_LENGTH_PX * 0.15), 0, 1);
    }

    updateRopeVisual(dt) {
      const pts = this.rope, n = pts.length, a = this.red.wrist(), b = this.blue.wrist();
      const seg = Math.max(C.ROPE_LENGTH_PX, dist(a, b)) / (n - 1);
      for (const p of pts) {
        const vx = (p.x - p.px) * 0.96, vy = (p.y - p.py) * 0.96;
        p.px = p.x; p.py = p.y; p.x += vx; p.y += vy - C.GRAVITY * dt * dt;
      }
      for (let it = 0; it < 12; it++) {
        pts[0].x = a.x; pts[0].y = a.y; pts[n - 1].x = b.x; pts[n - 1].y = b.y;
        for (let i = 0; i < n - 1; i++) {
          const p = pts[i], q = pts[i + 1], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 0.001;
          const f = (d - seg) / d / 2;
          if (i > 0) { p.x += dx * f; p.y += dy * f; }
          if (i + 1 < n - 1) { q.x -= dx * f; q.y -= dy * f; }
        }
      }
    }

    get teamHeight() { return Math.max(0, Math.min(this.red.pos.y, this.blue.pos.y) - C.FOOT_OFFSET); }

    trackProgress(dt) {
      const hgt = this.teamHeight;
      this.best = Math.max(this.best, hgt);
      const bothFree = !this.red.supported && !this.blue.supported;
      const avgY = (this.red.pos.y + this.blue.pos.y) / 2;
      if (bothFree) {
        if (!this.fall) this.fall = { startY: avgY, t: 0, announced: false };
        this.fall.t += dt;
        if (this.fall.t > 0.25 && !this.fall.announced) { this.fall.announced = true; this.emit('fallStart'); }
      } else if (this.fall) {
        const drop = (this.fall.startY - avgY) / C.PX_PER_M;
        if (this.fall.announced && drop > 0.8) { this.falls++; this.emit('landed', { drop }); }
        this.fall = null;
      }
      const top = this.summitY + C.FOOT_OFFSET - 2;
      const settled = (c) => c.pos.y >= top && !c.mantle && !c.grip.attached && Math.abs(c.vy) < 2;
      if (settled(this.red) && settled(this.blue)) {
        this.state = 'won'; this.emit('summit');
      }
    }
  }

  TETHER.Grip = Grip;
  TETHER.World = World;
})();
