import { Map as MapLibre } from '../vendor/maplibre-gl.mjs';
import { drawFog } from './fog.js';
import { boundsOf, drawRoute } from './route.js';

// Κάθετη εικόνα 4:5, όπως τη δείχνουν ολόκληρη τα περισσότερα app μηνυμάτων. Όλα σε CSS px, διπλά στην εικόνα.
const WIDTH = 540;
const HEIGHT = 675;
const MAP_HEIGHT = 530;
const CARD = 502; // από εδώ και κάτω είναι τα νούμερα
const SCALE = 2;
const PATIENCE = 8000; // ms, χωρίς δίκτυο η εικόνα βγαίνει με όσα κομμάτια χάρτη υπάρχουν
const EMPTY_STYLE = { version: 8, sources: {}, layers: [] };
const CREDIT = 'OpenFreeMap © OpenMapTiles, δεδομένα OpenStreetMap'; // το ζητά η άδεια του χάρτη

/**
 * Φτιάχνει μέσα στο κινητό την εικόνα μίας βόλτας ή ενός ταξιδιού. Ανοίγουν μόνο οι γραμμές που δίνονται.
 * @param style το style του χάρτη όπως είναι βαμμένο τώρα, ή undefined
 * @param lines FogSegment[]
 * @param many true αν οι γραμμές είναι από πολλές βόλτες
 * @param icons εικόνες για τις σφραγίδες
 * @returns {Promise<Blob>}
 */
export async function drawPicture({ style, lines, many = false, dark, title, distance, details, icons }) {
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(`--${name}`).trim();
  await Promise.all(['400 20px Commissioner', '700 44px Commissioner'].map((font) => document.fonts.load(font, 'Ξ0')));

  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH * SCALE, height: HEIGHT * SCALE });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color('mist');
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const stage = Object.assign(document.createElement('div'), { className: 'offstage' });
  Object.assign(stage.style, { width: `${WIDTH}px`, height: `${MAP_HEIGHT}px` });
  document.body.append(stage);
  const map = new MapLibre({
    container: stage,
    style: style ?? EMPTY_STYLE,
    bounds: boundsOf(lines),
    fitBoundsOptions: { padding: { top: 48, bottom: 48 + MAP_HEIGHT - CARD, left: 56, right: 56 }, maxZoom: 16.5 },
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    pixelRatio: SCALE,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  try {
    await Promise.race([map.once('idle'), new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
    const { lng: lon, lat } = map.getCenter();
    const view = { width: WIDTH, height: MAP_HEIGHT, lon, lat, zoom: map.getZoom() };
    ctx.drawImage(map.getCanvas(), 0, 0, WIDTH * SCALE, MAP_HEIGHT * SCALE);
    const fog = Object.assign(document.createElement('canvas'), { width: WIDTH, height: MAP_HEIGHT });
    drawFog(fog.getContext('2d'), { ...view, dpr: 1 }, lines, dark);
    ctx.drawImage(fog, 0, 0, WIDTH * SCALE, MAP_HEIGHT * SCALE);
    drawRoute(ctx, { ...view, dpr: SCALE }, lines, { ends: !many });
  } finally {
    map.remove();
    stage.remove();
  }

  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.fillStyle = color('paper');
  ctx.beginPath();
  ctx.roundRect(0, CARD, WIDTH, HEIGHT - CARD + 24, 24);
  ctx.fill();

  const left = 28;
  const right = WIDTH - 28;
  const write = (text, x, y, font, ink, align = 'left') => {
    ctx.font = `${font} Commissioner`;
    ctx.fillStyle = color(ink);
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
  };
  ctx.font = '650 21px Commissioner';
  write(shorten(ctx, title, right - left), left, CARD + 38, '650 21px', 'ink');
  write(distance, left, CARD + 88, '700 44px', 'ink');
  write(details, left, CARD + 117, '400 17px', 'ink-soft');
  write(CREDIT, left, HEIGHT - 17, '400 11px', 'ink-soft');
  write('Ξέφωτο', right, HEIGHT - 16, '700 17px', 'ink', 'right');

  // Όσες σφραγίδες χωράνε δίπλα στην απόσταση, οι υπόλοιπες με αριθμό.
  const shown = icons.length > 5 ? icons.slice(0, 4) : icons;
  let x = right;
  if (shown.length < icons.length) {
    write(`+${icons.length - shown.length}`, x, CARD + 83, '650 20px', 'ink', 'right');
    x -= 40;
  }
  for (const icon of [...shown].reverse()) {
    ctx.drawImage(icon, x - 44, CARD + 54, 44, 44);
    x -= 50;
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Η εικόνα δεν φτιάχτηκε.'))), 'image/jpeg', 0.9));
}

/** Κόβει ένα μεγάλο όνομα για να χωρέσει στο πλάτος, με το font που έχει ήδη ο καμβάς. */
function shorten(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let short = text;
  while (short && ctx.measureText(`${short}…`).width > width) short = short.slice(0, -1);
  return `${short.trimEnd()}…`;
}
