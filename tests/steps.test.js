import test from 'node:test';
import assert from 'node:assert/strict';
import { StepCounter, estimateSteps } from '../js/steps.js';
import { walkingSignal, noise } from './motion.js';

const G = 9.81;

function count(signal) {
  const counter = new StepCounter();
  let steps = 0;
  for (const { a, t } of signal) steps += counter.add(a, t);
  return steps;
}

/** Σήμα διάρκειας `seconds` από μια συνάρτηση του χρόνου. */
function signal(seconds, at, hz = 60) {
  return Array.from({ length: seconds * hz }, (_, i) => ({ t: (i * 1000) / hz, a: at(i / hz) }));
}

const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= expected * tolerance, `μέτρησε ${actual} αντί για ${expected}`);

for (const [name, options] of Object.entries({
  'κανονικό περπάτημα με το κινητό στο χέρι': { cadence: 1.9, strength: 1.6 },
  'αργή βόλτα': { cadence: 1.45, strength: 1.1 },
  'γρήγορο περπάτημα': { cadence: 2.3, strength: 3 },
  'στην τσέπη, όπου το ένα πόδι δίνει πιο δυνατό σήμα': { cadence: 1.9, strength: 4, asymmetry: 0.35 },
  'στην τσέπη, με δεύτερο χτύπημα σε κάθε βήμα': { cadence: 1.8, strength: 3, harmonic: 0.8 },
  'κινητό που δίνει 30 μετρήσεις το δευτερόλεπτο': { cadence: 1.9, strength: 2, hz: 30 },
  'κινητό που δίνει 100 μετρήσεις το δευτερόλεπτο': { cadence: 1.9, strength: 2, hz: 100 },
  'χαλαρή βόλτα με ασθενές και άνισο σήμα': { cadence: 1.6, strength: 1, asymmetry: 0.5 },
  'ήπιο βήμα με το κινητό σταθερό στο χέρι': { cadence: 1.9, strength: 0.8, asymmetry: 0.3 },
  'ελαφρύ τρέξιμο': { cadence: 2.6, strength: 6, asymmetry: 0.3 },
})) {
  test(`μετρά σωστά: ${name}`, () => {
    for (const seed of [1, 2, 3, 4, 5]) near(count(walkingSignal({ steps: 300, seed, ...options })), 300, 0.05);
  });
}

test('πληκτρολόγηση στο κινητό δεν μετρά βήματα', () => {
  const random = noise(6);
  let tapAt = -1;
  let next = 1;
  const steps = count(
    signal(300, (s) => {
      if (s > next) {
        tapAt = s;
        next = s + 0.35 + 0.5 * (random() + 1);
      }
      return G + (s - tapAt < 0.08 ? 1.2 : 0) + 0.15 * random();
    }),
  );
  assert.ok(steps < 40, `μέτρησε ${steps} σε 5 λεπτά`);
});

test('ακίνητο κινητό στο χέρι δεν μετρά βήματα', () => {
  const random = noise(3);
  assert.equal(count(signal(120, () => G + 0.25 * random())), 0);
});

test('δόνηση λεωφορείου δεν μετρά βήματα', () => {
  const random = noise(4);
  assert.equal(count(signal(120, (s) => G + 1.5 * Math.sin(2 * Math.PI * 11 * s) + 0.4 * random())), 0);
});

test('λίγα σκόρπια τινάγματα δεν μετρούν βήματα', () => {
  const bump = (s) => (s % 5 < 0.2 ? 6 : 0);
  assert.equal(count(signal(60, (s) => G + bump(s))), 0);
});

test('τρία βήματα μέσα στο δωμάτιο δεν αρχίζουν μέτρηση, τα επόμενα μετρούν από το πρώτο', () => {
  assert.equal(count(walkingSignal({ steps: 3, cadence: 1.9, strength: 2 })), 0);
  near(count(walkingSignal({ steps: 20, cadence: 1.9, strength: 2 })), 20, 0.1);
});

test('στάση και συνέχεια: μετρούν και τα δύο κομμάτια', () => {
  const first = walkingSignal({ steps: 50, cadence: 1.9, strength: 2 });
  const pause = signal(20, () => G);
  const second = walkingSignal({ steps: 50, cadence: 1.9, strength: 2 });
  const shift = (part, after) => part.map(({ a, t }) => ({ a, t: t + after }));
  const a = first.at(-1).t + 17;
  const b = a + 20_000;
  near(count([...first, ...shift(pause, a), ...shift(second, b)]), 100, 0.04);
});

test('όταν το κινητό κοιμήθηκε για λίγο, το κενό δεν γίνεται βήμα', () => {
  const first = walkingSignal({ steps: 50, cadence: 1.9, strength: 2 });
  const second = walkingSignal({ steps: 50, cadence: 1.9, strength: 2 }).map(({ a, t }) => ({ a, t: t + 600_000 }));
  near(count([...first, ...second]), 100, 0.04);
});

test('χωρίς αισθητήρα τα βήματα υπολογίζονται από την απόσταση', () => {
  assert.equal(estimateSteps(0), 0);
  near(estimateSteps(1000), 1390, 0.03);
});
