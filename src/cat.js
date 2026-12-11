// The cat, seen from above: a spine from nose to tail root, a tail and four paws of its own. Every
// screen cell near it is tested against them and drawn as a glyph tile.
// A species module for the engine (see `species` in ascii-cat.js).
import {
  TAU, clamp, rand, randGap, smoothstep, angleDiff, mix, shade, packRgb, hash3, valueNoise, lineGlyph, repel, compact,
} from "./util.js";

// ─── constants ──────────────────────────────────────────────────────────────
const FUR_GLYPHS = "\"+=*%#&";               // sparse in light, dense in shadow
const SUBSAMPLES = [0.25, 0.25, 0.75, 0.25, 0.25, 0.75, 0.75, 0.75];
const NODES = 15;                            // spine samples, nose first, tail root last
const NECK = 4;                              // nodes 0..NECK are the head, held straight and turned as one
const S_NECK = NECK / (NODES - 1);
const TAIL = 12;                             // tail samples, root first
const TAIL_LEN = 0.8;                       // × body length
/** Most a spine joint may bend, in radians: cats are bendy. */
const MAX_BEND = 0.26;
const SHOULDER = 0.36, HIP = 0.84;           // where the legs are, along the spine
/** Walking pace, body lengths a second. */
const WALK = 0.36;
/** Curled asleep, the spine lies on a ring this many radians round. */
const SWEEP = 5.6;
const MAX_CATS = 6;
const HEAR_RANGE = 700;                      // a treat landing inside this is heard
/** Mean seconds between one cat's zoomies: with a few cats, one every minute or two. */
const ZOOM_GAP = 300;
/** Odds that two cats who meet, both wanting company, start something. */
const PLAY_ODDS = 0.8;

/**
 * What a cat can be up to. Each picks its next mood at random, never the one it just had; one
 * without a `weight` is only ever started by something.
 *   weight(cat)  odds of picking it        secs, speed  how long, and × walking pace
 *   social       still up for company      rest         needs a quiet spot first; it stays put
 *   brisk        speeds up and stops like a sprint, not a stroll
 */
const MOODS = {
  walk:    { weight: () => 3, secs: [5, 14], speed: [0.8, 1.1], social: true },
  explore: { weight: (k) => 1.5 * k.energy * (k.lively ? 1.5 : 1), secs: [8, 18], speed: [1.15, 1.45], social: true },
  follow:  { weight: (k) => (k.kitten ? 2.5 : k.clingy ? 2.2 : 0.7), secs: [8, 16], speed: [0.9, 1.25] },
  sit:     { weight: () => 2.2, secs: [5, 14], rest: true, social: true },
  groom:   { weight: () => 1.1, secs: [5, 10], rest: true },
  loaf:    { weight: (k) => 1.2 / k.energy, secs: [10, 25], rest: true },
  sleep:   { weight: (k) => (4 * k.tired * k.tired) / k.energy, secs: [25, 70], rest: true },
  // Only ever started by something:
  stretch: { secs: [1.8, 2.6] },                          // waking up
  search:  { secs: [3, 7], speed: [0.45, 0.7] },          // nose down where the treat was
  eat:     { secs: [1.1, 2] },
  greet:   { secs: [2.5, 4], speed: [0.6, 0.8] },         // nose to nose
  chase:   { secs: [5, 10], speed: [2.6, 3.4], brisk: true },
  tussle:  { secs: [4, 8], speed: [1.6, 2.2], brisk: true },
  zoomies: { secs: [4, 9], speed: [3.6, 4.4], brisk: true },
  hunt:    { secs: [10, 35] },                            // the laser dot
  visit:   { secs: [12, 30], speed: [0.9, 1.2] },         // comes to sit by the pointer (a clingy one)
  flee:    { secs: [1, 1.8], speed: [3.8, 4.4], brisk: true },
};
const TRAVEL = new Set(["walk", "explore", "follow", "search", "chase", "tussle", "zoomies", "visit"]);

// what a point of the cat is
const F_FUR = 1, F_EAR_IN = 2, F_WHISKER = 3;
const P_HEAD = 0, P_BODY = 1, P_TAIL = 2, P_PAW = 3;

/** Cat colours per theme, merged into the palette (keys must not clash with other species). */
const COLORS = {
  dark: {
    catSilver: [204, 206, 214],
    catSilverDark: [58, 57, 64],
    catSilverPale: [226, 227, 232],
    catWhite: [246, 244, 240],
    catPink: [238, 156, 164],
    catBrick: [206, 128, 118],
    catEar: [222, 160, 166],
    catHazel: [196, 204, 104],
    catPupil: [14, 14, 18],
    catWhisker: [236, 232, 226],
  },
  light: {
    catSilver: [132, 134, 142],
    catSilverDark: [30, 29, 34],
    catSilverPale: [176, 177, 182],
    catWhite: [214, 212, 208],
    catPink: [222, 118, 132],
    catBrick: [186, 98, 88],
    catEar: [214, 134, 142],
    catHazel: [150, 156, 40],
    catPupil: [20, 18, 22],
    catWhisker: [96, 92, 88],
  },
};

/**
 * The two cats, American shorthairs both, silver with black classic tabby markings: three lines
 * down the spine, a butterfly over the shoulders, a bullseye on each flank, an M on the forehead,
 * rings down the tail to a black tip. `bold` is how heavy the markings run; `white` gives a white
 * muzzle, chest, belly and paws.
 *
 * Each has her own temperament, as ranges the cat's traits are drawn from, and flags:
 *   lively   up and about: rests less, gets the zoomies more, walks a little quicker
 *   greedy   hungry again soon, never full, hears a treat from anywhere and wakes for one
 *   clingy   comes to sit by the pointer when it rests on the page; keeps close to the other cat
 *   playful  can't leave the laser dot alone, and is forever starting a game with the other cat
 */
const COATS = {
  silver: {
    fur: "catSilver", dark: "catSilverDark", pale: "catSilverPale", bold: 1, eye: "catHazel", nose: "catBrick", size: [0.9, 0.96],
    temper: { energy: [1.3, 1.45], appetite: [0.95, 1], curiosity: [0.45, 0.65], sociable: [0.4, 0.6], lively: true, greedy: true },
  },
  silverWhite: {
    fur: "catSilver", dark: "catSilverDark", pale: "catSilverPale", bold: 1.3, white: true, eye: "catHazel", nose: "catPink", size: [1.02, 1.08],
    temper: { energy: [0.85, 1], appetite: [0.55, 0.7], curiosity: [0.9, 1], sociable: [0.9, 1], clingy: true, playful: true },
  },
};

// ─── outline: everything as a fraction of body length ───────────────────────
const HEAD_C = 0.15, HEAD_W = 0.225;               // head centre along the spine, and its half width
/**
 * Top-down half width: a big round head wider than the neck behind it, shoulders, an even belly
 * and hips, a round rump. Not pear-shaped, and no pointed snout: that reads as a mouse.
 */
function halfWidth(s) {
  if (s < 0 || s >= 1) return 0;
  // A broad, blunt-muzzled head, not a wedge: a superellipse, full in the cheeks and flat at the front.
  const u = Math.abs(s - HEAD_C) / HEAD_C;
  const head = u < 1 ? HEAD_W * (1 - u ** 2.6) ** (1 / 2.6) : 0;
  let body = 0;
  if (s < 0.2) body = 0;
  else if (s < 0.45) body = 0.09 + 0.09 * smoothstep(0.24, 0.45, s);
  else if (s < 0.7) body = 0.18 + 0.01 * smoothstep(0.45, 0.7, s);
  else if (s < 0.88) body = 0.19 - 0.01 * smoothstep(0.7, 0.88, s);
  else body = 0.18 * Math.sqrt(1 - ((s - 0.88) / 0.12) ** 2);
  return Math.max(head, body);
}

/** Half width with the pose on it: a sitting cat's haunches spread, a sleeping one breathes. */
function width(k, s) {
  let w = halfWidth(s);
  if (s < S_NECK + 0.02) return k.kitten ? w * 1.12 : w;
  w *= 1 + 0.32 * k.sit * smoothstep(0.5, 0.82, s) + 0.12 * k.lie + 0.06 * k.curl - 0.08 * k.crouch;
  return w * (1 + 0.03 * k.curl * Math.sin(k.breath));
}

/** The tail's half width: thick and even to a round tip, not a thin taper; puffed up when scared. */
function tailWidth(k, s) {
  if (s < 0 || s > 1) return 0;
  let w = (0.058 - 0.008 * s) * (1 + 0.8 * k.puff) * (k.kitten ? 1.15 : 1);
  if (s > 0.9) w *= Math.sqrt(1 - ((s - 0.9) / 0.1) ** 2);
  return w;
}

/**
 * Ears: big triangles at the front corners of the head, tips out level with the nose like a drawn cat's;
 * laid flat they point back. 1 outer fur, 2 the pink inside, 0 neither.
 */
function earAt(k, s, a) {
  const z = k.kitten ? 1.12 : 1, flat = k.earFlat;
  const bx = 0.07, by = 0.09 * z, ox = 0.25, oy = 0.2 * z;
  const tx = -0.01 + 0.3 * flat, ty = (0.29 - 0.03 * flat) * z;
  if (!inTriangle(s, a, bx, by, ox, oy, tx, ty)) return 0;
  // The inside of the ear, the triangle shrunk toward its middle.
  const cx = (bx + ox + tx) / 3, cy = (by + oy + ty) / 3, f = 1 / 0.5;
  return inTriangle(cx + (s - cx) * f, cy + (a - cy) * f, bx, by, ox, oy, tx, ty) ? 2 : 1;
}

function inTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

const EYE_S = 0.09, EYE_A = 0.075;

/** Whiskers: three a side, fanning out from the muzzle. Returns the one hit's direction, or null. */
const WHISKERS = [0.25, -0.15].map((phi) => ({ ds: -Math.sin(phi), da: Math.cos(phi) }));
function whiskerAt(k, s, a, thin) {
  const len = k.kitten ? 0.17 : 0.2, rs = 0.045, ra = 0.07;
  const ps = s - rs, pa = a - ra;
  for (const w of WHISKERS) {
    const t = ps * w.ds + pa * w.da;
    if (t < 0.02 || t > len) continue;
    if (Math.abs(ps * w.da - pa * w.ds) < thin) return w;
  }
  return null;
}

// ─── markings ───────────────────────────────────────────────────────────────
/**
 * Fur colour at a point of the cat, from its coat. `s`, `a`, `vn` in body space (along, off the
 * spine, signed), or along the tail; `across` 0 on the spine to 1 at the edge. Every band is at
 * least a cell wide at the sizes the cats are drawn, or it would flicker as they move.
 */
