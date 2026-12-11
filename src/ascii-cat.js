// ascii-cat: cats drawn as glyph tiles, wandering behind a page.
//
//   <ascii-cat fixed></ascii-cat>                         markup, with attributes as options
//   mount(element | canvas, { species, theme, ... })     or from script; see README "Options"
//
// The engine owns the floor (paw prints, dust, treats, the laser dot), drawing, themes and input.
// Everything about a kind of creature lives in its species module (cat.js is one): see `species`.
import { TAU, clamp, rand, smoothstep, packRgb, lineGlyph, compact } from "./util.js";
import { cat } from "./cat.js";

/**
 * Species available by name. A species is an object with:
 *   name, colors: { dark, light }                     extra palette keys it draws with
 *   seed(world)  grow?(world)                         add creatures to world.creatures; grow runs once
 *                                                     a resize has settled, to suit the new size
 *   step(world, creature, dt)                         move one creature one sim step
 *   draw(renderer, creature, time)                    write its cells into renderer.grid
 *   landed?(world, treat)  lying?(world, treat)       a treat just hit the floor / is still lying there
 * Each creature needs `species` and a `depth` (draw order: lower first); setting `gone` on one
 * removes it after the step.
 */
export const SPECIES = { cat };

// ─── palette ────────────────────────────────────────────────────────────────
// The page background and the tile background (bg) differ on purpose: tiles are
// mixed toward a slightly different black/white, so a creature reads as a wash laid on
// the page rather than a hole punched in it.
export const DARK = {
  /** The page itself (match the host page's background); tiles are mixed toward `bg`, not this. */
  page: [26, 25, 23],
  /** Page text colour, for hosts that recolour their copy during the theme wipe. */
  fg: [255, 247, 240],
  bg: [26, 25, 33],
  /** Paw prints and dust puffs. */
  dust: [255, 247, 240],
  shadow: [0, 0, 0],
  shadowAlpha: 0.55,
  treat: [226, 178, 112],
  laser: [255, 64, 72],
  alpha: 0.85,
  /** Skin colour carried by a tile, from shadow (0) to lit (1); the rest is page background. */
  tile: [0.62, 0.96],
  /** Glyph brightness relative to the tile under it. */
  ink: 0.5,
};

// Paper page: tiles are pale washes of the fur colour with dark glyphs etched on top.
export const LIGHT = {
  page: [245, 244, 241],
  fg: [38, 37, 35],
  bg: [245, 244, 241],
  dust: [38, 37, 35],
  shadow: [60, 58, 56],
  shadowAlpha: 0.2,
  treat: [168, 104, 40],
  laser: [226, 30, 44],
  alpha: 0.92,
  tile: [0.8, 0.55],
  ink: 0.5,
};

// ─── constants ──────────────────────────────────────────────────────────────
// The sim runs at 120 Hz: a 60 Hz display takes two steps a frame and a 120 Hz one takes a
// single step, so creatures move every frame instead of snapping every other one.
const STEP = 1 / 120, MAX_STEPS = 8;
/** Seconds the window must hold still before creatures are counted again: a drag may yet reverse. */
const RESIZE_SETTLE = 1.5;
/** Treats lie about this long, fading out over the last few seconds, if nobody wants them. */
const TREAT_LIFE = 45, TREAT_FADE = 5, TREAT_MAX = 16;
const THROW_RADIUS = 30;
const CRUMB_LIFE = 0.5;
const PRINT_LIFE = 3.5, PRINT_MAX = 400;
const PUFF_SPEED = 34;
/** How visible a creature stays while it walks under page content. */
const DIM_UNDER_CONTENT = 0.15;
/** Content boxes closer than this merge, so creatures aren't squeezed into the slot between them. */
const MERGE_GAP_PX = 160;
/** Re-measure the content boxes this often, in frames, to follow layout shifts. */
const MEASURE_EVERY_FRAMES = 30;
/** A merge may not grow the block far beyond its parts — see the guard in mergeNearby. */
const MAX_MERGE_GROWTH = 1.6;

const puffLife = (p) => 0.45 + p.strength * 0.6;

// ─── world: the simulation ──────────────────────────────────────────────────
export class World {
  constructor(species) {
    this.species = species;
    this.creatures = [];
    this.treats = [];
    this.prints = [];
    this.puffs = [];
    this.crumbs = [];
    this.width = 0;
    this.height = 0;
    this.time = 0;
    /** The pointer; with `laser` on, it is a laser dot the cats hunt. */
    this.pointer = { x: 0, y: 0, active: false, lastX: 0, lastY: 0, vx: 0, vy: 0, speed: 0, movedAt: -1e9 };
    this.laser = true;
    /** Page content creatures steer around, in canvas space. */
    this.avoid = [];
    this.nextId = 1;
    this.settleAt = 0;
  }

