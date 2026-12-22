const FLAKES = 75;
const FRAME = 33; // ms, περίπου 30 καρέ το δευτερόλεπτο αρκούν
const SHOWER = 60_000; // ms χιονιού σε κάθε άνοιγμα ή άγγιγμα, ώστε να μην τρώει μπαταρία

const random = (min, max) => min + Math.random() * (max - min);

/** Χιόνι πάνω από τον χάρτη. Πέφτει για λίγο κάθε φορά που ασχολείσαι με το app. */
export class Snow {
  #canvas;
  #ctx;
  #enabled = false;
  #until = 0;
  #flakes = [];
  #frame = null;
  #last = 0;
  #calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(canvas) {
    this.#canvas = canvas;
    this.#ctx = canvas.getContext('2d');
    addEventListener('pointerdown', () => this.wake());
    document.addEventListener('visibilitychange', () => this.wake());
  }

  set(enabled) {
    if (enabled === this.#enabled) return;
    this.#enabled = enabled;
    if (enabled) return this.wake();
    cancelAnimationFrame(this.#frame);
    this.#frame = null;
    this.#flakes = [];
    this.#canvas.width = this.#canvas.height = 0;
  }

  /** Χιονίζει για ένα λεπτό ακόμα. */
  wake() {
    if (!this.#enabled || this.#calm.matches || document.hidden) return;
    this.#until = performance.now() + SHOWER;
    if (this.#frame !== null) return;
    this.#resize();
    // Οι πρώτες νιφάδες ξεκινούν πάνω από την οθόνη, σε διαφορετικό ύψος η καθεμία.
    while (this.#flakes.length < FLAKES) this.#flakes.push(this.#flake(random(-this.#canvas.height, 0)));
    this.#last = performance.now();
    this.#frame = requestAnimationFrame((now) => this.#tick(now));
  }

  #flake(y) {
    const near = Math.random() ** 2; // οι περισσότερες είναι μακριά: μικρές και αργές
    return { x: random(0, this.#canvas.width), y, size: 1.1 + 2.6 * near, speed: 38 + 62 * near, sway: random(6, 22), phase: random(0, 6.28) };
  }

  #resize() {
    const { innerWidth: width, innerHeight: height } = window;
    if (this.#canvas.width !== width || this.#canvas.height !== height) Object.assign(this.#canvas, { width, height });
  }

  #tick(now) {
    this.#frame = requestAnimationFrame((next) => this.#tick(next));
    const elapsed = now - this.#last;
    if (elapsed < FRAME) return;
    this.#last = now;
    this.#resize();
    const { width, height } = this.#canvas;
    const seconds = Math.min(elapsed, 100) / 1000;
    const snowing = now < this.#until;
    this.#ctx.clearRect(0, 0, width, height);
    this.#ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    this.#ctx.strokeStyle = 'rgba(70, 92, 110, 0.3)'; // για να ξεχωρίζουν και πάνω στον ανοιχτό χάρτη
    this.#ctx.lineWidth = 0.8;
    this.#ctx.beginPath();
    this.#flakes = this.#flakes.flatMap((flake) => {
      flake.y += flake.speed * seconds;
      if (flake.y > height + 5) return snowing ? [this.#flake(-5)] : [];
      const x = flake.x + Math.sin(flake.phase + flake.y / 60) * flake.sway;
      this.#ctx.moveTo(x + flake.size, flake.y);
      this.#ctx.arc(x, flake.y, flake.size, 0, 6.2832);
      return [flake];
    });
    this.#ctx.stroke();
    this.#ctx.fill();
    if (this.#flakes.length) return;
    cancelAnimationFrame(this.#frame);
    this.#frame = null;
  }
}