function furColor(P, k, part, s, a, vn, across) {
  const coat = COATS[k.coat];
  const fur = P[coat.fur], dark = P[coat.dark], pale = P[coat.pale], bold = coat.bold;
  // Ragged edges, so the markings read as fur rather than geometry.
  const n = (valueNoise(s * 6 + k.id * 7, vn * 9, k.id + 3) - 0.5) * 0.03;
  if (part === P_TAIL) return s > 0.84 || Math.sin(TAU * 4.5 * s + n * 30) > 0.3 - 0.2 * (bold - 1) ? dark : fur;
  if (part === P_PAW) return coat.white ? P.catWhite : pale;
  if (part === P_HEAD) {
    if (coat.white && s < 0.13 && a < 0.075 + (0.13 - s) * 0.5) return P.catWhite;
    if (s < 0.09 && a < 0.06) return pale;
    // The M: a line down the middle of the forehead and one each side, back over the crown.
    if (s > 0.1 && s < S_NECK + 0.02 && (a + n < 0.022 || Math.abs(a + n - 0.07) < 0.02)) return dark;
    return fur;
  }
  // White chest, and the white belly reaching well up the flanks.
  if (coat.white && (across > 0.68 - 0.12 * smoothstep(0.45, 0.85, s) || (s < 0.4 && across > 0.5))) return P.catWhite;
  const aa = a + n;
  // A broad dark line down the spine, with a thinner one each side.
  if (s > 0.32 && s < 0.96 && (aa < 0.03 * bold || (bold > 1 && s > 0.4 && Math.abs(aa - 0.085) < 0.016 * bold))) return dark;
  // The butterfly over the shoulders: a wing each side, sweeping back.
  if (s > 0.3 && s < 0.48 && aa > 0.1 && Math.abs(s - 0.36 - (aa - 0.1) * 0.7) < 0.03 * bold) return dark;
  // The bullseye on each flank: a dark blot inside a dark ring.
  const d = Math.hypot((s - 0.7) * 0.75, aa - 0.21);
  if (d < 0.04 * bold || Math.abs(d - 0.115) < 0.016 * bold) return dark;
  return fur;
}

// ─── life ───────────────────────────────────────────────────────────────────
/** One of each: whichever coat is on fewer cats. */
function pickCoat(world, species) {
  const names = Object.keys(COATS);
  const count = (name) => world.creatures.filter((c) => c.species === species && c.coat === name).length;
  return names.reduce((best, name) => (count(name) < count(best) ? name : best), names[Math.floor(Math.random() * names.length)]);
}

/** Add one cat; `offscreen` starts it just outside the edge, walking in. */
function spawn(world, species, { kitten = false, offscreen = false, mood = "walk" } = {}) {
  const W = world.width, H = world.height;
  const base = clamp(Math.min(W, H) * 0.27, 90, 245);
  const coat = pickCoat(world, species);
  const length = base * rand(...COATS[coat].size) * (kitten ? 0.6 : 1);
  const temper = COATS[coat].temper ?? {};
  const seg = length / (NODES - 1);
  let x = rand(W * 0.15, W * 0.85), y = rand(H * 0.15, H * 0.85), heading = rand(0, TAU);
  if (offscreen) {
    const edge = Math.floor(rand(0, 4));
    if (edge === 0) { x = -length * 0.3; y = rand(H * 0.2, H * 0.8); heading = 0; }
    else if (edge === 1) { x = W + length * 0.3; y = rand(H * 0.2, H * 0.8); heading = Math.PI; }
    else if (edge === 2) { x = rand(W * 0.2, W * 0.8); y = -length * 0.3; heading = Math.PI / 2; }
    else { x = rand(W * 0.2, W * 0.8); y = H + length * 0.3; heading = -Math.PI / 2; }
  } else {
    // Somewhere off the copy, so a cat asleep at load isn't lying under the text.
    for (let i = 0; i < 12; i++) {
      if (spotOk(world, null, x, y, length)) break;
      x = rand(W * 0.15, W * 0.85); y = rand(H * 0.15, H * 0.85);
    }
  }
  const nodes = new Float32Array(NODES * 2);
  for (let n = 0; n < NODES; n++) {
    nodes[n * 2] = x - Math.cos(heading) * seg * n;
    nodes[n * 2 + 1] = y - Math.sin(heading) * seg * n;
  }
  const k = {
    species,
    id: world.nextId++,
    coat,
    kitten,
    length,
    nodes,
    heading,
    speed: 0,
    turn: 0,
    turnRate: 0,
    wander: 0,
    curiosity: rand(...(temper.curiosity ?? [0.3, 1])),
    energy: (kitten ? 1.3 : 1) * rand(...(temper.energy ?? [0.75, 1.25])),
    appetite: rand(...(temper.appetite ?? [0.55, 1])),
    sociable: rand(...(temper.sociable ?? [0.3, 1])),
    lively: !!temper.lively,
    greedy: !!temper.greedy,
    clingy: !!temper.clingy,
    playful: !!temper.playful,
    nextVisit: rand(5, 20),
    social: rand(0, 0.6),
    hunger: rand(0.6, 1),
    tired: rand(0.1, 0.7),
    mood: "walk",
    moodUntil: 0,
    vMood: 1,
    then: null,
    goalX: 0,
    goalY: 0,
    goalAt: 0,
    pauseUntil: 0,
    nextPause: rand(2, 8),
    follow: null,
    it: false,
    spin: 1,
    pairSeed: 0,
    dashUntil: 0,
    dashV: 2,
    nextGlance: rand(2, 5),
    nextZoom: rand(30, ZOOM_GAP),
    lastDodge: 0,
    food: null,
    foodX: 0,
    foodY: 0,
    rush: 0,
    reactAt: 0,
    drive: 0,
    deaf: 0,
    wasEating: false,
    fleeX: 0,
    fleeY: 0,
    // the laser dot
    hp: "stalk",
    hpUntil: 0,
    pounceX: 0,
    pounceY: 0,
    pounceFrom: 0,
    huntCool: 0,
    nextNotice: 0,
    leaving: false,
    depth: 0.5,
    // pose, each 0..1, eased toward what the mood wants
    sit: 0, lie: 0, curl: 0, stretch: 0, crouch: 0, groom: 0, bat: 0, jump: 0,
    headTurn: 0, headLook: 0, nextLook: 0, headDown: 0,
    earFlat: 0, eyes: 1, wide: 0, blinkUntil: 0, nextBlink: rand(1, 5),
    tailUp: 0.5, tailSway: 0.2, tailCurl: 0, tailPhase: rand(0, TAU), tailFreq: 1.5, tipTwitch: 0, puff: 0,
    tailSide: Math.random() < 0.5 ? -1 : 1,
    gait: rand(0, TAU), wiggle: 0, lick: 0, swat: 0, breath: rand(0, TAU),
    groomSide: 1,
    curlSide: 1, curlSet: false, curlCx: 0, curlCy: 0, curlA: 0,
    zs: [],
    nextZ: 0,
    // render scratch
    spine: new Float32Array(NODES * 2),
    tail: new Float32Array(TAIL * 2),
    paws: new Float32Array(4 * 4),
  };
  world.creatures.push(k);
  setMood(world, k, mood, true);
  if (mood === "sleep") { setCurl(k); k.curl = 1; k.tailCurl = k.curlSide * 2.9; k.eyes = 0; }
  if (mood === "loaf") { k.lie = 1; k.tailCurl = k.tailSide * 3.4; }
  if (mood === "sit") { k.sit = 1; k.tailCurl = k.tailSide * 3.4; }
  return k;
}

/** How many cats: `count` grown-ups (the two of them, by default), plus any `kittens`. */
function wanted(world, { count = 2, kittens = 0 }) {
  return { adults: count, young: kittens };
}

function seed(world, species, config) {
  const { adults, young } = wanted(world, config);
  for (let i = 0; i < adults + young; i++) {
    // Arrive in the middle of things: some about, some already settled.
    const r = Math.random();
    const mood = r < 0.45 ? "walk" : r < 0.65 ? "sit" : r < 0.82 ? "loaf" : "sleep";
    spawn(world, species, { kitten: i >= adults, mood });
  }
}

/**
 * The window settled at a new size: cats walk in or out to suit it, never popping. Leavers are
 * called back first; new cats come in from off-screen; extras, the ones nearest an edge and not
 * after food, walk off it and are dropped once out of sight.
 */
function grow(world, species, config) {
  const { max = MAX_CATS } = config;
  const want = wanted(world, config);
  let room = max - world.creatures.filter((c) => c.species === species && !c.leaving).length;
  for (const kitten of [false, true]) {
    const mine = world.creatures.filter((c) => c.species === species && c.kitten === kitten);
    const staying = mine.filter((c) => !c.leaving);
    let need = (kitten ? want.young : want.adults) - staying.length;
    for (const k of mine) if (need > 0 && room > 0 && k.leaving) { k.leaving = false; need--; room--; }
    for (; need > 0 && room > 0; need--, room--) spawn(world, species, { kitten, offscreen: true });
    const edge = (k) => Math.min(k.nodes[0], world.width - k.nodes[0], k.nodes[1], world.height - k.nodes[1]) + (k.food ? 1e4 : 0);
    staying.sort((a, b) => edge(a) - edge(b));
    for (let i = 0; i < -need; i++) { staying[i].leaving = true; setMood(world, staying[i], "walk", true); }
  }
}

/**
 * A treat hit the floor. Every cat in earshot hears it and comes, each after its own beat: nearer,
 * hungrier and bolder ones first; a sleeping one is slow to bother, if it does at all.
 */
function landed(world, species, f) {
  const t = world.time;
  let nearest = null, nearestD = Infinity;
  for (const k of world.creatures) {
    if (k.species !== species) continue;
    const d = Math.hypot(k.nodes[0] - f.x, k.nodes[1] - f.y);
    if (d < nearestD && k.mood !== "sleep") { nearest = k; nearestD = d; }
    if (d >= HEAR_RANGE) continue;
    if (k.food) k.rush = Math.max(k.rush, k.appetite * k.hunger);
    else if (k.reactAt <= t && t > k.deaf) {
      const sleepy = (k.mood === "sleep" ? 1 : k.mood === "loaf" ? 0.4 : 0) * (k.greedy ? 0.3 : 1);
      // A greedy one always wants it, and is off before the others have looked up.
      const drive = k.greedy ? rand(0.85, 1) : clamp(k.appetite * k.hunger * rand(0.75, 1.2) - 0.25 * sleepy, 0, 1);
      // A full or sleepy one may let it go; it still takes a treat it walks past.
      if (drive < 0.45 && (d > HEAR_RANGE * 0.3 || sleepy) && Math.random() < 0.75) { k.deaf = t + rand(6, 14); continue; }
      k.drive = drive;
      k.reactAt = t + (0.15 + 0.6 * (d / HEAR_RANGE) + 1.1 * (1 - drive) + 0.3 * (1 - k.curiosity) + 1.4 * sleepy + rand(0, 0.4)) * (k.greedy ? 0.5 : 1);
    }
  }
  // Nobody within earshot: the nearest awake cat still comes, a beat later, so a toss is never ignored.
  if (nearest && nearestD >= HEAR_RANGE && !nearest.food && nearest.reactAt <= t) { nearest.reactAt = t + 0.8; nearest.drive = 0.5; }
}

/** A treat left lying catches someone's eye sooner or later: the nearest cat awake and not after one. */
function lying(world, species, f) {
  const t = world.time;
  if (!f.noticed && t - f.born > 8 && !world.creatures.some((k) => k.species === species && k.food === f)) {
    f.noticed = true;
    let idle = null, idleD = Infinity;
    for (const k of world.creatures) {
      if (k.species !== species || k.food || k.mood === "sleep") continue;
      const d = Math.hypot(k.nodes[0] - f.x, k.nodes[1] - f.y);
      if (d < idleD) { idle = k; idleD = d; }
    }
    if (idle) { idle.reactAt = t + 0.3; idle.drive = Math.max(0.4, idle.appetite * idle.hunger); idle.deaf = 0; }
  }
}

