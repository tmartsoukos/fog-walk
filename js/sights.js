const NEAR = 30; // μ. από την άκρη του. Τόσο περίπου καθαρίζει και η ομίχλη.
const SAMPLE = 15; // μ. ανάμεσα σε δύο ελέγχους πάνω στη διαδρομή
const WALKABLE = 2000; // μ., πιο μακριά ο οδηγός δεν βοηθά
const SAME_CITY = 25_000; // μ., πιο μακριά είσαι σε άλλη πόλη
const LOYALTY = 25; // μ. διαφορά για να αλλάξει στόχο ο οδηγός
const M_PER_DEG = 111195;
const RAD = Math.PI / 180;

/** Τα είδη αξιοθέατων, όπως τα λέει το app όσο ένα αξιοθέατο είναι ακόμα κρυμμένο. */
export const KINDS = {
  palace: 'Παλάτι',
  church: 'Εκκλησία',
  museum: 'Μουσείο',
  ship: 'Κάτι από τη θάλασσα',
  square: 'Πλατεία',
  statue: 'Άγαλμα',
  building: 'Κτίριο',
  stage: 'Σκηνή',
  park: 'Πράσινο',
  view: 'Θέα',
  bridge: 'Γέφυρα',
  fun: 'Διασκέδαση',
  alley: 'Δρομάκι',
};

/**
 * Το κοντινότερο σημείο στο περίγραμμα ενός αξιοθέατου: πόσα μέτρα απέχει, x ανατολικά και y βόρεια.
 * Μέσα σε κτίριο ή πάρκο η απόσταση είναι 0. Κλειστή γραμμή (ίδιο πρώτο και τελευταίο σημείο)
 * σημαίνει έκταση, ανοιχτή δρόμο, ένα σημείο άγαλμα ή θέα.
 */
function closest({ lines }, lon, lat) {
  const kx = M_PER_DEG * Math.cos(lat * RAD);
  const best = { meters: Infinity, x: 0, y: 0 };
  const consider = (x, y) => {
    const meters = Math.hypot(x, y);
    if (meters < best.meters) Object.assign(best, { meters, x, y });
  };
  let inside = false;
  for (const line of lines) {
    const n = line.length;
    const area = n >= 8 && line[0] === line[n - 2] && line[1] === line[n - 1];
    let ax = (line[0] - lon) * kx;
    let ay = (line[1] - lat) * M_PER_DEG;
    if (n === 2) consider(ax, ay);
    for (let i = 2; i < n; i += 2) {
      const bx = (line[i] - lon) * kx;
      const by = (line[i + 1] - lat) * M_PER_DEG;
      const dx = bx - ax;
      const dy = by - ay;
      const part = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      consider(ax + part * dx, ay + part * dy);
      if (area && ay > 0 !== by > 0 && ax - (ay * dx) / dy > 0) inside = !inside;
      ax = bx;
      ay = by;
    }
  }
  return inside ? { meters: 0, x: 0, y: 0 } : best;
}

/** Απόσταση σε μέτρα από το περίγραμμα ενός αξιοθέατου. */
export const metersTo = (sight, lon, lat) => closest(sight, lon, lat).meters;

/** Απόσταση και κατεύθυνση ενός αξιοθέατου. @returns {{sight: object, meters: number, angle: number}} angle: μοίρες δεξιόστροφα από τον βορρά */
export function toward(sight, { lon, lat }) {
  const { meters, x, y } = closest(sight, lon, lat);
  return { sight, meters, angle: (Math.atan2(x, y) / RAD + 360) % 360 };
}

/**
 * Το κοντινότερο αξιοθέατο σε απόσταση περπατήματος, ή null.
 * @param keep id που δείχνει ήδη ο οδηγός. Μένει, ώσπου κάποιο άλλο να είναι ξεκάθαρα πιο κοντά.
 * @returns {{sight: object, meters: number, angle: number} | null} όπως το toward
 */
export function nearest(sights, position, keep) {
  let best = null;
  let shortest = WALKABLE;
  for (const sight of sights) {
    const way = toward(sight, position);
    const score = sight.id === keep ? way.meters - LOYALTY : way.meters;
    if (score >= shortest) continue;
    shortest = score;
    best = way;
  }
  return best;
}

/** Τα πλησιέστερα αξιοθέατα της ίδιας πόλης, από το πιο κοντινό. @returns {object[]} όπως το toward */
export const closestTo = (sights, position, count) =>
  sights
    .map((sight) => toward(sight, position))
    .filter(({ meters }) => meters < SAME_CITY)
    .sort((a, b) => a.meters - b.meters)
    .slice(0, count);

/** Πλαίσιο [δύση, νότος, ανατολή, βορράς] που περιέχει κάθε σημείο αρκετά κοντά στο αξιοθέατο. */
function reach({ lines }) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const line of lines) {
    for (let i = 0; i < line.length; i += 2) {
      box[0] = Math.min(box[0], line[i]);
      box[1] = Math.min(box[1], line[i + 1]);
      box[2] = Math.max(box[2], line[i]);
      box[3] = Math.max(box[3], line[i + 1]);
    }
  }
  const dLat = NEAR / M_PER_DEG;
  const dLon = dLat / Math.cos(box[3] * RAD);
  return [box[0] - dLon, box[1] - dLat, box[2] + dLon, box[3] + dLat];
}

/**
 * Ποια αξιοθέατα συνάντησαν οι βόλτες, και πότε πρώτη φορά.
 * Οι σφραγίδες βγαίνουν πάντα από τις διαδρομές, οπότε μετρούν και παλιές ή εισαγόμενες βόλτες.
 * @param {{trackId: string, pts: number[]}[]} segments pts: [lon, lat, t|null, ...]
 * @returns {Map<string, {t: number|null, trackId: string}>}
 */
export function collect(segments, sights) {
  const found = new Map();
  const boxes = sights.map((sight) => ({ sight, box: reach(sight) }));
  const all = [0, 1, 2, 3].map((side) => boxes.reduce((v, { box }) => (side < 2 ? Math.min(v, box[side]) : Math.max(v, box[side])), side < 2 ? Infinity : -Infinity));
  const within = (box, lon, lat) => lon >= box[0] && lat >= box[1] && lon <= box[2] && lat <= box[3];

  for (const { trackId, pts } of segments) {
    const check = (lon, lat, t) => {
      if (!within(all, lon, lat)) return;
      for (const { sight, box } of boxes) {
        if (!within(box, lon, lat)) continue;
        const first = found.get(sight.id);
        if (first && (t === null || (first.t !== null && first.t <= t))) continue;
        if (metersTo(sight, lon, lat) <= NEAR) found.set(sight.id, { t, trackId });
      }
    };
    for (let i = 0; i < pts.length; i += 3) {
      const [lon, lat, t] = [pts[i], pts[i + 1], pts[i + 2] ?? null];
      if (i > 0) {
        const [fromLon, fromLat] = [pts[i - 3], pts[i - 2]];
        const meters = Math.hypot((lon - fromLon) * Math.cos(lat * RAD), lat - fromLat) * M_PER_DEG;
        for (let m = SAMPLE; m < meters; m += SAMPLE) {
          check(fromLon + ((lon - fromLon) * m) / meters, fromLat + ((lat - fromLat) * m) / meters, t);
        }
      }
      check(lon, lat, t);
    }
  }
  return found;
}
