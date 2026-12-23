import { distance } from './geo.js';

const MIN_STEP = 5; // μ. ανάμεσα σε δύο σημεία, όσο και στην καταγραφή με GPS
const MIN_MOVE = 4; // px, από μακρινό zoom τα 5 μ. δεν φαίνονται
const SLIP = 60; // px. Ως εδώ, μια γραμμή που τη διακόπτει δεύτερο δάχτυλο ήταν η αρχή ενός zoom.

/**
 * Γραμμές που σχεδιάζει το δάχτυλο πάνω στον χάρτη.
 * Το ένα δάχτυλο γράφει, τα δύο κινούν και ζουμάρουν τον χάρτη όπως πάντα.
 */
export class Sketch {
  /** Ό,τι έχει σχεδιαστεί: {lon, lat}[][] */
  strokes = [];
  #map;
  #onChange;
  #fingers = new Set();
  #stroke = null;
  #lastPixel = null;
  #length = 0; // px της γραμμής που γράφεται τώρα

  constructor(map, onChange) {
    this.#map = map;
    this.#onChange = onChange;
  }

  start() {
    this.strokes = [];
    this.#forget();
    this.#fingers.clear();
    this.#listen('addEventListener');
  }

  stop() {
    this.#listen('removeEventListener');
  }

  undo() {
    this.strokes.pop();
    this.#onChange();
  }

  #listen(action) {
    const area = this.#map.getContainer();
    area.classList.toggle('sketching', action === 'addEventListener');
    // Πριν φτάσουν στον χάρτη: το ένα δάχτυλο είναι δικό μας, τα δύο δικά του.
    for (const type of ['touchstart', 'touchmove', 'mousedown', 'dblclick']) area[action](type, this.#keep, { capture: true });
    area[action]('pointerdown', this.#down);
    area[action]('pointermove', this.#move);
    for (const type of ['pointerup', 'pointercancel']) area[action](type, this.#up);
  }

  #keep = (event) => {
    if (!(event.touches?.length > 1)) event.stopPropagation();
  };

  #down = (event) => {
    if (event.target.closest('.maplibregl-ctrl')) return;
    this.#fingers.add(event.pointerId);
    if (this.#fingers.size === 1) {
      this.#stroke = [];
      this.#add(event);
    } else {
      this.#finish(SLIP);
    }
  };

  #move = (event) => {
    if (this.#stroke && this.#fingers.has(event.pointerId) && this.#add(event)) this.#onChange();
  };

  #up = (event) => {
    this.#fingers.delete(event.pointerId);
    this.#finish(0);
  };

  /** @returns {boolean} αν το σημείο απέχει αρκετά για να κρατηθεί */
  #add({ clientX, clientY }) {
    const box = this.#map.getContainer().getBoundingClientRect();
    const pixel = [clientX - box.left, clientY - box.top];
    const { lng: lon, lat } = this.#map.unproject(pixel);
    if (this.#stroke.length) {
      const moved = Math.hypot(pixel[0] - this.#lastPixel[0], pixel[1] - this.#lastPixel[1]);
      if (moved < MIN_MOVE || distance(this.#stroke.at(-1), { lon, lat }) < MIN_STEP) return false;
      this.#length += moved;
    } else {
      this.#length = 0;
    }
    if (this.#stroke.length === 1) this.strokes.push(this.#stroke); // από το δεύτερο σημείο είναι γραμμή
    this.#stroke.push({ lon, lat });
    this.#lastPixel = pixel;
    return true;
  }

  /** Κλείνει τη γραμμή, ή την πετά αν είναι πιο κοντή από τόσα px. */
  #finish(shortest) {
    if (this.#stroke?.length > 1 && this.#length < shortest) this.strokes.pop();
    const drew = this.#stroke !== null;
    this.#forget();
    if (drew) this.#onChange();
  }

  #forget() {
    this.#stroke = this.#lastPixel = null;
  }
}