// ─── behaviour ──────────────────────────────────────────────────────────────
/** Scratch: what the cat wants this step. */
const want = { dx: 0, dy: 0, speed: 0, radius: 0.55, snap: 2.5 };
const PUSH = { x: 0, y: 0 };

function step(world, k, dt) {
  const W = world.width, H = world.height, ptr = world.pointer, time = world.time;
  const L = k.length, nodes = k.nodes;
  const hx = nodes[0], hy = nodes[1];
  const walk = L * WALK * (k.kitten ? 1.2 : 1) * (k.lively ? 1.12 : 1);

  k.hunger = Math.min(1, k.hunger + dt / (k.greedy ? 70 : 150));
  k.social = Math.min(1, k.social + dt / (k.playful ? 100 : 200));
  k.tired = clamp(k.tired + dt * (k.mood === "sleep" ? -1 / 45 : k.mood === "loaf" ? -1 / 150 : 1 / (220 * k.energy)), 0, 1);
  if (k.reactAt && time >= k.reactAt) { k.rush = Math.max(k.rush, k.drive); k.reactAt = 0; }

  // ── what to do ──
  let food = null;
  if (!k.leaving && k.reactAt <= time && k.mood !== "eat" && k.mood !== "flee") {
    // A greedy one spots a treat from much further off, and smells one even asleep.
    const range = k.rush > 0 || k.mood === "search" || (k.greedy && k.mood !== "sleep") ? Infinity
      : k.mood === "sleep" ? L * (k.greedy ? 1.5 : 0.3) : time < k.deaf ? L * 0.7 : L * (k.greedy ? 5 : 2.4);
    food = pickFood(world, k, hx, hy, range);
    // Up and off after it, whatever it was doing.
    if (food && !TRAVEL.has(k.mood)) setMood(world, k, "walk", true);
  } else k.food = null;
  if (k.wasEating && !food && k.mood !== "eat" && k.mood !== "flee") {
    // The treat is gone from under its nose: it noses about for more.
    setMood(world, k, "search", true);
  }
  k.wasEating = !!food;
  if (food) { k.foodX = food.x; k.foodY = food.y; }

  const laser = world.laser && ptr.active;
  const dotD = laser ? Math.hypot(ptr.x - hx, ptr.y - hy) : Infinity;
  if (!food && laser && time > k.nextNotice) {
    k.nextNotice = time + rand(0.3, 0.9);
    // Two after the dot at once is plenty: the rest sit it out and watch.
    const busy = k.mood === "hunt" || k.mood === "eat" || k.mood === "flee" || k.leaving || time < k.huntCool ||
      world.creatures.filter((o) => o.species === k.species && o.mood === "hunt").length >= 2;
    const moving = time - ptr.movedAt < 0.6;
    const reach = L * (2 + 5 * k.curiosity) * (k.playful ? 1.4 : 1) * (k.mood === "sleep" ? 0.25 : k.mood === "loaf" ? 0.6 : 1);
    if (!busy && moving && dotD < reach && Math.random() < (k.playful ? 0.95 : 0.3 + 0.5 * k.curiosity)) {
      setMood(world, k, "hunt", true);
      k.hp = "stalk";
      if (k.playful) k.moodUntil += (k.moodUntil - time) * 0.6;
    }
  }
  // A clingy one comes over to wherever the pointer has come to rest, and sits by it.
  if (!food && k.clingy && ptr.active && time > k.nextVisit && time - ptr.movedAt > 1.5 && free(k) && k.mood !== "visit") {
    k.nextVisit = time + rand(25, 60);
    if (Math.hypot(ptr.x - hx, ptr.y - hy) < Math.hypot(W, H) * 0.8) setMood(world, k, "visit", true);
  }

  if (!food && k.mood !== "hunt" && time > k.moodUntil) nextMood(world, k);
  if (!food && TRAVEL.has(k.mood) && !k.leaving && !k.then) {
    // Now and then, out of nowhere, it tears off across the room.
    if (time > k.nextZoom) {
      k.nextZoom = time + randGap(ZOOM_GAP / k.energy * (k.lively ? 0.5 : 1), 30);
      if (free(k) && inOpen(world, k)) zoomies(world, k);
    }
    if (time > k.nextGlance) glance(world, k);
  }
  if (k.mood === "hunt") hunt(world, k, laser, dotD);

  // ── where to, how fast ──
  const w = want;
  w.dx = Math.cos(k.heading); w.dy = Math.sin(k.heading);
  w.speed = 0; w.radius = 0.55; w.snap = 2.5;
  const m = k.mood, M = MOODS[m];
  let look = null, still = false;
  if (m === "flee") {
    const ox = hx - k.fleeX, oy = hy - k.fleeY, d = Math.hypot(ox, oy) || 1;
    w.dx += (ox / d) * 3; w.dy += (oy / d) * 3;
    w.speed = walk * k.vMood; w.radius = 0.3; w.snap = 8;
  } else if (m === "eat") {
    still = true; w.snap = 6;
  } else if (food) {
    const tx = food.x - hx, ty = food.y - hy, d = Math.hypot(tx, ty) || 1;
    const closing = clamp(1 - d / (L * 1.5), 0, 1);
    w.dx += (tx / d) * (3 + 4 * closing); w.dy += (ty / d) * (3 + 4 * closing);
    // A hungry cat runs for it, a full one strolls over; close in, it slows to take it.
    w.speed = Math.min(walk * (1 + 2.6 * k.rush * k.rush), walk * (0.5 + 2.2 * d / L));
    w.radius = 0.28; w.snap = 4;
    look = Math.atan2(ty, tx);
  } else if (m === "hunt") {
    const tx = ptr.x - hx, ty = ptr.y - hy, d = dotD || 1;
    look = Math.atan2(ty, tx);
    if (k.hp === "pounce") {
      const px = k.pounceX - hx, py = k.pounceY - hy, pd = Math.hypot(px, py) || 1;
      w.dx += (px / pd) * 6; w.dy += (py / pd) * 6;
      w.speed = walk * 4.6; w.radius = 0.9; w.snap = 14;
    } else if (k.hp === "stalk") {
      w.dx += (tx / d) * 3; w.dy += (ty / d) * 3;
      // Far off, it runs to catch up; close, it creeps in low.
      w.speed = d > L * 2.5 ? clamp(ptr.speed * 1.1, walk * 1.8, walk * 3.8) : walk * (0.35 + 0.35 * clamp((d - L * 1.4) / L, 0, 1));
      w.radius = 0.35; w.snap = d > L * 2.5 ? 4 : 3;
    } else {
      // Crouched or batting: it only shuffles round to keep facing the dot.
      w.dx += (tx / d) * 3; w.dy += (ty / d) * 3;
      const off = Math.abs(angleDiff(k.heading, look));
      w.speed = k.hp === "crouch" && off > 0.35 ? walk * 0.15 : 0;
      w.radius = 0.2; w.snap = 6;
      still = w.speed === 0;
    }
  } else if (M.rest || m === "stretch") {
    still = true; w.snap = 3;
  } else {
    // Getting about: a wandering heading, a goal if the mood has one, and pauses to sniff.
    k.wander = clamp(k.wander + (Math.random() - 0.5) * 2 * Math.sqrt(dt / 60), -0.8, 0.8);
    const roam = m === "explore" || m === "zoomies" ? 0.3 : 0.6;
    w.dx += Math.cos(k.heading + k.wander) * roam;
    w.dy += Math.sin(k.heading + k.wander) * roam;
    w.speed = walk * k.vMood;
    if (M.brisk) { w.snap = 5; w.radius = 0.35; }
    const goal = moodGoal(world, k);
    if (goal === STOP) { w.speed = 0; still = true; }
    else if (goal) {
      const tx = goal.x - hx, ty = goal.y - hy, d = Math.hypot(tx, ty) || 1;
      const pull = k.follow || M.brisk ? 2.4 : 1.4;
      w.dx += (tx / d) * pull; w.dy += (ty / d) * pull;
      if (m === "follow") w.speed *= 1 + clamp((d - L * 0.5) / L, -0.6, 0.6);
    }
    if (m === "walk" && !k.then && !k.leaving) {
      if (time > k.nextPause) { k.pauseUntil = time + rand(0.8, 2.6); k.nextPause = k.pauseUntil + rand(3, 10); }
      if (time < k.pauseUntil) { w.speed = 0; still = true; }
    }
    if (time < k.dashUntil) w.speed = walk * k.dashV;
  }

  // Others: keep out of each other's way, and running full tilt into a resting one gets it a fright.
  if (!still) {
    for (const o of world.creatures) {
      if (o === k || o.species !== k.species) continue;
      if (Math.abs(o.nodes[0] - hx) > (L + o.length) * 1.2 || Math.abs(o.nodes[1] - hy) > (L + o.length) * 1.2) continue;
      let worst = 0, nx = 0, ny = 0;
      for (let i = 0; i < NODES * 0.6; i += 2) {
        const mx = nodes[i * 2], my = nodes[i * 2 + 1];
        const myR = halfWidth(i / (NODES - 1)) * L;
        for (let n = 0; n < NODES; n += 2) {
          const ox = mx - o.nodes[n * 2], oy = my - o.nodes[n * 2 + 1];
          const d = Math.hypot(ox, oy) || 1e-3;
          const clearance = (myR + halfWidth(n / (NODES - 1)) * o.length) * (food || k.follow === o ? 1.05 : 1.3);
          const pen = 1 - d / clearance;
          if (pen > worst) { worst = pen; nx = ox / d; ny = oy / d; }
        }
      }
      if (worst > 0) {
        w.dx += nx * worst * 5; w.dy += ny * worst * 5;
        if (worst > 0.5 && k.speed > walk * 1.8 && MOODS[o.mood].rest && time - o.lastDodge > 6 && o.follow !== k) {
          o.lastDodge = time;
          spook(world, o, hx, hy);
        }
      }
    }
  }

  // Off-stage: one the room no longer has room for walks out over the nearest edge.
  if (k.leaving) {
    const edges = [[hx, -1, 0], [W - hx, 1, 0], [hy, 0, -1], [H - hy, 0, 1]];
    const [, ox, oy] = edges.reduce((a, b) => (b[0] < a[0] ? b : a));
    let seen = false;
    const mg = L * 0.2;
    for (let n = 0; n < NODES && !seen; n += 2) {
      const x = nodes[n * 2], y = nodes[n * 2 + 1];
      seen = x > -mg && x < W + mg && y > -mg && y < H + mg;
    }
    if (!seen) k.gone = true;
    w.dx += ox * 3; w.dy += oy * 3;
    w.speed = Math.max(w.speed, walk); still = false;
  }
  // Walls: look ahead and turn along them in good time; past the edge, always head back in.
  const lookAhead = L * (food || m === "hunt" ? 0.3 : 0.7);
  const ax = hx + Math.cos(k.heading) * lookAhead, ay = hy + Math.sin(k.heading) * lookAhead;
  const ex = Math.max(0, -ax) - Math.max(0, ax - W), ey = Math.max(0, -ay) - Math.max(0, ay - H);
  const wall = k.leaving || still ? 0 : clamp(Math.hypot(ex, ey) / (L * 0.5), 0, 1);
  if (wall > 0) {
    const d = Math.hypot(ex, ey), nx = ex / d, ny = ey / d;
    const side = Math.sign(-ny * Math.cos(k.heading) + nx * Math.sin(k.heading) || k.wander) || 1;
    w.dx += (nx - ny * side * 0.6) * wall * 3;
    w.dy += (ny + nx * side * 0.6) * wall * 3;
  }
  const over = Math.max(-hx, hx - W, -hy, hy - H);
  if (over > 0 && !k.leaving) {
    if (still) { setMood(world, k, "walk", true); still = false; }
    const g = clamp(over / (L * 0.3), 0, 1) * 3.5;
    const toX = W / 2 - hx, toY = H / 2 - hy, d = Math.hypot(toX, toY) || 1;
    w.dx += (toX / d) * g; w.dy += (toY / d) * g;
    w.speed = Math.max(w.speed, walk * 1.3);
  }
  // Round page content rather than across it; food and the laser can still lure a cat over.
  if (!still) {
    repel(world.avoid, hx, hy, L * 0.4, PUSH);
    const yieldTo = (food || m === "hunt" ? 0.5 : 1.8) * (over > 0 ? 0 : 1 - wall);
    w.dx += PUSH.x * yieldTo; w.dy += PUSH.y * yieldTo;
  }

  // ── turn and move ──
  const desired = Math.atan2(w.dy, w.dx);
  let err = angleDiff(k.heading, desired);
  if (Math.abs(err) > 2.6 && k.turnRate * err < 0 && Math.abs(k.turnRate) > 0.05) err -= Math.sign(err) * TAU;
  const radius = w.radius * (wall > 0 ? 0.7 : 1);
  const maxRate = still ? 0 : Math.min(6, Math.max(k.speed / (radius * L), w.speed > 0 ? 1.3 : 0));
  const wantRate = maxRate * clamp(err / 0.5, -1, 1);
  k.turnRate += (wantRate - k.turnRate) * Math.min(1, dt * (m === "flee" ? 14 : 5));
  const turned = clamp(k.turnRate * dt, -Math.abs(err), Math.abs(err));
  k.heading += turned;
  k.turn += (turned / dt - k.turn) * Math.min(1, dt * 3);
  k.speed = Math.max(0, k.speed + (w.speed - k.speed) * Math.min(1, dt * w.snap));
  if (still && k.speed < 1) k.speed = 0;

  nodes[0] += Math.cos(k.heading) * k.speed * dt;
  nodes[1] += Math.sin(k.heading) * k.speed * dt;
  // Follow-the-leader: each node trails the one ahead, bending no more than MAX_BEND.
  const seg = L / (NODES - 1);
  let prevAngle = k.heading + Math.PI;
  for (let n = 1; n < NODES; n++) {
    const px = nodes[(n - 1) * 2], py = nodes[(n - 1) * 2 + 1];
    let angle = Math.atan2(nodes[n * 2 + 1] - py, nodes[n * 2] - px);
    angle = prevAngle + clamp(angleDiff(prevAngle, angle), -MAX_BEND, MAX_BEND);
    nodes[n * 2] = px + Math.cos(angle) * seg;
    nodes[n * 2 + 1] = py + Math.sin(angle) * seg;
    prevAngle = angle;
  }

  separate(world, k, still);

  // Paws: a walk, breaking into a gallop at speed; each paw that comes down leaves a print.
  const lastGait = k.gait;
  k.gait += (k.speed * dt) / (L * 0.55) * TAU;
  if (k.speed > walk * 0.2 && k.jump < 0.1 && k.lie + k.curl < 0.3) {
    const gallop = smoothstep(walk * 1.6, walk * 2.6, k.speed);
    for (let j = 0; j < 4; j++) {
      const off = gaitOffset(j, gallop);
      const before = Math.floor((lastGait + off - Math.PI / 2) / TAU), after = Math.floor((k.gait + off - Math.PI / 2) / TAU);
      if (before === after) continue;
      const front = j < 2, side = j % 2 ? -1 : 1;
      at(nodes, NODES, front ? SHOULDER - 0.1 : HIP - 0.1, side * (front ? 0.11 : 0.12), L, SPOT);
      world.prints.push({ x: SPOT.x, y: SPOT.y, born: time });
    }
  }

  // Treats at the mouth get eaten, one at a time, sitting there chewing.
  if (food && m !== "eat") {
    const mouthR = L * 0.1 + 6;
    const fx = Math.cos(k.heading), fy = Math.sin(k.heading);
    const ox = food.x - nodes[0], oy = food.y - nodes[1], d2 = ox * ox + oy * oy;
    if (d2 < mouthR * mouthR || (d2 < 2.5 * mouthR * mouthR && ox * fx + oy * fy > 0.7 * Math.sqrt(d2))) {
      compact(world.treats, (f) => f !== food);
      world.crumbs.push({ x: food.x, y: food.y, born: time });
      k.food = null;
      k.wasEating = false;
      setMood(world, k, "eat", true);
      k.rush = Math.min(1, k.rush + 0.15 * k.hunger);
      // A greedy one is never really full.
      k.hunger = k.greedy ? Math.max(0.6, k.hunger - 0.05) : Math.max(0.2, k.hunger - 0.18);
    }
  }
  if (!food && m !== "search") k.rush = Math.max(0, k.rush - dt * 0.5);
  if (m === "search") k.rush = Math.max(0, k.rush - dt * 0.12);

  pose(world, k, dt, laser, dotD, look, food);
}

