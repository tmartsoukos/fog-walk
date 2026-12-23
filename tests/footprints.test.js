import test from 'node:test';
import assert from 'node:assert/strict';
import { freshness, printsAlong } from '../js/footprints.js';

const view = { left: 0, top: 0, right: 1000, bottom: 1000 };

test('τα χνάρια πατούν δεξιά και αριστερά από τη γραμμή, σε ίσες αποστάσεις', () => {
  const prints = printsAlong([0, 500, 1000, 500], { ...view, spacing: 10 });
  assert.ok(prints.length >= 98 && prints.length <= 101, `${prints.length}`);
  for (const [i, p] of prints.entries()) {
    assert.equal(Math.sign(p.y - 500), i % 2 ? 1 : -1, 'δεν αλλάζει πόδι');
    if (i) assert.ok(Math.abs(p.x - prints[i - 1].x - 10) < 1e-6);
    assert.ok(Math.abs(p.angle) < 1e-6);
  }
});

test('ο βηματισμός συνεχίζει μέσα από τις στροφές', () => {
  const prints = printsAlong([100, 100, 125, 100, 125, 145], { ...view, spacing: 10 });
  assert.equal(prints.length, 8); // 70 px δρόμος, ένα χνάρι κάθε 10, από την αρχή
  assert.ok(Math.abs(prints[4].angle - Math.PI / 2) < 1e-6);
  assert.ok(Math.abs(prints[4].y - 115) < 1e-6);
});

test('όσα χνάρια υπάρχουν μένουν στη θέση τους όταν η γραμμή μεγαλώνει', () => {
  const short = printsAlong([0, 0, 55, 0], { ...view, spacing: 10 });
  const long = printsAlong([0, 0, 55, 0, 200, 0], { ...view, spacing: 10 });
  assert.deepEqual(long.slice(0, short.length), short);
});

test('έξω από την οθόνη δεν ζωγραφίζεται τίποτα, αλλά ο βηματισμός δεν χάνεται', () => {
  const all = printsAlong([-500, 500, 500, 500], { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9, spacing: 10 });
  const seen = printsAlong([-500, 500, 500, 500], { ...view, spacing: 10 });
  assert.ok(seen.length < all.length * 0.6);
  assert.deepEqual(seen, all.filter((p) => p.x >= 0));
});

test('μια βόλτα στην άλλη άκρη του κόσμου δεν καθυστερεί τον χάρτη', () => {
  const started = performance.now();
  assert.equal(printsAlong([1e8, 1e8, 1.1e8, 1e8], { ...view, spacing: 10 }).length, 0);
  assert.ok(performance.now() - started < 20);
});

test('τα σημερινά χνάρια είναι καθαρά, τα παλιά μισοσκεπασμένα αλλά όχι χαμένα', () => {
  const now = new Date(2026, 11, 23, 18).getTime();
  const day = (d, h = 12) => new Date(2026, 11, d, h).getTime();
  assert.equal(freshness(day(23, 1), now), 1);
  assert.ok(freshness(day(22, 23), now) < 0.75);
  assert.ok(freshness(day(20), now) < freshness(day(22), now));
  assert.ok(freshness(day(1), now) >= 0.3);
  assert.equal(freshness(null, now), freshness(day(1), now)); // βόλτα χωρίς ημερομηνία
});
