import test, { before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices, serve } from './helpers.js';
import { walkingSignal } from './motion.js';

const SHOTS = process.env.SHOTS;
const START = { lat: 59.325, lon: 18.0707 }; // Gamla Stan
const M_PER_DEG_LAT = 111195;

let server, browser, context;
before(async () => {
  server = await serve();
  browser = await chromium.launch();
  if (SHOTS) await mkdir(SHOTS, { recursive: true });
});
after(async () => {
  await browser?.close();
  await server?.close();
});
afterEach(() => context?.close());

/** Ψεύτικο GPS, ρολόι και αισθητήρας κίνησης: κάθε στίγμα μεταφέρει και την ώρα της συσκευής. */
function fakeDevice({ denied, noWakeLock, motionPermission, now }) {
  const asked = [];
  if (motionPermission) {
    DeviceMotionEvent.requestPermission = async () => {
      asked.push(navigator.userActivation.isActive ? 'κίνηση από άγγιγμα' : 'κίνηση χωρίς άγγιγμα');
      await new Promise((r) => setTimeout(r, 300)); // όσο ο χρήστης διαβάζει την ερώτηση
      return motionPermission;
    };
  }
  const watchers = new Map();
  let nextId = 1;
  const realNow = Date.now.bind(Date);
  let offset = now ? Date.parse(now) - realNow() : 0;
  window.buzzes = 0;
  navigator.vibrate = () => void window.buzzes++;
  Date.now = () => realNow() + offset;
  const deny = (fail) => setTimeout(() => fail({ code: 1, PERMISSION_DENIED: 1, message: 'denied' }));
  let last;
  Object.defineProperty(navigator, 'geolocation', {
    value: {
      watchPosition(ok, fail) {
        asked.push('τοποθεσία');
        if (denied) deny(fail);
        watchers.set(nextId, ok);
        return nextId++;
      },
      clearWatch: (id) => watchers.delete(id),
      getCurrentPosition: (ok, fail) => (denied ? deny(fail) : ok(last)),
    },
  });
  const wakeLock = {
    held: 0,
    async request() {
      if (noWakeLock) throw new DOMException('no', 'NotAllowedError');
      wakeLock.held++;
      return { release: async () => void wakeLock.held-- , addEventListener() {} };
    },
  };
  Object.defineProperty(navigator, 'wakeLock', { value: wakeLock });
  window.asked = asked;
  window.feel = (samples) => {
    for (const { a, t } of samples) {
      // Το κινητό είναι γερμένο, οπότε η βαρύτητα μοιράζεται σε δύο άξονες.
      const event = new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 0, y: a * 0.6, z: a * 0.8 }, interval: 16 });
      Object.defineProperty(event, 'timeStamp', { value: t });
      window.dispatchEvent(event);
    }
  };
  window.gps = {
    watching: () => watchers.size,
    advance: (seconds) => void (offset += seconds * 1000),
    walk(points, step) {
      for (const [lat, lon, acc] of points) {
        offset += step * 1000;
        last = { timestamp: Date.now(), coords: { latitude: lat, longitude: lon, accuracy: acc } };
        for (const ok of watchers.values()) ok(last);
      }
    },
  };
}

async function open({ device = 'Pixel 7', skipWelcome = true, reducedMotion, ...options } = {}) {
  context = await browser.newContext({ ...devices[device], reducedMotion, locale: 'el-GR', acceptDownloads: true, permissions: ['accelerometer', 'gyroscope'] });
  await context.addInitScript(fakeDevice, options);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(server.app);
  if (skipWelcome) await page.getByRole('button', { name: 'Άνοιξε τον χάρτη' }).click();
  return page;
}

/** Πορεία προς βορρά: μέτρα από την αρχή, ταχύτητα, διάρκεια. */
const go = (page, { from = 0, speed = 1.4, seconds, acc = 8 }) =>
  page.evaluate(
    ({ points }) => window.gps.walk(points, 1),
    {
      points: Array.from({ length: seconds }, (_, s) => [START.lat + (from + speed * s) / M_PER_DEG_LAT, START.lon, acc]),
    },
  );