/**
 * Bodies don't pass through each other: a cat that has walked into another is moved back out,
 * whole. One standing still is left to the one on the move; two on the move, or two standing
 * still, share it. Tussling, they may tangle.
 */
function separate(world, k, still) {
  const L = k.length, nodes = k.nodes;
  let px = 0, py = 0;
  for (const o of world.creatures) {
    if (o === k || o.species !== k.species) continue;
    if (Math.abs(o.nodes[14] - nodes[14]) > (L + o.length) || Math.abs(o.nodes[15] - nodes[15]) > (L + o.length)) continue;
    const oStill = o.speed < 1;
    if (still && !oStill) continue;
    const share = still || !oStill ? 0.5 : 1;
    const loose = k.mood === "tussle" && o.follow === k ? 0.55 : 0.85;
    let bx = 0, by = 0, deepest = 0;
    circles(o, CIRCLES);
    circles(k, MINE);
    for (let i = 0; i < MINE.n; i++) {
      for (let c = 0; c < CIRCLES.n; c++) {
        const ox = MINE.x[i] - CIRCLES.x[c], oy = MINE.y[i] - CIRCLES.y[c], d = Math.hypot(ox, oy) || 1e-3;
        const pen = (MINE.r[i] + CIRCLES.r[c]) * loose - d;
        if (pen > deepest) { deepest = pen; bx = ox / d; by = oy / d; }
      }
    }
    px += bx * deepest * share;
    py += by * deepest * share;
  }
  if (!px && !py) return;
  // A fraction of the overlap a step: out within a few frames, never a jump.
  px *= 0.3; py *= 0.3;
  for (let n = 0; n < NODES; n++) { nodes[n * 2] += px; nodes[n * 2 + 1] += py; }
  k.curlCx += px; k.curlCy += py;
}

/** A cat's body as circles: along its spine, or one round ball when curled up asleep. */
const CIRCLES = { n: 0, x: new Float32Array(8), y: new Float32Array(8), r: new Float32Array(8) };
const MINE = { n: 0, x: new Float32Array(8), y: new Float32Array(8), r: new Float32Array(8) };
function circles(o, out) {
  const L = o.length;
  if (o.curl > 0.5 && o.curlSet) {
    out.n = 1; out.x[0] = o.curlCx; out.y[0] = o.curlCy; out.r[0] = L * 0.38;
    return;
  }
  out.n = 0;
  for (let i = 0; i < NODES; i += 2) {
    out.x[out.n] = o.nodes[i * 2]; out.y[out.n] = o.nodes[i * 2 + 1];
    out.r[out.n] = halfWidth(i / (NODES - 1)) * L * (1 + 0.2 * (o.sit + o.lie));
    out.n++;
  }
}

/** Phase offset of paw j (front left, front right, hind left, hind right): a walk, or a gallop. */
function gaitOffset(j, gallop) {
  const walkOff = [0.25, 0.75, 0, 0.5][j], gallopOff = [0, 0.1, 0.55, 0.65][j];
  return (walkOff + (gallopOff - walkOff) * gallop) * TAU;
}

/** The point `lat` (signed, × L) off the spine at `s` along it, into `out`; s < 0 runs on ahead. */
const SPOT = { x: 0, y: 0, tx: 1, ty: 0 };
function at(arr, count, s, lat, L, out) {
  const f = s * (count - 1);
  const i = clamp(Math.floor(f), 0, count - 2), u = f - i;
  const ax = arr[i * 2], ay = arr[i * 2 + 1], bx = arr[i * 2 + 2], by = arr[i * 2 + 3];
  let tx = bx - ax, ty = by - ay;
  const len = Math.hypot(tx, ty) || 1;
  tx /= len; ty /= len;
  out.x = ax + (bx - ax) * u - ty * lat * L;
  out.y = ay + (by - ay) * u + tx * lat * L;
  out.tx = tx; out.ty = ty;
  return out;
}

