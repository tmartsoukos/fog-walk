import test from 'node:test';
import assert from 'node:assert/strict';
import { compass, group } from '../js/geo.js';

test('η κατεύθυνση λέγεται με λέξεις', () => {
  const words = [0, 45, 90, 135, 180, 225, 270, 315].map(compass);
  assert.deepEqual(words, ['βόρεια', 'βορειοανατολικά', 'ανατολικά', 'νοτιοανατολικά', 'νότια', 'νοτιοδυτικά', 'δυτικά', 'βορειοδυτικά']);
  assert.equal(compass(350), 'βόρεια');
  assert.equal(compass(-80), 'δυτικά');
});

const ids = (groups) => groups.map((g) => g.map((p) => p.id).join(''));

test('σημάδια που πέφτουν το ένα πάνω στο άλλο μαζεύονται στο πρώτο', () => {
  const points = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 }, { id: 'c', x: 12, y: 9 }, { id: 'd', x: 108, y: 0 }];
  assert.deepEqual(ids(group(points, 20)), ['ac', 'bd']);
  assert.deepEqual(ids(group(points, 5)), ['a', 'b', 'c', 'd']);
});

test('όπως κι αν πέσουν, κανένα δεν χάνεται και όσα φαίνονται απέχουν αρκετά', () => {
  const points = Array.from({ length: 76 }, (_, i) => ({ id: `${i},`, x: (i * 37) % 211, y: (i * 53) % 173 }));
  const groups = group(points, 34);
  assert.equal(groups.flat().length, points.length);
  assert.equal(new Set(groups.flat()).size, points.length);
  const shown = groups.map(([first]) => first);
  for (const a of shown) for (const b of shown) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 34);
});
