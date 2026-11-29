/**
 * BeePack — Intro
 *
 * The app's name on a closed bag. Tap it and the zipper pull slides slowly down
 * the screen: the fabric (and the name printed on it) bends apart into a V
 * behind the pull, light spills out along the opening, and the inside lining —
 * a glowing honeycomb — appears. When the pull reaches the bottom the two halves
 * swing away and the honeycomb dissolves cell by cell, revealing the page.
 *
 * Everything is drawn on one canvas: each half of the bag is pre-rendered once,
 * then redrawn every frame in thin horizontal strips, each shifted sideways by
 * how far the zipper has opened at that height. That strip warp is what makes
 * the cloth look like it bends instead of sliding.
 *
 * Purely visual: it never sends bag events (the physical bag does that).
 */

const INTRO_TIMING = { open: 2300, swing: 950, dissolve: 1100 };
const INTRO_HINT_DELAY_MS = 2600;

const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const easeInCubic = (t) => t * t * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

class ZipperGatewayManager {
  constructor() {
    this.gateway = document.getElementById('zipperGateway');
    this.canvas = document.getElementById('introCanvas');
    this.openArea = document.getElementById('btnIntroOpen');
    this.hint = document.getElementById('introHint');
    this.isUnzipped = false;
    this.phase = 'idle'; // idle -> opening -> swing -> dissolve -> done
    this.raf = null;
    this.clock = 0;
    this.speed = 1;

    this.onActivate = (e) => {
      if (e && e.type === 'keydown' && ['Tab', 'Shift', 'Alt', 'Meta', 'Control', 'CapsLock'].includes(e.key)) return;
      if (this.phase === 'idle') {
        this.unzip();
        this.openedAt = performance.now();
      } else if (performance.now() - (this.openedAt || 0) > 500) {
        // A second tap fast-forwards. (Ignore the click that follows the Enter
        // key on the same press, or it would skip the animation straight away.)
        this.speed = 5;
      }
    };
    this.onScrollIntent = () => { if (this.phase === 'idle') this.unzip(); };
    this.onResize = () => { if (this.phase === 'idle') this.build(); };
  }

  init() {
    if (!this.gateway) return;

    let hasSession = false;
    try { hasSession = !!localStorage.getItem('rb_session_token'); } catch (e) {}
    const hash = (window.location.hash || '').toLowerCase();
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canDraw = this.canvas && this.canvas.getContext && this.canvas.getContext('2d');

    // Signed-in users, links straight into the app, and reduced-motion users skip the intro
    if (hasSession || hash === '#dashboard' || hash === '#settings' || reduceMotion || !canDraw) {
      this.dismiss();
      return;
    }

    this.ctx = this.canvas.getContext('2d');
    document.documentElement.classList.add('intro-active');
    this.build();

    // Re-render once the brand font has loaded, so the name is drawn in Geist
    if (document.fonts && document.fonts.load) {
      Promise.race([
        document.fonts.load('700 120px Geist'),
        new Promise((r) => setTimeout(r, 1500))
      ]).then(() => { if (this.phase === 'idle') this.build(); }).catch(() => {});
    }

    if (this.openArea) this.openArea.addEventListener('click', this.onActivate);
    window.addEventListener('keydown', this.onActivate);
    window.addEventListener('wheel', this.onScrollIntent, { passive: true });
    window.addEventListener('touchmove', this.onScrollIntent, { passive: true });
    window.addEventListener('resize', this.onResize);
    this.hintTimer = setTimeout(() => { if (this.hint && this.phase === 'idle') this.hint.classList.add('visible'); }, INTRO_HINT_DELAY_MS);

    this.last = performance.now();
    this.tick();
  }

  // ---- pre-rendering ---------------------------------------------------------

  makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * this.dpr);
    c.height = Math.ceil(h * this.dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    return { c, ctx };
  }

  build() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = W;
    this.H = H;
    this.cx = Math.round(W / 2);
    this.T = 11; // how far each half's zipper teeth reach past the centre line
    this.canvas.width = Math.ceil(W * this.dpr);
    this.canvas.height = Math.ceil(H * this.dpr);
    this.pullStart = Math.max(70, H * 0.17);
    this.fontSize = Math.round(Math.min(Math.max(W * 0.135, 54), 132));
    this.nameY = H * 0.48;

    const base = this.makeCanvas(W, H);
    this.paintFabric(base.ctx, W, H);

    // Left half (+ its teeth), right half (+ its teeth)
    const { cx, T } = this;
    const left = this.makeCanvas(cx + T, H);
    left.ctx.drawImage(base.c, 0, 0, cx * this.dpr, H * this.dpr, 0, 0, cx, H);
    this.paintTeeth(left.ctx, cx, 0, H);
    const right = this.makeCanvas(W - cx + T, H);
    right.ctx.drawImage(base.c, cx * this.dpr, 0, (W - cx) * this.dpr, H * this.dpr, T, 0, W - cx, H);
    this.paintTeeth(right.ctx, T, 1, H);
    this.left = left.c;
    this.right = right.c;

    // The name is its own layer (only the band around it), drawn above the
    // zipper teeth but warped with the fabric so it splits as the bag opens.
    this.bandTop = Math.max(0, Math.floor(this.nameY - this.fontSize * 0.5 - 60));
    this.bandBottom = Math.min(H, Math.ceil(this.nameY + this.fontSize * 0.5 + 60));
    const bandH = this.bandBottom - this.bandTop;
    const name = this.makeCanvas(W, bandH);
    name.ctx.translate(0, -this.bandTop);
    this.paintName(name.ctx);
    const nameL = this.makeCanvas(cx, bandH);
    nameL.ctx.drawImage(name.c, 0, 0, cx * this.dpr, bandH * this.dpr, 0, 0, cx, bandH);
    const nameR = this.makeCanvas(W - cx, bandH);
    nameR.ctx.drawImage(name.c, cx * this.dpr, 0, (W - cx) * this.dpr, bandH * this.dpr, 0, 0, W - cx, bandH);
    this.nameL = nameL.c;
    this.nameR = nameR.c;

    this.buildLining(W, H);
  }

  paintFabric(ctx, W, H) {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0E1014');
    bg.addColorStop(1, '#060709');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Woven texture
    const tile = document.createElement('canvas');
    tile.width = tile.height = 8;
    const t = tile.getContext('2d');
    t.strokeStyle = 'rgba(255,255,255,0.03)';
    t.beginPath(); t.moveTo(0, 8); t.lineTo(8, 0); t.stroke();
    t.strokeStyle = 'rgba(255,255,255,0.018)';
    t.beginPath(); t.moveTo(0, 0); t.lineTo(8, 8); t.stroke();
    ctx.fillStyle = ctx.createPattern(tile, 'repeat');
    ctx.fillRect(0, 0, W, H);

    // Fabric dips toward the zipper, and the edges fall into shadow
    const seam = ctx.createLinearGradient(this.cx - 90, 0, this.cx + 90, 0);
    seam.addColorStop(0, 'rgba(0,0,0,0)');
    seam.addColorStop(0.5, 'rgba(0,0,0,0.45)');
    seam.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = seam;
    ctx.fillRect(this.cx - 90, 0, 180, H);
    const vignette = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.hypot(W, H) * 0.62);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);

    // Zipper tape down the middle
    ctx.fillStyle = '#121418';
    ctx.fillRect(this.cx - 15, 0, 30, H);
  }

  paintName(ctx) {
    ctx.save();
    ctx.font = `700 ${this.fontSize}px Geist, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // soft cyan glow, as if printed with reflective ink
    ctx.shadowColor = 'rgba(0, 229, 255, 0.32)';
    ctx.shadowBlur = 46;
    const g = ctx.createLinearGradient(0, this.nameY - this.fontSize / 2, 0, this.nameY + this.fontSize / 2);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(1, '#AEBBC4');
    ctx.fillStyle = g;
    ctx.fillText('BeePack', this.cx, this.nameY);
    ctx.shadowBlur = 0;
    ctx.fillText('BeePack', this.cx, this.nameY);
    ctx.restore();
  }

  // Interlocking teeth: the left half owns even rows, the right half odd rows
  paintTeeth(ctx, centreX, parity, H) {
    const pitch = 9;
    for (let i = 0, y = 2; y < H; i++, y += pitch) {
      if (i % 2 !== parity) continue;
      const x0 = centreX - 10;
      const x1 = centreX + 10;
      ctx.fillStyle = '#4E545D';
      ctx.fillRect(x0, y, x1 - x0, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(x0, y, x1 - x0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(x0, y + 5, x1 - x0, 1);
    }
  }

  // The inside of the bag: a dark lining with a glowing honeycomb
  buildLining(W, H) {
    const R = W < 600 ? 20 : 26;
    const hexH = Math.sqrt(3) * R;
    this.hexR = R;
    this.cells = [];
    for (let col = 0, x = 0; x < W + R * 2; col++, x += R * 1.5) {
      for (let y = (col % 2) * hexH / 2; y < H + hexH; y += hexH) {
        this.cells.push({ x, y, d: Math.hypot(x - W / 2, y - H / 2), seed: Math.random() });
      }
    }
    this.maxDist = Math.hypot(W / 2, H / 2) + R * 2;

    const lining = this.makeCanvas(W, H);
    const ctx = lining.ctx;
    ctx.fillStyle = '#02080B';
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.6);
    glow.addColorStop(0, 'rgba(0, 229, 255, 0.16)');
    glow.addColorStop(1, 'rgba(0, 229, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    for (const cell of this.cells) {
      this.hexPath(ctx, cell.x, cell.y, R - 1.5);
      if (cell.seed > 0.86) {
        ctx.fillStyle = `rgba(0, 229, 255, ${0.04 + cell.seed * 0.05})`;
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    this.lining = lining.c;
  }

  hexPath(ctx, x, y, r) {
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 3) * k;
      const px = x + r * Math.cos(a);
      const py = y + r * Math.sin(a);
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  // ---- animation -------------------------------------------------------------

  tick() {
    this.raf = requestAnimationFrame((now) => {
      const dt = Math.min(64, now - this.last);
      this.last = now;
      this.clock += dt * this.speed;
      this.draw(this.clock, now);
      if (this.phase !== 'done') this.tick();
    });
  }

  advancePhases(t) {
    if (this.phase === 'opening' && t - this.t0 >= INTRO_TIMING.open) { this.phase = 'swing'; this.t1 = this.t0 + INTRO_TIMING.open; }
    if (this.phase === 'swing' && t - this.t1 >= INTRO_TIMING.swing) { this.phase = 'dissolve'; this.t2 = this.t1 + INTRO_TIMING.swing; }
    if (this.phase === 'dissolve' && t - this.t2 >= INTRO_TIMING.dissolve) this.finish();
  }

  draw(t, now) {
    this.advancePhases(t);
    if (this.phase === 'done') return;
    const { ctx, W, H, cx, T, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const pOpen = this.phase === 'idle' ? 0 : clamp01((t - this.t0) / INTRO_TIMING.open);
    const pull = this.pullStart + easeInOutSine(pOpen) * (H + 140 - this.pullStart);
    const pSwing = this.phase === 'swing' ? easeInCubic(clamp01((t - this.t1) / INTRO_TIMING.swing)) : (this.phase === 'dissolve' ? 1 : 0);
    const slope = W < 600 ? 0.3 : 0.4;

    // How far each half is pushed sideways at height y
    const spread = (y) => {
      let w = 0;
      if (y < pull) {
        const d = pull - y;
        w = slope * d * (1 - Math.exp(-d / 46)); // rounded tip just above the pull
      }
      if (pSwing > 0) w += pSwing * W * 0.62 * (0.82 + 0.36 * Math.sin((y / H) * Math.PI));
      return w;
    };

    // 1. Inside lining (visible only through the opening; already peeks out
    //    above the pull before the tap)
    if (this.phase === 'dissolve') this.drawDissolvingLining(clamp01((t - this.t2) / INTRO_TIMING.dissolve));
    else ctx.drawImage(this.lining, 0, 0, W, H);

    // 2. The two halves of the bag, then the name on top, warped strip by strip
    if (this.phase !== 'dissolve') {
      const warpUntil = this.phase === 'swing' ? H : pull;
      this.drawWarped(this.left, this.right, cx + T, cx - T, W - cx + T, 0, H, spread, warpUntil);
      this.drawWarped(this.nameL, this.nameR, cx, cx, W - cx, this.bandTop, this.bandBottom, spread, warpUntil);

      // 3. Light spilling out along the opening edges
      if (this.phase === 'opening' || this.phase === 'swing') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = `rgba(0, 229, 255, ${0.55 * (1 - pSwing)})`;
        ctx.shadowColor = 'rgba(0, 229, 255, 0.9)';
        ctx.shadowBlur = 22;
        ctx.lineWidth = 1.4;
        for (const side of [-1, 1]) {
          ctx.beginPath();
          let started = false;
          for (let y = 0; y <= Math.min(pull, H); y += 6) {
            const w = spread(y);
            if (w < 0.5) continue;
            const x = cx + side * (w + T - 2);
            if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Zipper pull
      if (pull < H + 120 && this.phase !== 'swing') this.drawPull(cx, pull, now, this.phase === 'opening');

      // Idle: the name breathes softly
      if (this.phase === 'idle') {
        const a = 0.05 + 0.035 * Math.sin(now / 900);
        const halo = ctx.createRadialGradient(cx, this.nameY, 0, cx, this.nameY, this.fontSize * 2.6);
        halo.addColorStop(0, `rgba(0, 229, 255, ${a})`);
        halo.addColorStop(1, 'rgba(0, 229, 255, 0)');
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = halo;
        ctx.fillRect(0, this.nameY - this.fontSize * 2.6, W, this.fontSize * 5.2);
        ctx.restore();
      }
    }

    if (!this.gateway.classList.contains('ready')) this.gateway.classList.add('ready');
  }

  // Draw a left/right pair of layers covering rows [top, bottom). Rows above
  // warpUntil are drawn in thin strips, each pushed sideways by spread(y).
  drawWarped(L, R, lw, rx, rw, top, bottom, spread, warpUntil) {
    const { ctx, dpr } = this;
    const step = 3;
    const split = Math.max(top, Math.min(bottom, warpUntil));
    for (let y = top; y < split; y += step) {
      const h = Math.min(step, split - y);
      const w = spread(y + h / 2);
      const sy = (y - top) * dpr;
      ctx.drawImage(L, 0, sy, lw * dpr, h * dpr, -w, y, lw, h);
      ctx.drawImage(R, 0, sy, rw * dpr, h * dpr, rx + w, y, rw, h);
    }
    if (split < bottom) {
      const h = bottom - split;
      const sy = (split - top) * dpr;
      ctx.drawImage(L, 0, sy, lw * dpr, h * dpr, 0, split, lw, h);
      ctx.drawImage(R, 0, sy, rw * dpr, h * dpr, rx, split, rw, h);
    }
  }

  drawPull(x, y, now, moving) {
    const ctx = this.ctx;
    const sway = moving ? -0.12 : Math.sin(now / 650) * 0.09;
    ctx.save();
    ctx.translate(x, y);
    // hanging tab
    ctx.save();
    ctx.rotate(sway);
    const tab = ctx.createLinearGradient(-9, 0, 9, 0);
    tab.addColorStop(0, '#2A2E35');
    tab.addColorStop(0.5, '#4A505A');
    tab.addColorStop(1, '#22262C');
    ctx.fillStyle = tab;
    this.roundRect(ctx, -9, 6, 18, 42, 7);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    this.roundRect(ctx, -4, 34, 8, 9, 3);
    ctx.fill();
    ctx.restore();
    // slider body
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    const body = ctx.createLinearGradient(-20, -18, 20, 14);
    body.addColorStop(0, '#6A717C');
    body.addColorStop(0.55, '#2E333A');
    body.addColorStop(1, '#191C21');
    ctx.fillStyle = body;
    this.roundRect(ctx, -20, -18, 40, 30, 8);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.stroke();
    // status light
    ctx.shadowColor = 'rgba(0, 229, 255, 0.95)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#00E5FF';
    this.roundRect(ctx, -8, -5, 16, 3.5, 2);
    ctx.fill();
    ctx.restore();
  }

  drawDissolvingLining(p) {
    const ctx = this.ctx;
    const front = easeInOutSine(p) * this.maxDist * 1.08;
    const band = 110;
    const R = this.hexR;
    for (const cell of this.cells) {
      const gone = clamp01((front - cell.d) / band);
      if (gone >= 1) continue;
      this.hexPath(ctx, cell.x, cell.y, R - 1.5 - gone * 4);
      ctx.fillStyle = `rgba(2, 8, 11, ${0.97 * (1 - gone)})`;
      ctx.fill();
      // the dissolving edge lights up as it passes
      const edge = gone > 0 ? Math.sin(gone * Math.PI) : 0;
      ctx.strokeStyle = `rgba(0, 229, 255, ${0.22 * (1 - gone) + 0.75 * edge})`;
      ctx.lineWidth = 1 + edge * 1.5;
      ctx.stroke();
    }
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---- public API (used by view-manager.js) ----------------------------------

  unzip(immediate = false) {
    if (immediate === true) {
      this.dismiss();
      return;
    }
    if (this.phase !== 'idle' || !this.ctx) return;
    this.isUnzipped = true;
    this.phase = 'opening';
    this.t0 = this.clock;
    this.gateway.classList.add('opening');
    clearTimeout(this.hintTimer);
    window.removeEventListener('wheel', this.onScrollIntent);
    window.removeEventListener('touchmove', this.onScrollIntent);
    window.removeEventListener('resize', this.onResize);
  }

  // Hide the intro at once (no animation)
  dismiss() {
    this.isUnzipped = true;
    if (this.gateway) this.gateway.classList.add('skip');
    this.finish();
  }

  finish() {
    this.phase = 'done';
    this.isUnzipped = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.hintTimer);
    if (this.openArea) this.openArea.removeEventListener('click', this.onActivate);
    window.removeEventListener('keydown', this.onActivate);
    window.removeEventListener('wheel', this.onScrollIntent);
    window.removeEventListener('touchmove', this.onScrollIntent);
    window.removeEventListener('resize', this.onResize);
    document.documentElement.classList.remove('intro-active');
    if (this.gateway) {
      this.gateway.classList.add('unzipped');
      this.gateway.setAttribute('aria-hidden', 'true');
    }
    this.left = this.right = this.nameL = this.nameR = this.lining = null; // free the pre-rendered bitmaps
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const gateway = new ZipperGatewayManager();
  gateway.init();
  window.zipperGatewayManager = gateway;
});
