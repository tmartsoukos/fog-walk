import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPeriod, formatSpan, formatSteps } from '../js/format.js';

const minutes = (m) => m * 60_000;

test('η διάρκεια λέγεται με λέξεις, για να μη μοιάζει με ώρα', () => {
  assert.equal(formatSpan(minutes(0.4)), '1 λεπτό');
  assert.equal(formatSpan(minutes(52)), '52 λεπτά');
  assert.equal(formatSpan(minutes(60)), '1 ώρα');
  assert.equal(formatSpan(minutes(72)), '1 ώρα 12 λεπτά');
  assert.equal(formatSpan(minutes(121)), '2 ώρες 1 λεπτό');
  assert.equal(formatSpan(minutes(119.8)), '2 ώρες');
});

test('η εκτίμηση βημάτων φαίνεται ότι είναι εκτίμηση', () => {
  assert.equal(formatSteps([{ steps: 1234, meters: 900 }]), '1.234 βήματα');
  assert.equal(formatSteps([{ meters: 720 }]), 'περίπου 1.000 βήματα');
  assert.equal(formatSteps([{ steps: 34, meters: 20 }, { meters: 720 }], '~'), '~1.030 βήματα');
  assert.equal(formatSteps([]), '0 βήματα');
});

test('τα βήματα σε κομμάτια που σχεδίασες προστίθενται ως εκτίμηση', () => {
  assert.equal(formatSteps([{ steps: 1000, meters: 1440, drawn: 720 }]), 'περίπου 2.000 βήματα');
  assert.equal(formatSteps([{ meters: 1440, drawn: 720 }]), 'περίπου 2.000 βήματα'); // ήδη από όλη την απόσταση
});

test('οι μέρες του ταξιδιού λέγονται με λίγα λόγια', () => {
  const day = (m, d) => new Date(2026, m - 1, d, 12).getTime();
  assert.equal(formatPeriod(day(12, 23), day(12, 23)), '23 Δεκεμβρίου');
  assert.equal(formatPeriod(day(12, 18), day(12, 23)), '18 έως 23 Δεκεμβρίου');
  assert.equal(formatPeriod(day(12, 28), new Date(2027, 0, 3, 12).getTime()), '28 Δεκεμβρίου έως 3 Ιανουαρίου');
});
