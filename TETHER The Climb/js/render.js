(function () {
  const C = TETHER.config;

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext('2d');
      this.camY = C.VIEW_HEIGHT * 0.42; this.zoom = 1; this.floaters = [];
      this.w = canvas.width; this.h = canvas.height;
      this.baseScale = this.h / C.VIEW_HEIGHT;
      this.applyZoom();
    }
    applyZoom() {
      this.scale = this.baseScale * this.zoom;
      this.ox = (this.w - C.WORLD_WIDTH * this.scale) / 2;
    }
    updateCamera(world, dt) {
      const ms = dt * 1000;
      const sep = Math.hypot(world.red.pos.x - world.blue.pos.x, world.red.pos.y - world.blue.pos.y);
      const desiredZoom = Math.max(0.66, Math.min(1, 300 / (sep + 160)));
      this.zoom += (desiredZoom - this.zoom) * (1 - Math.exp(-ms / 210));
      this.applyZoom();
      const half = this.h / 2 / this.scale;
      const desired = Math.max(half - 40, (world.red.pos.y + world.blue.pos.y) / 2 + 40);
      this.camY += (desired - this.camY) * (1 - Math.exp(-ms / 140));
    }
    sx(x) { return this.ox + x * this.scale; }
    sy(y) { return this.h / 2 - (y - this.camY) * this.scale; }

    floater(text, x, y, color) { this.floaters.push({ text, x, y, color, t: 0 }); }

    draw(world, dt, now) {
      const ctx = this.ctx, s = this.scale;
      this.updateCamera(world, dt);

      const k = Math.min(1, this.camY / world.summitY);
      const g = ctx.createLinearGradient(0, 0, 0, this.h);
      g.addColorStop(0, mix('#8fc7f0', '#2b2d5c', k)); g.addColorStop(1, mix('#dcefff', '#8c6fa8', k));
      ctx.fillStyle = g; ctx.fillRect(0, 0, this.w, this.h);
      this.drawMountains(k);

      const top = this.sy(world.summitY + 600), bottom = this.sy(-200);
      ctx.fillStyle = '#6e5b4d';
      ctx.fillRect(this.sx(0), top, C.WORLD_WIDTH * s, bottom - top);
      const yMin = this.camY - C.VIEW_HEIGHT, yMax = this.camY + C.VIEW_HEIGHT;
      for (const p of world.speckles) {
        if (p.y < yMin || p.y > yMax) continue;
        ctx.fillStyle = `rgba(20,10,0,${p.a})`;
        ctx.fillRect(this.sx(p.x), this.sy(p.y), p.s * s, p.s * s * 0.6);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(this.sx(0), top, 10 * s, bottom - top);
      ctx.fillRect(this.sx(C.WORLD_WIDTH - 10), top, 10 * s, bottom - top);

      ctx.font = `${Math.max(10, 11 * s)}px system-ui, sans-serif`;
      ctx.textAlign = 'left';
      for (let m = 0; m <= C.SUMMIT_M; m++) {
        const y = m * C.PX_PER_M; if (y < yMin || y > yMax) continue;
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.fillRect(this.sx(14), this.sy(y), (m % 5 === 0 ? 22 : 10) * s, 2);
        if (m % 5 === 0) ctx.fillText(m + ' m', this.sx(40), this.sy(y) + 4);
      }

      ctx.fillStyle = '#4a3a2e'; ctx.fillRect(this.sx(-40), this.sy(0), (C.WORLD_WIDTH + 80) * s, this.h);
      ctx.fillStyle = '#5d8a3a'; ctx.fillRect(this.sx(-40), this.sy(0), (C.WORLD_WIDTH + 80) * s, 6 * s);
      for (const ly of world.ledges) {
        if (ly < yMin || ly > yMax) continue;
        const summit = ly === world.summitY;
        ctx.fillStyle = summit ? '#e9eef2' : '#8a7362';
        ctx.fillRect(this.sx(10), this.sy(ly), (C.WORLD_WIDTH - 20) * s, 12 * s);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(this.sx(10), this.sy(ly) + 12 * s, (C.WORLD_WIDTH - 20) * s, 5 * s);
        if (summit) {
          ctx.fillStyle = '#333'; ctx.fillRect(this.sx(C.WORLD_WIDTH / 2), this.sy(ly + 70), 3 * s, 70 * s);
          ctx.fillStyle = '#f2c94c';
          ctx.beginPath(); ctx.moveTo(this.sx(C.WORLD_WIDTH / 2) + 3 * s, this.sy(ly + 70));
          ctx.lineTo(this.sx(C.WORLD_WIDTH / 2 + 36), this.sy(ly + 60)); ctx.lineTo(this.sx(C.WORLD_WIDTH / 2) + 3 * s, this.sy(ly + 50)); ctx.fill();
        }
      }

      const highlight = new Map();
      for (const c of world.climbers) {
        if (c.grip.attached) continue;
        for (const r of world.rocksNear(c.hand, C.GRAB_RADIUS + 16)) {
          if (Math.hypot(r.x - c.hand.x, r.y - c.hand.y) < C.GRAB_RADIUS) highlight.set(r.id, c);
        }
      }
      for (const r of world.rocks) {
        if (r.y < yMin || r.y > yMax) continue;
        const hc = highlight.get(r.id);
        if (hc) {
          ctx.beginPath(); ctx.arc(this.sx(r.x), this.sy(r.y), (r.r + 9 + Math.sin(now * 12) * 2) * s, 0, Math.PI * 2);
          ctx.fillStyle = hc.color + '66'; ctx.fill();
        }
        ctx.beginPath();
        r.verts.forEach(([vx, vy], i) => {
          const X = this.sx(r.x + vx), Y = this.sy(r.y + vy);
          i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
        });
        ctx.closePath();
        ctx.fillStyle = '#b39a82'; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = '#4b3a2c'; ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(this.sx(r.x - r.r * 0.4), this.sy(r.y + r.r * 0.5), r.r * 0.5 * s, 2 * s);
      }

      this.drawRope(world);
      for (const c of world.climbers) this.drawClimber(c, world, now);
      for (const c of world.climbers) this.drawMeter(c, now);
      this.drawTurn(world, now);
      this.drawFloaters(dt);
    }

    drawMountains(k) {
      const ctx = this.ctx, par = this.camY * 0.08;
      ctx.fillStyle = mix('#a9c4dc', '#4a4470', k);
      ctx.beginPath(); ctx.moveTo(0, this.h);
      for (let x = 0; x <= this.w; x += 40) {
        ctx.lineTo(x, this.h * 0.55 + par + Math.sin(x * 0.011) * 50 + Math.sin(x * 0.027) * 25);
      }
      ctx.lineTo(this.w, this.h); ctx.fill();
    }

    drawRope(world) {
      const ctx = this.ctx, s = this.scale, pts = world.rope;
      const tense = world.ropeTension;
      for (const [w, col] of [[6, '#3b2a1a'], [3.5, mix('#d9b77a', '#ffdf8a', tense)]]) {
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(this.sx(p.x), this.sy(p.y)) : ctx.moveTo(this.sx(p.x), this.sy(p.y))));
        ctx.lineWidth = w * s; ctx.lineCap = 'round'; ctx.strokeStyle = col; ctx.stroke();
      }
    }

    drawClimber(c, world, now) {
      const ctx = this.ctx, s = this.scale, p = c.pos;
      const X = (x) => this.sx(x), Y = (y) => this.sy(y);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';

      const vx = (c.pos.x - c.prev.x), vy = (c.pos.y - c.prev.y);
      const swing = c.grounded ? 0 : Math.max(-10, Math.min(10, -vx * 1.5));
      const lift = c.grounded ? 0 : Math.max(-6, Math.min(6, vy * 1.2));
      ctx.strokeStyle = c.dark; ctx.lineWidth = 7 * s;
      for (const dir of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(X(p.x + dir * 6), Y(p.y - 10));
        ctx.lineTo(X(p.x + dir * 9 + swing), Y(p.y - 24 + lift));
        ctx.lineTo(X(p.x + dir * 7 + swing * 1.4), Y(p.y - C.FOOT_OFFSET + 2 + lift));
        ctx.stroke();
      }

      const w = c.wrist(), rope1 = world.rope[c === world.red ? 1 : world.rope.length - 2];
      const ix = p.x - c.side * C.SHOULDER_X, iy = p.y + C.SHOULDER_Y;
      let ddx = rope1.x - w.x, ddy = rope1.y - w.y, dl = Math.hypot(ddx, ddy) || 1;
      const wx = w.x + (ddx / dl) * 6, wy = w.y + (ddy / dl) * 6 - 6;
      ctx.strokeStyle = c.color; ctx.lineWidth = 6 * s;
      ctx.beginPath(); ctx.moveTo(X(ix), Y(iy)); ctx.lineTo(X(wx), Y(wy)); ctx.stroke();
      ctx.fillStyle = '#f7f1e3'; ctx.strokeStyle = '#333'; ctx.lineWidth = 1.5 * s;
      ctx.beginPath(); ctx.arc(X(wx), Y(wy), 4.5 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      ctx.fillStyle = c.color; ctx.strokeStyle = c.dark; ctx.lineWidth = 2.5 * s;
      ctx.beginPath(); ctx.ellipse(X(p.x), Y(p.y), C.BODY_RADIUS * s, (C.BODY_RADIUS + 3) * s, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#f0c7a0';
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y + 27), 10 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = c.dark;
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y + 28), 10.5 * s, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#ffd34d'; ctx.fillRect(X(p.x - 2), Y(p.y + 37), 4 * s, 3 * s);

      const sh = c.shoulder(), hand = c.hand;
      let dx = hand.x - sh.x, dy = hand.y - sh.y, d = Math.hypot(dx, dy) || 0.001;
      const a = Math.max(d / 2 + 2, C.ARM_SEGMENT_PX * 0.62);
      const dd = Math.min(d, a * 2 - 0.5);
      const mx = sh.x + (dx / d) * dd / 2, my = sh.y + (dy / d) * dd / 2;
      const bend = Math.sqrt(Math.max(0, a * a - (dd / 2) ** 2));
      const nx = -dy / d, ny = dx / d;
      const sign = (nx * c.side) > 0 ? 1 : -1;
      const ex = mx + nx * bend * sign, ey = my + ny * bend * sign;
      const hx = sh.x + (dx / d) * dd, hy = sh.y + (dy / d) * dd;
      ctx.strokeStyle = c.dark; ctx.lineWidth = 8 * s;
      ctx.beginPath(); ctx.moveTo(X(sh.x), Y(sh.y)); ctx.lineTo(X(ex), Y(ey)); ctx.lineTo(X(hx), Y(hy)); ctx.stroke();
      ctx.strokeStyle = c.color; ctx.lineWidth = 5.5 * s; ctx.stroke();
      const gripping = !!c.grip.attached, trying = c.ready && !gripping;
      ctx.fillStyle = gripping ? '#fff' : '#f0c7a0';
      ctx.strokeStyle = gripping ? c.dark : 'rgba(0,0,0,0.5)'; ctx.lineWidth = (gripping ? 3 : 1.5) * s;
      ctx.beginPath(); ctx.arc(X(hx), Y(hy), (gripping ? 6.5 : 5.5) * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (trying) {
        ctx.strokeStyle = c.color; ctx.lineWidth = 1.5 * s;
        ctx.beginPath(); ctx.arc(X(hx), Y(hy), (9 + Math.sin(now * 20) * 1.5) * s, 0, Math.PI * 2); ctx.stroke();
      }
    }

    drawMeter(c, now) {
      const ctx = this.ctx, s = this.scale, g = c.grip;
      const x = this.sx(c.pos.x) - 24 * s, y = this.sy(c.pos.y + 50);
      const w = 48 * s, h = 7 * s;
      let fill = 0, color = null;
      if (g.phase === 'cooldown') { fill = 1 - g.cooldown / C.MISS_COOLDOWN_S; color = '#7d7068'; }
      else if (g.attached) {
        fill = g.strength;
        color = g.phase === 'critical' ? (Math.sin(now * 18) > 0 ? '#ff3b30' : '#7a1410') : g.strength > 0.6 ? '#5ad15a' : '#f2c230';
      }
      if (!color) return;
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
      ctx.fillStyle = color; ctx.fillRect(x, y, w * Math.max(0, Math.min(1, fill)), h);
    }

    drawTurn(world, now) {
      const c = world.turn; if (!c || world.state !== 'play') return;
      const ctx = this.ctx, s = this.scale;
      const X = this.sx(c.pos.x), Y = this.sy(c.pos.y + 72) - Math.abs(Math.sin(now * 4)) * 6 * s;
      ctx.fillStyle = c.color; ctx.strokeStyle = '#1d1714'; ctx.lineWidth = 2 * s;
      ctx.beginPath(); ctx.moveTo(X - 9 * s, Y - 10 * s); ctx.lineTo(X + 9 * s, Y - 10 * s); ctx.lineTo(X, Y); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }

    drawFloaters(dt) {
      const ctx = this.ctx, s = this.scale;
      ctx.textAlign = 'center';
      this.floaters = this.floaters.filter((f) => (f.t += dt) < 1.6);
      for (const f of this.floaters) {
        ctx.globalAlpha = Math.max(0, 1 - f.t / 1.6);
        ctx.font = `bold ${16 * s}px system-ui, sans-serif`;
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        const X = this.sx(f.x), Y = this.sy(f.y + 70 + f.t * 40);
        ctx.strokeText(f.text, X, Y); ctx.fillStyle = f.color; ctx.fillText(f.text, X, Y);
      }
      ctx.globalAlpha = 1;
    }
  }

  function mix(a, b, t) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const c = [16, 8, 0].map((sh) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  TETHER.Renderer = Renderer;
})();