  resize(width, height) {
    const first = this.width === 0;
    this.width = width;
    this.height = height;
    if (first) for (const s of this.species) s.seed(this);
    else this.settleAt = this.time + RESIZE_SETTLE;
  }

  /** A few treats tossed at (x, y): each lands a beat apart, skids a little, then lies there. */
  feed(x, y) {
    const count = Math.min(3 + Math.floor(Math.random() * 2), TREAT_MAX - this.treats.length);
    for (let k = 0; k < count; k++) {
      const a = rand(0, TAU), r = Math.sqrt(Math.random()) * THROW_RADIUS;
      const skid = rand(8, 26);
      this.treats.push({
        x: x + Math.cos(a) * r * 1.3, y: y + Math.sin(a) * r,
        born: this.time, landAt: rand(0.12, 0.4), landed: false,
        vx: Math.cos(a) * skid, vy: Math.sin(a) * skid,
        /** Which way the little fish points: drawn ><> or <><. */
        facing: Math.random() < 0.5 ? 1 : -1,
      });
    }
  }

  step(dt) {
    this.time += dt;
    const t = this.time;
    if (this.settleAt && t >= this.settleAt) {
      this.settleAt = 0;
      for (const s of this.species) s.grow?.(this);
    }

    // How fast the pointer moves, smoothed: the cats care whether the dot is darting or still.
    const p = this.pointer;
    const k = Math.min(1, dt * 10);
    p.vx += ((p.x - p.lastX) / dt - p.vx) * k;
    p.vy += ((p.y - p.lastY) / dt - p.vy) * k;
    p.lastX = p.x;
    p.lastY = p.y;
    p.speed = Math.hypot(p.vx, p.vy);
    if (p.active && p.speed > 12) p.movedAt = t;

    for (const c of this.creatures) c.species.step(this, c, dt);
    compact(this.creatures, (c) => !c.gone);

    compact(this.treats, (f) => t - f.born < TREAT_LIFE);
    for (const f of this.treats) {
      if (!f.landed) {
        if (t - f.born < f.landAt) continue;
        f.landed = true;
        this.puffs.push({ x: f.x, y: f.y, born: t, strength: 0.15 });
        for (const s of this.species) s.landed?.(this, f);
        continue;
      }
      for (const s of this.species) s.lying?.(this, f);
      const damp = Math.exp(-dt * 5);
      f.vx *= damp; f.vy *= damp;
      f.x = clamp(f.x + f.vx * dt, 0, this.width);
      f.y = clamp(f.y + f.vy * dt, 0, this.height);
    }
    compact(this.puffs, (q) => t - q.born < puffLife(q));
    compact(this.crumbs, (b) => t - b.born < CRUMB_LIFE);
    compact(this.prints, (q) => t - q.born < PRINT_LIFE);
    if (this.prints.length > PRINT_MAX) this.prints.splice(0, this.prints.length - PRINT_MAX);
  }
}

// ─── renderer: the floor as a grid of glyph tiles ───────────────────────────
export class WorldRenderer {
  /** `themes`: { dark, light } palettes, each already merged with every species' colours. */
  constructor(canvas, themes) {
    this.canvas = canvas;
    this.visibleCtx = canvas.getContext("2d");
    this.ctx = this.visibleCtx;
    // Two offscreen layers for the theme reveal (old palette, new palette).
    this.layerA = document.createElement("canvas");
    this.layerB = document.createElement("canvas");
    this.reveal = null;
    this.dpr = 1;
    this.cellW = 8;
    this.cellH = 12;
    this.cols = 0;
    this.rows = 0;
    this.fontFamily = "ui-monospace, SFMono-Regular, Menlo, monospace";
    this.styles = new Map();
    this.order = [];
    this.cellDim = null;
    this.grid = null;
    this.themes = themes;
    /** The palette being drawn with; swapped by setTheme, and per layer during a reveal. */
    this.palette = themes.dark;
  }

