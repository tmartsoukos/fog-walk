import { mercator, pixelsPerMeter } from './geo.js';
import { mix } from './palette.js';
import { tracePath } from './route.js';

const TILE = 512;
const REVEAL_RADIUS = 25; // μ. γύρω από κάθε βήμα
const MIN_RADIUS = 3; // px, ώστε οι βόλτες να φαίνονται και από μακριά
const TEAR = 60; // μ., ως εκεί ανοίγει για μια στιγμή η ομίχλη όταν βρίσκεις κάτι
const TEAR_TIME = 1700; // ms ώσπου να κατακαθίσει
const FOG_DAY = [150, 161, 165, 0.9];
const FOG_NIGHT = [27, 37, 50, 0.93]; // πιο σκούρα από το έδαφος, ώστε το ανοιχτό κομμάτι να φέγγει

// Η ομίχλη αραιώνει σταδιακά από 1,75 ακτίνες ως τη μία. Κάθε πέρασμα αφαιρεί όσο
// χρειάζεται ώστε το σύνολο να ακολουθεί ομαλή καμπύλη, χωρίς σκαλοπάτια.
const EDGE = 1.75;
const smooth = (t) => t * t * (3 - 2 * t);
const STEPS = 9;
const PASSES = Array.from({ length: STEPS }, (_, i) => {
  const remaining = (k) => smooth(1 - k / STEPS);
  return { scale: EDGE - ((EDGE - 1) * i) / (STEPS - 1), alpha: 1 - remaining(i + 1) / remaining(i) };
});

/** Μία συνεχόμενη γραμμή, ήδη σε συντεταγμένες mercator για γρήγορη σχεδίαση. */
export class FogSegment {
  /** @param {boolean} [drawn] σχεδιάστηκε με το χέρι, δεν το έγραψε το GPS */
  constructor(pts = [], drawn = false) {
    this.drawn = drawn;
    this.xy = [];
    this.box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pts.length; i += 3) this.add(pts[i], pts[i + 1]);
  }

  add(lon, lat) {
    const [x, y] = mercator(lon, lat);
    this.xy.push(x, y);
    const b = this.box;
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
}

/**
 * @param view {width, height, dpr, lon, lat, zoom} με width/height σε CSS px
 * @param dark 0 μέρα, 1 νύχτα
 */
export function drawFog(ctx, view, segments, dark = 0) {
  const { width, height, dpr } = view;
  const world = TILE * 2 ** view.zoom;
  const [cx, cy] = mercator(view.lon, view.lat);
  const radius = Math.max(MIN_RADIUS, REVEAL_RADIUS * pixelsPerMeter(view.lat, view.zoom));

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = 'copy';
  ctx.globalAlpha = 1;
  ctx.fillStyle = `rgba(${mix(FOG_DAY, FOG_NIGHT, dark).join(',')})`;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.globalAlpha = 1 - 0.5 * dark;
  drawMist(ctx, view, cx * world, cy * world);

  // Ένα ενιαίο path, ώστε οι επικαλύψεις να μη σκουραίνουν την άκρη.
  const path = tracePath(view, segments, { margin: radius * EDGE, skip: Math.max(1.5, radius * 0.15) });
  if (path) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = '#000';
    for (const { scale, alpha } of PASSES) {
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 2 * radius * scale;
      ctx.stroke(path);
    }
  }
  ctx.globalAlpha = 1;
}

/** Ακανόνιστη άκρη, σαν κάτι που σκίστηκε: εναλλάξ μακριές και κοντές μύτες. */
const makeJags = () => Array.from({ length: 34 }, (_, i) => (i % 2 ? 0.45 + 0.3 * Math.random() : 0.85 + 0.4 * Math.random()));

/**
 * Η ομίχλη που σκίζεται γύρω από κάτι που μόλις βρέθηκε. Ανοίγει απότομα, και κλείνει ως τον
 * κύκλο που θα μείνει για πάντα ανοιχτός.
 * @param tear {xy: [x, y], jags: number[]}
 * @param part 0..1 πόσος χρόνος πέρασε
 */