let felt = 0;
/** Ο αισθητήρας κίνησης νιώθει τόσα βήματα. */
const feel = (page, steps, options) => {
  const samples = walkingSignal({ steps, cadence: 1.9, strength: 2, ...options }).map(({ a, t }) => ({ a, t: felt + t }));
  felt = samples.at(-1).t + 16;
  return page.evaluate((s) => window.feel(s), samples);
};

const pressStart = (page) => page.getByRole('button', { name: 'Ξεκίνα βόλτα' }).click();
async function start(page) {
  await pressStart(page);
  await page.waitForFunction(() => window.gps.watching() === 1);
}
const stop = (page) => page.getByRole('button', { name: 'Τέλος βόλτας' }).click();
const openWalks = (page) => page.getByRole('button', { name: 'Οι βόλτες μου' }).click();
const settle = (page) => page.waitForTimeout(1300); // τελειώνει η κίνηση της ομίχλης και του χάρτη

/** Πόσο πυκνή είναι η ομίχλη (0 = καθαρός χάρτης) κάτω από τη θέση μου και στη γωνία. */
const fog = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('canvas.fog');
    const box = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    const at = (x, y) => ctx.getImageData((x * canvas.width) / box.width, (y * canvas.height) / box.height, 1, 1).data[3];
    const me = document.querySelector('.me .ground')?.getBoundingClientRect(); // εκεί που πατάει
    // Εκτός canvas το δείγμα είναι πάντα 0, οπότε το ανθρωπάκι πρέπει να είναι σίγουρα ορατό.
    const meVisible = me && me.top > 0 && me.left > 0 && me.right < innerWidth && me.bottom < document.querySelector('#panel section:not([hidden])').getBoundingClientRect().top;
    const all = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let clear = 0;
    for (let i = 3; i < all.length; i += 4) if (all[i] === 0) clear++;
    return {
      meVisible,
      me: me && at(me.x + me.width / 2 - box.x, me.y + me.height / 2 - box.y),
      corner: at(8, 8),
      clearShare: clear / (all.length / 4),
    };
  });

const importFile = (page, name, text) =>
  page.locator('#gpx-file').setInputFiles({ name, mimeType: 'application/gpx+xml', buffer: Buffer.from(text) });

function gpx({ speed = 1.4, seconds = 900, step = 5, fromMeters = 0 } = {}) {
  let pts = '';
  for (let s = 0; s <= seconds; s += step) {
    const lat = START.lat + (fromMeters + speed * s) / M_PER_DEG_LAT;
    pts += `<trkpt lat="${lat}" lon="${START.lon}"><time>${new Date(Date.UTC(2026, 11, 20, 10, 0, s)).toISOString()}</time></trkpt>`;
  }
  return `<gpx version="1.1" creator="GPSLogger" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Djurgården</name><trkseg>${pts}</trkseg></trk></gpx>`;
}

for (const device of ['Pixel 7', 'iPhone 15']) {
  test(`${device}: η βόλτα ανοίγει τον χάρτη και μένει μετά από κλείσιμο`, async () => {
    const page = await open({ device });
    await start(page);
    await go(page, { seconds: 200 });
    await settle(page);
    let f = await fog(page);
    assert.ok(f.meVisible, 'η θέση μου είναι εκτός οθόνης');
    assert.equal(f.me, 0, 'ο χάρτης δεν άνοιξε εκεί που είμαι');
    assert.ok(f.corner > 180, `η γωνία άνοιξε (${f.corner})`);
    assert.ok(f.clearShare > 0.02 && f.clearShare < 0.4, `καθαρό ${f.clearShare}`);
    if (SHOTS) {
      await page.waitForTimeout(3000);
      await page.screenshot({ path: `${SHOTS}/${device.replace(' ', '-')}-walk.png` });
    }
    await stop(page);
    await expectText(page, '#today', /2[67]0 μ\./);

    await page.reload();
    await expectText(page, '#today', /2[67]0 μ\./);
    await page.waitForFunction(() => document.querySelector('canvas.fog'));
    await settle(page);
    f = await fog(page);
    assert.ok(f.clearShare > 0.02, 'η βόλτα χάθηκε μετά το άνοιγμα');
    assert.deepEqual(page.errors, []);
  });
}

