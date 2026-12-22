import test from 'node:test';
import assert from 'node:assert/strict';
import { distance, mercator } from '../js/geo.js';
import { WalkFilter, filterTrack } from '../js/filter.js';

// Gamla Stan, Στοκχόλμη
const LAT = 59.325;
const LON = 18.0707;
const M_PER_DEG_LAT = 111195;

/** Ευθεία πορεία προς βορρά με σταθερή ταχύτητα (μ./δευτ.). */
function walkNorth({ speed, seconds, step = 1, acc = 8, t0 = 1_000_000, fromMeters = 0 }) {
  const out = [];
  for (let s = 0; s <= seconds; s += step) {
    out.push({ lon: LON, lat: LAT + (fromMeters + speed * s) / M_PER_DEG_LAT, t: t0 + s * 1000, acc });
  }
  return out;
}

function feed(filter, points) {
  const accepted = [];
  let status;
  for (const p of points) {
    const r = filter.add(p);
    accepted.push(...r.accepted);
    status = r.status;
  }
  return { accepted, status };
}

test('η απόσταση είναι σωστή στο πλάτος της Στοκχόλμης', () => {
  const d = distance({ lon: 18, lat: 59.325 }, { lon: 18.01, lat: 59.325 });
  assert.ok(Math.abs(d - 567.4) < 2, `βγήκε ${d}`);
});

test('η προβολή mercator βάζει το (0,0) στο κέντρο', () => {
  const [x, y] = mercator(0, 0);
  assert.ok(Math.abs(x - 0.5) < 1e-12 && Math.abs(y - 0.5) < 1e-12);
});

test('κανονικό περπάτημα γίνεται δεκτό ως μία συνεχόμενη γραμμή', () => {
  const { accepted } = feed(new WalkFilter(), walkNorth({ speed: 1.4, seconds: 120 }));
  assert.ok(accepted.length > 15, `μόνο ${accepted.length} σημεία`);
  assert.equal(accepted.filter((p) => p.breakBefore).length, 1);
  assert.equal(accepted[0].breakBefore, true);
  const covered = distance(accepted[0], accepted.at(-1));
  assert.ok(covered > 155, `κάλυψε ${covered} μ.`);
});

test('διαδρομή με 40 χλμ/ώρα δεν ανοίγει τίποτα', () => {
  const { accepted, status } = feed(new WalkFilter(), walkNorth({ speed: 11.1, seconds: 180 }));
  assert.equal(accepted.length, 0);
  assert.equal(status, 'vehicle');
});

test('τρέξιμο με 11 χλμ/ώρα μετράει κανονικά', () => {
  const { accepted } = feed(new WalkFilter(), walkNorth({ speed: 3.05, seconds: 60 }));
  assert.ok(accepted.length > 10);
});

test('σημεία με κακή ακρίβεια αγνοούνται', () => {
  const { accepted, status } = feed(new WalkFilter(), walkNorth({ speed: 1.4, seconds: 60, acc: 80 }));
  assert.equal(accepted.length, 0);
  assert.equal(status, 'weak');
});

test('ακίνητος με θόρυβο GPS δεν μαζεύει χιλιόμετρα', () => {
  const pts = [];
  for (let s = 0; s < 600; s++) {
    const a = (s * 2.399963) % (2 * Math.PI);
    pts.push({
      lon: LON + (4 * Math.cos(a)) / (M_PER_DEG_LAT * 0.51),
      lat: LAT + (4 * Math.sin(a)) / M_PER_DEG_LAT,
      t: 1_000_000 + s * 1000,
      acc: 20,
    });
  }
  const { accepted } = feed(new WalkFilter(), pts);
  assert.equal(accepted.length, 1);
});

test('ο τόπος όπου στέκεσαι ανοίγει μέσα σε λίγα δευτερόλεπτα', () => {
  const { accepted } = feed(new WalkFilter(), walkNorth({ speed: 0, seconds: 6 }));
  assert.equal(accepted.length, 1);
});

test('μετά από λεωφορείο η γραμμή σπάει και δεν ενώνει τις δύο στάσεις', () => {
  const f = new WalkFilter();
  feed(f, walkNorth({ speed: 1.4, seconds: 60 }));
  feed(f, walkNorth({ speed: 11.1, seconds: 120, t0: 1_061_000, fromMeters: 90 }));
  const { accepted } = feed(f, walkNorth({ speed: 1.4, seconds: 120, t0: 1_182_000, fromMeters: 1430 }));
  assert.ok(accepted.length > 5);
  assert.equal(accepted[0].breakBefore, true);
  assert.equal(accepted.slice(1).some((p) => p.breakBefore), false);
});

test('σύντομη στάση σε φανάρι μέσα στο λεωφορείο δεν ανοίγει τον χάρτη', () => {
  const f = new WalkFilter();
  feed(f, walkNorth({ speed: 11.1, seconds: 60 }));
  const { accepted } = feed(f, walkNorth({ speed: 0, seconds: 20, t0: 1_061_000, fromMeters: 670 }));
  assert.equal(accepted.length, 0);
});

test('κενό στην καταγραφή σπάει τη γραμμή', () => {
  const f = new WalkFilter();
  feed(f, walkNorth({ speed: 1.4, seconds: 60 }));
  const { accepted } = feed(f, walkNorth({ speed: 1.4, seconds: 60, t0: 1_661_000, fromMeters: 700 }));
  assert.equal(accepted[0].breakBefore, true);
});

test('ένα απότομο άλμα GPS δεν γράφεται και δεν χαλάει τη συνέχεια', () => {
  const pts = walkNorth({ speed: 1.4, seconds: 60 });
  pts[30] = { ...pts[30], lon: LON + 0.003 }; // ~170 μ. στο πλάι
  const { accepted } = feed(new WalkFilter(), pts);
  assert.ok(accepted.every((p) => Math.abs(p.lon - LON) < 1e-9));
  assert.equal(accepted.filter((p) => p.breakBefore).length, 1);
});

test('GPX με αραιά σημεία περνάει από το ίδιο φίλτρο', () => {
  const walk = walkNorth({ speed: 1.3, seconds: 1200, step: 30, acc: undefined });
  const bus = walkNorth({ speed: 12, seconds: 300, step: 15, acc: undefined, t0: 2_300_000, fromMeters: 1600 });
  const lines = filterTrack([[...walk, ...bus]]);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].length >= walk.length - 2, `κράτησε ${lines[0].length} από ${walk.length}`);
});

test('GPX χωρίς ώρες κρατάει όλη τη γραμμή', () => {
  const pts = walkNorth({ speed: 1.4, seconds: 1000, step: 250 }).map(({ lon, lat }) => ({ lon, lat, t: null }));
  const lines = filterTrack([pts]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].length, pts.length);
});
