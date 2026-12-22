import test, { before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices, serve } from './helpers.js';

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

/** Ψεύτικο GPS και ρολόι: κάθε στίγμα μεταφέρει και την ώρα της συσκευής. */
function fakeDevice({ denied, noWakeLock }) {
  const watchers = new Map();
  let nextId = 1;
  let offset = 0;
  const realNow = Date.now.bind(Date);
  Date.now = () => realNow() + offset;
  const deny = (fail) => setTimeout(() => fail({ code: 1, PERMISSION_DENIED: 1, message: 'denied' }));
  let last;
  Object.defineProperty(navigator, 'geolocation', {
    value: {
      watchPosition(ok, fail) {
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

async function open({ device = 'Pixel 7', skipWelcome = true, ...options } = {}) {
  context = await browser.newContext({ ...devices[device], locale: 'el-GR', acceptDownloads: true });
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

const start = (page) => page.getByRole('button', { name: 'Ξεκίνα βόλτα' }).click();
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
    const me = document.querySelector('.me')?.getBoundingClientRect();
    // Εκτός canvas το δείγμα είναι πάντα 0, οπότε η κουκκίδα πρέπει να είναι σίγουρα ορατή.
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
  await start(page);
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
