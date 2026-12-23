import { mercator } from './geo.js';

const TILE = 512;
const NEAR_ZOOM = 14.5; // από πιο μακριά θα ήταν μουτζούρα
const STRIDE = 10; // px ανάμεσα σε δύο χνάρια, στο ακέραιο zoom
const OLDEST = 0.3;
const DAY = 86_400_000;

/**
 * Πού πατά το κάθε πόδι πάνω σε μια γραμμή.
 * @param xy [x, y, x, y, ...] σε px
 * @param area {left, top, right, bottom, spacing} ό,τι πέφτει έξω δεν επιστρέφεται
 * @returns {{x: number, y: number, angle: number}[]} angle: προς τα πού κοιτά το χνάρι
 */
export function printsAlong(xy, { left, top, right, bottom, spacing }) {
  const prints = [];
  const side = spacing * 0.24;
  let index = 0;
  let start = 0; // μήκος της γραμμής ως την αρχή του τωρινού κομματιού
  for (let i = 2; i < xy.length; i += 2) {
    const [ax, ay, bx, by] = [xy[i - 2], xy[i - 1], xy[i], xy[i + 1]];
    const length = Math.hypot(bx - ax, by - ay);
    const end = start + length;
    const seen = Math.max(ax, bx) >= left - spacing && Math.min(ax, bx) <= right + spacing && Math.max(ay, by) >= top - spacing && Math.min(ay, by) <= bottom + spacing;
    if (!seen) index = Math.max(index, Math.floor(end / spacing) + 1);
    const angle = Math.atan2(by - ay, bx - ax);
    for (; index * spacing <= end && length; index++) {
      const part = (index * spacing - start) / length;
      const foot = index % 2 ? side : -side;
      const x = ax + (bx - ax) * part - Math.sin(angle) * foot;
      const y = ay + (by - ay) * part + Math.cos(angle) * foot;
      if (x >= left && x <= right && y >= top && y <= bottom) prints.push({ x, y, angle });
    }
    start = end;
  }
  return prints;
}

/** Πόσο καθαρά φαίνονται τα χνάρια: 1 τα σημερινά, λιγότερο όσο τα σκεπάζει το χιόνι των επόμενων ημερών. */
export function freshness(t, now) {
  if (t === null || t === undefined) return OLDEST;
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / DAY);
  return days < 1 ? 1 : Math.max(OLDEST, 0.7 - 0.08 * (days - 1));
}

/** Μία μπότα που κοιτά δεξιά: πέλμα και τακούνι. */
function boot(path, { x, y, angle }, size) {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const oval = (forward, rx, ry) => {
    path.moveTo(x + forward * cos + rx * cos, y + forward * sin + rx * sin);
    path.ellipse(x + forward * cos, y + forward * sin, rx, ry, angle, 0, 2 * Math.PI);
  };
  oval(size * 0.17, size * 0.25, size * 0.14);
  oval(-size * 0.22, size * 0.12, size * 0.11);
}

/** Τα χνάρια στο χιόνι, πάνω από την ομίχλη και κάτω από τη διαδρομή που κοιτάς. */
export class Footprints {
  #enabled = false;

  /** @param dateOf(trackId) πότε έγινε η βόλτα, σε ms, ή null */
  constructor(map, fog, dateOf) {
    this.map = map;
    this.fog = fog;
    this.dateOf = dateOf;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'prints';
    this.canvas.width = this.canvas.height = 0;
    fog.canvas.after(this.canvas);
    fog.onDraw = () => this.draw(); // μαζί με την ομίχλη, γιατί μεγαλώνουν μαζί της
  }

  set(enabled) {
    if (enabled === this.#enabled) return;
    this.#enabled = enabled;
    this.draw();
  }

  draw() {
    const zoom = this.map.getZoom();
    if (!this.#enabled || zoom < NEAR_ZOOM) {
      if (this.canvas.width) this.canvas.width = this.canvas.height = 0;
      return;
    }
    const { clientWidth: width, clientHeight: height } = this.map.getContainer();
    const dpr = Math.min(2, devicePixelRatio);
    Object.assign(this.canvas, { width: Math.round(width * dpr), height: Math.round(height * dpr) }); // καθαρίζει κιόλας
    const ctx = this.canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const world = TILE * 2 ** zoom;
    const { lng, lat } = this.map.getCenter();
    const [cx, cy] = mercator(lng, lat);
    // Διπλασιάζεται σε κάθε ακέραιο zoom, ώστε ενδιάμεσα τα χνάρια να μένουν καρφωμένα στη θέση τους.
    const spacing = STRIDE * 2 ** (zoom - Math.round(zoom));
    const area = { left: 0, top: 0, right: width, bottom: height, spacing };
    const [halfWidth, halfHeight] = [width / 2 / world, height / 2 / world];
    const paths = new Map(); // πόσο καθαρά -> Path2D, για μία πινελιά ανά μέρα
    for (const [id, { xy, box, drawn }] of this.fog.segments) {
      if (drawn || box[2] < cx - halfWidth || box[0] > cx + halfWidth || box[3] < cy - halfHeight || box[1] > cy + halfHeight) continue;
      const line = xy.map((v, i) => (i % 2 ? (v - cy) * world + height / 2 : (v - cx) * world + width / 2));
      const prints = printsAlong(line, area);
      if (!prints.length) continue;
      const clear = freshness(this.dateOf(id.split(':')[0]), Date.now());
      if (!paths.has(clear)) paths.set(clear, new Path2D());
      // Το χιόνι που έπεσε από πάνω κλείνει τα παλιά χνάρια, όχι μόνο τα ξεθωριάζει.
      for (const print of prints) boot(paths.get(clear), print, spacing * (0.7 + 0.35 * clear));
    }
    const night = this.fog.dark > 0.5;
    for (const [clear, path] of paths) {
      ctx.fillStyle = night ? `rgba(222, 233, 241, ${0.75 * clear})` : `rgba(58, 82, 104, ${0.7 * clear})`;
      ctx.fill(path);
    }
  }
}