async function expectText(page, selector, pattern) {
  await page.waitForFunction(
    ([s, p]) => new RegExp(p).test(document.querySelector(s)?.textContent ?? ''),
    [selector, pattern.source],
    { timeout: 5000 },
  ).catch(async () => {
    assert.match(await page.locator(selector).textContent(), pattern);
  });
}

test('ο χάρτης με ακολουθεί με κανονικό ρυθμό στιγμάτων', async () => {
  const page = await open();
  await start(page);
  for (let i = 0; i < 12; i++) {
    await go(page, { from: i * 14, seconds: 10 });
    await page.waitForTimeout(250);
  }
  await settle(page);
  assert.ok((await fog(page)).meVisible, 'η θέση μου είναι εκτός οθόνης');
});

test('αν ξεζουμάρω μέσα στη βόλτα, ο χάρτης μένει ξεζουμαρισμένος', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 10 });
  await settle(page);
  await page.mouse.move(200, 300);
  for (let i = 0; i < 16; i++) await page.mouse.wheel(0, 600);
  await page.waitForTimeout(1500);
  const zoom = () => page.evaluate(() => JSON.parse(localStorage.getItem('view')).zoom);
  const before = await zoom();
  assert.ok(before < 13.5, `δεν ξεζούμαρε αρκετά για να έχει νόημα το test (${before})`);
  await go(page, { from: 14, seconds: 900 });
  await settle(page);
  assert.ok(Math.abs((await zoom()) - before) < 0.01, `από ${before} πήγε ${await zoom()}`);
});

test('με όχημα ο χάρτης μένει κλειστός και το app το εξηγεί', async () => {
  const page = await open();
  await start(page);
  await go(page, { speed: 11.1, seconds: 60 });
  await settle(page);
  assert.equal((await fog(page)).clearShare, 0);
  await expectText(page, '#status', /πολύ γρήγορα/i);
});

test('με αδύναμο σήμα ο χάρτης μένει κλειστός και το app το εξηγεί', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 30, acc: 90 });
  await settle(page);
  assert.equal((await fog(page)).clearShare, 0);
  await expectText(page, '#status', /αδύναμο σήμα/i);
});

test('χωρίς άδεια θέσης το app λέει τι να κάνεις και δεν γράφει', async () => {
  const page = await open({ denied: true });
  await pressStart(page);
  await expectText(page, '#toast', /τοποθεσία/i);
  await page.getByRole('button', { name: 'Ξεκίνα βόλτα' }).waitFor();
});

test('η οθόνη μένει ανοιχτή μόνο όσο γράφει', async () => {
  const page = await open();
  await start(page);
  await page.waitForFunction(() => navigator.wakeLock.held === 1);
  await stop(page);
  await page.waitForFunction(() => navigator.wakeLock.held === 0);
  assert.equal(await page.evaluate(() => window.gps.watching()), 0);
});

test('αν το κινητό δεν κρατά την οθόνη ανοιχτή, το app προειδοποιεί', async () => {
  const page = await open({ noWakeLock: true });
  await start(page);
  await expectText(page, '#toast', /οθόνη/);
});

test('αν κλείσει το app μέσα στη βόλτα, ό,τι γράφτηκε υπάρχει', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 200 });
  // 200 στίγματα μαζί θέλουν χρόνο για να γραφτούν. Κανονικά έρχεται ένα το δευτερόλεπτο.
  await page.evaluate(async () => (await (await import('/fog-walk/js/store.js')).Store.open()).load());
  await page.reload();
  await expectText(page, '#toast', /όταν έκλεισε το app/);
  await expectText(page, '#today', /2[67]0 μ\./);
});

