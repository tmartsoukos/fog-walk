import test from 'node:test';
import assert from 'node:assert/strict';
import { AREAS, SIGHTS } from '../js/sights-data.js';
import { KINDS, closestTo, collect, metersTo, nearest, toward } from '../js/sights.js';

const LAT = 59.325;
const LON = 18.07;
const north = (m) => m / 111195;
const east = (m) => m / (111195 * Math.cos((LAT * Math.PI) / 180));
/** Σημείο σε μέτρα ανατολικά και βόρεια από την αρχή. */
const at = (x, y) => [LON + east(x), LAT + north(y)];

const square = { id: 'square', lines: [[...at(0, 0), ...at(100, 0), ...at(100, 100), ...at(0, 100), ...at(0, 0)]] };
const alley = { id: 'alley', lines: [[...at(300, 0), ...at(300, 80)]] };
const statue = { id: 'statue', lines: [at(0, 300)] };
const all = [square, alley, statue];

const segment = (trackId, ...points) => ({ trackId, pts: points.flatMap(([x, y, t = null]) => [...at(x, y), t]) });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1, `${actual} αντί για ${expected}`);

test('απόσταση από κτίριο, δρομάκι και άγαλμα', () => {
  close(metersTo(square, ...at(50, 50)), 0); // μέσα
  close(metersTo(square, ...at(50, -20)), 20); // μπροστά στην πρόσοψη, όχι από το κέντρο
  close(metersTo(square, ...at(130, 140)), 50); // από τη γωνία
  close(metersTo(alley, ...at(312, 40)), 12);
  close(metersTo(alley, ...at(300, 100)), 20); // ένα δρομάκι δεν έχει «μέσα»
  close(metersTo(statue, ...at(3, 304)), 5);
});

const here = (x, y) => ({ lon: at(x, y)[0], lat: at(x, y)[1] });
const angle = (actual, expected) => assert.ok(Math.abs(((actual - expected + 540) % 360) - 180) < 1, `${actual}° αντί για ${expected}°`);

test('ο οδηγός δείχνει το κοντινότερο, με απόσταση και κατεύθυνση από την άκρη του', () => {
  let near = nearest(all, here(50, -60)); // νότια από την πρόσοψη του τετραγώνου
  assert.equal(near.sight.id, 'square');
  close(near.meters, 60);
  angle(near.angle, 0);
  near = nearest(all, here(340, 40));
  assert.equal(near.sight.id, 'alley');
  close(near.meters, 40);
  angle(near.angle, 270);
  near = nearest(all, here(-100, 200));
  assert.equal(near.sight.id, 'statue');
  angle(near.angle, 45);
  assert.equal(nearest(all, here(50, 50)).meters, 0);
});

test('ο οδηγός σωπαίνει όταν δεν υπάρχει τίποτα σε απόσταση περπατήματος', () => {
  assert.equal(nearest([], here(0, 0)), null);
  assert.equal(nearest(all, here(0, -5000)), null);
  assert.equal(nearest(SIGHTS, { lon: 23.7275, lat: 37.9838 }), null); // Αθήνα
});

test('ο οδηγός δεν αλλάζει γνώμη για λίγα μέτρα', () => {
  const [near, far] = [here(190, 40), here(240, 40)]; // στη μέση ανάμεσα σε τετράγωνο και δρομάκι είναι το 200
  assert.equal(nearest(all, near).sight.id, 'square');
  assert.equal(nearest(all, near, 'alley').sight.id, 'alley');
  assert.equal(nearest(all, far, 'square').sight.id, 'alley');
});

test('κερδίζεις ό,τι πέρασες δίπλα του, και τίποτα πιο μακριά', () => {
  const found = collect([segment('a', [50, -25, 1000], [60, -25, 2000], [250, 40, 3000])], all);
  assert.deepEqual([...found.keys()], ['square']);
  assert.deepEqual(found.get('square'), { t: 1000, trackId: 'a' });
});

test('μετρά και ό,τι βρίσκεται ανάμεσα σε δύο αραιά σημεία', () => {
  const found = collect([segment('a', [-120, -10, 1000], [220, -10, 2000])], all);
  assert.ok(found.has('square'));
});

