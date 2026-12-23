import { distance } from './geo.js';

const REACH = 100_000; // μ. Μια μονοήμερη εκδρομή ανήκει στο ίδιο ταξίδι, άλλη χώρα όχι.

/**
 * Οι βόλτες του ίδιου ταξιδιού με την πιο πρόσφατη: όσες φτάνεις από εκείνη με άλματα ως 100 χλμ.
 * @param {{track: object, lon: number, lat: number}[]} places κάθε βόλτα με ένα σημείο της
 * @returns {object[]} οι βόλτες, με τη σειρά που δόθηκαν
 */
export function sameJourney(places) {
  if (!places.length) return [];
  const latest = places.reduce((a, b) => ((b.track.startedAt ?? 0) > (a.track.startedAt ?? 0) ? b : a));
  const journey = new Set([latest]);
  for (const place of journey) {
    // Το Set μεγαλώνει όσο το διατρέχουμε, άρα ελέγχονται και οι γείτονες των γειτόνων.
    for (const other of places) if (!journey.has(other) && distance(place, other) <= REACH) journey.add(other);
  }
  return places.filter((p) => journey.has(p)).map((p) => p.track);
}

/** Σε πόσες διαφορετικές μέρες έγιναν οι βόλτες. */
export const countDays = (tracks) => new Set(tracks.filter((t) => t.startedAt).map((t) => new Date(t.startedAt).toDateString())).size;