  resize(width, height, dpr) {
    this.dpr = dpr;
    // Near-square tiles, large enough to read each etched glyph.
    this.cellW = clamp(Math.round(width / 125), 8, 12);
    this.cellH = this.cellW + 2;
    this.cols = Math.ceil(width / this.cellW);
    this.rows = Math.ceil(height / this.cellH);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.revealWidth = width;
    this.revealHeight = height;
    this.allocLayers(dpr);

    const n = this.cols * this.rows;
    this.grid = {
      glyph: new Uint16Array(n),
      color: new Uint32Array(n),
      alpha: new Float32Array(n),
      tile: new Uint32Array(n),
      tileAlpha: new Float32Array(n),
      shadow: new Uint8Array(n),
    };
    this.puffAlpha = new Float32Array(n);
    this.puffGlyph = new Uint8Array(n);
    this.cellDim = new Float32Array(n).fill(1);
  }

  setTheme(isLight) {
    const next = isLight ? this.themes.light : this.themes.dark;
    if (this.reveal) this.reveal.to = next;
    else this.palette = next;
  }

  render(world) {
    if (!this.grid || this.cols === 0) return;
    if (!this.reveal) {
      this.paint(world, this.visibleCtx, this.palette, null, this.dpr);
      return;
    }
    this.paintReveal(world);
  }

