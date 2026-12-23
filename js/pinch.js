const FLOATING = '#found, #toast, .side'; // ό,τι αιωρείται πάνω από τον χάρτη

/**
 * Zoom με δύο δάχτυλα όταν το ένα πέσει σε κάρτα ή κουμπί πάνω από τον χάρτη.
 * Ο MapLibre μετρά μόνο τα δάχτυλα που άγγιξαν τον ίδιο τον χάρτη, άρα εκεί βλέπει ένα και τον σέρνει.
 * @param {() => ({lon, lat} | null)} anchor ποιο σημείο μένει ακίνητο. Χωρίς αυτό, η μέση των δαχτύλων.
 */
export function pinchAcross(map, anchor) {
  const area = map.getContainer();
  const onMap = ({ target }) => area.contains(target);
  const spread = ([a, b]) => Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  let from = null;

  const count = ({ touches }) => {
    const fingers = [...touches];
    const ours = fingers.length === 2 && !fingers.every(onMap) && fingers.some((f) => onMap(f) || f.target.closest(FLOATING));
    from = ours && !area.classList.contains('sketching') ? { spread: spread(fingers), zoom: map.getZoom() } : null;
  };
  for (const type of ['touchstart', 'touchend', 'touchcancel']) document.addEventListener(type, count, { capture: true, passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!from) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation(); // αλλιώς ο χάρτης θα έσερνε με το ένα δάχτυλο
    const [a, b] = event.touches;
    const box = area.getBoundingClientRect();
    const still = anchor();
    map.easeTo({
      zoom: from.zoom + Math.log2(spread(event.touches) / from.spread),
      around: still ? [still.lon, still.lat] : map.unproject([(a.clientX + b.clientX) / 2 - box.left, (a.clientY + b.clientY) / 2 - box.top]),
      duration: 0,
    });
  }, { capture: true, passive: false });
}
