import { distance } from './geo.js';
import { metersTo, nearest, toward } from './sights.js';

const FIRST = 300; // μ. βόλτας πριν εμφανιστεί κάτι
const SPREAD = 900; // μ., τόσο απρόβλεπτο είναι το πότε
const AHEAD = 65; // μ. μπροστά σου στέκεται και περιμένει
const SHY = 35; // μ., πιο κοντά δεν σε αφήνει
const ROOM = 120; // μ. ως το κρυμμένο μέρος, για να αξίζει η διαδρομή
const LOST = 180; // μ. που απομακρύνθηκες από εκεί που σε πήγαινε
const RAD = Math.PI / 180;
const M_PER_DEG = 111195;

/** Ποια πλάσματα ζουν στην ομίχλη, και πώς τα λέει το app. */
export const CREATURES = {
  fox: { one: 'Μια αλεπού', name: 'η αλεπού', follow: 'Ακολούθησέ τη' },
  raven: { one: 'Ένα κοράκι', name: 'το κοράκι', follow: 'Ακολούθησέ το' },
  reindeer: { one: 'Ένας τάρανδος', name: 'ο τάρανδος', follow: 'Ακολούθησέ τον', winter: true },
};

/**
 * Ποιο πλάσμα σε συνοδεύει σε μια βόλτα, και πού στέκεται.
 * Δεν βιάζεται και δεν τιμωρεί: προχωρά μόνο όταν πλησιάζεις, και αν πας αλλού απλώς φεύγει.
 */
export class Companion {
  /** {kind, sight, place: {lon, lat}} ή null */
  active = null;
  #random;
  #next;
  #meters = 0;
  #closest = Infinity; // πόσο κοντά στο κρυμμένο μέρος έφτασες όσο το ακολουθούσες

  constructor(random = Math.random) {
    this.#random = random;
    this.#wait();
  }

  /**
   * @param state {position, meters, sights, goal, winter}
   *   meters: μήκος της βόλτας, sights: όσα μένουν κρυμμένα, goal: id του στόχου που διάλεξες
   * @returns {{type: 'appear' | 'move' | 'gone'} | null} τι άλλαξε
   */
  update({ position, meters, sights, goal, winter = false }) {
    this.#meters = meters;
    if (!this.active) return meters >= this.#next ? this.#appear(position, sights, goal, winter) : null;

    const { sight, place } = this.active;
    const way = toward(sight, position);
    this.#closest = Math.min(this.#closest, way.meters);
    if (!sights.includes(sight) || way.meters > this.#closest + LOST) {
      this.leave();
      return { type: 'gone' };
    }
    const left = metersTo(sight, place.lon, place.lat);
    if (distance(position, place) > SHY && way.meters > left) return null;
    if (way.meters - AHEAD > left - 5 || left < 1) return null; // στέκεται ήδη όσο μπροστά γίνεται
    this.active.place = ahead(position, way);
    return { type: 'move' };
  }

  /** Βρέθηκαν νέα μέρη. @returns {{id: string, kind: string} | null} αν σε έφερε εκεί το πλάσμα */
  arrive(ids) {
    if (!this.active || !ids.includes(this.active.sight.id)) return null;
    const { kind, sight } = this.active;
    this.leave();
    return { id: sight.id, kind };
  }

  leave() {
    if (!this.active) return;
    this.active = null;
    this.#wait();
  }

  #wait() {
    this.#next = this.#meters + FIRST + SPREAD * this.#random();
  }

  #appear(position, sights, goal, winter) {
    const chosen = sights.find((s) => s.id === goal);
    const beyond = (list) => list.filter((s) => metersTo(s, position.lon, position.lat) >= ROOM);
    const way = nearest(beyond(chosen ? [chosen] : sights), position); // ως εκεί που φτάνει και ο οδηγός
    if (!way) return null;
    const kinds = Object.keys(CREATURES).filter((kind) => winter || !CREATURES[kind].winter);
    this.active = { kind: kinds[Math.floor(this.#random() * kinds.length)], sight: way.sight, place: ahead(position, way) };
    this.#closest = way.meters;
    return { type: 'appear' };
  }
}

/** Σημείο μπροστά από εδώ, στην ευθεία προς το μέρος. */
function ahead({ lon, lat }, { meters, angle }) {
  const m = Math.min(AHEAD, meters);
  return {
    lon: lon + (m * Math.sin(angle * RAD)) / (M_PER_DEG * Math.cos(lat * RAD)),
    lat: lat + (m * Math.cos(angle * RAD)) / M_PER_DEG,
  };
}