function drawTear(ctx, view, { xy, jags }, part) {
  const world = TILE * 2 ** view.zoom;
  const [cx, cy] = mercator(view.lon, view.lat);
  const x = (xy[0] - cx) * world + view.width / 2;
  const y = (xy[1] - cy) * world + view.height / 2;
  const scale = pixelsPerMeter(view.lat, view.zoom);
  const settled = Math.max(MIN_RADIUS, REVEAL_RADIUS * scale);
  const wide = Math.max(settled * 1.5, TEAR * scale);
  const open = 1 - (1 - Math.min(1, part / 0.3)) ** 3;
  const calm = smooth(Math.max(0, (part - 0.45) / 0.55));
  const radius = (wide + (settled - wide) * calm) * open;
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  for (const { scale: edge, alpha } of PASSES) {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (const [i, jag] of jags.entries()) {
      const r = radius * (jag + (1 - jag) * calm) * (1 + (edge - 1) * (0.35 + 0.65 * calm)); // η σκισμένη άκρη είναι πιο κοφτή
      const angle = (i / jags.length) * 2 * Math.PI;
      ctx.lineTo(x + r * Math.cos(angle), y + r * Math.sin(angle));
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

const MIST_PIXELS = 256;
const MIST_SIZE = 768; // px χάρτη ανά επανάληψη της υφής
let mist;

/** Απαλή υφή ομίχλης που κινείται μαζί με τον χάρτη. */
function drawMist(ctx, view, worldX, worldY) {
  mist ??= makeMist();
  const scale = (MIST_SIZE / MIST_PIXELS) * 2 ** (view.zoom - Math.floor(view.zoom));
  const size = MIST_PIXELS * scale;
  const pattern = ctx.createPattern(mist, 'repeat');
  pattern.setTransform(
    new DOMMatrix([scale, 0, 0, scale, -((worldX - view.width / 2) % size), -((worldY - view.height / 2) % size)]),
  );
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, view.width, view.height);
}

/** Θόρυβος που επαναλαμβάνεται χωρίς ραφές. */
function makeMist() {
  const n = MIST_PIXELS;
  const canvas = Object.assign(document.createElement('canvas'), { width: n, height: n });
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(n, n);
  const octaves = [3, 6, 12].map((cells) => ({ cells, grid: Float32Array.from({ length: cells ** 2 }, Math.random) }));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let v = 0;
      let weight = 4 / 7;
      for (const { cells, grid } of octaves) {
        const gx = (x / n) * cells;
        const gy = (y / n) * cells;
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const x1 = (x0 + 1) % cells;
        const y1 = (y0 + 1) % cells;
        const u = smooth(gx - x0);
        const w = smooth(gy - y0);
        const upper = grid[y0 * cells + x0] * (1 - u) + grid[y0 * cells + x1] * u;
        const lower = grid[y1 * cells + x0] * (1 - u) + grid[y1 * cells + x1] * u;
        v += (upper * (1 - w) + lower * w) * weight;
        weight /= 2;
      }
      const i = (y * n + x) * 4;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = v > 0.5 ? 255 : 60;
      image.data[i + 3] = Math.abs(v - 0.5) * (v > 0.5 ? 150 : 90);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** Συνδέει την ομίχλη με τον χάρτη MapLibre. */
export class FogLayer {
  segments = new Map(); // id -> FogSegment
  /** Καλείται μετά από κάθε σχεδίαση, για ό,τι κινείται μαζί με την ομίχλη. */
  onDraw = null;
  #clearings = new Map(); // id αξιοθέατου που βρέθηκε -> FogSegment ενός σημείου
  #tears = new Map(); // όσα ανοίγουν αυτή τη στιγμή
  #dark = 0;
  #growing = null;

  constructor(map) {
    this.map = map;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'fog';
    map.getCanvas().after(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    map.on('render', () => this.draw());
    map.on('resize', () => this.draw());
    this.draw();
  }

  set(id, segment) {
    this.segments.set(id, segment);
  }

  remove(prefix) {
    for (const id of this.segments.keys()) if (id.startsWith(prefix)) this.segments.delete(id);
    this.draw();
  }

  /** Όσα βρέθηκαν μένουν ανοιχτά και στο δικό τους σημείο. @param sights {id, at: [lon, lat]}[] */
  setClearings(sights) {
    this.#clearings = new Map(sights.map(({ id, at }) => [id, this.#clearings.get(id) ?? new FogSegment([...at, null])]));
    this.draw();
  }

  /** Σκίζει την ομίχλη πάνω από κάτι που μόλις βρέθηκε. */
  tear(id) {
    const clearing = this.#clearings.get(id);
    if (!clearing || this.calm.matches || document.hidden) return;
    const idle = !this.#tears.size;
    this.#tears.set(id, { xy: clearing.xy, jags: makeJags(), start: performance.now() });
    if (idle) requestAnimationFrame(() => this.#tearing());
  }

  #tearing() {
    this.draw();
    if (this.#tears.size) requestAnimationFrame(() => this.#tearing());
  }

  setDarkness(dark) {
    if (dark === this.#dark) return;
    this.#dark = dark;
    this.draw();
  }

  get dark() {
    return this.#dark;
  }

  /** Προσθέτει σημείο και αφήνει την ομίχλη να υποχωρήσει ως εκεί. */
  extend(id, lon, lat) {
    this.#finishGrowth();
    let segment = this.segments.get(id);
    if (!segment) this.segments.set(id, (segment = new FogSegment()));
    segment.add(lon, lat);
    const { xy } = segment;
    if (xy.length >= 4 && !this.calm.matches && !document.hidden) {
      const n = xy.length;
      this.#growing = { xy, from: [xy[n - 4], xy[n - 3]], to: [xy[n - 2], xy[n - 1]], start: performance.now() };
      requestAnimationFrame(() => this.#grow());
    }
    this.draw();
  }

  #grow() {
    if (!this.#growing) return;
    this.draw();
    if (this.#growing) requestAnimationFrame(() => this.#grow());
  }

  #finishGrowth() {
    const g = this.#growing;
    if (!g) return;
    [g.xy[g.xy.length - 2], g.xy[g.xy.length - 1]] = g.to;
    this.#growing = null;
  }

  draw() {
    const g = this.#growing;
    if (g) {
      const t = Math.min(1, (performance.now() - g.start) / 900);
      if (t === 1) this.#finishGrowth();
      else {
        const e = 1 - (1 - t) ** 3;
        g.xy[g.xy.length - 2] = g.from[0] + (g.to[0] - g.from[0]) * e;
        g.xy[g.xy.length - 1] = g.from[1] + (g.to[1] - g.from[1]) * e;
      }
    }
    const { clientWidth: width, clientHeight: height } = this.map.getContainer();
    const dpr = 1; // η ομίχλη είναι θολή, οπότε περισσότερα pixel μόνο κοστίζουν μπαταρία
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) Object.assign(this.canvas, { width: w, height: h });
    const { lng, lat } = this.map.getCenter();
    const view = { width, height, dpr, lon: lng, lat, zoom: this.map.getZoom() };
    const now = performance.now();
    for (const [id, { start }] of this.#tears) if (now - start >= TEAR_TIME) this.#tears.delete(id);
    const settled = [...this.#clearings].filter(([id]) => !this.#tears.has(id)).map(([, clearing]) => clearing);
    drawFog(this.ctx, view, [...this.segments.values(), ...settled], this.#dark);
    for (const tear of this.#tears.values()) drawTear(this.ctx, view, tear, Math.max(0, now - tear.start) / TEAR_TIME);
    this.onDraw?.();
  }
}