/** Ease the pose toward what the mood wants: sitting, lying, curled, crouched, the head, tail, ears and eyes. */
function pose(world, k, dt, laser, dotD, look, food) {
  const time = world.time, m = k.mood, L = k.length, walk = L * WALK;
  const slow = k.speed < walk * 0.3;
  const ease = (v, to, rate) => v + (to - v) * Math.min(1, dt * rate);

  const sit = slow && (m === "sit" || m === "groom" || m === "visit") ? 1 : 0;
  const lie = slow && m === "loaf" ? 1 : 0;
  const curl = slow && m === "sleep" ? 1 : 0;
  if (curl && !k.curlSet) setCurl(k);
  if (!curl && k.curl < 0.02) k.curlSet = false;
  const quick = m === "flee" || food ? 8 : 1;
  k.sit = ease(k.sit, sit, 2.5 * quick);
  k.lie = ease(k.lie, lie, 1.6 * quick);
  k.curl = ease(k.curl, curl, (curl ? 0.7 : 2) * quick);
  const stretching = m === "stretch" && time < k.moodUntil - 0.5 ? 1 : 0;
  k.stretch = ease(k.stretch, stretching, 3);
  const crouch = m === "hunt" && (k.hp === "crouch" || (k.hp === "stalk" && dotD < L * 2.5)) ? (k.hp === "crouch" ? 1 : 0.6)
    : m === "tussle" && tusslePause(world, k) ? 0.6 : 0;
  k.crouch = ease(k.crouch, crouch, 5);
  k.groom = ease(k.groom, m === "groom" && k.sit > 0.7 ? 1 : 0, 3);
  const bat = (m === "hunt" && k.hp === "bat") || (m === "tussle" && tusslePause(world, k)) ? 1 : 0;
  k.bat = ease(k.bat, bat, 6);
  if (m === "hunt" && k.hp === "pounce") {
    const p = clamp((time - k.pounceFrom) / Math.max(0.05, k.hpUntil - k.pounceFrom), 0, 1);
    k.jump = Math.sin(p * Math.PI);
  } else k.jump = ease(k.jump, 0, 10);
  k.wiggle += dt * (k.crouch > 0.8 ? 14 : 0);
  k.lick += dt * 5;
  k.swat += dt * 9;
  k.breath += dt * (k.curl > 0.5 ? 1.5 : 3);

  // Head: where it looks, relative to the body.
  if (look === null) {
    if (laser && dotD < L * 7 && m !== "sleep" && k.speed < walk * 1.5) look = Math.atan2(world.pointer.y - k.nodes[1], world.pointer.x - k.nodes[0]);
    else if (m === "visit" && world.pointer.active) look = Math.atan2(world.pointer.y - k.nodes[1], world.pointer.x - k.nodes[0]);
    else if ((m === "greet" || m === "follow" || m === "tussle") && k.follow) look = Math.atan2(k.follow.nodes[1] - k.nodes[1], k.follow.nodes[0] - k.nodes[0]);
  }
  const body = Math.atan2(k.nodes[NECK * 2 + 1] - k.nodes[(NECK + 1) * 2 + 1], k.nodes[NECK * 2] - k.nodes[(NECK + 1) * 2]);
  if (look !== null) k.headLook = clamp(angleDiff(body, look), -1.2, 1.2);
  else if (time > k.nextLook) {
    // Idle: glance about, more while sitting than while walking.
    const sitting = k.sit + k.lie > 0.5;
    k.headLook = m === "sleep" ? 0 : sitting ? rand(-1, 1) * (Math.random() < 0.3 ? 0 : 1) : rand(-0.3, 0.3);
    k.nextLook = time + (sitting ? rand(1.2, 4.5) : rand(2, 6));
  }
  k.headTurn = ease(k.headTurn, k.curl > 0.3 ? 0 : k.headLook, k.crouch > 0.5 || m === "hunt" ? 10 : 5);
  const sniff = m === "search" || (m === "walk" && time < k.pauseUntil && k.id % 2 === 0) ? 0.5 : 0;
  const down = m === "eat" ? 0.55 + 0.12 * Math.sin(time * 9) : k.groom > 0.5 ? 0.25 + 0.2 * Math.sin(k.lick) : k.bat > 0.5 ? 0.25 : sniff;
  k.headDown = ease(k.headDown, down, 6);

  // Ears back when scared or rough-housing; a twitch now and then while resting.
  k.earFlat = ease(k.earFlat, m === "flee" ? 1 : m === "tussle" ? 0.6 : k.crouch > 0.8 ? 0.25 : 0, 6);

  // Eyes: shut asleep, heavy while loafing (a slow blink), wide on the hunt; blinks on their own clock.
  const open = m === "sleep" ? 0 : m === "loaf" || (m === "visit" && k.sit > 0.5) ? 0.5 + 0.5 * Math.sin(time * 0.8 + k.id) : k.groom > 0.5 ? 0.3 : 1;
  if (time > k.nextBlink) { k.blinkUntil = time + 0.14; k.nextBlink = time + rand(2, 7); }
  k.eyes = time < k.blinkUntil ? 0 : ease(k.eyes, open, 4);
  k.wide = ease(k.wide, m === "hunt" || m === "tussle" || m === "zoomies" ? 1 : 0, 4);

  // Tail.
  let up = 0.6, sway = 0.25, freq = 1.4, tcurl = 0.25 * k.tailSide, twitch = 0;
  const running = k.speed > walk * 1.6;
  if (m === "sleep" && k.curl > 0.3) { up = 0; sway = 0.02; freq = 0.5; tcurl = k.curlSide * 2.9; }
  else if (k.lie > 0.5) { up = 0; sway = 0.06; freq = 0.7; tcurl = k.tailSide * 3.4; }
  else if (k.sit > 0.5) { up = 0; sway = 0.08; freq = 0.8; tcurl = k.tailSide * 3.4; twitch = Math.sin(time * 0.7 + k.id) > 0.8 ? 0.6 : 0; }
  else if (m === "hunt") { up = 0; sway = 0.06; freq = 1; tcurl = 0; twitch = 1; }
  else if (m === "tussle" || m === "chase") { up = 0.2; sway = 0.7; freq = 4; tcurl = 0; }
  else if (m === "flee") { up = 0.5; sway = 0.3; freq = 3; tcurl = 0; }
  else if (running) { up = 0.15; sway = 0.12; freq = 2.5; tcurl = 0; }
  else if (m === "eat" || m === "search") { up = 0.35; sway = 0.3; freq = 1.8; }
  k.tailUp = ease(k.tailUp, up, 2);
  k.tailSway = ease(k.tailSway, sway, 2);
  k.tailFreq = ease(k.tailFreq, freq, 2);
  k.tailCurl = ease(k.tailCurl, tcurl, m === "sleep" ? 0.8 : 2);
  k.tipTwitch = ease(k.tipTwitch, twitch, 4);
  k.puff = ease(k.puff, m === "flee" ? 1 : 0, m === "flee" ? 10 : 0.6);
  k.tailPhase += dt * k.tailFreq * TAU * 0.5;

  // Asleep: a z drifts up now and then.
  if (m === "sleep" && k.curl > 0.8 && time > k.nextZ) {
    k.zs.push({ x: k.curlCx + L * 0.15, y: k.curlCy - L * 0.25, born: time });
    k.nextZ = time + rand(1.6, 2.8);
  }
  if (k.zs.length) compact(k.zs, (z) => time - z.born < 3);

  // Draw order: one lying down under one walking past, one leaping over everything.
  k.depth = (k.kitten ? 0.48 : 0.5) - 0.1 * Math.max(k.lie, k.curl) + 0.4 * k.jump;
}

/** Where a curling cat's ring lies: round its middle, turning the way it already bends. */
function setCurl(k) {
  const n = k.nodes, mid = 7;
  const beta = Math.atan2(n[(mid + 1) * 2 + 1] - n[mid * 2 + 1], n[(mid + 1) * 2] - n[mid * 2]);
  const bend = angleDiff(Math.atan2(n[3] - n[mid * 2 + 1], n[2] - n[mid * 2]), beta + Math.PI);
  k.curlSide = Math.abs(bend) > 0.05 ? -Math.sign(bend) : Math.random() < 0.5 ? -1 : 1;
  const R = k.length / SWEEP;
  const thetaM = beta - k.curlSide * Math.PI / 2;
  k.curlCx = n[mid * 2] - R * Math.cos(thetaM);
  k.curlCy = n[mid * 2 + 1] - R * Math.sin(thetaM);
  k.curlA = thetaM - k.curlSide * (mid / (NODES - 1)) * SWEEP;
  k.curlSet = true;
}

/** Tussling, every so often the pair stops and squares up, paws going. Both see the same clock. */
const tusslePause = (world, k) => Math.sin(world.time * 1.9 + k.pairSeed) > 0.55;

/** The laser dot: stalk it, crouch with the rump going, pounce; batting at it if it lands close. */
function hunt(world, k, laser, d) {
  const time = world.time, L = k.length, ptr = world.pointer;
  if (!laser) {
    // Where did it go? It sits and looks about.
    k.huntCool = time + rand(2, 6);
    setMood(world, k, "sit");
    return;
  }
  if (time > k.moodUntil && k.hp !== "pounce") {
    // Had enough, for now.
    k.huntCool = time + rand(12, 40) / k.curiosity * (k.playful ? 0.3 : 1);
    setMood(world, k, Math.random() < 0.5 ? "groom" : "walk");
    return;
  }
  if (k.hp === "stalk") {
    const facing = Math.abs(angleDiff(k.heading, Math.atan2(ptr.y - k.nodes[1], ptr.x - k.nodes[0]))) < 0.5;
    if (d < L * 0.45) { k.hp = "bat"; k.hpUntil = time + rand(0.8, 1.8); }
    else if (d < L * 1.5 && ptr.speed < L * 0.9 && facing) { k.hp = "crouch"; k.hpUntil = time + rand(0.5, 1.4) / k.energy; }
  } else if (k.hp === "crouch") {
    if (d > L * 2.3) k.hp = "stalk";
    else if (time > k.hpUntil) {
      k.hp = "pounce";
      k.pounceX = ptr.x + ptr.vx * 0.15;
      k.pounceY = ptr.y + ptr.vy * 0.15;
      k.pounceFrom = time;
      k.hpUntil = time + clamp(Math.hypot(k.pounceX - k.nodes[0], k.pounceY - k.nodes[1]) / (L * WALK * 4.6), 0.25, 0.6);
    }
  } else if (k.hp === "pounce") {
    if (time > k.hpUntil) {
      world.puffs.push({ x: k.nodes[0], y: k.nodes[1], born: time, strength: 0.45 });
      if (d < L * 0.6) { k.hp = "bat"; k.hpUntil = time + rand(0.6, 1.6); }
      else k.hp = "stalk";
    }
  } else if (k.hp === "bat") {
    if (d > L * 0.8) k.hp = "stalk";
    else if (time > k.hpUntil) { k.hp = "crouch"; k.hpUntil = time + rand(0.4, 1); }
  }
}

/** A fright from (x, y): it springs up and bolts, fur on end. */
function spook(world, k, x, y) {
  setMood(world, k, "flee", true);
  k.fleeX = x;
  k.fleeY = y;
  const L = k.length;
  k.speed = L * WALK * 2.5;
  k.heading = Math.atan2(k.nodes[1] - y, k.nodes[0] - x) * 0.5 + k.heading * 0.5;
}

function nextMood(world, k) {
  const m = k.mood;
  if ((m === "sleep" || m === "loaf") && Math.random() < 0.65) return setMood(world, k, "stretch", true);
  if (m === "stretch") return setMood(world, k, "walk", true);
  if (m === "flee") return setMood(world, k, Math.random() < 0.6 ? "groom" : "sit");
  if (m === "eat") return setMood(world, k, k.rush > 0.2 || k.greedy ? "search" : Math.random() < 0.5 ? "groom" : "sit");
  if (m === "zoomies" && Math.random() < 0.5) return setMood(world, k, Math.random() < 0.5 ? "sit" : "groom");
  if (m === "greet" && k.follow && world.creatures.includes(k.follow)) {
    // Nose to nose, and then: one may pounce on the other, or they wrestle, or go their ways.
    const o = k.follow;
    const r = Math.random() * (k.energy + o.energy) / 2 + (k.playful || o.playful ? 0.3 : 0);
    if (free(o) && r > 0.6) return playChase(world, k, o);
    if (free(o) && r > 0.45) return playTussle(world, k, o);
  }
  setMood(world, k, pickMood(k));
}

/** A weighted draw over the idle moods; never the one it is in. */
function pickMood(k) {
  const weight = (name) => (name === k.mood ? 0 : MOODS[name].weight?.(k) ?? 0);
  let r = Math.random() * Object.keys(MOODS).reduce((sum, name) => sum + weight(name), 0);
  for (const name in MOODS) if (name !== k.mood && (r -= weight(name)) <= 0) return name;
  return "walk";
}