test('δύο χωριστά κομμάτια βόλτας δεν ενώνονται', () => {
  const found = collect([segment('a', [-120, 50, 1000]), segment('a', [220, 50, 2000])], all);
  assert.equal(found.size, 0);
});

test('κρατά την πρώτη φορά, όποια σειρά κι αν έχουν οι βόλτες', () => {
  const late = segment('late', [50, 50, 9000]);
  const early = segment('early', [50, 50, 4000]);
  const undated = segment('undated', [50, 50]);
  for (const order of [[late, early, undated], [undated, late, early], [early, undated, late]]) {
    assert.deepEqual(collect(order, all).get('square'), { t: 4000, trackId: 'early' });
  }
  assert.deepEqual(collect([undated], all).get('square'), { t: null, trackId: 'undated' });
});

test('χρόνια περπατήματος ελέγχονται χωρίς να το καταλάβεις', () => {
  const pts = Array.from({ length: 50_000 }, (_, i) => [LON - 0.05 + (i % 1000) * 1e-4, LAT - 0.02 + Math.floor(i / 1000) * 8e-4, i]).flat();
  const started = performance.now();
  const found = collect([{ trackId: 'a', pts }], SIGHTS);
  const ms = performance.now() - started;
  assert.ok(found.size > 5);
  assert.ok(ms < 400, `${ms} ms`);
});

test('κάθε αξιοθέατο έχει όσα χρειάζεται η σφραγίδα του', () => {
  assert.ok(SIGHTS.length >= 60, `${SIGHTS.length}`);
  assert.equal(new Set(SIGHTS.map((s) => s.id)).size, SIGHTS.length, 'διπλό id');
  for (const s of SIGHTS) {
    assert.ok(AREAS[s.area], `${s.id}: άγνωστη περιοχή ${s.area}`);
    assert.ok(KINDS[s.kind], `${s.id}: άγνωστο είδος ${s.kind}`);
    assert.match(s.name, /\S/, s.id);
    assert.match(s.local, /\S/, s.id);
    assert.match(s.note, /^[«\p{Lu}\d].{20,150}\.$/u, `${s.id}: ${s.note}`);
    for (const line of s.lines) {
      assert.ok(line.length >= 2 && line.length % 2 === 0, s.id);
      for (let i = 0; i < line.length; i += 2) {
        assert.ok(line[i] > 17.8 && line[i] < 18.2 && line[i + 1] > 59.2 && line[i + 1] < 59.45, `${s.id}: εκτός Στοκχόλμης`);
      }
    }
    assert.ok(metersTo(s, ...s.at) < 60, `${s.id}: το σημάδι είναι μακριά από το αξιοθέατο`);
  }
});

test('γνωστές θέσεις στη Στοκχόλμη δίνουν τη σωστή σφραγίδα', () => {
  const visit = (lat, lon) => [...collect([{ trackId: 'a', pts: [lon, lat, 1] }], SIGHTS).keys()];
  assert.ok(visit(59.32535, 18.0712).includes('stortorget'));
  assert.ok(visit(59.3279, 18.0914).includes('vasa'));
  assert.ok(visit(59.32765, 18.0543).includes('stadshuset'));
  assert.ok(visit(59.3262, 18.0717).includes('slottet'));
  assert.deepEqual(visit(59.3405, 18.12), []);
});

test('κοντά σου: τα πλησιέστερα πρώτα, και τίποτα αν βρίσκεσαι σε άλλη πόλη', () => {
  assert.deepEqual(closestTo(all, here(50, -60), 2).map((n) => n.sight.id), ['square', 'alley']);
  assert.equal(closestTo(all, here(50, -60), 5).length, 3);
  assert.deepEqual(closestTo(all, here(0, -5000), 3).map((n) => n.sight.id), ['square', 'alley', 'statue']); // άλλη γειτονιά, ίδια πόλη
  assert.deepEqual(closestTo(SIGHTS, { lon: 23.7275, lat: 37.9838 }, 3), []);
});

test('προς έναν στόχο ο οδηγός δείχνει όσο μακριά κι αν είναι', () => {
  const goal = toward(statue, here(0, -5000));
  assert.equal(goal.sight.id, 'statue');
  close(goal.meters, 5300);
  angle(goal.angle, 0);
  assert.equal(toward(square, here(50, 50)).meters, 0);
});
