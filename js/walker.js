import { Marker } from '../vendor/maplibre-gl.mjs';
import { distance } from './geo.js';

const GLIDE = 900; // ms, λίγο λιγότερο από τον χρόνο ανάμεσα σε δύο στίγματα
const MAX_GLIDE = 60; // m, μεγαλύτερο άλμα δεν είναι περπάτημα
const GROUND = 6; // px από το κάτω άκρο της εικόνας μέχρι εκεί που πατάει
const REST = 120_000; // ms ακινησίας ώσπου να καθίσει
const JOY = 2600; // ms χαράς για κάθε σφραγίδα

const leg = (side) => `
  <g class="leg ${side}"><path class="limb" d="M24 41v8"/>
    <g class="shin"><path class="limb" d="M24 49v4"/><path class="boot" d="M21 52h6v2.200c2.400.2 4 1.300 4 3.800H21z"/></g>
  </g>`;
const LANTERN = '<g class="lantern"><path d="M24 40v3"/><path class="glass" d="M20.500 43.500h7l1 7.500h-9z"/></g>';
const arm = (side) => `
  <g class="arm ${side}"><path class="cuff" d="M24 28v8"/><path class="sleeve" d="M24 28v8"/>${side === 'front' ? LANTERN : ''}<circle class="mitten" cx="24" cy="38.500" r="3"/></g>`;

const FIGURE = `
<svg viewBox="0 0 48 64" aria-hidden="true">
  <ellipse class="ground" cx="24" cy="58" rx="14" ry="4.500"/>
  <g class="body">
    ${arm('back')}${leg('back')}${leg('front')}
    <rect class="pack" x="8.500" y="25" width="10" height="14" rx="3.500"/>
    <path class="coat" d="M20 23c-3 6-5.500 13-6.500 20q10.500 3.500 21 0c-1-7-3.500-14-6.500-20z"/>
    <path class="coat" d="M23.500 5.500C16 5.500 12.500 10.500 13 16c.4 5 4 9 9.500 9H28c4-1 6.500-4.500 6.500-9 0-6-4.500-10.500-11-10.500z"/>
    <ellipse class="skin" cx="29" cy="16.200" rx="4.800" ry="5.800"/>
    <circle class="eye" cx="30.800" cy="15.600" r="1.100"/>
    <g class="scarf"><path class="knit-edge" d="M16.500 25q8 3.800 14.500.3M28 27.500l1.200 7.500"/><path class="knit" d="M16.500 25q8 3.800 14.500.3M28 27.500l1.200 7.500"/></g>
    ${arm('front')}
  </g>
</svg>`;

const LOOKS = ['display', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'transform', 'transform-origin'];

/** Το ανθρωπάκι ως αυτόνομη εικόνα, ντυμένο για την ώρα και την εποχή, για να μπει σε καμβά. */
export async function figureImage() {
  const host = Object.assign(document.createElement('div'), { className: 'me offstage', innerHTML: FIGURE });
  document.body.append(host);
  const svg = host.querySelector('svg');
  for (const element of [svg, ...svg.querySelectorAll('*')]) {
    const css = getComputedStyle(element);
    element.setAttribute('style', LOOKS.map((name) => `${name}:${css.getPropertyValue(name)}`).join(';'));
  }
  host.remove();
  for (const [name, value] of [['xmlns', 'http://www.w3.org/2000/svg'], ['width', 384], ['height', 512]]) svg.setAttribute(name, value);
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(svg.outerHTML)}`;
  await image.decode();
  return image;
}

/** Το ανθρωπάκι που δείχνει πού είσαι. Πατάει ακριβώς πάνω στη θέση σου. */
export class Walker {
  /** Η τελευταία γνωστή θέση {lon, lat}, ή null. */
  position = null;
  #map;
  #marker;
  #frame;
  #standTimer;
  #restTimer;
  #joyTimer;

  constructor(map) {
    this.#map = map;
    this.element = document.createElement('div');
    this.element.className = 'me';
    this.element.setAttribute('role', 'img');
    this.element.setAttribute('aria-label', 'Εδώ είσαι');
    this.element.innerHTML = FIGURE;
    this.#marker = new Marker({ element: this.element, anchor: 'bottom', offset: [0, GROUND] });
  }

  moveTo({ lon, lat }, { glide = true } = {}) {
    const first = !this.position;
    this.position = { lon, lat };
    cancelAnimationFrame(this.#frame);
    if (first) {
      this.#marker.setLngLat([lon, lat]).addTo(this.#map);
      return this.stir();
    }

    const from = this.#marker.getLngLat();
    const far = distance({ lon: from.lng, lat: from.lat }, this.position) > MAX_GLIDE;
    if (!glide || far || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return void this.#marker.setLngLat([lon, lat]);
    }
    let startedAt;
    const step = (now) => {
      startedAt ??= now;
      const part = Math.min(1, (now - startedAt) / GLIDE);
      this.#marker.setLngLat([from.lng + (lon - from.lng) * part, from.lat + (lat - from.lat) * part]);
      if (part < 1) this.#frame = requestAnimationFrame(step);
    };
    this.#frame = requestAnimationFrame(step);
  }

  /** Γυρίζει προς τα εκεί που πάει. Προς βορρά ή νότο μένει όπως ήταν. */
  face(from, to) {
    const east = (to.lon - from.lon) * Math.cos((to.lat * Math.PI) / 180);
    if (Math.abs(east) > 0.5 * Math.abs(to.lat - from.lat)) this.element.classList.toggle('west', east < 0);
  }

  /** Κάτι κουνήθηκε: αν κάθεται σηκώνεται, και θα ξανακαθίσει μετά από ώρα ακινησίας. */
  stir() {
    this.element.classList.remove('sitting');
    clearTimeout(this.#restTimer);
    this.#restTimer = setTimeout(() => this.element.classList.add('sitting'), REST);
  }

  /** Χοροπηδά με τα χέρια ψηλά. */
  cheer() {
    this.stir();
    this.element.classList.add('happy');
    clearTimeout(this.#joyTimer);
    this.#joyTimer = setTimeout(() => this.element.classList.remove('happy'), JOY);
  }

  /** Περπατά για τόσα ms, εκτός αν στο μεταξύ έρθει νέο βήμα. */
  walk(ms) {
    this.stir();
    this.element.classList.add('walking');
    clearTimeout(this.#standTimer);
    this.#standTimer = setTimeout(() => this.stand(), ms);
  }

  stand() {
    clearTimeout(this.#standTimer);
    this.element.classList.remove('walking');
  }
}