/**
 * Start a mood. A resting one wants a good spot, in the open and off the copy and other cats: if
 * this isn't one, it walks to one first (`settled` skips the check).
 */
function setMood(world, k, name, settled = false) {
  const M = MOODS[name], time = world.time;
  if (M.rest && !settled && !spotOk(world, k, k.nodes[14], k.nodes[15], k.length)) {
    const spot = findSpot(world, k);
    if (spot) {
      setMood(world, k, "walk", true);
      k.then = name;
      k.goalX = spot.x;
      k.goalY = spot.y;
      k.moodUntil = time + 15;
      return;
    }
  }
  k.mood = name;
  k.then = null;
  k.moodUntil = time + rand(...M.secs);
  k.vMood = M.speed ? rand(...M.speed) : 0;
  k.goalAt = 0;
  k.pauseUntil = 0;
  k.follow = null;
  if (M.rest) k.tailSide = Math.random() < 0.5 ? -1 : 1;
  if (name === "groom") k.groomSide = Math.random() < 0.5 ? -1 : 1;
  if (name === "follow") {
    // Kittens tag after a grown-up; grown-ups after whoever is near.
    let best = null, bestD = k.length * (k.kitten ? 10 : 4);
    for (const o of world.creatures) {
      if (o === k || o.species !== k.species || o.follow === k || (k.kitten && o.kitten)) continue;
      const d = Math.hypot(o.nodes[0] - k.nodes[0], o.nodes[1] - k.nodes[1]);
      if (d < bestD) { best = o; bestD = d; }
    }
    if (!best) return setMood(world, k, "walk", true);
    k.follow = best;
  }
}

/** Fine for sitting about at (x, y): in the open, off the copy, not on top of another cat. */
function spotOk(world, k, x, y, L) {
  const m = L * 0.6;
  if (x < m || x > world.width - m || y < m || y > world.height - m) return false;
  if (repel(world.avoid, x, y, L * 0.6, PUSH) && (PUSH.x || PUSH.y)) return false;
  for (const o of world.creatures) {
    if (o === k) continue;
    if (Math.hypot(o.nodes[14] - x, o.nodes[15] - y) < (L + o.length) * 0.5) return false;
  }
  return true;
}

/**
 * The nearest good spot, tried at random within a few body lengths; null if none turned up. A
 * clingy one first tries right up against the other cat.
 */
function findSpot(world, k) {
  const L = k.length;
  if (k.clingy) {
    const o = world.creatures.find((c) => c !== k && c.species === k.species && !c.leaving);
    if (o) {
      const cx = o.curl > 0.5 && o.curlSet ? o.curlCx : o.nodes[14], cy = o.curl > 0.5 && o.curlSet ? o.curlCy : o.nodes[15];
      for (let i = 0; i < 12; i++) {
        const a = rand(0, TAU), r = (L + o.length) * 0.52;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (spotOk(world, k, x, y, L)) return { x, y };
      }
    }
  }
  let best = null, bestD = Infinity;
  for (let i = 0; i < 14; i++) {
    const a = rand(0, TAU), r = rand(0.5, 5) * L;
    const x = k.nodes[14] + Math.cos(a) * r, y = k.nodes[15] + Math.sin(a) * r;
    if (r < bestD && spotOk(world, k, x, y, L)) { best = { x, y }; bestD = r; }
  }
  return best;
}

/** Idle, and not in the middle of anything with anyone. */
const free = (k) => MOODS[k.mood].social && !k.food && !k.reactAt && !k.leaving && !k.then;
const sameWay = (a, b) => Math.cos(angleDiff(a.heading, b.heading)) > 0.3;
const inOpen = (world, k) => {
  const x = k.nodes[0], y = k.nodes[1], m = k.length * 0.5;
  return x > m && x < world.width - m && y > m && y < world.height - m;
};

/**
 * Every few seconds a free cat takes in the nearest free one of its size. If both want company,
 * they may start something: head-on they touch noses, side by side they race, one behind the
 * other it pounces after the first, or tags along. Nothing runs on a clock: it comes down to who
 * meets whom.
 */
function glance(world, k) {
  k.nextGlance = world.time + rand(2, 5);
  if (!free(k) || !inOpen(world, k)) return;
  let o = null, bestD = Infinity;
  for (const c of world.creatures) {
    if (c === k || c.species !== k.species || c.kitten !== k.kitten || !free(c) || !inOpen(world, c)) continue;
    const d = Math.hypot(c.nodes[0] - k.nodes[0], c.nodes[1] - k.nodes[1]);
    if (d < (k.length + c.length) * 1.1 && d < bestD) { o = c; bestD = d; }
  }
  if (!o || Math.random() > k.social * o.social * k.sociable * PLAY_ODDS) return;
  k.social = rand(0, 0.2);
  o.social = rand(0, 0.2);
  // A sitting one just gets a sniff from the one that came over.
  if (MOODS[o.mood].rest || Math.abs(angleDiff(k.heading, o.heading)) > 2) {
    setMood(world, k, "greet", true);
    k.follow = o;
    if (!MOODS[o.mood].rest) { setMood(world, o, "greet", true); o.follow = k; }
    return;
  }
  if (!sameWay(k, o)) return;
  const along = (o.nodes[0] - k.nodes[0]) * Math.cos(k.heading) + (o.nodes[1] - k.nodes[1]) * Math.sin(k.heading);
  if (Math.abs(along) < k.length * 0.5) { zoomies(world, k); race(world, o, k); return; }
  if (along < 0) [k, o] = [o, k];
  if (Math.random() < 0.35 * (k.energy + o.energy) + (k.playful || o.playful ? 0.3 : 0)) playChase(world, k, o);
  else { setMood(world, k, "follow", true); k.follow = o; }
}

/** `k` goes after `o`, which runs for it. */
function playChase(world, k, o) {
  setMood(world, k, "chase", true);
  setMood(world, o, "chase", true);
  k.follow = o; k.it = true;
  o.follow = k; o.it = false;
  o.moodUntil = world.time + (k.moodUntil - world.time) * rand(0.8, 1.2);
}

/** The two roll about round each other, stopping now and then to square up and swat. */
function playTussle(world, k, o) {
  setMood(world, k, "tussle", true);
  setMood(world, o, "tussle", true);
  k.follow = o; o.follow = k;
  k.pairSeed = o.pairSeed = rand(0, TAU);
  k.spin = o.spin = Math.sign((o.nodes[0] - k.nodes[0]) * Math.sin(k.heading) - (o.nodes[1] - k.nodes[1]) * Math.cos(k.heading)) || 1;
  o.moodUntil = k.moodUntil;
}

/** A sudden tear right across the room: to the far side, roughly the way it already faces. */
function zoomies(world, k) {
  const W = world.width, H = world.height, x = k.nodes[0], y = k.nodes[1];
  const a = k.heading + rand(-0.5, 0.5), reach = Math.hypot(W, H) * rand(0.5, 0.8);
  let gx = clamp(x + Math.cos(a) * reach, W * 0.08, W * 0.92), gy = clamp(y + Math.sin(a) * reach, H * 0.1, H * 0.9);
  if (Math.hypot(gx - x, gy - y) < Math.min(W, H) * 0.45) {
    gx = clamp(W - x + rand(-0.1, 0.1) * W, W * 0.08, W * 0.92);
    gy = clamp(H - y + rand(-0.1, 0.1) * H, H * 0.1, H * 0.9);
  }
  setMood(world, k, "zoomies", true);
  k.goalX = gx;
  k.goalY = gy;
}

/** `k` races `o` to where `o` is tearing off to, on a line of its own beside it. */
function race(world, k, o) {
  setMood(world, k, "zoomies", true);
  const side = Math.sign((k.nodes[0] - o.nodes[0]) * -Math.sin(o.heading) + (k.nodes[1] - o.nodes[1]) * Math.cos(o.heading)) || 1;
  k.goalX = clamp(o.goalX - Math.sin(o.heading) * k.length * 0.6 * side, 0, world.width);
  k.goalY = clamp(o.goalY + Math.cos(o.heading) * k.length * 0.6 * side, 0, world.height);
}

const STOP = { stop: true };
const GOAL = { x: 0, y: 0 };
/** Where the current mood draws the cat: a point, STOP to stand still, or null to wander. */
function moodGoal(world, k) {
  const time = world.time, L = k.length, hx = k.nodes[0], hy = k.nodes[1], m = k.mood;
  const alive = (o) => o && world.creatures.includes(o) && !o.leaving;
  if (m === "walk" && k.then) {
    if (Math.hypot(k.goalX - hx, k.goalY - hy) < L * 0.35) { setMood(world, k, k.then, true); return STOP; }
    GOAL.x = k.goalX; GOAL.y = k.goalY;
    return GOAL;
  }
  if (m === "follow") {
    const o = k.follow;
    if (!alive(o) || Math.hypot(o.nodes[0] - hx, o.nodes[1] - hy) > L * (k.kitten ? 12 : 5)) { setMood(world, k, "walk", true); return null; }
    // A little off to one side of its rump; stopping when it stops.
    const t = (NODES - 1) * 2, side = hash3(k.id, o.id, 7) < 0.5 ? -0.3 : 0.3;
    GOAL.x = o.nodes[t] - Math.sin(o.heading) * L * side;
    GOAL.y = o.nodes[t + 1] + Math.cos(o.heading) * L * side;
    if (o.speed < 1 && Math.hypot(GOAL.x - hx, GOAL.y - hy) < L * 0.8) return STOP;
    return GOAL;
  }
  if (m === "visit") {
    const p = world.pointer;
    if (!p.active) { setMood(world, k, "walk", true); return null; }
    // A spot just short of the pointer, on her side of it; there she sits and looks up at it.
    const dx = hx - p.x, dy = hy - p.y, d = Math.hypot(dx, dy) || 1;
    GOAL.x = p.x + (dx / d) * L * 0.55; GOAL.y = p.y + (dy / d) * L * 0.55;
    if (Math.hypot(GOAL.x - hx, GOAL.y - hy) < L * (k.speed < 1 ? 0.9 : 0.3)) return STOP;
    return GOAL;
  }
  if (m === "greet") {
    const o = k.follow;
    if (!alive(o)) { setMood(world, k, "walk", true); return null; }
    if (Math.hypot(o.nodes[0] - hx, o.nodes[1] - hy) < (L + o.length) * 0.22) return STOP;
    GOAL.x = o.nodes[0]; GOAL.y = o.nodes[1];
    return GOAL;
  }
  if (m === "zoomies") {
    if (Math.hypot(k.goalX - hx, k.goalY - hy) < L * 0.8) { nextMood(world, k); return null; }
    GOAL.x = k.goalX; GOAL.y = k.goalY;
    return GOAL;
  }
  if (m === "chase" || m === "tussle") {
    const o = k.follow;
    if (!alive(o) || o.mood !== m || o.follow !== k || Math.hypot(o.nodes[0] - hx, o.nodes[1] - hy) > (L + o.length) * 2) {
      setMood(world, k, pickMood(k));
      return null;
    }
    if (m === "tussle") {
      if (tusslePause(world, k)) return STOP;
      // Round and round the point between them.
      const cx = (hx + o.nodes[0]) / 2, cy = (hy + o.nodes[1]) / 2, a = Math.atan2(hy - cy, hx - cx) - k.spin * 0.8, r = (L + o.length) * 0.25;
      GOAL.x = cx + Math.cos(a) * r; GOAL.y = cy + Math.sin(a) * r;
      return GOAL;
    }
    const t = (NODES - 1) * 2;
    if (k.it) { GOAL.x = o.nodes[t]; GOAL.y = o.nodes[t + 1]; return GOAL; }
    // The one being chased: caught up with, it bolts and swerves, then lets the other close in again.
    if (time > k.goalAt && Math.hypot(o.nodes[0] - k.nodes[t], o.nodes[1] - k.nodes[t + 1]) < L * 0.6) {
      k.dashUntil = time + rand(0.6, 1.2);
      k.dashV = rand(3.6, 4.2);
      k.goalAt = time + rand(1.5, 4);
      const a = k.heading + (Math.random() < 0.5 ? -1 : 1) * rand(0.7, 1.4);
      k.goalX = clamp(hx + Math.cos(a) * L * 2, 0, world.width); k.goalY = clamp(hy + Math.sin(a) * L * 2, 0, world.height);
    }
    if (time < k.dashUntil) { GOAL.x = k.goalX; GOAL.y = k.goalY; return GOAL; }
    return null;
  }
  if (m === "search") {
    // Nose down round where the treat was, trying a new spot every couple of seconds.
    if (time > k.goalAt) {
      const a = rand(0, TAU), r = rand(0.2, 0.8) * L;
      k.goalX = k.foodX + Math.cos(a) * r; k.goalY = k.foodY + Math.sin(a) * r;
      k.goalAt = time + rand(1.5, 3);
    }
    GOAL.x = k.goalX; GOAL.y = k.goalY;
    return GOAL;
  }
  if (m === "explore") {
    if (!k.goalAt) {
      const W = world.width, H = world.height;
      for (let i = 0; i < 8; i++) {
        k.goalX = rand(W * 0.12, W * 0.88); k.goalY = rand(H * 0.15, H * 0.85);
        if (Math.hypot(k.goalX - hx, k.goalY - hy) < Math.min(W, H) * 0.4) continue;
        if (!world.avoid.some((b) => k.goalX > b.left && k.goalX < b.right && k.goalY > b.top && k.goalY < b.bottom)) break;
      }
      k.goalAt = time;
    }
    if (Math.hypot(k.goalX - hx, k.goalY - hy) < L * 0.5) { setMood(world, k, pickMood(k)); return null; }
    GOAL.x = k.goalX; GOAL.y = k.goalY;
    return GOAL;
  }
  return null;
}

