import test from 'node:test';
import assert from 'node:assert/strict';
import { gapsOf, joinStrokes, lengthOf, withTimes } from '../js/gaps.js';

const LAT = 59.325;
const LON = 18.07;
/** Σημείο τόσα μέτρα βόρεια από την αρχή. */
const north = (m, t) => ({ lon: LON, lat: LAT + m / 111195, ...(t === undefined ? {} : { t }) });
const segment = (index, points, more = {}) => ({
  id: `a:0000${index}`,
  trackId: 'a',
  continues: false,
  pts: points.flatMap(([m, seconds]) => [LON, LAT + m / 111195, seconds === null ? null : seconds * 1000]),
  ...more,
});
const near = (actual, expected, slack = 2) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} αντί για ${expected}`);

test('κενό είναι ό,τι περπάτησες με κλειδωμένο κινητό', () => {
  const [gap, ...rest] = gapsOf([segment(0, [[0, 0], [100, 70]]), segment(1, [[700, 600], [800, 670]])]);
  assert.equal(rest.length, 0);
  near(gap.meters, 600);
  assert.equal(gap.after, 'a:00000');
  assert.equal(gap.from.t, 70_000);
  assert.equal(gap.to.t, 600_000);
});

test('διαδρομή με όχημα δεν είναι κενό', () => {
  assert.deepEqual(gapsOf([segment(0, [[0, 0], [100, 70]]), segment(1, [[3100, 370], [3200, 440]])]), []);
});

test('δεν είναι κενό: λίγα μέτρα, συνέχεια της ίδιας γραμμής, διαδρομή χωρίς ώρες', () => {
  const first = segment(0, [[0, 0], [100, 70]]);
  assert.deepEqual(gapsOf([first, segment(1, [[130, 600], [230, 670]])]), []);
  assert.deepEqual(gapsOf([first, segment(1, [[700, 600], [800, 670]], { continues: true })]), []);
  assert.deepEqual(gapsOf([segment(0, [[0, null], [100, null]]), segment(1, [[700, null], [800, null]])]), []);
});

test('ένα κενό που σχεδιάστηκε δεν είναι πια κενό', () => {
  const drawn = segment(0, [[100, 70], [700, 600]], { id: 'a:00000+', drawn: true });
  assert.deepEqual(gapsOf([segment(0, [[0, 0], [100, 70]]), drawn, segment(1, [[700, 600], [800, 670]])]), []);
});

test('αν το κινητό ήταν κλειδωμένο ως το τέλος, το κενό δεν έχει άλλη άκρη', () => {
  const only = segment(0, [[0, 0], [100, 70]]);
  assert.deepEqual(gapsOf([only]), []);
  const [gap] = gapsOf([only], { lost: true });
  assert.equal(gap.to, null);
  assert.equal(gap.after, 'a:00000');
  const drawn = segment(0, [[100, 70], [700, 600]], { id: 'a:00000+', drawn: true });
  assert.deepEqual(gapsOf([only, drawn], { lost: true }), []);
});

test('οι γραμμές του δαχτύλου ενώνονται με τις δύο άκρες', () => {
  const ends = { from: north(0), to: north(600) };
  const strokes = [[north(50), north(200)], [north(250), north(550)]];
  assert.deepEqual(joinStrokes(strokes, ends), [north(0), north(50), north(200), north(250), north(550), north(600)]);
  near(lengthOf(joinStrokes(strokes, ends)), 600);
});

test('το κενό σχεδιάζεται και από το τέλος προς την αρχή', () => {
  const line = joinStrokes([[north(550), north(300)], [north(200), north(50)]], { from: north(0), to: north(600) });
  assert.deepEqual(line, [north(0), north(50), north(200), north(300), north(550), north(600)]);
});

test('χωρίς δεύτερη άκρη η γραμμή τελειώνει εκεί που σταμάτησε το δάχτυλο', () => {
  assert.deepEqual(joinStrokes([[north(50), north(200)]], { from: north(0), to: null }), [north(0), north(50), north(200)]);
  assert.deepEqual(joinStrokes([], { from: north(0), to: north(600) }), [north(0), north(600)]);
});

test('η ώρα μοιράζεται ανάλογα με την απόσταση', () => {
  const times = withTimes([north(0), north(150), north(600)], 1000, 61_000).map((p) => p.t);
  assert.equal(times[0], 1000);
  near(times[1], 16_000, 50);
  assert.equal(times[2], 61_000);
  assert.deepEqual(withTimes([north(0), north(150)], null, 5).map((p) => p.t), [null, null]);
});
