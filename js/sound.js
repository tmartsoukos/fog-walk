const LANDS = 0.36; // δευτ., τότε ακουμπά η σφραγίδα στο χαρτί (animation press στο styles.css)
const TAIL = 2200; // ms ώσπου να σβήσει και η τελευταία νότα
const SILENCE = 0.0001; // η εκθετική καμπύλη δεν φτάνει στο μηδέν

/** Οι ήχοι φτιάχνονται εδώ, χωρίς αρχεία. Στο iPhone σωπαίνουν με τον διακόπτη σίγασης. */
export class Sound {
  enabled = true;
  #context = null;
  #timer;

  /** Το κινητό αφήνει ήχο μόνο αν ανοίξει μέσα από άγγιγμα. */
  unlock() {
    if (!this.enabled) return;
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'ambient'; // η μουσική σου συνεχίζει
      this.#context ??= new AudioContext();
      this.#context.resume().catch(() => {});
      this.#sleep(0);
    } catch {
      this.#context = null; // χωρίς ήχο το app δουλεύει το ίδιο
    }
  }

  /** Ανάμεσα σε δύο σφραγίδες μπορεί να περάσει μια ώρα. Ως τότε ο ήχος σταματά, για τη μπαταρία. */
  #sleep(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#context?.suspend().catch(() => {}), ms);
  }

  /** Στο τέλος της βόλτας αφήνει τον ήχο του κινητού. */
  rest() {
    clearTimeout(this.#timer);
    this.#context?.close().catch(() => {});
    this.#context = null;
  }

  /** Η ομίχλη ανοίγει, η σφραγίδα χτυπά, και μένει μια καμπανούλα. */
  stamp() {
    if (!this.enabled || !this.#context) return;
    this.#context.resume().catch(() => {});
    this.#sleep(TAIL);
    const now = this.#context.currentTime + 0.02;
    this.#breath(now);
    this.#knock(now + LANDS);
    for (const [i, pitch] of [784, 1175, 1568].entries()) this.#bell(pitch, now + LANDS + 0.07 + 0.085 * i, 1.3 - 0.2 * i);
  }

  /** Ένταση που ανεβαίνει ως το peak σε rise δευτ. και σβήνει στα length. */
  #volume(peak, start, rise, length) {
    const node = this.#context.createGain();
    node.gain.setValueAtTime(SILENCE, start);
    node.gain.exponentialRampToValueAtTime(peak, start + rise);
    node.gain.exponentialRampToValueAtTime(SILENCE, start + length);
    node.connect(this.#context.destination);
    return node;
  }

  #bell(pitch, start, length) {
    const tone = this.#context.createOscillator();
    tone.frequency.value = pitch;
    tone.connect(this.#volume(0.09, start, 0.012, length));
    tone.start(start);
    tone.stop(start + length);
  }

  #knock(start) {
    const drum = this.#context.createOscillator();
    drum.frequency.setValueAtTime(170, start);
    drum.frequency.exponentialRampToValueAtTime(55, start + 0.14);
    drum.connect(this.#volume(0.7, start, 0.004, 0.2));
    drum.start(start);
    drum.stop(start + 0.2);
  }

  #breath(start) {
    const context = this.#context;
    const length = 0.5;
    const buffer = context.createBuffer(1, context.sampleRate * length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
    const air = context.createBufferSource();
    air.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(500, start);
    filter.frequency.exponentialRampToValueAtTime(2600, start + length);
    air.connect(filter).connect(this.#volume(0.12, start, 0.18, length));
    air.start(start);
  }
}