/**
 * Keep the current target while it lasts; only switch for a treat less than half as far away, or
 * when a nearer cat has the same one in its sights and a free one is about.
 */
function pickFood(world, k, x, y, range) {
  if (k.food && !world.treats.includes(k.food)) k.food = null;
  const nearest = nearestTreat(world, k, x, y, range);
  if (!k.food) return (k.food = nearest);
  const current = Math.hypot(k.food.x - x, k.food.y - y);
  if (current > range * 1.3) k.food = nearest;
  else if (nearest && Math.hypot(nearest.x - x, nearest.y - y) < current * 0.5) k.food = nearest;
  else if (nearest && nearest !== k.food && claimed(world, k, k.food, current * current) && !claimed(world, k, nearest, (nearest.x - x) ** 2 + (nearest.y - y) ** 2)) k.food = nearest;
  return k.food;
}

/** Whether another cat, nearer than √d2, is already going for treat `f`. */
function claimed(world, k, f, d2) {
  return world.creatures.some((o) => o !== k && o.species === k.species && o.food === f && (f.x - o.nodes[0]) ** 2 + (f.y - o.nodes[1]) ** 2 < d2);
}

/** The nearest landed treat in range that no nearer cat has claimed; failing that, the nearest at all. */
function nearestTreat(world, k, x, y, range) {
  let best = null, bestD = range * range, taken = null, takenD = range * range;
  for (const f of world.treats) {
    if (!f.landed) continue;
    const d = (f.x - x) ** 2 + (f.y - y) ** 2;
    if (d >= bestD && d >= takenD) continue;
    if (claimed(world, k, f, d)) { if (d < takenD) { takenD = d; taken = f; } }
    else if (d < bestD) { bestD = d; best = f; }
  }
  return best || taken;
}

// ─── drawing ────────────────────────────────────────────────────────────────
/** Lay out the cat as drawn this frame: spine with head and pose on it, tail, paws. */
function build(k, t) {
  const L = k.length, nodes = k.nodes, sp = k.spine;
  sp.set(nodes);
  // Head: straight on from the neck, turned as one, shorter when it dips to the floor.
  const nx = nodes[NECK * 2], ny = nodes[NECK * 2 + 1];
  const bodyDir = Math.atan2(ny - nodes[(NECK + 1) * 2 + 1], nx - nodes[(NECK + 1) * 2]);
  const hd = bodyDir + k.headTurn;
  const segH = (L / (NODES - 1)) * (1 - 0.35 * k.headDown);
  for (let n = 0; n < NECK; n++) {
    sp[n * 2] = nx + Math.cos(hd) * segH * (NECK - n);
    sp[n * 2 + 1] = ny + Math.sin(hd) * segH * (NECK - n);
  }
  // Sitting, lying, stretching: the body behind the neck draws up or reaches out.
  const squash = 1 - 0.42 * k.sit - 0.28 * k.lie + 0.12 * k.stretch;
  // Crouched for a pounce, the rump wiggles side to side.
  const wig = k.crouch * 0.04 * L * Math.sin(k.wiggle);
  const bx = sp[(NODES - 1) * 2] - nx, by = sp[(NODES - 1) * 2 + 1] - ny, bl = Math.hypot(bx, by) || 1;
  for (let n = NECK + 1; n < NODES; n++) {
    const f = smoothstep(NODES * 0.5, NODES - 1, n) * wig;
    sp[n * 2] = nx + (sp[n * 2] - nx) * squash - (by / bl) * f;
    sp[n * 2 + 1] = ny + (sp[n * 2 + 1] - ny) * squash + (bx / bl) * f;
  }
  // Asleep: curled round on a ring.
  if (k.curl > 0.001 && k.curlSet) {
    const c = smoothstep(0, 1, k.curl), R = L / SWEEP;
    for (let n = 0; n < NODES; n++) {
      const a = k.curlA + k.curlSide * (n / (NODES - 1)) * SWEEP;
      sp[n * 2] += (k.curlCx + Math.cos(a) * R - sp[n * 2]) * c;
      sp[n * 2 + 1] += (k.curlCy + Math.sin(a) * R - sp[n * 2 + 1]) * c;
    }
  }
  // In the air: a touch bigger, about its middle.
  if (k.jump > 0.01) {
    const g = 1 + 0.12 * k.jump, mx = sp[14], my = sp[15];
    for (let n = 0; n < NODES; n++) {
      sp[n * 2] = mx + (sp[n * 2] - mx) * g;
      sp[n * 2 + 1] = my + (sp[n * 2 + 1] - my) * g;
    }
  }

  // Tail: from the rump, each joint bent by the curl it is held in, a wave running down it, the
  // tip flicking, and dragging a little behind a turn. Held up, it is foreshortened.
  const tl = k.tail, last = (NODES - 1) * 2;
  let a = Math.atan2(sp[last + 1] - sp[last - 1], sp[last] - sp[last - 2]);
  const segT = (TAIL_LEN * L / (TAIL - 1)) * (1 - 0.55 * k.tailUp) * (k.kitten ? 0.9 : 1);
  tl[0] = sp[last] - Math.cos(a) * L * 0.03;
  tl[1] = sp[last + 1] - Math.sin(a) * L * 0.03;
  for (let i = 1; i < TAIL; i++) {
    const f = i / (TAIL - 1);
    a += k.tailCurl / (TAIL - 1)
      + k.tailSway * 0.3 * Math.sin(k.tailPhase - f * 3.2) * f
      + (f > 0.7 ? k.tipTwitch * 0.45 * Math.sin(t * 15 + k.id) * (f - 0.7) / 0.3 : 0)
      - clamp(k.turn, -2, 2) * 0.05 * (1 - k.curl);
    tl[i * 2] = tl[(i - 1) * 2] + Math.cos(a) * segT;
    tl[i * 2 + 1] = tl[(i - 1) * 2 + 1] + Math.sin(a) * segT;
  }

  // Paws: front pair under the shoulders, hind pair under the hips, stepping; moved by the pose.
  const pw = k.paws, walk = L * WALK;
  const move = clamp(k.speed / (walk * 0.6), 0, 1);
  const gallop = smoothstep(walk * 1.6, walk * 2.6, k.speed);
  const amp = (0.1 + 0.06 * gallop) * move;
  for (let j = 0; j < 4; j++) {
    const front = j < 2, side = j % 2 ? -1 : 1;
    let s = (front ? SHOULDER : HIP) - amp * Math.sin(k.gait + gaitOffset(j, gallop));
    let lat = front ? 0.17 : 0.19;
    const to = (ts, tlat, w) => { s += (ts - s) * w; lat += (tlat - lat) * w; };
    if (front) {
      to(0.3, 0.07, k.sit);
      to(-0.12, 0.075, k.stretch);
      to(0.26, 0.13, k.crouch * (1 - k.bat));
      if (side === k.groomSide) to(0.01 + 0.025 * Math.sin(k.lick), 0.035, k.groom);
      if (Math.sin(k.swat) * side > 0) to(-0.08 + 0.04 * Math.sin(k.swat * 2), 0.06, k.bat);
    } else {
      to(0.68, 0.18, k.sit);
      to(0.96, 0.12, k.stretch);
      to(0.8, 0.16, k.crouch);
    }
    at(sp, NODES, s, side * lat, L, SPOT);
    pw[j * 4] = SPOT.x; pw[j * 4 + 1] = SPOT.y; pw[j * 4 + 2] = SPOT.tx; pw[j * 4 + 3] = SPOT.ty;
  }
  k.pawsShown = 1 - Math.max(k.lie, k.curl);
}

/** Nearest point on a spine (`count` nodes) to (px, py), as body coordinates, into `out`. */
function project(arr, count, px, py, L, out) {
  let best = Infinity, seg = 0, u = 0, raw = 0, sx = 1, sy = 0;
  for (let n = 0; n < count - 1; n++) {
    const ax = arr[n * 2], ay = arr[n * 2 + 1];
    const dx = arr[(n + 1) * 2] - ax, dy = arr[(n + 1) * 2 + 1] - ay;
    const len2 = dx * dx + dy * dy || 1;
    const r = ((px - ax) * dx + (py - ay) * dy) / len2;
    const c = clamp(r, 0, 1);
    const qx = px - ax - dx * c, qy = py - ay - dy * c;
    const d2 = qx * qx + qy * qy;
    if (d2 < best) { best = d2; seg = n; u = c; raw = r; sx = dx; sy = dy; }
  }
  const len = Math.hypot(sx, sy) || 1;
  const cross = sx * (py - arr[seg * 2 + 1]) - sy * (px - arr[seg * 2]);
  const lateral = Math.abs(cross) / len;
  out.side = cross >= 0 ? 1 : -1;
  out.tx = sx / len;
  out.ty = sy / len;
  out.dist = Math.sqrt(best);
  if (seg === 0 && raw < 0) { out.s = (raw * len) / L; out.a = lateral / L; }
  else if (seg === count - 2 && raw > 1) { out.s = 1 + ((raw - 1) * len) / L; out.a = lateral / L; }
  else { out.s = (seg + u) / (count - 1); out.a = out.dist / L; }
  return out;
}

