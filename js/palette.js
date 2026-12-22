const SNOW = [244, 248, 251];
const GREEN = /^(park|landcover_(wood|grass)|landuse_(cemetery|pitch|track))/;
const STREET = /^(road|bridge|tunnel)_/;
const BIG_STREET = /(motorway|trunk|primary|secondary)/;

export const mix = (a, b, k) => a.map((v, i) => v + ((b[i] ?? v) - v) * k);
const luma = ([r, g, b]) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

/** Τι χρώμα παίρνει τη νύχτα κάθε στοιχείο: σκούρο έδαφος, δρόμοι στο φως της λάμπας, ανοιχτά γράμματα. */
function atNight(rgb, layer, property) {
  if (property === 'text-color') return mix(rgb, [255, 246, 226], 0.96);
  if (property.endsWith('halo-color')) return [17, 26, 35];
  if (layer.startsWith('building')) return [88, 97, 104];
  if (layer.includes('casing')) return [44, 54, 64];
  if (layer.includes('rail')) return [108, 118, 126];
  if (STREET.test(layer)) return rgb.map((v, i) => v * (BIG_STREET.test(layer) ? [0.92, 0.76, 0.52] : [0.76, 0.66, 0.51])[i]);
  const light = Math.min(1, Math.max(0, (luma(rgb) - 0.6) / 0.35));
  return mix(mix([10, 34, 66], [53, 64, 71], light), rgb, 0.07);
}

/** Χρώμα CSS σε [r, g, b, a], ή null αν το κείμενο δεν είναι χρώμα. */
const parsed = new Map();
let pen;
function parse(text) {
  if (parsed.has(text)) return parsed.get(text);
  let color = null;
  if (CSS.supports('color', text)) {
    pen ??= document.createElement('canvas').getContext('2d');
    pen.fillStyle = text;
    const hex = pen.fillStyle.match(/^#(..)(..)(..)$/);
    color = hex ? [...hex.slice(1).map((h) => parseInt(h, 16)), 1] : pen.fillStyle.match(/[\d.]+/g).map(Number);
  }
  parsed.set(text, color);
  return color;
}

/**
 * Ξαναβάφει ένα χρώμα του χάρτη, ή όλα τα χρώματα μέσα σε έκφραση του MapLibre.
 * @param sky {dark: 0..1, snow: boolean}
 */
export function repaint(value, layer, property, { dark, snow }) {
  if (Array.isArray(value)) return value.map((v) => repaint(v, layer, property, { dark, snow }));
  const color = typeof value === 'string' && parse(value);
  if (!color) return value;
  let rgb = color.slice(0, 3);
  if (snow && GREEN.test(layer)) rgb = mix(rgb, SNOW, 0.72);
  // Τα γράμματα αλλάζουν μονομιάς: στη μέση της διαδρομής θα είχαν το χρώμα του περιγράμματός τους.
  const amount = property.startsWith('text') ? Math.round(dark) : dark;
  rgb = mix(rgb, atNight(rgb, layer, property), amount);
  return `rgba(${rgb.map(Math.round).join(',')},${color[3]})`;
}

/** Κρατά τα αρχικά χρώματα του χάρτη και τον βάφει για την ώρα και την εποχή. */
export class MapPalette {
  #map;
  #colors = [];
  #patterns = [];
  #sky = null;

  constructor(map) {
    this.#map = map;
    map.on('style.load', () => {
      this.#colors = map.getStyle().layers.flatMap(({ id, paint = {} }) =>
        Object.entries(paint).filter(([property]) => property.endsWith('color')).map(([property, value]) => ({ id, property, value })),
      );
      this.#patterns = map.getStyle().layers.filter(({ paint }) => paint?.['fill-pattern']).map(({ id, paint }) => ({ id, opacity: paint['fill-opacity'] ?? 1 }));
      if (this.#sky) this.#paint();
    });
  }

  set(sky) {
    if (this.#sky && this.#sky.dark === sky.dark && this.#sky.snow === sky.snow) return;
    this.#sky = sky;
    this.#paint();
  }

  #paint() {
    const { dark } = this.#sky;
    for (const { id, property, value } of this.#colors) this.#map.setPaintProperty(id, property, repaint(value, id, property, this.#sky));
    // Τα μοτίβα και η σκίαση είναι εικόνες και δεν βάφονται, οπότε σβήνουν.
    for (const { id, opacity } of this.#patterns) this.#map.setPaintProperty(id, 'fill-opacity', opacity * (1 - 0.9 * dark));
    if (this.#map.getLayer('natural_earth')) this.#map.setPaintProperty('natural_earth', 'raster-brightness-max', 1 - 0.8 * dark);
  }
}