test('κενό όσο το κινητό ήταν κλειδωμένο: ενημέρωση και συνέχεια', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 60 });
  await page.evaluate(() => {
    window.gps.advance(600);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expectText(page, '#toast', /δεν γράφτηκε/);
  assert.equal(await page.evaluate(() => window.gps.watching()), 1);
  await go(page, { from: 700, seconds: 60 });
  await stop(page);
  await expectText(page, '#today', /1[5-7]0 μ\./); // τα 600 μ. του κενού δεν μετράνε
});

test('λειτουργία τσέπης: αγνοεί αγγίγματα, ανοίγει με κράτημα, συνεχίζει να γράφει', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 60 });
  await page.getByRole('button', { name: 'Στην τσέπη' }).click();
  const pocket = page.locator('#pocket');
  await pocket.waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pocket.png` });
  const unlock = page.locator('#pocket-unlock');
  await unlock.click();
  await page.mouse.click(200, 780);
  await page.waitForTimeout(300);
  assert.ok(await pocket.isVisible(), 'άνοιξε με απλό άγγιγμα');

  await go(page, { from: 84, seconds: 60 });
  // Πραγματικά γεγονότα αφής, όπως στο κινητό: πρώτα σύντομο κράτημα, μετά ολόκληρο.
  const box = await unlock.boundingBox();
  const finger = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await context.newCDPSession(page);
  const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [finger] : [] });
  await touch('touchStart');
  await page.waitForTimeout(1000);
  await touch('touchEnd');
  await page.waitForTimeout(1500);
  assert.ok(await pocket.isVisible(), 'άνοιξε με σύντομο κράτημα');
  await touch('touchStart');
  await page.waitForTimeout(2300);
  await touch('touchEnd');
  await pocket.waitFor({ state: 'hidden', timeout: 3000 });
  await settle(page);
  assert.equal((await fog(page)).me, 0);
  await stop(page);
  await expectText(page, '#today', /1[5-7]0 μ\./);
});

test('τα βήματα μετρούν μέσα στη βόλτα και μένουν μετά από κλείσιμο', async () => {
  const page = await open();
  await start(page);
  await feel(page, 100);
  await expectText(page, '#walk-steps', /^(9[6-9]|10[0-4]) βήματα$/);
  await go(page, { seconds: 60 });
  await page.getByRole('button', { name: 'Στην τσέπη' }).click();
  await expectText(page, '#pocket-steps', /^(9[6-9]|10[0-4]) βήματα$/);
  await feel(page, 100);
  await expectText(page, '#pocket-steps', /^(19\d|20\d) βήματα$/);
  await page.keyboard.press('Escape');
  await stop(page);
  await expectText(page, '#toast', /(19\d|20\d) βήματα/);
  await expectText(page, '#today-steps', /^(19\d|20\d) βήματα$/);
  await feel(page, 100); // εκτός βόλτας δεν μετρά
  await page.reload();
  await expectText(page, '#today-steps', /^(19\d|20\d) βήματα$/);
  await expectText(page, '#total-steps', /^(19\d|20\d) βήματα$/);
  await openWalks(page);
  await expectText(page, '#walk-list li', /, (19\d|20\d) βήματα/);
});

test('χωρίς αισθητήρα τα βήματα είναι εκτίμηση και το app το λέει', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 200 });
  await expectText(page, '#walk-steps', /^περίπου 3[678]0 βήματα$/);
  await stop(page);
  await expectText(page, '#today-steps', /^περίπου 3[678]0 βήματα$/);
});

test('μέσα σε όχημα τα τραντάγματα δεν γίνονται βήματα', async () => {
  const page = await open();
  await start(page);
  await go(page, { speed: 11.1, seconds: 60 });
  await feel(page, 100);
  await expectText(page, '#walk-steps', /^0 βήματα$/);
});

test('iPhone: ζητά άδεια κίνησης από το άγγιγμα και μετά τοποθεσία', async () => {
  const page = await open({ device: 'iPhone 15', motionPermission: 'granted' });
  await start(page);
  await page.waitForFunction(() => window.gps.watching() === 1);
  assert.deepEqual(await page.evaluate(() => window.asked), ['κίνηση από άγγιγμα', 'τοποθεσία']);
  await feel(page, 50);
  await expectText(page, '#walk-steps', /^(4[7-9]|5[0-3]) βήματα$/);
});

test('iPhone χωρίς άδεια κίνησης: η βόλτα γράφεται, τα βήματα είναι εκτίμηση', async () => {
  const page = await open({ device: 'iPhone 15', motionPermission: 'denied' });
  await start(page);
  await expectText(page, '#toast', /βήματα/);
  await feel(page, 50);
  await go(page, { seconds: 200 });
  await expectText(page, '#walk-steps', /^περίπου 3[678]0 βήματα$/);
});

test('αν πατήσω τέλος πριν απαντήσω στην άδεια, το GPS δεν μένει ανοιχτό', async () => {
  const page = await open({ device: 'iPhone 15', motionPermission: 'granted' });
  await pressStart(page);
  await stop(page);
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => window.gps.watching()), 0);
});

test('το ανθρωπάκι περπατά όσο κάνω βήματα, στέκεται όταν σταματώ', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 20 });
  await feel(page, 30);
  const me = page.locator('.me');
  const legAngle = () => page.locator('.me .leg.front').evaluate((leg) => getComputedStyle(leg).transform);
  assert.match(await me.getAttribute('class'), /walking/);
  const pose = await legAngle();
  await page.waitForTimeout(180);
  assert.notEqual(await legAngle(), pose, 'τα πόδια δεν κουνιούνται');
  await page.waitForFunction(() => !document.querySelector('.me').classList.contains('walking'), null, { timeout: 4000 });
});

test('το ανθρωπάκι κοιτά προς τα εκεί που πάω', async () => {
  const page = await open();
  await start(page);
  const east = (from, to) =>
    page.evaluate(
      ({ lat, lon, from, to }) => {
        const n = 40;
        window.gps.walk(Array.from({ length: n }, (_, i) => [lat, lon + (from + ((to - from) * i) / n) / 56700, 8]), 1);
      },
      { ...START, from, to },
    );
  const west = () => page.locator('.me').evaluate((e) => e.classList.contains('west'));
  await east(0, 56);
  assert.equal(await west(), false);
  await east(56, 0);
  assert.equal(await west(), true);
  await go(page, { seconds: 40 }); // προς βορρά: κρατά την τελευταία κατεύθυνση
  assert.equal(await west(), true);
});

test('με μειωμένη κίνηση στο κινητό το ανθρωπάκι στέκεται', async () => {
  const page = await open();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page);
  await go(page, { seconds: 20 });
  await feel(page, 30);
  assert.equal(await page.locator('.me .leg.front').evaluate((leg) => getComputedStyle(leg).animationName), 'none');
});

test('GPX: ανοίγει τον χάρτη, δεν μπαίνει δύο φορές, το χαλασμένο εξηγείται', async () => {
  const page = await open();
  await openWalks(page);
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /1,3 χλμ/);
  await settle(page);
  assert.ok((await fog(page)).clearShare > 0.005);

  await openWalks(page);
  await expectText(page, '#walks', /Djurgården/);
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /υπάρχει ήδη/);
  assert.equal(await page.locator('#walk-list li').count(), 1);

  await importFile(page, 'photo.jpg', 'ÿØÿà δεν είναι gpx');
  await expectText(page, '#toast', /δεν είναι GPX/);

  await importFile(page, 'bus.gpx', gpx({ speed: 14, seconds: 600 }));
  await expectText(page, '#toast', /όχημα/);
  assert.equal(await page.locator('#walk-list li').count(), 1);
});

test('αντίγραφο, διαγραφή, αναίρεση και επαναφορά', async () => {
  const page = await open();
  await openWalks(page);
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /1,3 χλμ/);
  await openWalks(page);
  if (SHOTS) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/walks.png` });
  }

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Αποθήκευσε αντίγραφο' }).click(),
  ]);
  const backup = await readFile(await download.path(), 'utf8');

  await page.getByRole('button', { name: /^Διαγραφή/ }).click();
  await expectText(page, '#total', /^0 μ\.$/);
  await page.getByRole('button', { name: 'Αναίρεση' }).click();
  await expectText(page, '#total', /1,3 χλμ/);

  await page.getByRole('button', { name: /^Διαγραφή/ }).click();
  await expectText(page, '#total', /^0 μ\.$/);
  await importFile(page, 'backup.gpx', backup);
  await expectText(page, '#total', /1,3 χλμ/);
  await openWalks(page);
  await importFile(page, 'a.gpx', gpx()); // το αρχικό αρχείο αναγνωρίζεται και μετά την επαναφορά
  await expectText(page, '#toast', /υπάρχει ήδη/);
});

