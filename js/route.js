import { mercator } from './geo.js';

const TILE = 512;
const INK = '#97291c'; // το κόκκινο των σουηδικών σπιτιών, ίδιο μέρα και νύχτα
const EDGE = '#fff8ea';
const SPOT = '#d8950f';

/**
 * Οι γραμμές ως ένα path, σε px της θέας.
 * @param view {width, height, lon, lat, zoom} με width/height σε CSS px
 * @param segments FogSegment[], με συντεταγμένες mercator
 * @param skip px: σημεία πιο κοντά από αυτό στο προηγούμενο δεν αλλάζουν την εικόνα
 * @param margin px γύρω από την οθόνη που μετράνε ακόμα
 * @returns {Path2D | null} null αν δεν φαίνεται τίποτα
 */
export function tracePath({ width, height, lon, lat, zoom }, segments, { skip = 1.5, margin = 0 } = {}) {
  const world = TILE * 2 ** zoom;
  const [cx, cy] = mercator(lon, lat);
  const left = cx - (width / 2 + margin) / world;
  const right = cx + (width / 2 + margin) / world;
  const top = cy - (height / 2 + margin) / world;
  const bottom = cy + (height / 2 + margin) / world;
  const path = new Path2D();
  let any = false;
  for (const { xy, box } of segments) {
    if (box[2] < left || box[0] > right || box[3] < top || box[1] > bottom) continue;
    any = true;
    let px = (xy[0] - cx) * world + width / 2;
    let py = (xy[1] - cy) * world + height / 2;
    path.moveTo(px, py);
    path.lineTo(px + 0.01, py); // μοναδικό σημείο: δίνει κύκλο
    for (let i = 2; i < xy.length; i += 2) {
      const x = (xy[i] - cx) * world + width / 2;
      const y = (xy[i + 1] - cy) * world + height / 2;
      if ((x - px) ** 2 + (y - py) ** 2 < skip ** 2 && i < xy.length - 2) continue;
      path.lineTo(x, y);
      px = x;
      py = y;
    }
  }
  return any ? path : null;
}

/**
 * Ζωγραφίζει μία βόλτα: γραμμή με ανοιχτό περίγραμμα, κύκλος στην αρχή, τελεία στο τέλος.
 * Ό,τι σχεδιάστηκε με το χέρι βγαίνει διακεκομμένο.
 * @param ends false για πολλές βόλτες μαζί: πιο λεπτές γραμμές, χωρίς αρχή και τέλος
 */
export function drawRoute(ctx, view, segments, { ends = true } = {}) {
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  const walked = tracePath(view, segments.filter((s) => !s.drawn), { margin: 10 });
  const drawn = tracePath(view, segments.filter((s) => s.drawn), { margin: 10 });
  if (!walked && !drawn) return;
  ctx.lineCap = ctx.lineJoin = 'round';
  const width = ends ? 4.5 : 3;
  const stroke = (path, color, lineWidth, dash = []) => {
    if (!path) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.stroke(path);
  };
  for (const path of [walked, drawn]) stroke(path, EDGE, width + 3.5);
  stroke(drawn, INK, width - 0.5, [width * 1.6, width * 2.2]);
  stroke(walked, INK, width);
  ctx.setLineDash([]);
  if (!ends) return;
  const world = TILE * 2 ** view.zoom;
  const [cx, cy] = mercator(view.lon, view.lat);
  const dot = (x, y, fill) => {
    ctx.beginPath();
    ctx.arc((x - cx) * world + view.width / 2, (y - cy) * world + view.height / 2, 6.5, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = fill === INK ? EDGE : INK;
    ctx.stroke();
  };
  const last = segments.at(-1).xy;
  dot(segments[0].xy[0], segments[0].xy[1], EDGE);
  dot(last.at(-2), last.at(-1), INK);
}

/** Πλαίσιο [[δύση, νότος], [ανατολή, βορράς]] γύρω από γραμμές. */
export function boundsOf(segments) {
  const boxes = segments.map((s) => s.box);
  const lon = (x) => (x - 0.5) * 360;
  const lat = (y) => (Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) * 360) / Math.PI - 90;
  return [
    [lon(Math.min(...boxes.map((b) => b[0]))), lat(Math.max(...boxes.map((b) => b[3])))],
    [lon(Math.max(...boxes.map((b) => b[2]))), lat(Math.min(...boxes.map((b) => b[1])))],
  ];
}

