import { Flurry, ShakeSensor } from './flurry.js';
import { CREDIT } from './picture.js';

// Όλα σε μονάδες αυτού του πλαισίου. Στην οθόνη και στην εικόνα απλώς μεγαλώνουν.
const WIDTH = 360;
const HEIGHT = 424;
const X = 180;
const Y = 160;
const R = 152;
const DISC = { y: 0.47, rx: 0.82, ry: 0.3 }; // ο χάρτης, σε ακτίνες. Εκεί κάθεται και το χιόνι του Flurry
const FLAKES = 190;
const PICTURE = 3; // η εικόνα που στέλνεται έχει πλάτος 1080
const INK = '#17302c';
const CREAM = '#fff8ea';

/** Τα σπίτια της πλατείας: κέντρο, πλάτος και ύψος σε ακτίνες, χρώμα, και αν η στέγη έχει σκαλιά. */
const HOUSES = [
  [-0.66, 0.24, 0.42, '#dfa63a', false],
  [-0.43, 0.24, 0.6, '#b04a36', true],
  [-0.19, 0.26, 0.5, '#e3c98d', false],
  [0.33, 0.25, 0.62, '#dfa63a', true],
  [0.57, 0.23, 0.47, '#b04a36', false],
  [0.77, 0.2, 0.34, '#e3c98d', false],
];

/** Χιονόσφαιρα με τον χάρτη σου. Ζωγραφίζεται ξανά μόνο όσο πέφτει χιόνι. */
export class Globe {
  #canvas;
  #onChange;
  #scene = null;
  #layers;
  #flurry;
  #sensor;
  #frame = null;
  #last = 0;

  /** @param onChange(snowing) όταν αρχίζει ή σταματά το χιόνι */
  constructor(canvas, onChange) {
    this.#canvas = canvas;
    this.#onChange = onChange;
    canvas.style.aspectRatio = `${WIDTH} / ${HEIGHT}`;
  }