test('το αντίγραφο κρατά τα μετρημένα βήματα', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 60 });
  await feel(page, 100);
  await stop(page);
  const steps = await page.locator('#total-steps').textContent();
  assert.match(steps, /^(9[6-9]|10[0-4]) βήματα$/);
  await openWalks(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Αποθήκευσε αντίγραφο' }).click(),
  ]);
  const backup = await readFile(await download.path(), 'utf8');
  await page.getByRole('button', { name: /^Διαγραφή/ }).click();
  await expectText(page, '#total-steps', /^0 βήματα$/);
  await importFile(page, 'backup.gpx', backup);
  await expectText(page, '#total-steps', new RegExp(`^${steps}$`));
});

test('μεγάλα νούμερα χωράνε και στο πιο στενό iPhone', async () => {
  const page = await open({ device: 'iPhone SE' });
  await start(page);
  const overflow = () =>
    page.evaluate(() => {
      const fill = { 'walk-distance': '24,3 χλμ.', 'walk-steps': 'περίπου 34.560 βήματα', 'walk-time': '11:23:45', today: '24,3 χλμ.', 'today-steps': 'περίπου 34.560 βήματα', total: '1.234,5 χλμ.', 'total-steps': 'περίπου 1.734.560 βήματα' };
      for (const [id, text] of Object.entries(fill)) document.getElementById(id).textContent = text;
      const boxes = [...document.querySelectorAll('.figures > div')].filter((d) => d.offsetParent).map((d) => d.getBoundingClientRect());
      const inside = boxes.every((b) => b.left >= 0 && b.right <= innerWidth);
      const apart = boxes.every((b, i) => !i || b.left >= boxes[i - 1].right + 8);
      const uncut = [...document.querySelectorAll('.figures dd')].filter((d) => d.offsetParent).every((d) => d.scrollWidth <= d.clientWidth + 1);
      const size = (id) => parseFloat(getComputedStyle(document.getElementById(id)).fontSize);
      const quiet = size('walk-steps') < size('walk-time') && size('today-steps') < size('total');
      return { inside, apart, uncut, quiet };
    });
  assert.deepEqual(await overflow(), { inside: true, apart: true, uncut: true, quiet: true });
  await stop(page);
  assert.deepEqual(await overflow(), { inside: true, apart: true, uncut: true, quiet: true });
});

