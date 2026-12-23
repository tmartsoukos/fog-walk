const EDGE = 0.97; // το γυαλί, με ακτίνα 1
const LONGEST = 0.05; // δευτ., ένα καρέ που άργησε δεν πρέπει να πετάξει τις νιφάδες
const DRAG = 1.5; // πόσο γρήγορα σβήνει το τίναγμα

/** Το χιόνι μέσα στη γυάλινη σφαίρα: x δεξιά, y κάτω, με κέντρο το (0, 0) και ακτίνα 1. */
export class Flurry {
  #random;

  constructor(count, random = Math.random) {
    this.#random = random;
    this.flakes = Array.from({ length: count }, () => {
      const floor = 0.27 + 0.42 * random(); // πού κάθεται: πιο κάτω σημαίνει πιο μπροστά
      const wide = 0.82 * Math.sqrt(1 - ((floor - 0.47) / 0.3) ** 2);
      return {
        x: (2 * random() - 1) * wide,
        y: floor,
        vx: 0,
        vy: 0,
        floor,
        size: 0.007 + 0.012 * random() ** 2,
        fall: 0.1 + 0.12 * random(),
        phase: 6.28 * random(),
        still: true,
      };
    });
  }

  get resting() {
    return this.flakes.every((f) => f.still);
  }

  /** @param strength 1 για ένα κανονικό κούνημα */
  shake(strength) {
    const push = Math.min(2, strength);
    for (const f of this.flakes) {
      f.vx += (2 * this.#random() - 1) * 1.7 * push;
      f.vy -= (0.6 + 1.8 * this.#random()) * push;
      f.still = false;
    }
  }

  step(seconds) {
    const dt = Math.min(seconds, LONGEST);
    for (const f of this.flakes) {
      if (f.still) continue;
      f.phase += 2.2 * dt;
      const calm = Math.exp(-DRAG * dt);
      f.vx = f.vx * calm + 0.07 * Math.sin(f.phase) * (1 - calm);
      f.vy = f.fall + (f.vy - f.fall) * calm;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      const out = Math.hypot(f.x, f.y) / EDGE;
      if (out > 1) {
        f.x /= out;
        f.y /= out;
        f.vx *= -0.4;
        if (f.vy < 0) f.vy *= -0.2;
      }
      if (f.vy > 0 && f.y >= f.floor) Object.assign(f, { y: f.floor, vx: 0, vy: 0, still: true });
    }
  }
}

const GRAVITY_TIME = 200; // ms, τόσο αργά αλλάζει η εκτίμηση της βαρύτητας
const SHAKE = 8; // m/s² πέρα από τη βαρύτητα. Το περπάτημα δίνει 2 έως 4.
const PAUSE = 100; // ms ανάμεσα σε δύο τινάγματα

/** Ξεχωρίζει το κούνημα του κινητού από το κράτημα, το γύρισμα και το περπάτημα. */
export class ShakeSensor {
  #gravity = null;
  #last = 0;
  #shookAt = -Infinity;

  /** @returns {number} δύναμη του κουνήματος, 0 αν δεν κουνήθηκε */
  add({ x, y, z }, t) {
    if (!this.#gravity) this.#gravity = { x, y, z };
    const part = 1 - Math.exp(-Math.max(0, t - this.#last) / GRAVITY_TIME);
    this.#last = t;
    const g = this.#gravity;
    g.x += (x - g.x) * part;
    g.y += (y - g.y) * part;
    g.z += (z - g.z) * part;
    const force = Math.hypot(x - g.x, y - g.y, z - g.z);
    if (force < SHAKE || t - this.#shookAt < PAUSE) return 0;
    this.#shookAt = t;
    return 0.3 + (force - SHAKE) / 12;
  }
}
