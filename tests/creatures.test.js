import test from 'node:test';
import assert from 'node:assert/strict';
import { CREATURES, Companion } from '../js/creatures.js';
import { distance } from '../js/geo.js';
import { metersTo } from '../js/sights.js';

const LAT = 59.325;
const LON = 18.07;
const at = (x, y) => ({ lon: LON + x / (111195 * Math.cos((LAT * Math.PI) / 180)), lat: LAT + y / 111195 });
const sight = (id, x, y) => ({ id, lines: [[at(x, y).lon, at(x, y).lat]] });
const statue = sight('statue', 0, 600);

/** Πάντα η ίδια «τύχη». */
const luck = (value) => () => value;
const meet = (companion, options = {}) => companion.update({ position: at(0, 0), meters: 5000, sights: [statue], ...options });

test('στην αρχή της βόλτας δεν εμφανίζεται τίποτα, και το πότε είναι τυχαίο', () => {
  for (const [value, early, late] of [[0, 290, 310], [0.999, 1190, 1210]]) {
    const companion = new Companion(luck(value));
    assert.equal(meet(companion, { meters: early }), null, `${early} μ.`);
    assert.equal(meet(companion, { meters: late })?.type, 'appear', `${late} μ.`);
  }
});

test('εμφανίζεται μπροστά, προς κάτι κρυμμένο', () => {
  const companion = new Companion(luck(0));
  meet(companion);
  const { place, sight: target, kind } = companion.active;
  assert.equal(target.id, 'statue');
  assert.ok(CREATURES[kind]);
  assert.ok(Math.abs(distance(at(0, 0), place) - 65) < 2, `${distance(at(0, 0), place)} μ.`);
  assert.ok(metersTo(statue, place.lon, place.lat) < 540);
});

test('τάρανδος μόνο τον χειμώνα', () => {
  const kinds = (winter) => new Set(Array.from({ length: 30 }, (_, i) => {
    const companion = new Companion(luck(i / 30));
    meet(companion, { winter });
    return companion.active.kind;
  }));
  assert.ok(kinds(true).has('reindeer'));
  assert.ok(!kinds(false).has('reindeer'));
  assert.ok(kinds(false).size >= 2);
});

test('προχωρά όσο πλησιάζω, μένει πάντα μπροστά, και με φέρνει ως εκεί', () => {
  const companion = new Companion(luck(0));
  meet(companion);
  let moves = 0;
  for (let y = 0; y <= 590; y += 5) {
    const event = companion.update({ position: at(0, y), meters: 5000 + y, sights: [statue] });
    if (event) moves++;
    if (event) assert.equal(event.type, 'move');
    const { place } = companion.active;
    assert.ok(metersTo(statue, place.lon, place.lat) <= 600 - y + 1, `στα ${y} μ. έμεινε πίσω`);
    assert.ok(distance(at(0, y), place) <= 66, `στα ${y} μ. απέχει ${distance(at(0, y), place)}`);
  }
  assert.ok(moves >= 8 && moves <= 25, `${moves} μετακινήσεις`);
  assert.ok(metersTo(statue, companion.active.place.lon, companion.active.place.lat) < 3);
});

test('ακολουθεί και αν πάω από παράλληλο δρόμο', () => {
  const companion = new Companion(luck(0));
  meet(companion);
  companion.update({ position: at(60, 200), meters: 5300, sights: [statue] });
  const { place } = companion.active;
  assert.ok(distance(at(60, 200), place) < 70);
});

test('αν απομακρυνθώ φεύγει, και μετά από ώρα έρχεται άλλο', () => {
  const companion = new Companion(luck(0));
  meet(companion);
  assert.equal(companion.update({ position: at(0, -150), meters: 5150, sights: [statue] }), null, 'μια παράκαμψη επιτρέπεται');
  assert.equal(companion.update({ position: at(0, -190), meters: 5190, sights: [statue] }).type, 'gone');
  assert.equal(companion.active, null);
  assert.equal(companion.update({ position: at(0, -190), meters: 5400, sights: [statue] }), null);
  assert.equal(companion.update({ position: at(0, -190), meters: 5500, sights: [statue] }).type, 'appear');
});

test('προτιμά τον στόχο που διάλεξα', () => {
  const goal = sight('goal', 0, -1500);
  const companion = new Companion(luck(0));
  companion.update({ position: at(0, 0), meters: 5000, sights: [statue, goal], goal: 'goal' });
  assert.equal(companion.active.sight.id, 'goal');
});

test('δεν έρχεται για κάτι που είναι ήδη μπροστά μου ή πολύ μακριά', () => {
  for (const y of [60, 3000]) {
    const companion = new Companion(luck(0));
    assert.equal(companion.update({ position: at(0, 0), meters: 5000, sights: [sight('x', 0, y)] }), null, `${y} μ.`);
  }
  assert.equal(new Companion(luck(0)).update({ position: at(0, 0), meters: 5000, sights: [] }), null);
});

test('αν κάτι κρύβεται ήδη δίπλα μου, με πάει στο επόμενο', () => {
  const companion = new Companion(luck(0));
  assert.equal(meet(companion, { sights: [sight('beside', 0, 60), statue] })?.type, 'appear');
  assert.equal(companion.active.sight.id, 'statue');
});

test('όταν βρεθεί το μέρος, η συνάντηση τελειώνει με ποιον με έφερε', () => {
  const companion = new Companion(luck(0));
  assert.equal(companion.arrive(['statue']), null);
  meet(companion);
  assert.equal(companion.arrive(['other']), null);
  const { kind } = companion.active;
  assert.deepEqual(companion.arrive(['other', 'statue']), { id: 'statue', kind });
  assert.equal(companion.active, null);
});

test('αν βρεθεί αλλιώς το μέρος, δεν μένει να δείχνει προς τα εκεί', () => {
  const companion = new Companion(luck(0));
  meet(companion);
  assert.equal(companion.update({ position: at(0, 10), meters: 5010, sights: [] }).type, 'gone');
});