test('ανοίγει χωρίς ίντερνετ', async () => {
  const page = await open();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.waitForTimeout(3000);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Ξεκίνα βόλτα' }).waitFor();
  await page.waitForFunction(() => document.querySelector('canvas.fog')?.width > 0);
  assert.deepEqual(page.errors, []);
});

test('πρώτο άνοιγμα στο iPhone: πρώτα εγκατάσταση, και όλα χωράνε στην οθόνη', async () => {
  const page = await open({ device: 'iPhone SE', skipWelcome: false });
  await expectText(page, '#welcome', /οθόνη Αφετηρίας/);
  if (SHOTS) {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOTS}/welcome-iphone-se.png` });
  }
  assert.equal(await page.locator('#welcome').evaluate((d) => d.scrollTop), 0, 'ο τίτλος είναι κομμένος');
  await page.getByRole('button', { name: 'Άνοιξε τον χάρτη' }).click();
  const layout = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > innerWidth,
    small: [...document.querySelectorAll('button')]
      .filter((b) => b.offsetParent && !b.closest('.maplibregl-ctrl'))
      .filter((b) => b.offsetHeight < 44 || b.offsetWidth < 44)
      .map((b) => b.textContent || b.ariaLabel),
  }));
  assert.deepEqual(layout, { overflow: false, small: [] });
});

/* ---------- Αξιοθέατα ---------- */

const openStamps = (page) => page.getByRole('button', { name: 'Οι σφραγίδες μου' }).click();
const stampCount = async (page) => parseInt(await page.locator('#stamp-count').textContent(), 10);

test('περνώντας δίπλα από αξιοθέατα παίρνω τη σφραγίδα τους, και μένει μετά από κλείσιμο', async () => {
  const page = await open();
  await openStamps(page);
  await expectText(page, '#stamp-count', /^0 από \d\d$/);
  await page.keyboard.press('Escape');

  await start(page);
  await go(page, { seconds: 60 }); // ξεκινά μέσα στην πλατεία Stortorget
  await page.locator('#found').waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/found.png` });
  await openStamps(page);
  const count = await stampCount(page);
  assert.ok(count >= 2 && count <= 6, `${count} σφραγίδες`);
  await page.locator('#album').getByRole('button', { name: /^Πλατεία Stortorget/ }).click();
  await expectText(page, '#stamp', /Stortorget/);
  if (SHOTS) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/stamp.png` });
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await stop(page);

  await page.reload();
  await openStamps(page);
  assert.equal(await stampCount(page), count);
  assert.deepEqual(page.errors, []);
});

test('παλιές βόλτες δίνουν σφραγίδες, η διαγραφή τις παίρνει πίσω, η αναίρεση τις επιστρέφει', async () => {
  const page = await open();
  await openWalks(page);
  await importFile(page, 'a.gpx', gpx({ seconds: 200 }));
  await expectText(page, '#toast', /Προστέθηκε/);
  await openStamps(page);
  const count = await stampCount(page);
  assert.ok(count >= 2, `${count} σφραγίδες`);
  await page.locator('#album').getByRole('button', { name: /^Πλατεία Stortorget/ }).click();
  await expectText(page, '#stamp', /20 Δεκεμβρίου/); // η μέρα της βόλτας, όχι η σημερινή
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await openWalks(page);
  await page.getByRole('button', { name: /^Διαγραφή/ }).click();
  await expectText(page, '#stamp-count', /^0 από/);
  await page.getByRole('button', { name: 'Αναίρεση' }).click();
  await expectText(page, '#stamp-count', new RegExp(`^${count} από`));
});

test('με όχημα δεν κερδίζω σφραγίδες', async () => {
  const page = await open();
  await start(page);
  await go(page, { speed: 11.1, seconds: 60 });
  await openStamps(page);
  assert.equal(await stampCount(page), 0);
});

test('ένα κρυμμένο αξιοθέατο λέει είδος και απόσταση, όχι το όνομά του', async () => {
  const page = await open();
  await openStamps(page);
  const text = await page.locator('#stamps').textContent();
  assert.doesNotMatch(text, /Vasa|Skansen|Stortorget/);
  await page.keyboard.press('Escape');
  await start(page);
  await go(page, { seconds: 10 });
  await settle(page);
  // Το παλάτι φαίνεται στην οθόνη, αλλά το περπάτημα δεν έχει φτάσει ως εκεί.
  await page.locator('.sight[data-id="slottet"]').click();
  await expectText(page, '#toast', /παλάτι, \d+0 μ\. από σένα/i);
});

test('όσο είναι στην τσέπη οι σφραγίδες μαζεύονται με δόνηση και φαίνονται μετά', async () => {
  const page = await open();
  await start(page);
  await page.getByRole('button', { name: 'Στην τσέπη' }).click();
  await go(page, { seconds: 60 });
  await expectText(page, '#pocket-stamps', /σφραγίδ/);
  assert.ok((await page.evaluate(() => window.buzzes)) > 0);
  await page.keyboard.press('Escape');
  await expectText(page, '#found', /σφραγίδες/);
});

/* ---------- Ώρα και εποχή ---------- */

/** Μέση φωτεινότητα 0..255 γύρω από ένα στοιχείο, όπως τη βλέπει το μάτι. */
async function brightness(page, selector, size = 60) {
  const box = await page.locator(selector).first().boundingBox();
  const clip = { x: box.x + box.width / 2 - size / 2, y: box.y + box.height / 2 - size / 2, width: size, height: size };
  const shot = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data: px } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    return sum / (px.length / 4);
  }, shot);
}

for (const [name, now, night] of [
  ['το μεσημέρι ο χάρτης είναι φωτεινός', '2026-07-10T12:00:00+02:00', false],
  ['το βράδυ χάρτης, ομίχλη και κουμπιά σκοτεινιάζουν', '2026-12-23T18:00:00+01:00', true],
]) {
  test(name, async () => {
    const page = await open({ now });
    await start(page);
    await go(page, { seconds: 200 });
    await settle(page);
    await page.waitForTimeout(3000); // φορτώνουν τα κομμάτια του χάρτη
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${night ? 'night' : 'day'}.png` });
    await page.evaluate(() => document.querySelectorAll('.me, .sight, #found, #toast').forEach((e) => (e.style.visibility = 'hidden')));
    const seen = { map: await brightness(page, '.me', 40), fog: await brightness(page, 'canvas.fog', 60), panel: await brightness(page, '#recording', 20) };
    for (const [part, value] of Object.entries(seen)) assert.ok(night ? value < 125 : value > 125, `${part}: ${JSON.stringify(seen)}`);
  });
}