const B = { s: 0, a: 0, side: 1, tx: 1, ty: 0, dist: 0 };
const T = { s: 0, a: 0, side: 1, tx: 1, ty: 0, dist: 0 };
/** What the cat is at (px, py), left in `hit`. */
const hit = { flag: 0, part: 0, s: 0, a: 0, v: 0, across: 1, tx: 1, ty: 0, wx: 0, wy: 0, paw: 0 };
function sample(k, px, py, thin) {
  const L = k.length;
  project(k.spine, NODES, px, py, L, B);
  const s = B.s, a = B.a;
  hit.s = s; hit.a = a; hit.v = a * B.side; hit.tx = B.tx; hit.ty = B.ty; hit.across = 1; hit.part = P_HEAD;
  // The head and everything on it sit over the rest of the cat.
  if (s < S_NECK + 0.03) {
    const ear = earAt(k, s, a);
    if (ear) { hit.flag = ear === 2 ? F_EAR_IN : F_FUR; hit.across = 0.6; return true; }
    const w = width(k, s);
    if (s >= 0 && a <= w) {
      hit.across = a / w;
      hit.flag = F_FUR;
      return true;
    }
  }
  project(k.tail, TAIL, px, py, L, T);
  if (T.s >= 0 && T.s <= 1 && T.a <= tailWidth(k, T.s)) {
    hit.flag = F_FUR; hit.part = P_TAIL; hit.s = T.s; hit.a = T.a; hit.v = T.a * T.side;
    hit.across = T.a / tailWidth(k, T.s); hit.tx = T.tx; hit.ty = T.ty;
    return true;
  }
  if (s >= 0 && s <= 1 && a <= width(k, s)) {
    hit.flag = F_FUR; hit.part = s < S_NECK ? P_HEAD : P_BODY; hit.across = a / width(k, s);
    return true;
  }
  if (k.pawsShown > 0.3) {
    const z = k.kitten ? 1.15 : 1, rs = 0.062 * L * z, ra = 0.046 * L * z;
    for (let j = 0; j < 4; j++) {
      const pw = k.paws, ox = px - pw[j * 4], oy = py - pw[j * 4 + 1], tx = pw[j * 4 + 2], ty = pw[j * 4 + 3];
      const along = ox * tx + oy * ty, across = -ox * ty + oy * tx;
      const e = (along / rs) ** 2 + (across / ra) ** 2;
      if (e <= 1) { hit.flag = F_FUR; hit.part = P_PAW; hit.across = Math.sqrt(e); hit.paw = j; return true; }
    }
  }
  if (s < 0.3 && k.curl < 0.5 && (s < 0 || a > width(k, s))) {
    const wh = whiskerAt(k, s, a, thin);
    if (wh) {
      // Its direction on screen: along the spine and out to this side.
      hit.flag = F_WHISKER;
      hit.wx = B.tx * wh.ds - B.ty * wh.da * B.side;
      hit.wy = B.ty * wh.ds + B.tx * wh.da * B.side;
      return true;
    }
  }
  return false;
}

const NOSE_GLYPHS = ["v", "<", "^", ">"];
function draw(renderer, k, t) {
  const { cellW: cw, cellH: ch, cols, rows, grid, palette: P } = renderer;
  const L = k.length;
  build(k, t);
  const coat = COATS[k.coat];

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const extend = (arr, n) => {
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, arr[i * 2]); maxX = Math.max(maxX, arr[i * 2]);
      minY = Math.min(minY, arr[i * 2 + 1]); maxY = Math.max(maxY, arr[i * 2 + 1]);
    }
  };
  extend(k.spine, NODES);
  extend(k.tail, TAIL);
  const reach = L * 0.3;
  const c0 = Math.max(0, Math.floor((minX - reach) / cw));
  const c1 = Math.min(cols - 1, Math.floor((maxX + reach) / cw));
  const r0 = Math.max(0, Math.floor((minY - reach) / ch));
  const r1 = Math.min(rows - 1, Math.floor((maxY + reach) / ch));

  const thin = (cw * 0.5) / L;
  const shadowDc = 1 + Math.round((k.jump * L * 0.15) / cw);
  const shadowDr = 1 + Math.round((k.jump * L * 0.12) / ch);
  const dim = P.alpha;
  const [tileLo, tileHi] = P.tile;

  if (c0 <= c1 && r0 <= r1) {
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const x = c * cw, y = r * ch;
        let hits = sample(k, x + cw / 2, y + ch / 2, thin) ? 1 : 0;
        if (!hits && B.dist > L * 0.32 && T.dist > L * 0.12) {
          // Nothing reaches far from both spines: skip ahead.
          c += Math.max(0, Math.floor((Math.min(B.dist - L * 0.32, T.dist - L * 0.12)) / cw) - 1);
          continue;
        }
        let { flag, part, s, a, v, across, tx, ty, wx, wy } = hit;
        const centerHit = hits === 1;
        for (let q = 0; flag !== F_WHISKER && q < SUBSAMPLES.length; q += 2) {
          if (!sample(k, x + SUBSAMPLES[q] * cw, y + SUBSAMPLES[q + 1] * ch, thin) || hit.flag === F_WHISKER) continue;
          if (hits === 0) ({ flag, part, s, a, v, across, tx, ty } = hit);
          hits++;
        }
        if (hits === 0) continue;

        const i = r * cols + c;
        const coverage = hits / 5;
        // Body-anchored key, so each glyph rides along with the fur.
        const key = (hash3(Math.round((s * L) / cw) + part * 1000, Math.round((v * L) / (cw * 0.8)), k.id) * 4294967295) >>> 0;
        let glyph = " ", rgb = P.catWhisker, alpha = dim, tile = null, tileAlpha = 0;

        if (flag === F_WHISKER) {
          glyph = lineGlyph(wx, wy);
          alpha = dim * 0.4;
        } else {
          const facing = (v >= 0 ? 1 : -1) * (0.6 * ty - 0.8 * tx) * across;
          const lum = clamp(0.25 + 0.5 * Math.sqrt(Math.max(0, 1 - across * across)) + 0.18 * facing, 0, 1);
          const furRgb = flag === F_EAR_IN ? P[coat.ear || "catEar"] : furColor(P, k, part, s, a, v, across);
          // White fur stays white to the edge: shading it there made it read as grey.
          const shadeAt = part === P_PAW ? 0.7 : furRgb === P.catWhite ? Math.max(lum, 0.85) : lum;
          tile = mix(P.bg, furRgb, tileLo + (tileHi - tileLo) * shadeAt);
          if (coverage >= 0.8 || (centerHit && coverage >= 0.6)) {
            tileAlpha = dim;
            const jitter = (key >>> 4) % 3;
            glyph = FUR_GLYPHS[clamp(Math.round((1 - lum) * 4) + jitter, 0, FUR_GLYPHS.length - 1)];
            rgb = shade(tile, P.ink);
            if (hits === 5) {
              const sc = c + shadowDc, sr = r + shadowDr;
              if (sc < cols && sr < rows) grid.shadow[sr * cols + sc] = 1;
            }
          } else {
            tileAlpha = dim * coverage * 0.6;
            if (key % 3 === 0) { glyph = "."; rgb = shade(tile, P.ink); }
          }
        }
        if (glyph === " " && tileAlpha === 0) continue;
        // A faint fringe or a whisker never punches a hole in a cat already drawn beneath it.
        if (grid.glyph[i] && grid.tileAlpha[i] > tileAlpha) continue;
        grid.tile[i] = tile ? packRgb(tile) : 0;
        grid.tileAlpha[i] = tileAlpha;
        grid.glyph[i] = glyph.charCodeAt(0);
        grid.color[i] = packRgb(rgb);
        grid.alpha[i] = alpha;
      }
    }
  }

  // The face: each eye and the nose stamped into the one cell its centre falls in, so an eye never
  // shows doubled or missing as the head turns across cell edges.
  let firstEye = -1;
  for (const side of [1, -1, 0]) {
    const nose = side === 0;
    at(k.spine, NODES, nose ? 0.035 : EYE_S, side * EYE_A * (k.kitten ? 1.05 : 1), L, SPOT);
    const i = renderer.cellIndex(SPOT.x, SPOT.y);
    if (i < 0 || i === firstEye || !sample(k, ((i % cols) + 0.5) * cw, (((i / cols) | 0) + 0.5) * ch, thin) || hit.part !== P_HEAD) continue;
    if (!nose) firstEye = i;
    const under = grid.tile[i], fur = [under >>> 16, (under >>> 8) & 255, under & 255];
    let tile = fur, glyph, rgb;
    if (nose) {
      tile = mix(P.bg, P[coat.nose], 0.9);
      glyph = NOSE_GLYPHS[(Math.round(Math.atan2(-SPOT.ty, -SPOT.tx) / (Math.PI / 2)) + 7) % 4];
      rgb = shade(tile, 0.45);
    } else if (k.eyes > 0.5) {
      tile = mix(P.bg, P[coat.eye], 0.92);
      glyph = k.wide > 0.6 ? "O" : "o";
      rgb = P.catPupil;
    } else {
      glyph = lineGlyph(-SPOT.ty, SPOT.tx);
      rgb = shade(fur, 0.3);
    }
    grid.tile[i] = packRgb(tile);
    grid.tileAlpha[i] = dim;
    grid.glyph[i] = glyph.charCodeAt(0);
    grid.color[i] = packRgb(rgb);
    grid.alpha[i] = dim;
  }

  // Zs rising from a sleeping cat, drifting and growing.
  for (const z of k.zs) {
    const age = t - z.born;
    const i = renderer.cellIndex(z.x + age * 9 + Math.sin(age * 2 + z.born) * 4, z.y - age * 16);
    if (i < 0 || grid.glyph[i]) continue;
    grid.tile[i] = 0;
    grid.tileAlpha[i] = 0;
    grid.glyph[i] = (age < 1.2 ? "z" : "Z").charCodeAt(0);
    grid.color[i] = packRgb(P.catWhisker);
    grid.alpha[i] = dim * 0.7 * Math.min(1, age * 3) * (1 - age / 3);
  }
}

/**
 * The cat species: the two of them by default. `count` grown-ups and `kittens` small ones change
 * that, coats shared out one of each in turn; extras up to `max` walk in when the window settles.
 */
export function cat(config = {}) {
  const species = {
    name: "cat",
    colors: COLORS,
    seed: (world) => seed(world, species, config),
    grow: (world) => grow(world, species, config),
    landed: (world, f) => landed(world, species, f),
    lying: (world, f) => lying(world, species, f),
    step,
    draw,
  };
  return species;
}
