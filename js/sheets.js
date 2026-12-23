const FAR = 110; // px που αρκούν για να κλείσει
const FAST = 0.5; // px/ms, ένα γρήγορο τίναγμα αρκεί και πιο κοντά
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/**
 * Ένα φύλλο που κλείνει όπως το περιμένει το χέρι: πατώντας έξω από αυτό, ή σύροντάς το κάτω.
 * Από την κεφαλίδα σέρνεται πάντα, από το περιεχόμενο μόνο όταν είναι στην αρχή του.
 */
export function easyToClose(sheet) {
  const outside = ({ clientX: x, clientY: y }) => {
    const box = sheet.getBoundingClientRect();
    return x < box.left || x > box.right || y < box.top || y > box.bottom;
  };
  let pressedOutside = false;
  sheet.addEventListener('pointerdown', (event) => (pressedOutside = event.target === sheet && outside(event)));
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet && pressedOutside && outside(event)) sheet.close();
  });

  let from = null;
  let pulled = 0;
  const pull = (px) => {
    pulled = px;
    sheet.style.translate = px ? `0 ${px}px` : '';
  };
  sheet.addEventListener('touchstart', ({ touches, target, timeStamp }) => {
    from = null;
    if (touches.length > 1 || target.closest('#toast') || (sheet.scrollTop > 0 && !target.closest('header'))) return;
    from = { x: touches[0].clientX, y: touches[0].clientY, t: timeStamp };
  }, { passive: true });
  sheet.addEventListener('touchmove', (event) => {
    if (!from) return;
    const x = event.touches[0].clientX - from.x;
    const y = event.touches[0].clientY - from.y;
    if (!pulled && (y <= 0 || Math.abs(x) > y)) {
      if (Math.hypot(x, y) > 8) from = null; // κύλιση, δεν είναι δική μας
      return;
    }
    if (event.cancelable) event.preventDefault();
    if (y > 8 || pulled) pull(Math.max(0, y));
  }, { passive: false });
  const release = async ({ type, timeStamp }) => {
    if (!from || !pulled) return void (from = null);
    const fast = pulled > 30 && pulled / (timeStamp - from.t) > FAST;
    const close = type === 'touchend' && (pulled > FAR || fast);
    from = null;
    if (!calm.matches) await sheet.animate({ translate: close ? '0 100%' : '0 0' }, { duration: close ? 180 : 240, easing: close ? 'ease-in' : EASE }).finished;
    pull(0);
    if (close) sheet.close();
  };
  sheet.addEventListener('touchend', release);
  sheet.addEventListener('touchcancel', release);
}