test('σκοτεινιάζει μόνος του όσο το app μένει ανοιχτό', async () => {
  const page = await open({ now: '2026-12-23T14:00:00+01:00' });
  const night = () => page.evaluate(() => 'night' in document.documentElement.dataset);
  assert.equal(await night(), false);
  await page.evaluate(() => {
    window.gps.advance(3 * 3600);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await night(), true);
});

const flakes = (page) =>
  page.evaluate(() => {
    const canvas = document.getElementById('snow');
    if (!canvas.width) return 0;
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let on = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]) on++;
    return on;
  });

test('τον χειμώνα χιονίζει, το καλοκαίρι όχι', async () => {
  let page = await open({ now: '2026-12-23T12:00:00+01:00' });
  await page.waitForTimeout(4000);
  assert.ok((await flakes(page)) > 50);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/snow.png` });
  await page.locator('#map').click({ position: { x: 100, y: 200 } }); // το χιόνι δεν κλέβει τα αγγίγματα
  await context.close();
  page = await open({ now: '2026-07-10T12:00:00+02:00' });
  await page.waitForTimeout(2000);
  assert.equal(await flakes(page), 0);
});

test('με μειωμένη κίνηση στο κινητό δεν χιονίζει', async () => {
  const page = await open({ now: '2026-12-23T12:00:00+01:00', reducedMotion: 'reduce' });
  await page.waitForTimeout(2000);
  assert.equal(await flakes(page), 0);
});
