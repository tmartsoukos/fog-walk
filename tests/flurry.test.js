import test from 'node:test';
import assert from 'node:assert/strict';
import { Flurry, ShakeSensor } from '../js/flurry.js';

/** Επαναλήψιμη «τύχη». */
function dice(seed = 7) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}
const run = (flurry, seconds) => {
  for (let t = 0; t < seconds; t += 1 / 60) flurry.step(1 / 60);
};

test('στην αρχή το χιόνι είναι κάτω και τίποτα δεν κινείται', () => {
  const flurry = new Flurry(100, dice());
  assert.equal(flurry.resting, true);
  for (const f of flurry.flakes) assert.ok(f.y > 0.2, `${f.y}`);
});

test('με το κούνημα το χιόνι σηκώνεται παντού, και μετά κατακάθεται', () => {
  const flurry = new Flurry(200, dice());
  flurry.shake(1);
  assert.equal(flurry.resting, false);
  run(flurry, 0.8);
  const high = flurry.flakes.filter((f) => f.y < 0).length;
  assert.ok(high > 60, `${high} από 200 στο πάνω μισό`);
  run(flurry, 25);
  assert.equal(flurry.resting, true);
});

test('καμία νιφάδα δεν βγαίνει από το γυαλί, όσο δυνατά κι αν κουνήσω', () => {
  const flurry = new Flurry(200, dice());
  for (let i = 0; i < 20; i++) {
    flurry.shake(3);
    run(flurry, 0.3);
    for (const { x, y } of flurry.flakes) assert.ok(Math.hypot(x, y) <= 1.0001, `${x}, ${y}`);
  }
});

test('ένα καρέ που άργησε δεν τινάζει το χιόνι', () => {
  const flurry = new Flurry(50, dice());
  flurry.shake(1);
  flurry.step(5);
  for (const { x, y } of flurry.flakes) assert.ok(Number.isFinite(x) && Math.hypot(x, y) <= 1.0001);
});

const G = 9.81;
test('το κούνημα ξεχωρίζει από το κράτημα και το περπάτημα', () => {
  const still = new ShakeSensor();
  const walking = new ShakeSensor();
  const shaken = new ShakeSensor();
  let [a, b, c] = [0, 0, 0];
  for (let t = 0; t < 3000; t += 16) {
    a += still.add({ x: 0, y: G * 0.6 + Math.sin(t) * 0.1, z: G * 0.8 }, t);
    b += walking.add({ x: 0, y: G * 0.6 + 2 * Math.sin(t / 80), z: G * 0.8 }, t);
    c += shaken.add({ x: 14 * Math.sin(t / 45), y: G * 0.6, z: G * 0.8 }, t);
  }
  assert.equal(a, 0);
  assert.equal(b, 0);
  assert.ok(c > 1, `${c}`);
});

test('το γύρισμα του κινητού δεν είναι κούνημα', () => {
  const sensor = new ShakeSensor();
  let sum = 0;
  for (let t = 0; t < 2000; t += 16) {
    const angle = (t / 2000) * Math.PI;
    sum += sensor.add({ x: 0, y: G * Math.cos(angle), z: G * Math.sin(angle) }, t);
  }
  assert.equal(sum, 0);
});
