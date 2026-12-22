import test from 'node:test';
import assert from 'node:assert/strict';
import { darkness, isWinter, sunAltitude } from '../js/sky.js';

const STOCKHOLM = { lat: 59.3293, lon: 18.0686 };
const ATHENS = { lat: 37.9838, lon: 23.7275 };
const SYDNEY = { lat: -33.8688, lon: 151.2093 };
const HORIZON = -0.833; // το πάνω χείλος του ήλιου αγγίζει τον ορίζοντα, μαζί με τη διάθλαση

/** Η ώρα που ο ήλιος περνά τον ορίζοντα κοντά στην αναμενόμενη, σε λεπτά διαφορά από αυτή. */
function minutesOff(place, expected) {
  const t = Date.parse(expected);
  const side = (minutes) => Math.sign(sunAltitude(t + minutes * 60_000, place) - HORIZON);
  for (let m = 0; m <= 60; m++) if (side(m) !== side(m - 1) || side(-m) !== side(1 - m)) return m;
  return Infinity;
}

test('ανατολή και δύση συμφωνούν με τους πίνακες, σε κάθε εποχή και ημισφαίριο', () => {
  const table = [
    ['Στοκχόλμη, χειμώνας, ανατολή', STOCKHOLM, '2026-12-21T08:43+01:00'],
    ['Στοκχόλμη, χειμώνας, δύση', STOCKHOLM, '2026-12-21T14:48+01:00'],
    ['Στοκχόλμη, καλοκαίρι, ανατολή', STOCKHOLM, '2026-06-21T03:31+02:00'],
    ['Στοκχόλμη, καλοκαίρι, δύση', STOCKHOLM, '2026-06-21T22:08+02:00'],
    ['Αθήνα, χειμώνας, ανατολή', ATHENS, '2026-12-21T07:37+02:00'],
    ['Αθήνα, χειμώνας, δύση', ATHENS, '2026-12-21T17:09+02:00'],
    ['Σίδνεϊ, χειμώνας, ανατολή', SYDNEY, '2026-06-21T07:00+10:00'],
    ['Σίδνεϊ, χειμώνας, δύση', SYDNEY, '2026-06-21T16:54+10:00'],
  ];
  for (const [name, place, expected] of table) {
    const off = minutesOff(place, expected);
    assert.ok(off <= 4, `${name}: ${off} λεπτά διαφορά`);
  }
});

test('ο χάρτης σκοτεινιάζει σταδιακά γύρω από τη δύση', () => {
  const at = (time) => darkness(sunAltitude(Date.parse(`2026-12-23T${time}+01:00`), STOCKHOLM));
  assert.equal(at('12:00'), 0, 'μεσημέρι');
  assert.equal(at('18:00'), 1, 'βράδυ');
  assert.equal(at('03:00'), 1, 'νύχτα');
  const dusk = [at('14:30'), at('14:50'), at('15:10'), at('15:30'), at('16:00')];
  for (let i = 1; i < dusk.length; i++) assert.ok(dusk[i] >= dusk[i - 1], dusk.join(' '));
  assert.ok(dusk[1] > 0 && dusk[1] < 0.3, `στη δύση ${dusk[1]}`);
  assert.ok(dusk[3] > 0.5, `σαράντα λεπτά μετά ${dusk[3]}`);
});

test('χιόνι μόνο τον χειμώνα του κάθε ημισφαιρίου και ποτέ στους τροπικούς', () => {
  const day = (date) => Date.parse(`${date}T12:00Z`);
  assert.ok(isWinter(day('2026-12-23'), 59));
  assert.ok(isWinter(day('2027-02-10'), 59));
  assert.ok(!isWinter(day('2027-03-10'), 59));
  assert.ok(!isWinter(day('2026-07-10'), 59));
  assert.ok(isWinter(day('2026-07-10'), -42));
  assert.ok(!isWinter(day('2026-12-23'), -42));
  assert.ok(!isWinter(day('2026-12-23'), 10));
});
