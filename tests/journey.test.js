import test from 'node:test';
import assert from 'node:assert/strict';
import { countDays, sameJourney } from '../js/journey.js';

const at = (id, startedAt, lat, lon) => ({ track: { id, startedAt }, lat, lon });
const ids = (tracks) => tracks.map((t) => t.id).join('');

test('το ταξίδι είναι οι βόλτες γύρω από την πιο πρόσφατη', () => {
  const stockholm = [at('a', 10, 59.325, 18.07), at('b', 20, 59.34, 18.1)];
  const athens = at('c', 5, 37.98, 23.73);
  assert.equal(ids(sameJourney([athens, ...stockholm])), 'ab');
  assert.equal(ids(sameJourney([...stockholm, { ...athens, track: { id: 'c', startedAt: 30 } }])), 'c');
});

test('μια εκδρομή σε κοντινή πόλη ανήκει στο ίδιο ταξίδι, ακόμα και αλυσιδωτά', () => {
  const uppsala = at('u', 20, 59.858, 17.639);
  const gavle = at('g', 30, 60.675, 17.141); // 95 χλμ. από την Ουψάλα, 160 από τη Στοκχόλμη
  assert.equal(ids(sameJourney([at('s', 10, 59.325, 18.07), uppsala, gavle])), 'sug');
});

test('βόλτες χωρίς ημερομηνία δεν χαλάνε την επιλογή', () => {
  assert.equal(ids(sameJourney([at('x', null, 59.33, 18.07), at('a', 10, 59.325, 18.07)])), 'xa');
  assert.deepEqual(sameJourney([]), []);
});

test('μετρά τις μέρες που περπάτησες, όχι τις βόλτες', () => {
  const day = (d, h) => ({ startedAt: new Date(2026, 11, d, h).getTime() });
  assert.equal(countDays([day(20, 9), day(20, 18), day(22, 9), { startedAt: null }]), 2);
});
