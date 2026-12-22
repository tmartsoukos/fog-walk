const ENGINE = 90; // ms πρώτου μέσου όρου, κόβει τη δόνηση μηχανής
const SMOOTH = 240; // ms δεύτερου μέσου όρου, κόβει το διπλό χτύπημα κάθε βήματος
const REACH = 250; // ms, ένα βήμα είναι η ψηλότερη τιμή τόσο πριν και τόσο μετά
const MIN_SWING = 0.3; // m/s², πιο αδύναμη κίνηση είναι τρέμουλο χεριού
const SLEEP = 500; // ms χωρίς μέτρηση που σημαίνουν ότι ο αισθητήρας είχε σταματήσει
const MAX_INTERVAL = 1300; // ms ανάμεσα σε δύο βήματα
const CONFIRM = 8; // τόσα ρυθμικά βήματα αρχίζουν τη μέτρηση
const RHYTHM_TO_START = 1.3; // πόσο διαφέρει η διάρκεια δύο διαδοχικών βημάτων
const RHYTHM_TO_CONTINUE = 2;
const METERS_PER_STEP = 0.72;
const ANSWER_TIME = 20_000; // ms, αν το κινητό δεν απαντήσει, η βόλτα ξεκινά χωρίς αισθητήρα

export const estimateSteps = (meters) => Math.round(meters / METERS_PER_STEP);

class MovingAverage {
  #samples = [];
  #sum = 0;

  constructor(ms) {
    this.ms = ms;
  }

  add(v, t) {
    this.#samples.push({ v, t });
    this.#sum += v;
    while (t - this.#samples[0].t >= this.ms) this.#sum -= this.#samples.shift().v;
    return this.#sum / this.#samples.length;
  }
}

/**
 * Μετρά βήματα από το μέτρο της επιτάχυνσης, οπότε δεν έχει σημασία πώς κρατάς το κινητό.
 * Κοιτά τον ρυθμό των κορυφών και όχι το ύψος τους, γιατί το ύψος αλλάζει πολύ από χέρι σε
 * τσέπη και από το ένα πόδι στο άλλο.
 */
export class StepCounter {
  #lastT = null;
  #fast = new MovingAverage(ENGINE);
  #slow = new MovingAverage(SMOOTH);
  #line = []; // το σήμα μετά την εξομάλυνση
  #next = 0; // η πρώτη τιμή του που δεν έχει κριθεί ακόμα
  #lastPeak = -Infinity;
  #interval = null;
  #run = 0; // ρυθμικά βήματα στη σειρά

  /**
   * @param {number} magnitude m/s², μαζί με τη βαρύτητα
   * @param {number} t ms
   * @returns {number} πόσα νέα βήματα επιβεβαιώθηκαν
   */
  add(magnitude, t) {
    const gap = t - (this.#lastT ?? t);
    if (gap < 0 || gap > SLEEP) this.#forget();
    this.#lastT = t;
    this.#line.push({ v: this.#slow.add(this.#fast.add(magnitude, t), t), t });

    let steps = 0;
    while (t - this.#line[this.#next].t >= REACH) {
      const point = this.#line[this.#next++];
      if (this.#isPeak(point)) steps += this.#peak(point.t);
    }
    while (t - this.#line[0].t > 2 * REACH) {
      this.#line.shift();
      this.#next--;
    }
    return steps;
  }

  #forget() {
    this.#fast = new MovingAverage(ENGINE);
    this.#slow = new MovingAverage(SMOOTH);
    this.#line = [];
    this.#next = 0;
    this.#run = 0;
  }

  #isPeak(point) {
    let low = point.v;
    for (const other of this.#line) {
      if (other === point || Math.abs(other.t - point.t) > REACH) continue;
      if (other.v >= point.v) return false;
      low = Math.min(low, other.v);
    }
    return point.v - low > MIN_SWING;
  }

  #peak(t) {
    const interval = t - this.#lastPeak;
    const change = this.#interval ? Math.max(interval / this.#interval, this.#interval / interval) : 1;
    const allowed = this.#run < CONFIRM ? RHYTHM_TO_START : RHYTHM_TO_CONTINUE;
    this.#lastPeak = t;
    this.#interval = interval <= MAX_INTERVAL ? interval : null;
    this.#run = this.#interval && change <= allowed ? this.#run + 1 : 1;
    if (this.#run < CONFIRM) return 0;
    return this.#run === CONFIRM ? CONFIRM : 1; // μαζί με όσα περίμεναν επιβεβαίωση
  }
}

/** Διαβάζει τον αισθητήρα κίνησης του κινητού όσο διαρκεί μια βόλτα. */
export class Pedometer {
  #counter;
  #onSteps;

  /** @param {(count: number) => void} onSteps καλείται και με 0 στην πρώτη μέτρηση: υπάρχει αισθητήρας */
  constructor(onSteps) {
    this.#onSteps = onSteps;
  }

  /** Το iPhone ζητά άδεια, και μόνο μέσα από άγγιγμα. @returns {Promise<boolean>} false αν δεν δόθηκε */
  static async allow() {
    if (typeof DeviceMotionEvent === 'undefined' || !DeviceMotionEvent.requestPermission) return true;
    const giveUp = new Promise((resolve) => setTimeout(resolve, ANSWER_TIME, 'denied'));
    try {
      return (await Promise.race([DeviceMotionEvent.requestPermission(), giveUp])) === 'granted';
    } catch {
      return false;
    }
  }

  start() {
    this.#counter = null;
    addEventListener('devicemotion', this.#read);
  }

  stop() {
    removeEventListener('devicemotion', this.#read);
  }

  #read = ({ accelerationIncludingGravity: a, timeStamp }) => {
    if (a?.x == null || a.y == null || a.z == null) return; // υπολογιστής χωρίς αισθητήρα
    const first = !this.#counter;
    this.#counter ??= new StepCounter();
    const steps = this.#counter.add(Math.hypot(a.x, a.y, a.z), timeStamp);
    if (first || steps) this.#onSteps(steps);
  };
}
