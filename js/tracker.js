import { WalkFilter } from './filter.js';

const GAP = 30_000; // ms χωρίς στίγμα που σημαίνουν ότι το κινητό είχε κοιμηθεί

/** Διαβάζει το GPS όσο διαρκεί μια βόλτα και κρατά την οθόνη ανοιχτή. */
export class Tracker {
  active = false;
  #watchId = null;
  #lock = null;

  /**
   * @param handlers {onFix(fix), onPoints(points), onStatus(status), onGap(from, to), onDenied(), onAwake(boolean)}
   */
  constructor(handlers) {
    this.on = handlers;
    document.addEventListener('visibilitychange', () => {
      if (this.active && document.visibilityState === 'visible') this.#resume();
    });
  }

  /** @param {Promise} [ready] το GPS ξεκινά μετά από αυτό, ώστε να μη βγουν δύο ερωτήσεις άδειας μαζί */
  async start(ready) {
    this.active = true;
    const filter = (this.filter = new WalkFilter());
    this.lastFixAt = Date.now();
    this.on.onStatus('searching');
    this.#keepAwake(); // αμέσως, γιατί το iPhone το δέχεται μόνο μέσα από άγγιγμα
    await ready;
    if (!this.active || this.filter !== filter) return; // πάτησε τέλος στο μεταξύ
    this.lastFixAt = Date.now();
    this.#watch();
  }

  stop() {
    this.active = false;
    navigator.geolocation.clearWatch(this.#watchId);
    this.#lock?.release().catch(() => {});
    this.#lock = null;
  }

  #watch() {
    if (this.#watchId != null) navigator.geolocation.clearWatch(this.#watchId);
    this.#watchId = navigator.geolocation.watchPosition(
      (position) => this.#receive(position),
      (error) => {
        if (!this.active) return;
        if (error.code === 1) this.on.onDenied();
        else this.on.onStatus('searching');
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );
  }

  #receive(position) {
    if (!this.active) return;
    const fix = toFix(position);
    this.lastFixAt = Date.now();
    const { accepted, status } = this.filter.add(fix);
    this.on.onFix(fix);
    if (accepted.length) this.on.onPoints(accepted);
    this.on.onStatus(status);
  }

  #resume() {
    const now = Date.now();
    if (now - this.lastFixAt > GAP) this.on.onGap(this.lastFixAt, now);
    this.lastFixAt = now;
    // Μετά από κλείδωμα κάποια κινητά αφήνουν το παλιό watch νεκρό, και το wake lock έχει χαθεί.
    this.#watch();
    this.#keepAwake();
  }

  async #keepAwake() {
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!this.active) return void lock.release();
      const previous = this.#lock;
      this.#lock = lock;
      previous?.release().catch(() => {});
      this.on.onAwake(true);
    } catch {
      if (this.active && document.visibilityState === 'visible') this.on.onAwake(false);
    }
  }
}

export function toFix({ timestamp, coords }) {
  const now = Date.now();
  // Κάποιες συσκευές δίνουν λάθος timestamp. Τότε ισχύει το ρολόι του κινητού.
  const t = Math.abs(now - timestamp) < 60_000 ? timestamp : now;
  return { lon: coords.longitude, lat: coords.latitude, acc: coords.accuracy, t };
}
