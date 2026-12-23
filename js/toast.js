const DISMISS = 40; // px συρσίματος που διώχνουν ένα μήνυμα
const TAP = 8; // px που κουνιέται το δάχτυλο και σε ένα απλό άγγιγμα
const OUT = 160; // ms
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const box = document.getElementById('toast');
let timer;

export function hideToast() {
  clearTimeout(timer);
  box.hidden = true;
}

/**
 * Σύντομο μήνυμα πάνω από όλα. Μία πρόταση, και ό,τι περισσεύει πίσω από ένα κουμπί.
 * @param action, onAction κουμπί που κάνει κάτι
 * @param more {label, text} κουμπί που εξηγεί, στο ίδιο πλαίσιο
 * @param sticky μένει ώσπου να το διώξεις
 */
export function toast(text, { action, onAction, more, sticky = false } = {}) {
  const button = box.querySelector('button');
  const say = (message, label, onClick) => {
    box.querySelector('p').textContent = message;
    button.hidden = !label;
    button.textContent = label ?? '';
    button.onclick = onClick;
  };
  const act = () => {
    hideToast();
    onAction();
  };
  const explain = () => {
    clearTimeout(timer); // το διαβάζεις, άρα φεύγει μόνο όταν το πεις
    say(more.text, 'Εντάξει', hideToast);
  };
  say(text, action ?? more?.label, action ? act : explain);
  // Μέσα σε ανοιχτό φύλλο το μήνυμα πρέπει να μπει κι αυτό στο ίδιο επίπεδο.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(box);
  box.hidden = false;
  clearTimeout(timer);
  if (!sticky) timer = setTimeout(hideToast, action || more ? 9000 : 7000);
}

/** Ό,τι αιωρείται φεύγει με σύρσιμο προς τα πάνω ή στο πλάι. */
export function swipeAway(element, dismiss) {
  let from = null;
  let shift = null;
  const place = () => (element.style.translate = shift ? `${shift.x}px ${shift.y}px` : '');
  const release = () => {
    from = shift = null;
    place();
  };
  element.addEventListener('touchstart', ({ touches }) => {
    release();
    if (touches.length === 1) from = { x: touches[0].clientX, y: touches[0].clientY };
  }, { passive: true });
  element.addEventListener('touchmove', (event) => {
    if (!from) return;
    const x = event.touches[0].clientX - from.x;
    const y = event.touches[0].clientY - from.y;
    if (!shift && Math.hypot(x, y) < TAP) return;
    if (event.cancelable) event.preventDefault(); // ούτε κύλιση, ούτε πάτημα στο τέλος
    shift = Math.abs(x) > Math.abs(y) ? { x, y: 0 } : { x: 0, y: Math.min(0, y) };
    place();
  }, { passive: false });
  element.addEventListener('touchcancel', release);
  element.addEventListener('touchend', async () => {
    if (!shift) return release();
    const { x, y } = shift;
    const far = Math.hypot(x, y);
    if (far >= DISMISS && !calm.matches) {
      await element.animate({ translate: `${(x / far) * 400}px ${(y / far) * 160}px`, opacity: 0 }, { duration: OUT, easing: 'ease-in' }).finished;
    }
    release();
    if (far >= DISMISS) dismiss();
  });
}