const SKETCH = 48;

/** Μικρό σχέδιο της διαδρομής για τη λίστα, με τον βορρά πάνω. */
export function sketchSvg(segments) {
  const boxes = segments.map((s) => s.box);
  const [x0, y0] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1]))];
  const [x1, y1] = [Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  const scale = (SKETCH - 10) / Math.max(x1 - x0, y1 - y0, 1e-9);
  const px = (x) => SKETCH / 2 + (x - (x0 + x1) / 2) * scale;
  const py = (y) => SKETCH / 2 + (y - (y0 + y1) / 2) * scale;
  const d = { walked: '', drawn: '' };
  for (const { xy, drawn } of segments) {
    const kind = drawn ? 'drawn' : 'walked';
    let [lastX, lastY] = [px(xy[0]), py(xy[1])];
    d[kind] += `M${lastX.toFixed(1)} ${lastY.toFixed(1)}`;
    for (let i = 2; i < xy.length; i += 2) {
      const [x, y] = [px(xy[i]), py(xy[i + 1])];
      if (Math.hypot(x - lastX, y - lastY) < 0.8 && i < xy.length - 2) continue;
      d[kind] += `L${x.toFixed(1)} ${y.toFixed(1)}`;
      [lastX, lastY] = [x, y];
    }
  }
  const { xy } = segments.at(-1);
  return `<svg class="sketch" viewBox="0 0 ${SKETCH} ${SKETCH}" aria-hidden="true"><path d="${d.walked}"/>${d.drawn && `<path class="drawn" d="${d.drawn}"/>`}<circle class="fill" cx="${px(xy.at(-2)).toFixed(1)}" cy="${py(xy.at(-1)).toFixed(1)}" r="3.4"/></svg>`;
}

/** Η διαδρομή μίας βόλτας πάνω από τον χάρτη, όσο την κοιτάς. */
export class RouteLayer {
  #segments = [];
  #spots = [];

  constructor(map) {
    this.map = map;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'route';
    this.canvas.width = this.canvas.height = 0;
    map.getCanvasContainer().querySelector('canvas.fog').after(this.canvas);
    map.on('render', () => this.draw());
    map.on('resize', () => this.draw());
  }

  /**
   * @param segments FogSegment[], άδειο για να σβήσει
   * @param spots σημεία {lon, lat} που ξεχωρίζουν με δαχτυλίδι: οι άκρες ενός κενού
   */
  show(segments, spots = []) {
    this.#segments = segments;
    this.#spots = spots;
    this.draw();
  }

  draw() {
    if (!this.#segments.length) {
      if (this.canvas.width) this.canvas.width = this.canvas.height = 0;
      return;
    }
    const { clientWidth: width, clientHeight: height } = this.map.getContainer();
    const dpr = Math.min(2, devicePixelRatio);
    Object.assign(this.canvas, { width: Math.round(width * dpr), height: Math.round(height * dpr) }); // το ίδιο μέγεθος καθαρίζει τον καμβά
    const { lng: lon, lat } = this.map.getCenter();
    const ctx = this.canvas.getContext('2d');
    drawRoute(ctx, { width, height, dpr, lon, lat, zoom: this.map.getZoom() }, this.#segments);
    for (const spot of this.#spots) {
      const { x, y } = this.map.project([spot.lon, spot.lat]);
      ctx.beginPath();
      ctx.arc(x, y, 13, 0, 2 * Math.PI);
      for (const [color, line] of [[EDGE, 8], [SPOT, 4]]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = line;
        ctx.stroke();
      }
    }
  }
}
