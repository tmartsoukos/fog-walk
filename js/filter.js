import { distance } from './geo.js';

const MAX_ACCURACY = 35; // μ. Χειρότερο σήμα ανοίγει δρόμους που δεν πέρασες.
const MAX_WALK_SPEED = 4.2; // μ./δευτ., περίπου 15 χλμ/ώρα
const MIN_STEP = 5; // μ.
const SPEED_WINDOW = 20_000; // ms πάνω στα οποία μετριέται η ταχύτητα
const SETTLE = 5_000; // ms κανονικής κίνησης πριν γραφτεί το πρώτο σημείο
const SETTLE_AFTER_VEHICLE = 30_000; // ένα φανάρι δεν είναι περπάτημα
const FAST_READINGS = 3; // μία μόνο γρήγορη ένδειξη είναι συνήθως άλμα του GPS

/**
 * Αποφασίζει ποια σημεία GPS είναι περπάτημα.
 * Τα σημεία μένουν σε αναμονή μέχρι να επιβεβαιωθεί η ταχύτητα, ώστε μια
 * διαδρομή με όχημα να μην ανοίγει ούτε τα πρώτα της μέτρα.
 */
export class WalkFilter {
  constructor({ maxGap = 120 } = {}) {
    this.maxGap = maxGap;
    this.last = null; // τελευταίο σημείο που έγινε δεκτό
    this.pending = [];
    this.recent = [];
    this.needBreak = true;
    this.settledSince = null;
    this.settleTime = SETTLE;
    this.fastCount = 0;
  }

  /** @returns {{accepted: object[], status: 'ok'|'waiting'|'weak'|'vehicle'}} */
  add(p) {
    if (p.acc > MAX_ACCURACY) return { accepted: [], status: 'weak' };
    const previous = this.recent.at(-1);
    if (previous && p.t <= previous.t) return { accepted: [], status: 'ok' };

    const inWindow = this.recent.filter((r) => p.t - r.t <= SPEED_WINDOW);
    this.recent = inWindow.length ? inWindow : previous ? [previous] : [];
    const reference = this.recent[0];
    this.recent.push(p);

    if (reference && this.#isFast(reference, p)) return this.#rejectFast(p.t - reference.t);
    this.fastCount = 0;
    this.settledSince ??= p.t;

    const tail = this.pending.at(-1) ?? this.last;
    const gap = tail ? distance(tail, p) : Infinity;
    const minStep = Math.max(MIN_STEP, Math.min(20, (p.acc ?? 0) * 0.6));
    if (gap >= minStep) {
      const afterBreak = this.needBreak && this.pending.length === 0;
      this.pending.push({ lon: p.lon, lat: p.lat, t: p.t, breakBefore: afterBreak || gap > this.maxGap });
    }

    if (p.t - this.settledSince < this.settleTime) return { accepted: [], status: 'waiting' };

    const accepted = this.pending;
    this.pending = [];
    this.settleTime = SETTLE;
    if (accepted.length) {
      this.last = accepted.at(-1);
      this.needBreak = false;
    }
    return { accepted, status: 'ok' };
  }

  #isFast(a, b) {
    // Αφαιρείται η αβεβαιότητα του GPS, αλλιώς ο θόρυβος μοιάζει με ταχύτητα.
    const slack = ((a.acc ?? 0) + (b.acc ?? 0)) / 2;
    const meters = Math.max(0, distance(a, b) - slack);
    return meters / ((b.t - a.t) / 1000) > MAX_WALK_SPEED;
  }

  #rejectFast(elapsed) {
    this.fastCount++;
    this.pending = [];
    this.settledSince = null;
    if (this.fastCount < FAST_READINGS || elapsed < 8_000) return { accepted: [], status: 'waiting' };
    this.needBreak = true;
    this.settleTime = SETTLE_AFTER_VEHICLE;
    return { accepted: [], status: 'vehicle' };
  }
}

/**
 * Φιλτράρει μια εισαγόμενη διαδρομή.
 * @param {object[][]} segments τμήματα με σημεία {lon, lat, t|null}
 * @returns {object[][]} συνεχόμενες γραμμές
 */
export function filterTrack(segments) {
  const lines = [];
  for (const points of segments) {
    const timed = points.every((p) => p.t != null);
    const filter = timed ? new WalkFilter({ maxGap: 300 }) : new StepFilter();
    for (const p of points) {
      for (const a of filter.add(p).accepted) {
        if (a.breakBefore) lines.push([]);
        lines.at(-1).push({ lon: a.lon, lat: a.lat, t: a.t });
      }
    }
  }
  return lines;
}

/** Για αρχεία χωρίς ώρες δεν υπάρχει ταχύτητα, μόνο αραίωση. */
class StepFilter {
  last = null;

  add(p) {
    if (this.last && distance(this.last, p) < MIN_STEP) return { accepted: [] };
    const breakBefore = !this.last;
    this.last = p;
    return { accepted: [{ ...p, breakBefore }] };
  }
}