  /** @param scene {map, spot: [u, v], figure, night, title, subtitle} map: τετράγωνος καμβάς, spot: πού στέκεται το ανθρωπάκι πάνω του, 0..1 */
  show(scene) {
    this.#scene = scene;
    const scale = (this.#canvas.clientWidth * Math.min(2, devicePixelRatio)) / WIDTH;
    Object.assign(this.#canvas, { width: Math.round(WIDTH * scale), height: Math.round(HEIGHT * scale) });
    this.#layers = makeLayers(scene, scale);
    this.#flurry = new Flurry(FLAKES);
    this.#sensor = new ShakeSensor();
    this.#paint();
    addEventListener('devicemotion', this.#feel);
  }

  hide() {
    removeEventListener('devicemotion', this.#feel);
    cancelAnimationFrame(this.#frame);
    this.#frame = null;
    this.#scene = this.#layers = null;
  }

  shake(strength) {
    if (!this.#scene) return;
    this.#flurry.shake(strength);
    if (this.#frame !== null) return;
    this.#onChange(true);
    this.#last = performance.now();
    this.#frame = requestAnimationFrame(this.#tick);
  }

  /** Η σφαίρα όπως είναι τώρα, σε εικόνα. @returns {Promise<Blob>} */
  toBlob() {
    const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH * PICTURE, height: HEIGHT * PICTURE });
    const ctx = canvas.getContext('2d');
    const night = this.#scene.night;
    const back = ctx.createLinearGradient(0, 0, 0, canvas.height);
    back.addColorStop(0, night ? '#2c3f4a' : '#dfe8e8');
    back.addColorStop(1, night ? '#1b2a33' : '#f3f6f4');
    ctx.fillStyle = back;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    paint(ctx, makeLayers(this.#scene, PICTURE), this.#flurry, PICTURE);
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Η εικόνα δεν φτιάχτηκε.'))), 'image/jpeg', 0.92));
  }

  #feel = ({ accelerationIncludingGravity: a, timeStamp }) => {
    if (a?.x == null || a.y == null || a.z == null) return;
    const strength = this.#sensor.add(a, timeStamp);
    if (strength) this.shake(strength);
  };

  #tick = (now) => {
    this.#flurry.step(Math.max(0, now - this.#last) / 1000);
    this.#last = now;
    this.#paint();
    this.#frame = this.#flurry.resting ? null : requestAnimationFrame(this.#tick);
    if (this.#frame === null) this.#onChange(false);
  };

  #paint() {
    const ctx = this.#canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
    paint(ctx, this.#layers, this.#flurry, this.#canvas.width / WIDTH);
  }
}

/** Ό,τι δεν κινείται ζωγραφίζεται μία φορά: ο κόσμος μέσα, το ανθρωπάκι, και το γυαλί με τη βάση από πάνω. */
function makeLayers(scene, scale) {
  const layer = (draw) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(WIDTH * scale), height: Math.round(HEIGHT * scale) });
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.lineCap = ctx.lineJoin = 'round';
    draw(ctx, scene);
    return canvas;
  };
  return { world: layer(drawWorld), figure: layer(drawFigure), glass: layer(drawGlass), feet: feetOf(scene) };
}

function paint(ctx, { world, figure, glass, feet }, flurry, scale) {
  ctx.drawImage(world, 0, 0);
  const flakes = (behind) => {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    for (const { x, y, floor, size } of flurry.flakes) {
      if (floor < feet.floor !== behind) continue;
      ctx.moveTo(X + (x + size) * R, Y + y * R);
      ctx.arc(X + x * R, Y + y * R, size * R, 0, 2 * Math.PI);
    }
    ctx.fill();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  flakes(true);
  ctx.drawImage(figure, 0, 0);
  flakes(false);
  ctx.drawImage(glass, 0, 0);
}

/** Πού πατά το ανθρωπάκι: το τέλος της διαδρομής, πάνω στον γερμένο χάρτη. */
function feetOf({ spot: [u, v] }) {
  const floor = DISC.y + (2 * v - 1) * DISC.ry;
  return { x: X + (2 * u - 1) * DISC.rx * R, y: Y + floor * R, floor };
}

function insideGlass(ctx) {
  ctx.beginPath();
  ctx.arc(X, Y, R, 0, 2 * Math.PI);
  ctx.clip();
}

function drawWorld(ctx, { map, night }) {
  insideGlass(ctx);
  const sky = ctx.createLinearGradient(0, Y - R, 0, Y + 0.4 * R);
  for (const [at, color] of night ? [[0, '#1a2a44'], [1, '#47607c']] : [[0, '#9fbfd3'], [1, '#e9f0ee']]) sky.addColorStop(at, color);
  ctx.fillStyle = sky;
  ctx.fillRect(X - R, Y - R, 2 * R, 2 * R);

  ctx.save();
  ctx.translate(X, Y + 0.3 * R);
  ctx.scale(R, R);
  ctx.lineWidth = 0.011;
  ctx.strokeStyle = INK;
  drawChurch(ctx);
  for (const house of HOUSES) drawHouse(ctx, house);
  ctx.restore();
  if (night) {
    ctx.fillStyle = 'rgba(22, 36, 60, 0.42)';
    ctx.fillRect(X - R, Y - R, 2 * R, 1.4 * R);
  }

  // Το χιόνι στο έδαφος, και ο χάρτης ξαπλωμένος πάνω του.
  const oval = (rx, ry, dy = 0) => {
    ctx.beginPath();
    ctx.ellipse(X, Y + (DISC.y + dy) * R, rx * R, ry * R, 0, 0, 2 * Math.PI);
  };
  oval(1.02, 0.4, 0.06);
  ctx.fillStyle = night ? '#c9d6e2' : '#f5f9fb';
  ctx.fill();
  oval(DISC.rx + 0.015, DISC.ry + 0.012, 0.022);
  ctx.fillStyle = night ? '#8a9cae' : '#b9c8cf';
  ctx.fill();
  ctx.save();
  oval(DISC.rx, DISC.ry);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(map, X - DISC.rx * R, Y + (DISC.y - DISC.ry) * R, 2 * DISC.rx * R, 2 * DISC.ry * R);
  ctx.restore();
}

function drawHouse(ctx, [x, width, height, color, steps]) {
  const [left, right, top, peak] = [x - width / 2, x + width / 2, -height, -height - width * 0.62];
  ctx.beginPath();
  ctx.moveTo(left, 0);
  ctx.lineTo(left, top);
  if (steps) {
    const [dx, dy] = [width / 7, (top - peak) / 3];
    for (let i = 0; i < 3; i++) {
      ctx.lineTo(left + i * dx, top - (i + 1) * dy);
      ctx.lineTo(left + (i + 1) * dx, top - (i + 1) * dy);
    }
    for (let i = 3; i > 0; i--) {
      ctx.lineTo(right - i * dx, top - i * dy);
      ctx.lineTo(right - (i - 1) * dx, top - i * dy);
    }
  } else {
    ctx.lineTo(x, peak);
  }
  ctx.lineTo(right, top);
  ctx.lineTo(right, 0);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  for (let y = top + 0.03; y < -0.08; y += 0.125) for (const side of [-0.24, 0.24]) ctx.fillRect(x + side * width - 0.018, y, 0.036, 0.055);
  if (steps) return;
  // Χιόνι στη στέγη
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(left - 0.008, top + 0.012);
  ctx.lineTo(x, peak);
  ctx.lineTo(right + 0.008, top + 0.012);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 0.032;
  ctx.stroke();
  ctx.restore();
}

/** Ο πύργος που ξεχωρίζει πάνω από τις στέγες. */
function drawChurch(ctx) {
  ctx.fillStyle = '#9c6b4d';
  ctx.fillRect(-0.005, -0.72, 0.17, 0.72);
  ctx.strokeRect(-0.005, -0.72, 0.17, 0.72);
  ctx.beginPath();
  ctx.moveTo(-0.03, -0.72);
  ctx.lineTo(0.08, -1.13);
  ctx.lineTo(0.19, -0.72);
  ctx.closePath();
  ctx.fillStyle = '#5d8478';
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.fillRect(0.06, -0.64, 0.04, 0.09);
}

function drawFigure(ctx, { figure, ...scene }) {
  const { x, y } = feetOf(scene);
  const height = 62;
  insideGlass(ctx);
  ctx.drawImage(figure, x - (height * 0.75) / 2, y - (height * 58) / 64, height * 0.75, height); // οι μπότες είναι στο 58 από τα 64
}

function drawGlass(ctx, { night, title, subtitle }) {
  // Το γυαλί πιάνει φως στην άκρη και πάνω αριστερά.
  const rim = ctx.createRadialGradient(X, Y, R * 0.72, X, Y, R);
  rim.addColorStop(0, 'rgba(255, 255, 255, 0)');
  rim.addColorStop(0.8, 'rgba(236, 246, 250, 0.16)');
  rim.addColorStop(1, 'rgba(236, 246, 250, 0.6)');
  ctx.beginPath();
  ctx.arc(X, Y, R, 0, 2 * Math.PI);
  ctx.fillStyle = rim;
  ctx.fill();
  ctx.strokeStyle = night ? '#c5d3dc' : INK;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  for (const [radius, from, to, width] of [[0.87, 1.09, 1.34, 8], [0.87, 1.4, 1.43, 8], [0.9, 0.12, 0.24, 4]]) {
    ctx.beginPath();
    ctx.arc(X, Y, R * radius, from * Math.PI, to * Math.PI);
    ctx.lineWidth = width;
    ctx.stroke();
  }

  // Ξύλινη βάση στο κόκκινο των σουηδικών σπιτιών, με ταμπελάκι.
  const base = new Path2D('M78 288Q180 322 282 288L300 372Q302 386 288 388Q180 398 72 388Q58 386 60 372Z');
  ctx.fillStyle = '#97291c';
  ctx.fill(base);
  ctx.save();
  ctx.clip(base);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.fill(new Path2D('M40 372Q180 386 320 372V400H40Z'));
  ctx.strokeStyle = 'rgba(255, 220, 190, 0.35)';
  ctx.lineWidth = 3;
  ctx.stroke(new Path2D('M76 295Q180 329 284 295'));
  ctx.restore();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.4;
  ctx.stroke(base);

  ctx.beginPath();
  ctx.roundRect(X - 96, 326, 192, 45, 7);
  ctx.fillStyle = CREAM;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.stroke();
  const write = (text, y, font, color, width) => {
    ctx.font = `${font} Commissioner`;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(text, X, y, width); // αν δεν χωρά, στενεύει
  };
  write(title, 345, '700 17px', INK, 180);
  write(subtitle, 362, '500 13px', '#48605b', 180);
  write(CREDIT, 416, '400 10px', night ? '#a7b6b8' : '#48605b', 340);
}
