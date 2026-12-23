import { distance } from './geo.js';

const MIN_GAP = 60; // μ.
const WALKING = 2; // μ./δευτ. Πιο γρήγορα από ένα σημείο στο άλλο σημαίνει όχημα.

/**
 * Τα κομμάτια μίας βόλτας που περπατήθηκαν χωρίς να γραφτούν, π.χ. με κλειδωμένο κινητό.
 * @param {{id: string, continues: boolean, drawn?: boolean, pts: number[]}[]} segments με τη σειρά τους
 * @param {{lost?: boolean}} [track] lost: το κινητό ήταν κλειδωμένο ως το τέλος
 * @returns {{after: string, from: object, to: object|null, meters: number|null}[]}
 *   after: id του τμήματος πριν από το κενό, to: null αν λείπει το τέλος
 */
export function gapsOf(segments, { lost = false } = {}) {
  const point = (pts, i) => ({ lon: pts[i], lat: pts[i + 1], t: pts[i + 2] ?? null });
  const gaps = [];
  segments.forEach((segment, i) => {
    const from = point(segment.pts, segment.pts.length - 3);
    const next = segments[i + 1];
    if (!next) {
      if (lost && !segment.drawn) gaps.push({ after: segment.id, from, to: null, meters: null });
      return;
    }
    if (next.continues) return;
    const to = point(next.pts, 0);
    const meters = distance(from, to);
    const seconds = from.t === null || to.t === null ? 0 : (to.t - from.t) / 1000;
    if (meters > MIN_GAP && seconds > 0 && meters / seconds <= WALKING) gaps.push({ after: segment.id, from, to, meters });
  });
  return gaps;
}

/** Ενώνει όσα σχεδίασε το δάχτυλο με τις άκρες του κενού, όποια άκρη κι αν σχεδιάστηκε πρώτη. */
export function joinStrokes(strokes, { from, to }) {
  const line = strokes.flat();
  if (to && line.length && distance(line[0], to) < distance(line[0], from)) line.reverse();
  return [from, ...line, ...(to ? [to] : [])];
}

/** Μήκος γραμμής σε μέτρα. */
export const lengthOf = (points) => points.reduce((sum, p, i) => (i ? sum + distance(points[i - 1], p) : 0), 0);

/** Μοιράζει την ώρα πάνω στη γραμμή, σαν να περπατήθηκε με σταθερό ρυθμό. */
export function withTimes(points, start, end) {
  const total = lengthOf(points);
  const known = start != null && end != null;
  let walked = 0;
  return points.map((p, i) => {
    if (i) walked += distance(points[i - 1], p);
    return { lon: p.lon, lat: p.lat, t: known ? Math.round(start + (end - start) * (total ? walked / total : 0)) : null };
  });
}