  /** One frame drawn with one palette. `page` fills the page colour first (theme reveal only). */
  paint(world, ctx, palette, page, scale) {
    this.palette = palette;
    this.ctx = ctx;
    const { grid } = this;
    const w = ctx.canvas.width, h = ctx.canvas.height;

    grid.glyph.fill(0);
    grid.tileAlpha.fill(0);
    grid.shadow.fill(0);
    grid.alpha.fill(0);
    grid.color.fill(0);

    // Lower creatures first, so one leaping or walking past is drawn over one lying down.
    const order = this.order;
    order.length = 0;
    for (const c of world.creatures) order.push(c);
    order.sort((a, b) => a.depth - b.depth);
    for (const c of order) c.species.draw(this, c, world.time);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (page) {
      ctx.fillStyle = this.style(packRgb(page));
      ctx.fillRect(0, 0, w, h);
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.font = `600 ${Math.round(this.cellH * 0.72)}px ${this.fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    this.drawShadows();
    this.drawPrints(world);
    this.drawPuffs(world);
    this.drawTreats(world);
    this.drawCells();
    this.drawCrumbs(world);
    this.drawLaser(world);
    ctx.globalAlpha = 1;
  }

  /**
   * The theme switch: draw the frame twice, once per palette, and wipe from the old one to
   * the new one with a soft-edged circle. Both layers are live, so everything keeps moving —
   * a view transition would freeze them, because it animates a static snapshot of the page.
   */
  paintReveal(world) {
    const rv = this.reveal;
    const began = performance.now();
    const t = clamp((began - rv.start) / rv.duration, 0, 1);
    const radius = smoothstep(0, 1, t) * (rv.maxRadius + rv.feather);
    rv.radius = radius;

    // Both palettes are painted into offscreen layers, composited there, then blitted once.
    const ls = this.layerScale;
    this.paint(world, rv.oldCtx, rv.from, rv.from.page, ls);
    this.paint(world, rv.newCtx, rv.to, rv.to.page, ls);

    const view = this.visibleCtx, nctx = rv.newCtx;
    const w = this.canvas.width, h = this.canvas.height;
    const lw = rv.oldCanvas.width, lh = rv.oldCanvas.height;
    // Nothing outside the circle can change, so only its box is masked and blitted.
    const pad = rv.feather;
    const x0 = clamp(Math.floor((rv.x - radius - pad) * ls), 0, lw);
    const y0 = clamp(Math.floor((rv.y - radius - pad) * ls), 0, lh);
    const x1 = clamp(Math.ceil((rv.x + radius + pad) * ls), 0, lw);
    const y1 = clamp(Math.ceil((rv.y + radius + pad) * ls), 0, lh);
    const bw = x1 - x0, bh = y1 - y0;
    if (bw > 0 && bh > 0) {
      const inner = Math.max(0, radius - rv.feather);
      nctx.setTransform(1, 0, 0, 1, 0, 0);
      nctx.globalCompositeOperation = "destination-in";
      const grad = nctx.createRadialGradient(rv.x * ls, rv.y * ls, inner * ls,
        rv.x * ls, rv.y * ls, Math.max(radius, inner + 0.01) * ls);
      grad.addColorStop(0, "rgba(0,0,0,1)");
      grad.addColorStop(1, "rgba(0,0,0,0)");
      nctx.fillStyle = grad;
      nctx.fillRect(x0, y0, bw, bh);
      nctx.globalCompositeOperation = "source-over";

      // Composite at layer resolution, then one upscale for the whole frame.
      const octx = rv.oldCtx;
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.globalCompositeOperation = "source-over";
      octx.drawImage(rv.newCanvas, x0, y0, bw, bh, x0, y0, bw, bh);
    }

    view.setTransform(1, 0, 0, 1, 0, 0);
    view.globalCompositeOperation = "source-over";
    view.clearRect(0, 0, w, h);
    view.drawImage(rv.oldCanvas, 0, 0, lw, lh, 0, 0, w, h);
    if (t >= 1) this.endReveal();
  }

  /** Start a circular theme wipe at (x, y) in CSS pixels, ending on `to`. */
  startReveal(x, y, to) {
    if (!this.layerA) { this.palette = to; return; }
    const farthest = Math.hypot(Math.max(x, this.revealWidth - x), Math.max(y, this.revealHeight - y));
    this.reveal = {
      x, y, to, from: this.palette,
      oldCanvas: this.layerA, newCanvas: this.layerB,
      oldCtx: this.layerA.getContext("2d"), newCtx: this.layerB.getContext("2d"),
      start: performance.now(), duration: 800, feather: 64, maxRadius: farthest, radius: 0,
    };
  }

  endReveal() {
    this.palette = this.reveal.to;
    this.reveal = null;
  }

  /** Size the two reveal layers; `scale` is device pixels per CSS pixel. */
  allocLayers(scale) {
    this.layerScale = scale;
    for (const layer of [this.layerA, this.layerB]) {
      if (!layer) continue;
      layer.width = Math.round(this.revealWidth * scale);
      layer.height = Math.round(this.revealHeight * scale);
    }
  }

  /** Fade creatures under these canvas-space boxes, easing back in over a few cells around them. */
  setDimBoxes(boxes) {
    const { cols, rows, cellW: cw, cellH: ch, cellDim } = this;
    cellDim.fill(1);
    const pad = cw * 4;
    for (const b of boxes) {
      const c0 = Math.max(0, Math.floor((b.left - pad) / cw));
      const c1 = Math.min(cols - 1, Math.floor((b.right + pad) / cw));
      const r0 = Math.max(0, Math.floor((b.top - pad) / ch));
      const r1 = Math.min(rows - 1, Math.floor((b.bottom + pad) / ch));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const x = c * cw + cw / 2, y = r * ch + ch / 2;
          const d = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
          const i = r * cols + c;
          cellDim[i] = Math.min(cellDim[i], DIM_UNDER_CONTENT + (1 - DIM_UNDER_CONTENT) * smoothstep(0, pad, d));
        }
      }
    }
  }

  cellIndex(x, y) {
    const c = Math.floor(x / this.cellW), r = Math.floor(y / this.cellH);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1;
    return r * this.cols + c;
  }

  // ── drawing ───────────────────────────────────────────────────────────────
  style(rgb) {
    let s = this.styles.get(rgb);
    if (!s) {
      s = `rgb(${rgb >>> 16},${(rgb >>> 8) & 255},${rgb & 255})`;
      this.styles.set(rgb, s);
    }
    return s;
  }

  glyphAt(i, glyph, rgb, alpha) {
    const { ctx, cellW: cw, cellH: ch, cols } = this;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = this.style(packRgb(rgb));
    ctx.fillText(glyph, (i % cols) * cw + cw / 2, ((i / cols) | 0) * ch + ch / 2);
  }

  drawShadows() {
    const { grid } = this;
    for (let i = 0; i < grid.shadow.length; i++) {
      if (!grid.shadow[i] || grid.glyph[i]) continue;
      this.glyphAt(i, ":", this.palette.shadow, this.palette.shadowAlpha * this.cellDim[i]);
    }
  }

  /** Paw prints: a faint dot where each paw came down, fading behind the cat. */
  drawPrints(world) {
    const { grid } = this;
    for (const p of world.prints) {
      const i = this.cellIndex(p.x, p.y);
      if (i < 0 || grid.glyph[i] || grid.shadow[i]) continue;
      const age = (world.time - p.born) / PRINT_LIFE;
      this.glyphAt(i, ".", this.palette.dust, 0.3 * (1 - age) * (1 - age) * this.cellDim[i]);
    }
  }

  /**
   * Small dust rings, where a treat lands or a cat comes down from a pounce: each glyph follows
   * the ring's tangent, and where two cross the stronger one wins.
   */
  drawPuffs(world) {
    const { cellW: cw, cellH: ch, cols, rows, grid, puffAlpha, puffGlyph } = this;
    puffAlpha.fill(0);
    for (const q of world.puffs) {
      const age = world.time - q.born, life = puffLife(q);
      const radius = (4 + age * PUFF_SPEED) * (0.7 + 0.8 * q.strength);
      const alpha = Math.pow(1 - age / life, 1.5) * Math.min(1, 0.35 + q.strength);
      const band = cw * 0.8;
      const c0 = Math.max(0, Math.floor((q.x - radius - cw) / cw));
      const c1 = Math.min(cols - 1, Math.floor((q.x + radius + cw) / cw));
      const r0 = Math.max(0, Math.floor((q.y - radius - ch) / ch));
      const r1 = Math.min(rows - 1, Math.floor((q.y + radius + ch) / ch));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const i = r * cols + c;
          if (grid.glyph[i]) continue;
          const dx = c * cw + cw / 2 - q.x, dy = r * ch + ch / 2 - q.y;
          const off = Math.abs(Math.hypot(dx, dy) - radius);
          if (off > band) continue;
          const a = alpha * (1 - off / band) * 0.5;
          if (a <= puffAlpha[i]) continue;
          puffAlpha[i] = a;
          puffGlyph[i] = (q.strength > 0.3 ? lineGlyph(-dy, dx) : ".").charCodeAt(0);
        }
      }
    }
    for (let i = 0; i < puffAlpha.length; i++) {
      if (puffAlpha[i] > 0.004) this.glyphAt(i, String.fromCharCode(puffGlyph[i]), this.palette.dust, puffAlpha[i] * this.cellDim[i]);
    }
  }

  /** Treats fall in (' then .), land as a tiny fish ><> or <><, and fade out if nobody eats them. */
  drawTreats(world) {
    const { grid, cellW: cw, cellH: ch } = this;
    const P = this.palette;
    for (const f of world.treats) {
      const age = world.time - f.born;
      if (!f.landed) {
        const fall = age / f.landAt;
        // Drawn a little above where it will land, closing in as it drops.
        const i = this.cellIndex(f.x, f.y - (1 - fall) * ch * 1.5);
        if (i < 0 || grid.glyph[i]) continue;
        this.glyphAt(i, fall < 0.5 ? "'" : ".", P.treat, P.alpha * (0.5 + 0.4 * fall) * this.cellDim[i]);
        continue;
      }
      const fade = 1 - smoothstep(TREAT_LIFE - TREAT_FADE, TREAT_LIFE, age);
      const fish = f.facing > 0 ? "><>" : "<><";
      for (let j = 0; j < 3; j++) {
        const i = this.cellIndex(f.x + (j - 1) * cw, f.y);
        if (i < 0 || grid.glyph[i]) continue;
        this.glyphAt(i, fish[j], P.treat, P.alpha * fade * this.cellDim[i]);
      }
    }
  }

  drawCells() {
    const { ctx, grid, cellDim, cellW: cw, cellH: ch, cols } = this;
    for (let i = 0; i < grid.glyph.length; i++) {
      const code = grid.glyph[i];
      if (!code) continue;
      const x = (i % cols) * cw, y = ((i / cols) | 0) * ch;
      if (grid.tileAlpha[i] > 0) {
        ctx.globalAlpha = grid.tileAlpha[i] * cellDim[i];
        ctx.fillStyle = this.style(grid.tile[i]);
        ctx.fillRect(x + 1, y + 1, cw - 1, ch - 1);
      }
      if (code === 32) continue;
      ctx.globalAlpha = grid.alpha[i] * cellDim[i];
      ctx.fillStyle = this.style(grid.color[i]);
      ctx.fillText(String.fromCharCode(code), x + cw / 2, y + ch / 2 + 1);
    }
  }

  /** A bite flashes * at the mouth, settling to + then a crumb. */
  drawCrumbs(world) {
    for (const b of world.crumbs) {
      const i = this.cellIndex(b.x, b.y);
      if (i < 0) continue;
      const t = (world.time - b.born) / CRUMB_LIFE;
      const glyph = t < 0.35 ? "*" : t < 0.7 ? "+" : ".";
      this.glyphAt(i, glyph, this.palette.treat, Math.min(1, this.palette.alpha * 1.6) * (1 - t * t) * this.cellDim[i]);
    }
  }

  /** The laser dot under the pointer: a bright core with a faint glow round it. */
  drawLaser(world) {
    const p = world.pointer;
    if (!world.laser || !p.active) return;
    const i = this.cellIndex(p.x, p.y);
    if (i < 0) return;
    const { ctx, cellW: cw, cellH: ch, cols } = this;
    const x = (i % cols) * cw, y = ((i / cols) | 0) * ch;
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = this.style(packRgb(this.palette.laser));
    ctx.fillRect(x - cw + 1, y + 1, cw * 3 - 1, ch - 1);
    ctx.fillRect(x + 1, y - ch + 1, cw - 1, ch * 3 - 1);
    this.glyphAt(i, "@", this.palette.laser, 0.95);
  }
}
// ─── content boxes ──────────────────────────────────────────────────────────
const boxArea = (b) => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
const unionArea = (a, b) =>
  (Math.max(a.right, b.right) - Math.min(a.left, b.left)) *
  (Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top));

function mergeNearby(boxes) {
  const merged = [];
  for (const b of [...boxes].sort((p, q) => p.top - q.top)) {
    let target = null;
    for (const m of merged) {
      if (!(b.top - m.bottom < MERGE_GAP_PX && b.left - m.right < MERGE_GAP_PX && m.left - b.right < MERGE_GAP_PX)) continue;
      // A full-width box (a nav bar) and a full-height one touch on both axes, but their union
      // is the whole viewport, which would dim every creature at once. Refuse that merge.
      if (unionArea(m, b) > MAX_MERGE_GROWTH * (boxArea(m) + boxArea(b))) continue;
      target = m;
      break;
    }
    if (!target) { merged.push({ ...b }); continue; }
    target.left = Math.min(target.left, b.left);
    target.right = Math.max(target.right, b.right);
    target.bottom = Math.max(target.bottom, b.bottom);
  }
  return merged;
}

/** Each line of visible text inside `selector` as its own viewport box; hidden cards and blank text don't count. */
function textBoxes(selector) {
  const out = [], range = document.createRange();
  if (!selector) return out;
  for (const root of document.querySelectorAll(selector)) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      if (!n.data.trim() || n.parentElement.closest('[aria-hidden="true"]')) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) out.push(r);
    }
  }
  return out;
}

// ─── mount ──────────────────────────────────────────────────────────────────
const DEFAULTS = {
  /** Names from SPECIES, `{ type: "cat", count: 3 }`, or species objects. */
  species: ["cat"],
  /** "auto" follows the OS live; "dark" / "light" until setTheme() is called. */
  theme: "auto",
  /** Page content creatures steer around and fade under; null for none. */
  avoid: "[data-cat-avoid]",
  /** Clicks on these never feed. */
  ignore: "a, button, input, textarea, select, label, [data-cat-ignore]",
  /** Click the floor to toss treats. */
  feed: true,
  /** The pointer is a laser dot the cats chase; off, they only glance at it. */
  laser: true,
  /** Full-viewport background (default when mounted on <body>), else fill the element. */
  fixed: undefined,
  /** Simulation speed; reduced motion multiplies it by 0.2. */
  speed: 1,
  /** Palette overrides: { dark: { page: [r, g, b], … }, light: { … } }. */
  palette: {},
  /** Called after every frame with the instance (e.g. to recolour text during a theme wipe). */
  onFrame: null,
  /** A World from an earlier mount (instance.world) to carry on with, instead of seeding a new one. */
  world: null,
};

function resolveSpecies(entry) {
  if (typeof entry === "object" && entry.step) return entry;
  const { type, ...config } = typeof entry === "string" ? { type: entry } : entry;
  const make = SPECIES[type];
  if (!make) throw new Error(`ascii-cat: unknown species "${type}" (have: ${Object.keys(SPECIES).join(", ")})`);
  return make(config);
}

/**
 * Start a world in `target`: a <canvas> to draw into, or any element to put one in.
 * Returns { world, renderer, canvas, feed(x, y), setTheme(isLight, at?), measure(), destroy() }.
 */
export function mount(target, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const species = o.species.map(resolveSpecies);
  const themes = {};
  for (const [name, base] of [["dark", DARK], ["light", LIGHT]]) {
    themes[name] = Object.assign({}, base, ...species.map((s) => s.colors?.[name]), o.palette[name]);
  }

  let canvas = target, owned = false;
  if (!(target instanceof HTMLCanvasElement)) {
    const fixed = o.fixed ?? (target === document.body || target === document.documentElement);
    canvas = document.createElement("canvas");
    owned = true;
    Object.assign(canvas.style, {
      display: "block", position: fixed ? "fixed" : "absolute", inset: "0",
      width: "100%", height: "100%", pointerEvents: "none",
    });
    if (!fixed && getComputedStyle(target).position === "static") target.style.position = "relative";
    target.prepend(canvas);
  }
  canvas.setAttribute("aria-hidden", "true");
  // In forced-colours mode the glyphs turn into unreadable blocks, and the cats are decoration.
  if (matchMedia("(forced-colors: active)").matches) canvas.style.display = "none";

  const world = o.world ?? new World(species);
  world.laser = o.laser;
  const renderer = new WorldRenderer(canvas, themes);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const prefersLight = matchMedia("(prefers-color-scheme: light)");
  let themeMode = o.theme;
  renderer.setTheme(themeMode === "auto" ? prefersLight.matches : themeMode === "light");

  /** Content creatures steer around and fade beneath. */
  function measure() {
    if (!renderer.cols) return;
    const origin = canvas.getBoundingClientRect();
    const toCanvas = (b) => ({ left: b.left - origin.left, top: b.top - origin.top, right: b.right - origin.left, bottom: b.bottom - origin.top });
    // Creatures steer around whole blocks, but only fade under the text itself: a block's box
    // spans the empty floor beside its short lines too.
    world.avoid = o.avoid ? mergeNearby(
      [...document.querySelectorAll(o.avoid)]
        .map((el) => el.getBoundingClientRect())
        .filter((b) => b.width > 1 && b.height > 1)
        .map(toCanvas)
    ) : [];
    // A box flush with the edge (a nav bar) reaches on past it: a creature inside is then
    // pushed back onto the floor, not out through the nearest edge, which is off-screen.
    for (const b of world.avoid) {
      if (b.left <= 1) b.left = -1e4;
      if (b.top <= 1) b.top = -1e4;
      if (b.right >= origin.width - 1) b.right = 1e4;
      if (b.bottom >= origin.height - 1) b.bottom = 1e4;
    }
    renderer.setDimBoxes(textBoxes(o.avoid).map(toCanvas));
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    renderer.resize(rect.width, rect.height, Math.min(window.devicePixelRatio || 1, 2));
    // Measured first, so the first cats aren't put down asleep under the copy.
    measure();
    world.resize(rect.width, rect.height);
  }

  function toLocal(e) {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    return { x, y, inside: x >= 0 && y >= 0 && x <= rect.width && y <= rect.height };
  }

  // A mouse is a laser whenever it is over the floor; a finger only while it is down.
  let touching = false;
  function point(e, active) {
    const { x, y, inside } = toLocal(e);
    const p = world.pointer;
    const now = inside && active;
    // Coming back from elsewhere is a jump, not a dash across the floor.
    if (now && !p.active) { p.lastX = x; p.lastY = y; p.vx = p.vy = 0; }
    p.x = x; p.y = y;
    p.active = now;
  }
  // Over a link or button the pointer is for the page, not the cats: the dot goes out.
  const onMove = (e) => point(e, (e.pointerType !== "touch" || touching) && !e.target?.closest?.(o.ignore));
  // Safari on iPhone sends no click for a tap on plain page, so a short, still touch is a tap of
  // its own; a click that follows one anyway (other browsers) is then the same tap, not a second.
  let tap = null, tappedAt = -1e9;
  const onDown = (e) => {
    if (e.pointerType !== "touch") return;
    touching = true;
    point(e, true);
    tap = { x: e.clientX, y: e.clientY, t: e.timeStamp };
  };
  const onUp = (e) => {
    if (e.pointerType !== "touch") return;
    touching = false;
    world.pointer.active = false;
    if (tap && e.timeStamp - tap.t < 500 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 12) {
      tappedAt = performance.now();
      toss(e);
    }
    tap = null;
  };
  // A touch the browser took over (a scroll, a pinch) is no tap.
  const onCancel = () => { touching = false; world.pointer.active = false; tap = null; };
  const onClick = (e) => { if (performance.now() - tappedAt > 800) toss(e); };

  /** Toss treats where the floor was clicked or tapped: not on a link or button, not on the words. */
  function toss(e) {
    if (!o.feed) return;
    if (e.composedPath().some((n) => n instanceof Element && n.matches(o.ignore))) return;
    if (window.getSelection()?.toString()) return;
    // A click on the words themselves is a click on the copy; the empty floor beside a line is still floor.
    const slop = 4;
    if (textBoxes(o.avoid).some((r) => e.clientX > r.left - slop && e.clientX < r.right + slop && e.clientY > r.top - slop && e.clientY < r.bottom + slop)) return;
    const { x, y, inside } = toLocal(e);
    if (!inside) return;
    world.feed(x, y);
  }

  const calm = () => { world.pointer.active = false; touching = false; };
  const onOsTheme = () => { if (themeMode === "auto") renderer.setTheme(prefersLight.matches); };

  let last = performance.now(), acc = 0, measured = 0, running = true, stale = false, inView = true;
  // Copy moves under a fixed canvas on scroll: re-measure on the next frame, not the next periodic one.
  const onScroll = () => { stale = true; };
  // An embedded one scrolled out of sight keeps living but isn't drawn or measured; back in view, it re-measures.
  const sight = new IntersectionObserver(([e]) => { inView = e.isIntersecting; stale ||= inView; });
  const instance = {
    world, renderer, canvas,
    feed: (x, y) => world.feed(x, y),
    measure,
    /** Switch theme; with `at` ({ x, y } in canvas pixels) as a circular wipe from there. */
    setTheme(isLight, at) {
      themeMode = isLight ? "light" : "dark";
      if (at && !reducedMotion.matches) renderer.startReveal(at.x, at.y, isLight ? themes.light : themes.dark);
      else renderer.setTheme(isLight);
    },
    destroy() {
      running = false;
      observer.disconnect();
      sight.disconnect();
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerdown", onDown);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onCancel);
      removeEventListener("click", onClick);
      removeEventListener("blur", calm);
      removeEventListener("scroll", onScroll, { capture: true });
      document.documentElement.removeEventListener("pointerleave", calm);
      prefersLight.removeEventListener("change", onOsTheme);
      if (owned) canvas.remove();
    },
  };

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // Reduced motion keeps the cats alive but at a fifth of the speed.
    acc += dt * o.speed * (reducedMotion.matches ? 0.2 : 1);
    let steps = 0;
    while (acc >= STEP && steps < MAX_STEPS) { world.step(STEP); acc -= STEP; steps++; }
    if (steps === MAX_STEPS) acc = 0;
    if (inView) {
      if (++measured % MEASURE_EVERY_FRAMES === 0 || stale) { stale = false; measure(); }
      renderer.render(world);
    }
    o.onFrame?.(instance);
    requestAnimationFrame(frame);
  }

  addEventListener("pointermove", onMove, { passive: true });
  addEventListener("pointerdown", onDown, { passive: true });
  addEventListener("pointerup", onUp, { passive: true });
  addEventListener("pointercancel", onCancel, { passive: true });
  addEventListener("click", onClick);
  addEventListener("blur", calm);
  // Capture: scroll doesn't bubble, and inner scrolling panes move copy too.
  addEventListener("scroll", onScroll, { passive: true, capture: true });
  document.documentElement.addEventListener("pointerleave", calm);
  prefersLight.addEventListener("change", onOsTheme);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  sight.observe(canvas);
  resize();
  requestAnimationFrame(frame);
  return instance;
}

// ─── <ascii-cat> ────────────────────────────────────────────────────────────
/** Worlds held by `keep` name until an element takes them back. */
const kept = new Map();
/**
 * <ascii-cat species="cat" count="3" kittens="1" theme="auto|dark|light" avoid="selector" fixed no-feed no-laser keep="name">
 * Without `fixed` it fills itself, so give it a size.
 * With `keep`, a world removed from the page is held under that name, and the next element with the
 * same name carries on with its cats: client-side routing swaps the element out and back in.
 */
if (typeof HTMLElement !== "undefined") {
  class AsciiCatElement extends HTMLElement {
    connectedCallback() {
      if (this.instance) return;
      const attr = (n) => this.getAttribute(n);
      // Numbers given here go to every species listed.
      const config = {};
      for (const n of ["count", "kittens"]) if (this.hasAttribute(n)) config[n] = Number(attr(n));
      if (!this.style.display) this.style.display = "block";
      this.instance = mount(this, {
        species: (attr("species") || "cat").split(",").map((type) => ({ type: type.trim(), ...config })),
        theme: attr("theme") || "auto",
        ...(this.hasAttribute("avoid") ? { avoid: attr("avoid") || null } : {}),
        feed: !this.hasAttribute("no-feed"),
        laser: !this.hasAttribute("no-laser"),
        fixed: this.hasAttribute("fixed"),
        world: this.takeKept(),
      });
    }
    /** Taken, not shared: two elements stepping one world would run it at double speed. */
    takeKept() {
      const name = this.getAttribute("keep"), world = kept.get(name);
      kept.delete(name);
      return world;
    }
    disconnectedCallback() {
      if (this.instance && this.hasAttribute("keep")) kept.set(this.getAttribute("keep"), this.instance.world);
      this.instance?.destroy();
      this.instance = null;
    }
  }
  if (!customElements.get("ascii-cat")) customElements.define("ascii-cat", AsciiCatElement);
}
