import { Marker } from '../vendor/maplibre-gl.mjs';
import { CREATURES } from './creatures.js';

const TROT = 1500; // ms για να πάει λίγο πιο πέρα
const FADE = 450; // ms ώσπου να χαθεί στην ομίχλη

/** Κοιτούν δεξιά και πατούν στο y = 52. */
const FIGURES = {
  fox: `
    <path class="fur" d="M21 49C9 52 3 44 6 34c1.200-4 4-6.500 7.500-6-1.500 7 1 12 8.500 14z"/>
    <path class="pale" d="M6 34c1.200-4 4-6.500 7.500-6-.6 3-.5 5.600.4 7.800C11 37 8 36.500 6 34z"/>
    <path class="fur" d="M18 52c-2-11 3-21 12-24h9c4 6 6 15 5 24z"/>
    <path class="pale" d="M33 30h9c1.500 5 1.500 10-.5 14-5-2-8-8-8.500-14z"/>
    <path d="M36 52v-7"/>
    <path class="fur" d="M29 4.500l6 6.500h8l6-6.500 2.500 13.500L39 31 26.500 18z"/>
    <path class="pale" d="M26.500 18L39 31l12.500-13-7.500 1.200-5 6-5-6z"/>
    <circle class="dot" cx="34.200" cy="17" r="1.400"/><circle class="dot" cx="43.800" cy="17" r="1.400"/><circle class="dot" cx="39" cy="29.500" r="2.200"/>`,
  raven: `
    <path d="M29 43v9M36 43v9M26 52h7M33 52h7"/>
    <path class="feather" d="M5 45c5-3 7-7 9-12 4-8 11-12 18-12 1.500-6 7-9.500 12.500-8 4 1 6.500 3.500 7.500 7l8 3-8.500 2.500C50 38 42 45 31 45c-5 0-9-1-12-3z"/>
    <path class="wing" d="M17 37c5-8 13-11 21-9-1 8-8 13-18 12z"/>
    <circle class="pale" cx="45" cy="19.500" r="1.700"/>`,
  reindeer: `
    <path d="M46.500 15c-4-3-5.500-7.500-4.500-13M43 9.500c-3.500.2-6-1.500-7.500-4.500M50 14.500c.5-4.500 3.500-8 8-9.500M53 8.500c-.6-2.500 0-4.800 1.500-6.500"/>
    <path class="leg" d="M17 35v16M23.500 37v14M34 37v14M39.500 35v16"/>
    <path class="hide" d="M12 27c7-4 19-4.500 26-1l4.500-8c1.500-3 4.500-4.500 7.500-3.500l7.500 3c2.500 1.200 2.300 4.800-.3 5.500l-5.700 1.200L47 34c-1.500 4-4.500 6-8.500 6H19c-6 0-8.500-5-7-13z"/>
    <path class="pale" d="M42.500 18.500l5 6.500-3.500 10c-3-1-5.500-4-6-9z"/>
    <path d="M12 27l-4-1.500"/>
    <circle class="dot" cx="50" cy="19" r="1.300"/><circle class="dot" cx="57.500" cy="20.500" r="1.700"/>`,
};

/** Το πλάσμα που φαίνεται πάνω στον χάρτη. Πού θα πάει το αποφασίζει ο Companion. */
export class Animal {
  #map;
  #marker = null;
  #frame;
  #calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(map) {
    this.#map = map;
  }

  /** @param me {lon, lat} όποιος το βλέπει: στέκεται και τον κοιτά */
  appear(kind, place, me) {
    this.leave();
    const element = document.createElement('div');
    element.className = `creature ${kind}`;
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', CREATURES[kind].one);
    element.innerHTML = `<svg viewBox="0 0 64 56" aria-hidden="true"><ellipse class="ground" cx="30" cy="52" rx="20" ry="4"/><g class="figure">${FIGURES[kind]}</g></svg>`;
    this.#marker = new Marker({ element, anchor: 'bottom', offset: [0, 4] }).setLngLat([place.lon, place.lat]).addTo(this.#map);
    this.#look(place, me);
  }

  moveTo(place, me) {
    const marker = this.#marker;
    if (!marker) return;
    cancelAnimationFrame(this.#frame);
    const from = marker.getLngLat();
    if (this.#calm.matches || document.hidden) {
      marker.setLngLat([place.lon, place.lat]);
      return this.#look(place, me);
    }
    this.#look({ lon: from.lng, lat: from.lat }, place);
    marker.getElement().classList.add('moving');
    let startedAt;
    const step = (now) => {
      startedAt ??= now;
      const part = Math.min(1, (now - startedAt) / TROT);
      marker.setLngLat([from.lng + (place.lon - from.lng) * part, from.lat + (place.lat - from.lat) * part]);
      if (part < 1) return void (this.#frame = requestAnimationFrame(step));
      marker.getElement().classList.remove('moving');
      this.#look(place, me); // γυρίζει να δει αν έρχεσαι
    };
    this.#frame = requestAnimationFrame(step);
  }

  /** Χάνεται πίσω στην ομίχλη. */
  leave() {
    const marker = this.#marker;
    if (!marker) return;
    this.#marker = null;
    cancelAnimationFrame(this.#frame);
    marker.getElement().classList.add('leaving');
    setTimeout(() => marker.remove(), this.#calm.matches ? 0 : FADE);
  }

  #look(from, to) {
    this.#marker.getElement().classList.toggle('west', to.lon < from.lon);
  }
}
