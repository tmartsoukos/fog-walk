import test, { before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, contrast, devices, serve } from './helpers.js';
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
function fakeDevice({ denied, noWakeLock, motionPermission, now, located, luck }) {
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
  if (luck !== undefined) Math.random = () => luck;
  window.tones = 0;
  const { createOscillator } = AudioContext.prototype;
  AudioContext.prototype.createOscillator = function () {
    window.tones++;
    return createOscillator.call(this);
  };
  navigator.vibrate = () => void window.buzzes++;
  Date.now = () => realNow() + offset;
  const deny = (fail) => setTimeout(() => fail({ code: 1, PERMISSION_DENIED: 1, message: 'denied' }));
  let last = { timestamp: Date.now(), coords: { latitude: 59.32446, longitude: 18.0707, accuracy: 8 } }; // 60 μ. νότια της START, έξω από κάθε πλατεία
  window.lookups = 0;
  const { query } = Permissions.prototype;
  Permissions.prototype.query = function (what) {
    return what.name === 'geolocation' ? Promise.resolve({ state: located ? 'granted' : 'prompt' }) : query.call(this, what);
  };
  Object.defineProperty(navigator, 'geolocation', {
    value: {
      watchPosition(ok, fail) {
        asked.push('τοποθεσία');
        if (denied) deny(fail);
        watchers.set(nextId, ok);
        return nextId++;
      },
      clearWatch: (id) => watchers.delete(id),
      getCurrentPosition: (ok, fail) => {
        window.lookups++;
        if (denied) deny(fail);
        else setTimeout(() => ok(last));
      },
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

async function open({ device = 'Pixel 7', skipWelcome = true, reducedMotion, clock, ...options } = {}) {
  context = await browser.newContext({ ...devices[device], reducedMotion, locale: 'el-GR', acceptDownloads: true, permissions: ['accelerometer', 'gyroscope'] });
  if (clock) await context.clock.install(); // για να περνούν λεπτά χωρίς να περιμένει το test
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
/** Το πάνελ της βόλτας μαζεύεται σε γραμμή. Τα κουμπιά του θέλουν πρώτα ένα άγγιγμα. */
async function expand(page) {
  await page.locator('#recording').dispatchEvent('pointerdown'); // όποιος το αγγίζει, δεν το βλέπει να κλείνει μόνο του
  const bar = page.getByRole('button', { name: /Επιλογές βόλτας/ });
  if ((await bar.getAttribute('aria-expanded')) === 'false') await bar.click();
}
async function toPocket(page) {
  await expand(page);
  await page.getByRole('button', { name: 'Στην τσέπη' }).click();
}
/** Τέλος βόλτας. Αν γράφτηκε διαδρομή, μένει ανοιχτή η σύνοψή της. */
async function finish(page) {
  await expand(page);
  await page.getByRole('button', { name: 'Τέλος βόλτας' }).click();
}
const closeWalk = (page) => page.getByRole('button', { name: 'Εντάξει' }).click();
async function stop(page) {
  await finish(page);
  if (await page.locator('#summary').isVisible()) await closeWalk(page);
}
/** «Βόλτες», «Σφραγίδες» και «Ρυθμίσεις» είναι στο κάτω πάνελ. Μέσα στη βόλτα, στο ανοιχτό πάνελ. */
async function openFrom(page, name) {
  if (await page.locator('#recording').isVisible()) await expand(page);
  await page.locator('#shelf').getByRole('button', { name }).click();
}
const openWalks = (page) => openFrom(page, /^Βόλτες/);
const openStamps = (page) => openFrom(page, /^Σφραγίδες/);
const openSettings = (page) => openFrom(page, 'Ρυθμίσεις');
const openWalk = (page, name = '') => page.locator('#walk-list .open').filter({ hasText: name }).first().click();
async function deleteWalk(page) {
  await openWalks(page);
  await openWalk(page);
  await page.getByRole('button', { name: 'Διαγραφή βόλτας' }).click();
}
/** Κράτα την ίδια βόλτα, σταματημένη ή όχι. */
async function pause(page) {
  await expand(page);
  await page.getByRole('button', { name: 'Παύση' }).click();
}
const resume = (page) => page.getByRole('button', { name: 'Συνέχισε' }).click();
const zoomOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('view')).zoom);
/** Πού αρχίζει το πάνελ, σε px από πάνω. */
const panelTop = (page) => page.locator('#panel section:not([hidden])').evaluate((e) => e.getBoundingClientRect().top);

/** Πραγματικά αγγίγματα, όπως στο κινητό. Κάθε δάχτυλο είναι μια σειρά από σημεία [x, y]. */
async function touch(page, fingers, { during } = {}) {
  const cdp = await context.newCDPSession(page);
  const at = (i) => fingers.map((path, id) => ({ x: path[Math.min(i, path.length - 1)][0], y: path[Math.min(i, path.length - 1)][1], id }));
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', at(0));
  for (let i = 1; i < Math.max(...fingers.map((f) => f.length)); i++) {
    await send('touchMove', at(i));
    await during?.(i);
    await page.waitForTimeout(16);
  }
  await send('touchEnd', []);
  await cdp.detach();
}
/** Ευθεία κίνηση ενός δαχτύλου. */
const slide = ([x0, y0], [x1, y1], steps = 20) => Array.from({ length: steps + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps]);
/** Δύο δάχτυλα που πλησιάζουν ώσπου να μείνει το ένα τέταρτο της απόστασης. */
function pinch([ax, ay], [bx, by], keep = 0.25) {
  const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
  return [[ax, ay], [bx, by]].map(([x, y]) => slide([x, y], [mx + (x - mx) * keep, my + (y - my) * keep]));
}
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

test('με δύο δάχτυλα ο χάρτης ξεζουμάρει και όταν το ένα πατά χαμηλά, δίπλα στα κουμπιά', async () => {
  const page = await open();
  await settle(page);
  const low = (await panelTop(page)) - 50; // εκεί που πέφτει ο αντίχειρας
  await touch(page, pinch([120, low], [300, 200]));
  await settle(page);
  assert.ok((await zoomOf(page)) < 13, `έμεινε στο ${await zoomOf(page)}`);
  await touch(page, [slide([120, low], [320, low - 100])]); // και με ένα δάχτυλο ο χάρτης κινείται από εκεί
  await settle(page);
  assert.ok((await page.evaluate(() => JSON.parse(localStorage.getItem('view')).lon)) < 18.06);
});

test('δύο δάχτυλα πάνω στο πάνελ δεν μεγεθύνουν τη σελίδα', async () => {
  const page = await open();
  const y = (await panelTop(page)) + 30;
  await touch(page, pinch([170, y], [220, y + 20], 4));
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => visualViewport.scale), 1);
});

test('τα κουμπιά του zoom δουλεύουν με τον αντίχειρα, και στη βόλτα δεν χάνω τη θέση μου', async () => {
  const page = await open();
  await settle(page);
  const [closer, away] = ['Πιο κοντά', 'Πιο μακριά'].map((name) => page.getByRole('button', { name }));
  for (let i = 0; i < 3; i++) await away.click(); // γρήγορα, χωρίς να περιμένω την κίνηση
  await settle(page);
  assert.ok(Math.abs((await zoomOf(page)) - 11) < 0.01, `zoom ${await zoomOf(page)}`);
  await closer.click();
  await settle(page);
  assert.ok(Math.abs((await zoomOf(page)) - 12) < 0.01, `zoom ${await zoomOf(page)}`);

  await start(page);
  await go(page, { seconds: 10 });
  await settle(page);
  assert.ok(Math.abs((await zoomOf(page)) - 16) < 0.01);
  await away.click();
  await away.click();
  await settle(page);
  assert.ok(Math.abs((await zoomOf(page)) - 14) < 0.01);
  await go(page, { from: 14, seconds: 600 });
  await settle(page);
  assert.ok((await fog(page)).meVisible, 'ο χάρτης σταμάτησε να με ακολουθεί');
  assert.ok(Math.abs((await zoomOf(page)) - 14) < 0.01);
  assert.deepEqual(page.errors, []);
});

test('ένα στίγμα GPS μέσα στο ξεζουμάρισμα δεν το σκαλώνει, και ο χάρτης συνεχίζει να με ακολουθεί', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 10 });
  await settle(page);
  await touch(page, pinch([120, 440], [300, 160]), { during: (i) => (i === 18 ? go(page, { from: 100, seconds: 1 }) : null) });
  await settle(page);
  const zoom = await zoomOf(page);
  assert.ok(zoom < 14.15, `σταμάτησε στο ${zoom}`); // το ένα τέταρτο της απόστασης είναι δύο βαθμοί zoom
  await go(page, { from: 100, seconds: 600 });
  await settle(page);
  assert.ok((await fog(page)).meVisible, 'ο χάρτης σταμάτησε να με ακολουθεί');
  assert.ok(Math.abs((await zoomOf(page)) - zoom) < 0.01, `από ${zoom} πήγε ${await zoomOf(page)}`);
});

const middle = (page, selector) => page.locator(selector).evaluate((e) => {
  const { x, y, width, height } = e.getBoundingClientRect();
  return [x + width / 2, y + height / 2];
});

test('το zoom με δύο δάχτυλα δουλεύει και όταν το ένα πατά σε κάρτα ή κουμπί πάνω από τον χάρτη', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 10 });
  await page.locator('#found').waitFor();
  await settle(page);
  for (const selector of ['#found', '#locate']) {
    const before = await zoomOf(page);
    await touch(page, pinch(await middle(page, selector), [200, 160]));
    await settle(page);
    const zoom = await zoomOf(page);
    assert.ok(Math.abs(before - 2 - zoom) < 0.15, `${selector}: από ${before} πήγε ${zoom}`);
    assert.ok((await fog(page)).meVisible, `${selector}: έφυγα από την οθόνη`);
  }
  assert.equal(await page.locator('dialog[open]').count(), 0, 'το zoom μέτρησε για πάτημα');
  await go(page, { from: 14, seconds: 600 });
  await settle(page);
  assert.ok((await fog(page)).meVisible, 'ο χάρτης σταμάτησε να με ακολουθεί');
  assert.deepEqual(page.errors, []);
});

test('όποιο δάχτυλο κι αν σηκωθεί πρώτο, ο χάρτης συνεχίζει να με ακολουθεί', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 10 });
  await page.locator('#found').waitFor();
  await settle(page);
  await touch(page, [[[200, 160]], [await middle(page, '#found')]]); // σηκώνονται με αυτή τη σειρά
  await go(page, { from: 14, seconds: 600 });
  await settle(page);
  assert.ok((await fog(page)).meVisible, 'ο χάρτης σταμάτησε να με ακολουθεί');
});

test('τα κουμπιά του zoom μένουν διαθέσιμα όσο φαίνεται μια νέα σφραγίδα', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 10 });
  await page.locator('#found').waitFor();
  await settle(page);
  await page.getByRole('button', { name: 'Πιο μακριά' }).click({ timeout: 2000 });
  await settle(page);
  assert.ok(Math.abs((await zoomOf(page)) - 15) < 0.01);
  assert.ok(await page.locator('#found').isVisible());
});

for (const width of [320, 360, 393]) {
  test(`σε οθόνη ${width}px η κάρτα της σφραγίδας δεν σκεπάζει τα κουμπιά του zoom, όσο μεγάλο όνομα κι αν έχει`, async () => {
    const page = await open({ device: 'iPhone SE' });
    await page.setViewportSize({ width, height: 640 });
    await start(page);
    await go(page, { seconds: 10 });
    await page.locator('#found').waitFor();
    await page.evaluate(() => (document.getElementById('found-names').textContent = 'Μουσείο Σύγχρονης Τέχνης και Μουσείο Αρχιτεκτονικής'));
    const [zoom, card] = await Promise.all(['.zoom', '#found'].map((s) => page.locator(s).evaluate((e) => e.getBoundingClientRect().toJSON())));
    assert.ok(zoom.bottom <= card.top, `κουμπιά ως ${zoom.bottom}, κάρτα από ${card.top}`);
  });
}

test('το «Πού είμαι» με φέρνει στη μέση χωρίς να χαλάει το zoom μου', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 10 });
  await settle(page);
  await page.getByRole('button', { name: 'Πιο μακριά' }).click();
  await page.getByRole('button', { name: 'Πιο μακριά' }).click();
  await settle(page);
  await touch(page, [slide([200, 200], [380, 600])]);
  await settle(page);
  const locate = page.locator('#locate');
  assert.equal(await locate.getAttribute('aria-pressed'), 'false');
  await locate.click();
  await settle(page);
  assert.ok((await fog(page)).meVisible);
  assert.ok(Math.abs((await zoomOf(page)) - 14) < 0.01, `zoom ${await zoomOf(page)}`);
  await locate.click(); // δεύτερη φορά: κοντά
  await settle(page);
  assert.ok(Math.abs((await zoomOf(page)) - 16) < 0.01, `zoom ${await zoomOf(page)}`);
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
  await expectText(page, '#toast', /άδεια τοποθεσίας/);
  await page.getByRole('button', { name: 'Πώς;' }).click();
  await expectText(page, '#toast', /επίτρεψε την τοποθεσία/);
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
  await expectText(page, '#status', /Συνεχίζεις την ίδια βόλτα;.*έκλεισε το app/);
  await expectText(page, '#walk-distance', /2[67]0 μ\./);
  assert.equal(await page.evaluate(() => window.gps.watching()), 0, 'γράφει χωρίς να ρωτήσει');

  await resume(page);
  await page.waitForFunction(() => window.gps.watching() === 1);
  await go(page, { from: 700, seconds: 100 });
  await finish(page);
  await expectText(page, '#summary-distance', /^(39|40|41)0 μ\.$/); // τα 420 μ. ανάμεσα δεν μετράνε
  await closeWalk(page);
  await openWalks(page);
  assert.equal(await page.locator('#walk-list .open').count(), 1);
  assert.deepEqual(page.errors, []);
});

test('μετά από κλείσιμο του app μπορώ και να τελειώσω τη βόλτα', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 200 });
  await page.evaluate(async () => (await (await import('/fog-walk/js/store.js')).Store.open()).load());
  await page.reload();
  await expectText(page, '#status', /Συνεχίζεις την ίδια βόλτα;/);
  await finish(page);
  await expectText(page, '#summary-details', /3 λεπτά$/); // ως το τελευταίο στίγμα, όχι ως τώρα
  await closeWalk(page);
  await page.reload();
  await page.getByRole('button', { name: 'Ξεκίνα βόλτα' }).waitFor();
});

test('μια βόλτα που κόπηκε χθες κλείνει μόνη της', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 200 });
  await page.evaluate(async () => (await (await import('/fog-walk/js/store.js')).Store.open()).load());
  await context.addInitScript(() => window.gps.advance(20 * 3600));
  await page.reload();
  await expectText(page, '#toast', /έκλεισε στις/);
  await page.getByRole('button', { name: 'Γιατί;' }).click();
  await expectText(page, '#toast', /Έκλεισε το app/);
  await page.getByRole('button', { name: 'Ξεκίνα βόλτα' }).waitFor();
  await expectText(page, '#total', /2[67]0 μ\./);
});

test('παύση: δεν γράφει, δεν μετρά χρόνο, και μετά συνεχίζει η ίδια βόλτα', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 120 });
  await pause(page);
  await expectText(page, '#status', /Σε παύση από τις/);
  assert.equal(await page.evaluate(() => window.gps.watching()), 0);
  assert.equal(await page.evaluate(() => navigator.wakeLock.held), 0, 'η οθόνη μένει ανοιχτή χωρίς λόγο');
  assert.equal(await page.getByRole('button', { name: 'Στην τσέπη' }).isVisible(), false);
  const time = await page.locator('#walk-time').textContent();
  await page.evaluate(() => window.gps.advance(3600));
  await feel(page, 30);
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('#walk-time').textContent(), time);
  await expectText(page, '#walk-steps', /^~/); // τα βήματα της παύσης δεν μέτρησαν
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/paused.png` });

  await resume(page);
  await page.waitForFunction(() => window.gps.watching() === 1 && navigator.wakeLock.held === 1);
  await go(page, { from: 1000, seconds: 120 });
  await finish(page);
  await expectText(page, '#summary-distance', /^3[1-4]0 μ\.$/);
  await expectText(page, '#summary-details', / 4 λεπτά$/);
  await closeWalk(page);
  await openWalks(page);
  assert.equal(await page.locator('#walk-list .open').count(), 1);
  assert.deepEqual(page.errors, []);
});

test('η παύση αντέχει και το κλείσιμο του app', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 120 });
  await pause(page);
  await page.evaluate(async () => (await (await import('/fog-walk/js/store.js')).Store.open()).load());
  await page.reload();
  await expectText(page, '#status', /Συνεχίζεις την ίδια βόλτα;.*παύση/);
  await expectText(page, '#walk-distance', /1[56]0 μ\./);
  await resume(page);
  await page.waitForFunction(() => window.gps.watching() === 1);
  await expectText(page, '#status', /Ψάχνω σήμα/);
});

/* ---------- Συμπλήρωση κενού ---------- */

/** Μια βόλτα με 600 μ. κενό στη μέση, επειδή κλείδωσε το κινητό. Μένει ανοιχτή η σύνοψή της. */
async function walkWithGap(page) {
  await start(page);
  await go(page, { seconds: 100 });
  await page.evaluate(() => {
    window.gps.advance(500);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await go(page, { from: 740, seconds: 100 });
  await finish(page);
  await settle(page);
}
/** Πού φαίνεται στην οθόνη ένα σημείο τόσα μέτρα βόρεια από την αρχή, x μέτρα ανατολικά. */
const onScreen = (page, meters, east = 0) =>
  page.evaluate(async ([lat, lon]) => {
    const { mercator } = await import('/fog-walk/js/geo.js');
    const view = JSON.parse(localStorage.getItem('view'));
    const world = 512 * 2 ** view.zoom;
    const [x, y] = mercator(lon, lat);
    const [cx, cy] = mercator(view.lon, view.lat);
    return [(x - cx) * world + innerWidth / 2, (y - cy) * world + innerHeight / 2];
  }, [START.lat + meters / M_PER_DEG_LAT, START.lon + east / (M_PER_DEG_LAT * Math.cos((START.lat * Math.PI) / 180))]);

test('ένα κενό συμπληρώνεται με το δάχτυλο και μετρά στη βόλτα', async () => {
  const page = await open();
  await walkWithGap(page);
  await expectText(page, '#summary-distance', /^2[67]0 μ\.$/);
  await expectText(page, '#summary-gap', /Κενό 6[01]0 μ\./);
  const before = await stampCount(page);
  await page.getByRole('button', { name: 'Σχεδίασέ το' }).click();
  await settle(page);
  const save = page.getByRole('button', { name: 'Αποθήκευσε' });
  assert.equal(await save.isDisabled(), true);

  // Μια γραμμή που κάνει γωνία, και μετά μία που σβήνω.
  const corner = await onScreen(page, 440, 100);
  await touch(page, [[...slide(await onScreen(page, 160), corner), ...slide(corner, await onScreen(page, 720))]]);
  assert.equal(await save.isDisabled(), false);
  await expectText(page, '#drawing-length', /6[2-5]0 μ\./);
  await touch(page, [slide(await onScreen(page, 720), await onScreen(page, 500, 150))]);
  await expectText(page, '#drawing-length', /([89]\d0 μ\.|1,\d χλμ\.)/);
  await page.getByRole('button', { name: 'Σβήσε την τελευταία' }).click();
  await expectText(page, '#drawing-length', /6[2-5]0 μ\./);
  if (SHOTS) {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOTS}/drawing.png` });
  }
  await save.click();

  await expectText(page, '#summary-distance', /^9[0-4]0 μ\.$/);
  await expectText(page, '#summary-details', /^περίπου/);
  await expectText(page, '#summary-drawn', /Σχεδιασμένα 6[2-5]0 μ\./);
  assert.equal(await page.locator('#summary-gap').isVisible(), false);
  assert.ok((await stampCount(page)) >= before);
  if (SHOTS) {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOTS}/drawn.png` });
  }

  await page.getByRole('button', { name: 'Αναίρεση' }).click();
  await expectText(page, '#summary-distance', /^2[67]0 μ\.$/);
  await expectText(page, '#summary-gap', /Κενό/);
  assert.deepEqual(page.errors, []);
});

test('το σχεδιασμένο κομμάτι μένει διακεκομμένο, και στο αντίγραφο, και σβήνει όποτε θέλω', async () => {
  const page = await open();
  await walkWithGap(page);
  await page.getByRole('button', { name: 'Σχεδίασέ το' }).click();
  await settle(page);
  await touch(page, [slide(await onScreen(page, 160), await onScreen(page, 720))]);
  await page.getByRole('button', { name: 'Αποθήκευσε' }).click();
  await expectText(page, '#summary-distance', /^8[5-9]0 μ\.$/);
  await closeWalk(page);
  await openWalks(page);
  assert.equal(await page.locator('#walk-list .sketch .drawn').count(), 1);
  const text = await saveBackup(page);
  await page.keyboard.press('Escape');
  await deleteWalk(page);
  await openWalks(page);
  await importFile(page, 'backup.gpx', text);
  await expectText(page, '#toast', /Προστέθηκε/);

  await openWalks(page);
  await openWalk(page);
  await expectText(page, '#summary-distance', /^8[5-9]0 μ\.$/);
  await expectText(page, '#summary-drawn', /Σχεδιασμένα 6[01]0 μ\./);
  await page.getByRole('button', { name: 'Αφαίρεσέ τα' }).click();
  await expectText(page, '#summary-distance', /^2[67]0 μ\.$/);
  await expectText(page, '#summary-gap', /Κενό 6[01]0 μ\./);
  assert.deepEqual(page.errors, []);
});

test('διπλό πάτημα σε «Αποθήκευσε», «Αναίρεση» ή «Αφαίρεσέ τα» δεν χαλάει τα μέτρα', async () => {
  const page = await open();
  await walkWithGap(page);
  const twice = (selector) => page.locator(selector).evaluate((e) => {
    const again = e.onclick; // το δεύτερο πάτημα προλαβαίνει την αλλαγή της οθόνης
    e.click();
    again.call(e);
  });
  const draw = async () => {
    await page.getByRole('button', { name: 'Σχεδίασέ το' }).click();
    await settle(page);
    await touch(page, [slide(await onScreen(page, 160), await onScreen(page, 720))]);
    await twice('#drawing-save');
    await expectText(page, '#summary-drawn', /Σχεδιασμένα 6[01]0 μ\./);
    await expectText(page, '#summary-distance', /^8[5-9]0 μ\.$/);
  };
  await draw();
  await twice('#toast button');
  await expectText(page, '#summary-gap', /Κενό/);
  await expectText(page, '#summary-distance', /^2[67]0 μ\.$/);
  await draw();
  await twice('#summary-drawn button');
  await expectText(page, '#summary-distance', /^2[67]0 μ\.$/);
  await closeWalk(page);
  await page.reload();
  await expectText(page, '#total', /^2[67]0 μ\.$/);
  assert.deepEqual(page.errors, []);
});

test('αν το κινητό έμεινε κλειδωμένο ως το τέλος, σχεδιάζω το τέλος', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 100 });
  await page.evaluate(() => {
    window.gps.advance(500);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await finish(page);
  await settle(page);
  await expectText(page, '#summary-gap', /Λείπει το τέλος;/);
  await page.getByRole('button', { name: 'Σχεδίασέ το' }).click();
  await settle(page);
  await touch(page, [slide(await onScreen(page, 140), await onScreen(page, 300))]);
  await page.getByRole('button', { name: 'Αποθήκευσε' }).click();
  await expectText(page, '#summary-distance', /^(29|30)0 μ\.$/);
  assert.equal(await page.locator('#summary-gap').isVisible(), false);
});

test('όσο σχεδιάζω, δύο δάχτυλα κινούν τον χάρτη χωρίς να γράφουν, και το «Άκυρο» δεν αφήνει τίποτα', async () => {
  const page = await open();
  await walkWithGap(page);
  await page.getByRole('button', { name: 'Σχεδίασέ το' }).click();
  await settle(page);
  const zoom = await zoomOf(page);
  await touch(page, pinch([120, 420], [300, 160], 0.5));
  await settle(page);
  assert.ok((await zoomOf(page)) < zoom - 0.5, `${zoom} και μετά ${await zoomOf(page)}`);
  assert.equal(await page.getByRole('button', { name: 'Αποθήκευσε' }).isDisabled(), true);
  const { lat } = await page.evaluate(() => JSON.parse(localStorage.getItem('view')));
  await touch(page, [slide([200, 200], [200, 400])]);
  await settle(page);
  assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('view')))).lat, lat, 'το ένα δάχτυλο κούνησε τον χάρτη');
  await page.getByRole('button', { name: 'Άκυρο' }).click();
  await expectText(page, '#summary-distance', /^2[67]0 μ\.$/);
  await touch(page, [slide([200, 200], [200, 400])]);
  await settle(page);
  assert.notEqual((await page.evaluate(() => JSON.parse(localStorage.getItem('view')))).lat, lat, 'ο χάρτης έμεινε κλειδωμένος');
  assert.deepEqual(page.errors, []);
});

test('με όχημα ανάμεσα δεν ζητά να συμπληρώσω κενό', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 100 });
  await go(page, { from: 140, speed: 11, seconds: 120 });
  await go(page, { from: 1460, seconds: 120 });
  await finish(page);
  await settle(page);
  await expectText(page, '#summary-distance', /μ\./);
  assert.equal(await page.locator('#summary-gap').isVisible(), false);
});

test('κενό όσο το κινητό ήταν κλειδωμένο: ενημέρωση και συνέχεια', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 60 });
  await page.evaluate(() => {
    window.gps.advance(600);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expectText(page, '#toast', /^\s*Κενό \d\d:\d\d έως \d\d:\d\d/);
  await page.getByRole('button', { name: 'Γιατί;' }).click();
  await expectText(page, '#toast', /έκλεισε η οθόνη/);
  assert.equal(await page.evaluate(() => window.gps.watching()), 1);
  await go(page, { from: 700, seconds: 60 });
  await stop(page);
  await expectText(page, '#today', /1[5-7]0 μ\./); // τα 600 μ. του κενού δεν μετράνε
});

test('λειτουργία τσέπης: αγνοεί αγγίγματα, ανοίγει με κράτημα, συνεχίζει να γράφει', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 60 });
  await toPocket(page);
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
  await toPocket(page);
  await expectText(page, '#pocket-steps', /^(9[6-9]|10[0-4]) βήματα$/);
  await feel(page, 100);
  await expectText(page, '#pocket-steps', /^(19\d|20\d) βήματα$/);
  await page.keyboard.press('Escape');
  await finish(page);
  await expectText(page, '#summary', /(19\d|20\d) βήματα/);
  await closeWalk(page);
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
  await expectText(page, '#walk-steps', /^~3[678]0 βήματα$/);
  await stop(page);
  await expectText(page, '#today-steps', /^~3[678]0 βήματα$/);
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
  await expectText(page, '#walk-steps', /^~3[678]0 βήματα$/);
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

/** Πατά «Αποθήκευσε αντίγραφο» στις ρυθμίσεις και διαβάζει το αρχείο. */
async function saveBackup(page) {
  if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
  await openSettings(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Αποθήκευσε αντίγραφο' }).click(),
  ]);
  return readFile(await download.path(), 'utf8');
}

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
  const backup = await saveBackup(page);
  await page.keyboard.press('Escape');

  await deleteWalk(page);
  await expectText(page, '#total', /^0 μ\.$/);
  await page.getByRole('button', { name: 'Αναίρεση' }).click();
  await expectText(page, '#total', /1,3 χλμ/);

  await deleteWalk(page);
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
  const backup = await saveBackup(page);
  await page.keyboard.press('Escape');
  await deleteWalk(page);
  await expectText(page, '#total-steps', /^0 βήματα$/);
  await importFile(page, 'backup.gpx', backup);
  await expectText(page, '#total-steps', new RegExp(`^${steps}$`));
});

for (const width of [320, 360, 375, 393, 430]) {
  test(`μεγάλα νούμερα χωράνε σε μία γραμμή, σε οθόνη ${width}px`, async () => {
    const page = await open({ device: width < 375 ? 'iPhone SE' : 'iPhone 15' });
    await page.setViewportSize({ width, height: width < 375 ? 568 : 760 });
    const problems = () =>
      page.evaluate(() => {
        const fill = { 'walk-distance': '24,3 χλμ.', 'walk-steps': '~34.560 βήματα', 'walk-time': '11:23:45', today: '24,3 χλμ.', 'today-steps': '~34.560 βήματα', total: '1.234,5 χλμ.', 'total-steps': '~1.734.560 βήματα' };
        document.getElementById('figures').hidden = false;
        document.getElementById('invite').hidden = true;
        const seen = Object.entries(fill).map(([id, text]) => {
          const element = document.getElementById(id);
          element.textContent = text;
          return element;
        }).filter((e) => e.checkVisibility());
        const boxes = seen.map((e) => {
          const range = document.createRange();
          range.selectNodeContents(e);
          return { id: e.id, lines: range.getClientRects().length, box: range.getBoundingClientRect() };
        });
        const out = [];
        for (const { id, lines, box } of boxes) {
          if (lines !== 1) out.push(`${id}: ${lines} γραμμές`);
          if (box.left < 0 || box.right > innerWidth) out.push(`${id}: βγαίνει από την οθόνη`);
          for (const other of boxes) {
            if (other.id <= id) continue;
            const o = other.box;
            if (box.left < o.right + 8 && o.left < box.right + 8 && box.top < o.bottom - 4 && o.top < box.bottom - 4) out.push(`${id} πάνω στο ${other.id}`);
          }
        }
        return out;
      });
    assert.deepEqual(await problems(), []);
    await start(page);
    assert.deepEqual(await problems(), []);
  });
}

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

  await deleteWalk(page);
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
  await expectText(page, '#toast', /παλάτι, \d+0 μ\./i);
});

test('διαλέγω στόχο στον χάρτη και ο οδηγός δείχνει προς εκείνον', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 10 });
  await settle(page);
  const light = page.locator('.sight[data-id="slottet"]');
  await light.click();
  await expectText(page, '#toast', /Στόχος: παλάτι/);
  await expectText(page, '#guide-text', /^Στόχος: \d+0 μ\. /);
  assert.ok(await light.evaluate((e) => e.classList.contains('goal')));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/goal.png` });

  await page.getByRole('button', { name: 'Άκυρο' }).click();
  await expectText(page, '#guide-text', /^Κάτι κρύβεται/);
  await light.click();
  await expectText(page, '#guide-text', /^Στόχος/);
  await light.click(); // ξανά το ίδιο φως: τέλος ο στόχος
  await expectText(page, '#guide-text', /^Κάτι κρύβεται/);
  assert.equal(await page.locator('.sight.goal').count(), 0);
});

test('ο στόχος μένει μετά από κλείσιμο και φεύγει όταν τον βρω', async () => {
  const page = await open();
  await openStamps(page);
  await page.locator('#album button.unseen').first().click(); // και από το άλμπουμ
  await expectText(page, '#toast', /Στόχος: /);
  await page.evaluate(() => localStorage.setItem('goal', 'slottet'));
  await page.reload();
  await start(page);
  await go(page, { seconds: 10 });
  await expectText(page, '#guide-text', /^Στόχος/);
  await go(page, { from: 14, seconds: 200 });
  await expectText(page, '#found', /σφραγίδ/i);
  assert.equal(await page.evaluate(() => localStorage.getItem('goal')), null);
  assert.equal(await page.locator('.sight.goal').count(), 0);
});

test('όσο είναι στην τσέπη οι σφραγίδες μαζεύονται με δόνηση και φαίνονται μετά', async () => {
  const page = await open();
  await start(page);
  await toPocket(page);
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

/* ---------- Οδηγός ---------- */

test('στη βόλτα ο οδηγός λέει πόσο μακριά και προς τα πού κρύβεται κάτι, όχι τι είναι', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 60 });
  await expectText(page, '#guide', /^\s*Κάτι κρύβεται \d+ μ\. (βόρεια|νότια|ανατολικά|δυτικά|βορειοανατολικά|βορειοδυτικά|νοτιοανατολικά|νοτιοδυτικά)\s*$/);
  assert.ok(await page.locator('#guide').isVisible());
  // Βγαίνει από την ίδια αρχή με το πάτημα στον χάρτη: το κοντινότερο που δεν έχει βρεθεί.
  const [shown, expected] = await page.evaluate(async () => {
    const { nearest } = await import('/fog-walk/js/sights.js');
    const { SIGHTS } = await import('/fog-walk/js/sights-data.js');
    const hidden = SIGHTS.filter((s) => !document.querySelector(`.sight[data-id="${s.id}"]`).classList.contains('seen'));
    const { meters } = nearest(hidden, { lat: 59.325 + (1.4 * 59) / 111195, lon: 18.0707 });
    return [parseInt(document.getElementById('guide').textContent.match(/\d+/)[0], 10), meters];
  });
  assert.ok(Math.abs(shown - expected) <= 30, `λέει ${shown}, είναι ${expected}`);
});

test('με αδύναμο σήμα ή σε όχημα ο οδηγός δίνει τη θέση του στην προειδοποίηση', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 30 });
  await page.locator('#guide').waitFor();
  await go(page, { seconds: 30, acc: 90 });
  await page.locator('#guide').waitFor({ state: 'hidden' });
  assert.ok(await page.locator('#status').isVisible());
});

/* ---------- Πάνελ της βόλτας ---------- */

const panelHeight = (page) => page.locator('#recording').evaluate((e) => e.getBoundingClientRect().height);

test('στη βόλτα το πάνελ γίνεται λεπτή γραμμή και ανοίγει με άγγιγμα', async () => {
  const page = await open({ device: 'iPhone 15' });
  await start(page);
  await go(page, { seconds: 60 });
  await page.getByRole('button', { name: 'Τέλος βόλτας' }).waitFor(); // ανοιχτό στην αρχή
  await page.mouse.move(150, 200);
  await page.mouse.down();
  await page.mouse.move(220, 260, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const share = (await panelHeight(page)) / (await page.evaluate(() => innerHeight));
  assert.ok(share < 0.15, `πιάνει ${Math.round(share * 100)}% της οθόνης`);
  assert.ok(await page.locator('#walk-distance').isVisible());
  assert.ok(await page.locator('#walk-time').isVisible());
  assert.equal(await page.getByRole('button', { name: 'Τέλος βόλτας' }).count(), 0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/thin.png` });
  await page.locator('#guide').click();
  await page.getByRole('button', { name: 'Τέλος βόλτας' }).click();
  await page.locator('#summary').waitFor();
});

test('το πάνελ μαζεύεται και μόνο του, αλλά όχι όσο το χρησιμοποιώ', async () => {
  const page = await open({ clock: true });
  await start(page);
  const thin = () => page.locator('#walk-bar').getAttribute('aria-expanded').then((v) => v === 'false');
  assert.equal(await thin(), false);
  await page.clock.fastForward(15_000);
  assert.equal(await thin(), true);
  await page.locator('#walk-bar').click();
  await page.clock.fastForward(60_000);
  assert.equal(await thin(), false, 'έκλεισε ενώ το άνοιξα εγώ');
});

/* ---------- Τέλος βόλτας ---------- */

/** Πόσα pixel της διαδρομής φαίνονται πάνω από το πάνελ, και πόσα συνολικά. */
const routeInk = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('canvas.route');
    if (!canvas?.width) return { all: 0, visible: 0 };
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const limit = (document.querySelector('#panel section:not([hidden])').getBoundingClientRect().top / innerHeight) * canvas.height;
    let all = 0;
    let visible = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (!data[i]) continue;
      all++;
      if (Math.floor(i / 4 / canvas.width) < limit) visible++;
    }
    return { all, visible };
  });

test('στο τέλος ο χάρτης δείχνει όλη τη διαδρομή, με χιλιόμετρα, βήματα και νέες σφραγίδες', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 600 });
  await feel(page, 100);
  assert.equal((await routeInk(page)).all, 0);
  await finish(page);
  const summary = page.locator('#summary');
  await summary.waitFor();
  await settle(page);
  await expectText(page, '#summary', /8[34]0 μ\./);
  await expectText(page, '#summary-details', /^(9[6-9]|10[0-4]) βήματα, 10 λεπτά$/);
  await expectText(page, '#summary', /\d+ νέες σφραγίδες/);
  const stamps = page.locator('#summary-stamps button');
  assert.equal(await stamps.count(), await stampCount(page));
  const ink = await routeInk(page);
  assert.ok(ink.all > 300, `διαδρομή ${ink.all}`);
  assert.equal(ink.visible, ink.all, 'η διαδρομή κρύβεται πίσω από το πάνελ');
  if (SHOTS) {
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${SHOTS}/summary.png` });
  }
  await stamps.first().click();
  await page.locator('#stamp').waitFor();
  await page.keyboard.press('Escape');
  await closeWalk(page);
  await page.getByRole('button', { name: 'Ξεκίνα βόλτα' }).waitFor();
  assert.equal((await routeInk(page)).all, 0);
  assert.deepEqual(page.errors, []);
});

/** Πόσα px της οθόνης πιάνει σε ύψος η σχεδιασμένη διαδρομή. */
const routeHeight = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('canvas.route');
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const rows = [];
    for (let i = 3; i < data.length; i += 4) if (data[i]) rows.push(Math.floor(i / 4 / canvas.width));
    return ((rows.at(-1) - rows[0]) / canvas.height) * innerHeight;
  });

const lines = (page, selector) =>
  page.locator(selector).evaluateAll((all) =>
    all.filter((e) => e.checkVisibility()).map((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      const tops = new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.top / 8)));
      return `${e.textContent.trim()}: ${tops.size}`;
    }));

for (const [width, height] of [[320, 568], [360, 640], [393, 659]]) {
  test(`σε οθόνη ${width}x${height} η σύνοψη αφήνει χώρο στη διαδρομή και τίποτα δεν σπάει`, async () => {
    const page = await open({ device: 'iPhone SE' });
    await page.setViewportSize({ width, height });
    await openWalks(page);
    await importFile(page, 'a.gpx', gpx().replace('Djurgården', 'Από το Slussen ως το Djurgården'));
    await expectText(page, '#toast', /1,3 χλμ/);
    await openWalks(page);
    const one = async (selector) => assert.deepEqual((await lines(page, selector)).filter((l) => !l.endsWith(': 1')), [], selector);
    await one('#walk-list .detail');
    await openWalk(page);
    await settle(page);
    await one('#summary .pair button');
    await one('#summary-when');
    const tall = await routeHeight(page);
    assert.ok(tall >= 120, `η διαδρομή έχει ύψος ${Math.round(tall)}px`);
    const outside = await page.locator('.side button').evaluateAll((all) => all.filter((b) => b.checkVisibility() && b.getBoundingClientRect().top < 0).length);
    assert.equal(outside, 0, 'κουμπιά έξω από την οθόνη');
    await closeWalk(page);
    await start(page);
    await page.evaluate(() => {
      document.getElementById('guide').hidden = false;
      document.getElementById('guide-text').textContent = 'Κάτι κρύβεται 880 μ. βορειοανατολικά';
    });
    await one('#guide-text');
    await one('#recording .pair button');
  });
}

test('χωρίς διαδρομή δεν υπάρχει σύνοψη, μόνο εξήγηση', async () => {
  const page = await open();
  await start(page);
  await finish(page);
  await expectText(page, '#toast', /Δεν γράφτηκε διαδρομή/);
  assert.equal(await page.locator('#summary').isVisible(), false);
});

test('η βόλτα μοιράζεται ως εικόνα, μόνο όταν το ζητήσω', async () => {
  const page = await open();
  await page.evaluate(() => {
    window.shared = [];
    navigator.canShare = () => true;
    navigator.share = async ({ files }) => void window.shared.push({ type: files[0].type, name: files[0].name, size: files[0].size, active: navigator.userActivation.isActive });
  });
  await start(page);
  await go(page, { seconds: 300 });
  await finish(page);
  await page.getByRole('button', { name: 'Μοιράσου τη' }).click();
  const send = page.getByRole('button', { name: 'Στείλε' });
  await send.waitFor();
  assert.equal(await send.isEnabled(), false, 'δεν υπάρχει ακόμα εικόνα για να σταλεί');
  await page.waitForFunction(() => document.querySelector('#picture img').naturalWidth === 1080, null, { timeout: 20_000 });
  assert.deepEqual(await page.evaluate(() => window.shared), [], 'στάλθηκε χωρίς να πατήσω');
  if (SHOTS) {
    const data = await page.locator('#picture img').evaluate(async (img) => {
      const bytes = new Uint8Array(await (await fetch(img.src)).arrayBuffer());
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
    });
    await writeFile(`${SHOTS}/picture.jpg`, Buffer.from(data, 'base64'));
    await page.screenshot({ path: `${SHOTS}/picture-dialog.png` });
  }
  // Η διαδρομή είναι ζωγραφισμένη μέσα στην εικόνα.
  const route = await page.locator('#picture img').evaluate((img) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.width);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 130 && data[i] < 185 && data[i + 1] < 75 && data[i + 2] < 65) n++;
    return n;
  });
  assert.ok(route > 1500, `διαδρομή στην εικόνα: ${route}`);
  await send.click();
  await page.waitForFunction(() => window.shared.length === 1);
  const [file] = await page.evaluate(() => window.shared);
  assert.equal(file.type, 'image/jpeg');
  assert.ok(file.active, 'το iPhone θέλει να ανοίξει το μενού μέσα από άγγιγμα');
  assert.ok(file.size < 1_500_000, `${file.size} bytes`);
  assert.deepEqual(page.errors, []);
});

test('χωρίς μενού κοινοποίησης η εικόνα κατεβαίνει', async () => {
  const page = await open();
  await page.evaluate(() => (navigator.canShare = () => false));
  await start(page);
  await go(page, { seconds: 120 });
  await finish(page);
  await page.getByRole('button', { name: 'Μοιράσου τη' }).click();
  await page.waitForFunction(() => document.querySelector('#picture img').naturalWidth === 1080, null, { timeout: 20_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Στείλε' }).click()]);
  assert.match(download.suggestedFilename(), /\.jpg$/);
});

/* ---------- Λίστα βολτών ---------- */

test('κάθε βόλτα στη λίστα έχει σχέδιο της διαδρομής', async () => {
  const page = await open();
  await openWalks(page);
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /1,3 χλμ/);
  await importFile(page, 'b.gpx', gpx({ seconds: 300, fromMeters: 2000 }));
  await expectText(page, '#toast', /4[12]0 μ/);
  await openWalks(page);
  const sketches = await page.locator('#walk-list .sketch path').evaluateAll((paths) => paths.map((p) => p.getTotalLength()));
  assert.equal(sketches.length, 2);
  for (const length of sketches) assert.ok(length > 20, `σχέδιο ${length}`);
});

test('δίνω όνομα στη βόλτα, και μένει μετά από κλείσιμο και στο αντίγραφο', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 120 });
  await finish(page);
  await page.getByRole('button', { name: 'Άλλαξε όνομα' }).click();
  await page.getByRole('textbox', { name: 'Όνομα βόλτας' }).fill('  Πρωινό στη Gamla Stan ');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/rename.png` });
  await page.keyboard.press('Enter');
  await expectText(page, '#summary-title', /^Πρωινό στη Gamla Stan$/);
  await closeWalk(page);
  await page.reload();
  await openWalks(page);
  await expectText(page, '#walk-list', /Πρωινό στη Gamla Stan/);
  assert.match(await saveBackup(page), /<name>Πρωινό στη Gamla Stan<\/name>/);
  await page.keyboard.press('Escape');
  await openWalks(page);

  await openWalk(page, 'Πρωινό');
  await page.getByRole('button', { name: 'Άλλαξε όνομα' }).click();
  await page.getByRole('textbox', { name: 'Όνομα βόλτας' }).fill('');
  await page.getByRole('button', { name: 'Αποθήκευσε' }).click();
  await expectText(page, '#summary-title', /^\S+ \d+ \S+$/); // χωρίς όνομα, ξανά η μέρα
});

test('ανοίγοντας παλιά βόλτα μέσα σε καταγραφή, η καταγραφή συνεχίζει', async () => {
  const page = await open();
  await openWalks(page);
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /1,3 χλμ/);
  await start(page);
  await go(page, { seconds: 60 });
  await openWalks(page);
  await openWalk(page, 'Djurgården');
  await page.locator('#summary').waitFor();
  await go(page, { from: 84, seconds: 60 });
  await closeWalk(page);
  await page.locator('#recording').waitFor();
  await expectText(page, '#walk-distance', /1[5-7]0 μ\./);
});

/* ---------- Ανθρωπάκι ---------- */

const mood = (page, name) => page.locator('.me').evaluate((e, n) => e.classList.contains(n), name);

test('το ανθρωπάκι χαίρεται με τη σφραγίδα και μετά ηρεμεί', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 30 });
  await page.locator('.me.happy').waitFor({ timeout: 3000 });
  if (SHOTS) {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/happy.png` });
  }
  await page.waitForFunction(() => !document.querySelector('.me').classList.contains('happy'), null, { timeout: 6000 });
});

test('αν σταματήσω ώρα το ανθρωπάκι κάθεται, και σηκώνεται με τα πρώτα βήματα', async () => {
  const page = await open({ clock: true });
  await start(page);
  await go(page, { seconds: 30 });
  await feel(page, 30);
  await page.clock.fastForward(60_000);
  assert.equal(await mood(page, 'sitting'), false, 'κάθισε πολύ νωρίς');
  await page.clock.fastForward(90_000);
  assert.equal(await mood(page, 'sitting'), true);
  if (SHOTS) {
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOTS}/sitting.png` });
  }
  await feel(page, 30);
  assert.equal(await mood(page, 'sitting'), false);
});

test('βγαίνοντας από την τσέπη μετά από περπάτημα, το ανθρωπάκι δεν κάθεται', async () => {
  const page = await open({ clock: true });
  await start(page);
  await go(page, { seconds: 30 });
  await toPocket(page);
  await page.clock.fastForward(100_000);
  await go(page, { from: 42, seconds: 30 });
  await page.clock.fastForward(100_000);
  await page.keyboard.press('Escape');
  assert.equal(await mood(page, 'sitting'), false);
});

test('κασκόλ φορά μόνο τον χειμώνα', async () => {
  for (const [now, expected] of [['2026-12-23T12:00:00+01:00', true], ['2026-07-10T12:00:00+02:00', false]]) {
    const page = await open({ now });
    await start(page);
    await go(page, { seconds: 10 });
    assert.equal(await page.locator('.me .scarf').first().isVisible(), expected, now);
    await context.close();
  }
});

/* ---------- Σφραγίδες στον χάρτη ---------- */

test('από μακριά οι σφραγίδες μαζεύονται σε μία με αριθμό, και με άγγιγμα ανοίγουν', async () => {
  const page = await open();
  await openWalks(page);
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /1,3 χλμ/);
  const total = await stampCount(page);
  const shown = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.sight.seen')]
        .filter((e) => e.checkVisibility())
        .map((e) => {
          const box = e.querySelector('svg').getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2, size: box.width, count: parseInt(e.querySelector('b')?.textContent || '1', 10), label: e.getAttribute('aria-label') };
        }),
    );
  for (const zoom of [12, 13, 14.2, 15]) {
    await page.evaluate((z) => localStorage.setItem('view', JSON.stringify({ lon: 18.0707, lat: 59.329, zoom: z })), zoom);
    await page.reload();
    await page.locator('.sight.seen').first().waitFor({ state: 'attached' });
    const marks = await shown();
    assert.equal(marks.reduce((sum, m) => sum + m.count, 0), total, `zoom ${zoom}: χάθηκαν σφραγίδες`);
    for (const a of marks) for (const b of marks) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.size, `zoom ${zoom}: ${a.label} πάνω σε ${b.label}`);
    if (SHOTS) {
      await page.waitForTimeout(2500);
      await page.screenshot({ path: `${SHOTS}/groups-${zoom}.png` });
    }
    if (zoom !== 12) continue;
    const before = marks.length;
    assert.ok(before < total, 'από μακριά δεν μαζεύτηκε τίποτα');
    await page.getByRole('button', { name: /^\d+ σφραγίδες εδώ$/ }).first().click();
    await settle(page);
    assert.ok((await shown()).length > before, 'το άγγιγμα δεν τις άνοιξε');
  }
});

/* ---------- Ήσυχη νύχτα ---------- */

test('τη νύχτα η αναφορά του χάρτη σκουραίνει αλλά μένει και διαβάζεται', async () => {
  for (const [now, night] of [['2026-12-23T19:00:00+01:00', true], ['2026-07-10T12:00:00+02:00', false]]) {
    const page = await open({ now, reducedMotion: 'reduce' });
    const credit = page.locator('.maplibregl-ctrl-attrib');
    await page.waitForFunction(() => /OpenStreetMap/.test(document.querySelector('.maplibregl-ctrl-attrib-inner')?.textContent ?? ''));
    await page.evaluate(() => (document.getElementById('toast').hidden = true));
    assert.ok(await credit.isVisible());
    const value = await brightness(page, '.maplibregl-ctrl-attrib', 20);
    assert.ok(night ? value < 110 : value > 150, `${now}: ${value}`);
    const colors = await page.evaluate(() => [getComputedStyle(document.querySelector('.maplibregl-ctrl-attrib a')).color, getComputedStyle(document.querySelector('.maplibregl-ctrl-attrib')).backgroundColor]);
    assert.ok(contrast(...colors) > 4.5, colors.join(' σε '));
    await page.waitForTimeout(6500); // μαζεύεται στο (i)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/credit-${night ? 'night' : 'day'}.png` });
    const button = await brightness(page, '.maplibregl-ctrl-attrib-button', 20);
    assert.ok(night ? button < 110 : button > 150, `κουμπί ${now}: ${button}`);
    await context.close();
  }
});

/* ---------- Το ταξίδι μου ---------- */

test('το ταξίδι μου: μία εικόνα με όλες τις βόλτες', async () => {
  const page = await open();
  await openWalks(page);
  const button = page.getByRole('button', { name: 'Εικόνα' });
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /Προστέθηκε/);
  await openWalks(page);
  assert.equal(await button.isVisible(), false, 'με μία βόλτα αρκεί η δική της εικόνα');
  const second = gpx({ fromMeters: 1300 }).replaceAll('2026-12-20', '2026-12-22');
  await importFile(page, 'b.gpx', second);
  await expectText(page, '#toast', /Προστέθηκε/);
  const athens = gpx({ seconds: 300 }).replaceAll('2026-12-20', '2026-08-02').replace(/lat="59\.(\d+)" lon="18\.0707"/g, 'lat="37.$1" lon="23.7270"');
  await openWalks(page);
  await importFile(page, 'c.gpx', athens);
  await expectText(page, '#toast', /Προστέθηκε/);

  await openWalks(page);
  await button.click();
  const image = page.locator('#picture-image');
  await image.waitFor({ timeout: 20_000 });
  assert.deepEqual(await image.evaluate((e) => [e.naturalWidth, e.naturalHeight]), [1080, 1350]);
  const said = await image.getAttribute('alt');
  assert.match(said, /20 έως 22 Δεκεμβρίου/);
  assert.match(said, /2,5 χλμ\./);
  assert.match(said, /2 μέρες, περίπου [\d.]+ βήματα, \d+ σφραγίδες/);
  await expectText(page, '#picture-note', /1 βόλτα από άλλη περιοχή/);
  if (SHOTS) await writeFile(`${SHOTS}/journey.jpg`, Buffer.from(await image.evaluate(async (e) => [...new Uint8Array(await (await fetch(e.src)).arrayBuffer())])));
  assert.deepEqual(page.errors, []);
});

for (const [width, height] of [[320, 568], [393, 659], [430, 932]]) {
  test(`σε οθόνη ${width}x${height} παύση, κενό και σχεδίαση χωράνε χωρίς να σπάνε`, async () => {
    const page = await open({ device: 'iPhone SE' });
    await page.setViewportSize({ width, height });
    const fits = async (selector) => {
      for (const line of await lines(page, selector)) assert.match(line, /: 1$/);
      for (const box of await page.locator(selector).evaluateAll((all) => all.filter((e) => e.checkVisibility()).map((e) => ({ name: e.textContent.trim() || e.ariaLabel, ...e.getBoundingClientRect().toJSON() })))) {
        assert.ok(box.left >= 0 && box.right <= width && box.bottom <= height, `${box.name}: ${JSON.stringify(box)}`);
      }
    };
    await start(page);
    await go(page, { seconds: 100 });
    await expand(page);
    await fits('#recording .pair button');
    await fits('#shelf button span');
    await pause(page);
    await fits('#recording .pair button');
    await resume(page);
    await page.waitForFunction(() => window.gps.watching() === 1);
    await page.evaluate(() => window.gps.advance(500));
    await go(page, { from: 740, seconds: 100 });
    await finish(page);
    await settle(page);
    await fits('#summary-gap span, #summary-gap button');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/gap-${width}.png` });
    await page.getByRole('button', { name: 'Σχεδίασέ το' }).click();
    await settle(page);
    await fits('#drawing .pair button');
    const [top, bottom] = [await onScreen(page, 740), await onScreen(page, 140)];
    assert.ok(top[1] > 0 && bottom[1] < (await panelTop(page)), 'οι άκρες του κενού δεν φαίνονται');
    await touch(page, [slide(bottom, top)]);
    await fits('#drawing-row span, #drawing-row button, #drawing .pair button');
    await page.getByRole('button', { name: 'Αποθήκευσε' }).click();
    await fits('#summary-drawn span, #summary-drawn button');
    const small = await page.locator('button').evaluateAll((all) => all.filter((e) => e.checkVisibility() && !e.closest('#map')).map((e) => [e.ariaLabel || e.textContent.trim(), Math.round(e.offsetWidth), Math.round(e.offsetHeight)]).filter(([, w, h]) => w < 44 || h < 44));
    assert.deepEqual(small, []);
  });
}

/* ---------- Κουμπιά με όνομα, περισσότερος χάρτης ---------- */

test('πάνω στον χάρτη μένουν μόνο το zoom και το «Πού είμαι», τα υπόλοιπα λένε τι ανοίγουν', async () => {
  const page = await open();
  const floating = () => page.locator('.side button').evaluateAll((all) => all.filter((b) => b.checkVisibility()).map((b) => b.id));
  assert.deepEqual(await floating(), ['zoom-in', 'zoom-out', 'locate']);
  const labels = () => page.locator('#shelf button').evaluateAll((all) => all.map((b) => b.innerText.replace(/\s+/g, ' ').trim()));
  assert.deepEqual(await labels(), ['Βόλτες', 'Σφραγίδες 0/76', 'Ρυθμίσεις']);
  await importFile(page, 'a.gpx', gpx({ seconds: 200 }));
  await expectText(page, '#toast', /Προστέθηκε/);
  assert.deepEqual(await labels(), ['Βόλτες 1', `Σφραγίδες ${await stampCount(page)}/76`, 'Ρυθμίσεις']);

  await start(page);
  assert.deepEqual(await floating(), ['zoom-in', 'zoom-out', 'locate']);
  await go(page, { seconds: 10 });
  await openWalks(page); // και μέσα στη βόλτα, από το ανοιχτό πάνελ
  await expectText(page, '#walk-list', /Γράφεται τώρα/);
  await page.keyboard.press('Escape');
  await touch(page, [slide([200, 200], [240, 300])]);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#shelf').isVisible(), false, 'στη λεπτή γραμμή δεν χωράνε');
});

for (const width of [320, 360, 393, 430]) {
  test(`σε οθόνη ${width}px τα κουμπιά με όνομα χωράνε σε μία γραμμή`, async () => {
    const page = await open({ device: 'iPhone SE' });
    await page.setViewportSize({ width, height: 640 });
    await page.evaluate(() => {
      document.getElementById('walk-count').textContent = '128';
      document.getElementById('stamp-tally').textContent = '76/76';
    });
    const check = async () => {
      const boxes = await page.locator('#shelf button').evaluateAll((all) => all.map((b) => ({ name: b.innerText, inner: b.scrollWidth - b.clientWidth, ...b.getBoundingClientRect().toJSON() })));
      for (const [i, box] of boxes.entries()) {
        assert.ok(box.left >= 0 && box.right <= width && box.inner <= 0, JSON.stringify(box));
        assert.ok(box.height >= 44 && box.width >= 44, JSON.stringify(box));
        if (i) assert.ok(boxes[i - 1].right <= box.left, `${boxes[i - 1].name} πάνω στο ${box.name}`);
      }
      for (const line of await lines(page, '#shelf button span')) assert.match(line, /: 1$/);
    };
    await check();
    await start(page);
    await check();
  });
}

test('αν σύρω τον χάρτη μακριά, το κουμπί γράφει «Γύρνα σε μένα» και με γυρίζει', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 10 });
  await settle(page);
  const back = page.getByRole('button', { name: 'Γύρνα σε μένα' });
  assert.equal(await back.count(), 0);
  await touch(page, [slide([200, 160], [390, 560])]);
  await back.waitFor({ timeout: 2000 });
  assert.match(await page.locator('#locate').innerText(), /Γύρνα σε μένα/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/come-back.png` });
  await back.click();
  await settle(page);
  assert.ok((await fog(page)).meVisible);
  assert.equal(await back.count(), 0);
  await page.getByRole('button', { name: 'Πού είμαι' }).waitFor();
});

/* ---------- Φύλλα ---------- */

/** Το άλμπουμ ανοιχτό, σε οθόνη όπου δεν χωράει ολόκληρο. */
async function openAlbum() {
  const page = await open({ device: 'iPhone SE' });
  await openStamps(page);
  await page.waitForTimeout(500);
  return page;
}
const sheetTop = (page, id) => page.locator(id).evaluate((e) => e.getBoundingClientRect().top);

test('το × μένει μπροστά μου όσο κι αν κατέβω στις σφραγίδες', async () => {
  const page = await openAlbum();
  await page.locator('#stamps').evaluate((e) => (e.scrollTop = 1500));
  const close = page.locator('#stamps').getByRole('button', { name: 'Κλείσιμο' });
  const box = await close.boundingBox();
  const top = await sheetTop(page, '#stamps');
  assert.ok(box.y >= top && box.y < top + 40, `× στα ${box.y}, φύλλο από ${top}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/album-scrolled.png` });
  await close.click(); // δεν το σκεπάζει το περιεχόμενο που περνά από κάτω
  assert.equal(await page.locator('dialog[open]').count(), 0);
});

test('ένα φύλλο κλείνει πατώντας τον χάρτη από πάνω του', async () => {
  const page = await open();
  for (const [button, id] of [[/^Βόλτες/, '#walks'], ['Ρυθμίσεις', '#settings']]) {
    await openFrom(page, button);
    await page.waitForTimeout(400);
    await page.locator(`${id} h2`).first().click(); // μέσα στο φύλλο δεν κλείνει
    assert.ok(await page.locator(id).isVisible());
    await page.mouse.click(180, (await sheetTop(page, id)) / 2);
    assert.equal(await page.locator('dialog[open]').count(), 0, id);
  }
});

test('ένα φύλλο κλείνει σύροντας κάτω, όχι όμως όσο διαβάζω πιο χαμηλά', async () => {
  const page = await openAlbum();
  const shown = () => page.locator('#stamps').isVisible();
  const top = await sheetTop(page, '#stamps');

  await touch(page, [slide([160, top + 30], [160, top + 70])]); // λίγο: γυρίζει πίσω
  await page.waitForTimeout(500);
  assert.ok(await shown());
  assert.ok(Math.abs((await sheetTop(page, '#stamps')) - top) < 1, 'έμεινε στη μέση');

  await page.locator('#stamps').evaluate((e) => (e.scrollTop = 600));
  await touch(page, [slide([160, 300], [160, 520])]); // στη μέση της λίστας: μόνο κύλιση
  await page.waitForTimeout(500);
  assert.ok(await shown(), 'έκλεισε ενώ διάβαζα');
  assert.ok((await page.locator('#stamps').evaluate((e) => e.scrollTop)) < 600);

  await touch(page, [slide([160, top + 30], [160, top + 330])]); // από την κεφαλίδα κλείνει πάντα
  await page.waitForTimeout(600);
  assert.equal(await shown(), false);
  await openStamps(page);
  await page.waitForTimeout(500);
  assert.ok(Math.abs((await sheetTop(page, '#stamps')) - top) < 1, 'ξανάνοιξε μετακινημένο');
  assert.deepEqual(page.errors, []);
});

/* ---------- Μηνύματα ---------- */

const toastLines = (page) => page.locator('#toast p').evaluate((e) => {
  const range = document.createRange();
  range.selectNodeContents(e);
  return new Set([...range.getClientRects()].map((r) => Math.round(r.top / 8))).size;
});

test('ένα μήνυμα που μένει πιάνει μία γραμμή, εξηγεί με το «Πώς;» και φεύγει', async () => {
  const page = await open({ device: 'iPhone SE', noWakeLock: true });
  await start(page);
  await expectText(page, '#toast', /οθόνη/);
  assert.equal(await toastLines(page), 1);
  await page.waitForTimeout(8000);
  assert.ok(await page.locator('#toast').isVisible(), 'έφυγε πριν το διαβάσω');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/toast.png` });
  await page.getByRole('button', { name: 'Πώς;' }).click();
  await expectText(page, '#toast', /εξοικονόμηση ενέργειας/);
  await page.locator('#toast').getByRole('button', { name: 'Εντάξει' }).click();
  assert.equal(await page.locator('#toast').isVisible(), false);
});

test('όλα τα μηνύματα της βόλτας χωράνε σε μία γραμμή, και στη μικρή οθόνη', async () => {
  for (const options of [{ denied: true }, { motionPermission: 'denied' }, {}]) {
    const page = await open({ device: 'iPhone SE', ...options });
    if (options.denied) await pressStart(page);
    else await start(page);
    if (!options.denied && !options.motionPermission) {
      await page.evaluate(() => {
        window.gps.advance(600);
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    await page.locator('#toast').waitFor();
    assert.equal(await toastLines(page), 1, await page.locator('#toast').innerText());
    await context.close();
  }
});

test('και ο στόχος χωρά σε μία γραμμή, ό,τι κι αν είναι και όσο μακριά', async () => {
  const page = await open({ device: 'iPhone SE', located: true });
  const kinds = await page.evaluate(async () => {
    const { SIGHTS } = await import('/fog-walk/js/sights-data.js');
    const { metersTo } = await import('/fog-walk/js/sights.js');
    const far = new Map(); // από κάθε είδος το πιο μακρινό, που έχει και το πιο μακρύ κείμενο
    for (const s of SIGHTS) {
      const meters = metersTo(s, 18.0707, 59.32446);
      if (!(far.get(s.kind)?.meters > meters)) far.set(s.kind, { id: s.id, meters });
    }
    return [...far.values()].map(({ id }) => id);
  });
  assert.ok(kinds.length > 8);
  for (const id of kinds) {
    await page.locator(`.sight[data-id="${id}"]`).dispatchEvent('click');
    await expectText(page, '#toast', /Στόχος: .+, [\d,]+ (μ|χλμ)\./);
    assert.equal(await toastLines(page), 1, await page.locator('#toast').innerText());
  }
});

test('ένα μήνυμα φεύγει με σύρσιμο, προς τα πάνω ή στο πλάι', async () => {
  for (const [dx, dy] of [[0, -60], [160, 0], [-160, 0]]) {
    const page = await open({ noWakeLock: true });
    await start(page);
    await expectText(page, '#toast', /οθόνη/);
    const [x, y] = await middle(page, '#toast');
    await touch(page, [slide([x - 40, y], [x - 30, y + 2])]); // ένα άγγιγμα δεν το διώχνει
    await page.waitForTimeout(400);
    assert.ok(await page.locator('#toast').isVisible());
    await touch(page, [slide([x - 40, y], [x - 40 + dx, y + dy], 8)]);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#toast').isVisible(), false, `${dx}, ${dy}`);
    await context.close();
  }
});

/* ---------- Αρχική που σε βγάζει έξω ---------- */

test('την πρώτη φορά η αρχική λέει τι κρύβεται, όχι μηδενικά, και δεν ζητά θέση μόνη της', async () => {
  const page = await open();
  await expectText(page, '#invite-title', /^76 μέρη κρύβονται στην ομίχλη$/);
  assert.equal(await page.locator('#figures').isVisible(), false);
  assert.doesNotMatch(await page.locator('#idle').innerText(), /0 μ\.|0 βήματα/);
  assert.equal(await page.evaluate(() => window.lookups), 0, 'ζήτησε θέση χωρίς άγγιγμα');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/first.png` });

  await page.getByRole('button', { name: 'Βρες το κοντινότερο' }).click();
  await expectText(page, '#invite-near', /^Το κοντινότερο είναι \d+0 μ\./);
  await page.locator('#invite-near').click(); // και γίνεται στόχος
  await expectText(page, '#toast', /Στόχος: /);
  assert.equal(await page.locator('.sight.goal').count(), 1);
  assert.deepEqual(page.errors, []);
});

test('αν έχω δώσει ήδη άδεια, η αρχική δείχνει αμέσως το κοντινότερο', async () => {
  const page = await open({ located: true });
  await expectText(page, '#invite-near', /^Το κοντινότερο είναι \d+0 μ\./);
  const before = await page.evaluate(() => localStorage.getItem('view'));
  assert.equal(before, null, 'κούνησε τον χάρτη χωρίς να το ζητήσω');
});

test('μετά τη βόλτα της μέρας η αρχική δείχνει τα νούμερα, και την άλλη μέρα πάλι τι κρύβεται', async () => {
  const page = await open();
  await start(page);
  await go(page, { seconds: 200 });
  await stop(page);
  assert.ok(await page.locator('#figures').isVisible());
  assert.equal(await page.locator('#invite').isVisible(), false);
  await context.addInitScript(() => window.gps.advance(26 * 3600));
  await page.reload();
  await expectText(page, '#invite-title', /^\d\d μέρη κρύβονται στην ομίχλη$/);
  assert.ok(parseInt(await page.locator('#invite-title').textContent(), 10) < 76);
  await expectText(page, '#invite-total', /2[67]0 μ\./); // ό,τι έχεις περπατήσει δεν χάθηκε
});

/* ---------- «Κοντά σου» ---------- */

test('το άλμπουμ δείχνει πρώτα τα τρία κοντινότερα κρυμμένα, και με ένα πάτημα γίνονται στόχος', async () => {
  const page = await open({ located: true });
  await expectText(page, '#invite-near', /μ\./);
  await openStamps(page);
  const near = page.locator('#near button');
  await near.nth(2).waitFor();
  assert.equal(await near.count(), 3);
  const texts = await near.allInnerTexts();
  const meters = texts.map((t) => parseInt(t.match(/(\d+) μ\./)[1], 10));
  assert.deepEqual(meters, [...meters].sort((a, b) => a - b));
  assert.doesNotMatch(texts.join(), /Stortorget|Slottet|Storkyrkan/i, 'μαρτυρά το όνομα');
  const [mine, album] = await Promise.all(['#near', '#album'].map((s) => page.locator(s).evaluate((e) => e.getBoundingClientRect().top)));
  assert.ok(mine < album);
  if (SHOTS) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/near.png` });
  }
  await near.nth(1).click();
  assert.equal(await page.locator('#stamps').isVisible(), false);
  await expectText(page, '#toast', /Στόχος: /);
  assert.ok(await page.evaluate(() => localStorage.getItem('goal')));
});

test('χωρίς γνωστή θέση το «Κοντά σου» ρωτά μόνο αν το πατήσω', async () => {
  const page = await open();
  await openStamps(page);
  assert.equal(await page.evaluate(() => window.lookups), 0);
  await page.getByRole('button', { name: 'Δείξε τι είναι κοντά μου' }).click();
  await page.locator('#near button').nth(2).waitFor();
  assert.deepEqual(page.errors, []);
});

/* ---------- Ρυθμίσεις και βοήθεια ---------- */

test('ρυθμίσεις: χιόνι ναι ή όχι, και το θυμάται', async () => {
  const page = await open({ now: '2026-12-23T12:00:00+01:00' });
  await page.waitForTimeout(2500);
  assert.ok((await flakes(page)) > 0);
  await openSettings(page);
  await page.getByRole('switch', { name: /Χιόνι/ }).click();
  assert.equal(await flakes(page), 0);
  await page.reload();
  await page.waitForTimeout(2000);
  assert.equal(await flakes(page), 0);
  await openSettings(page);
  assert.equal(await page.getByRole('switch', { name: /Χιόνι/ }).isChecked(), false);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings.png` });
});

test('ρυθμίσεις: μέρα, νύχτα ή αυτόματα', async () => {
  const page = await open({ now: '2026-12-23T12:00:00+01:00' });
  const night = () => page.evaluate(() => 'night' in document.documentElement.dataset);
  assert.equal(await night(), false);
  await openSettings(page);
  await page.getByText('Νύχτα', { exact: true }).click();
  assert.equal(await night(), true);
  await page.reload();
  assert.equal(await night(), true);
  await openSettings(page);
  await page.getByText('Μέρα', { exact: true }).click();
  await page.evaluate(() => {
    window.gps.advance(8 * 3600);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await night(), false, 'σκοτείνιασε ενώ ζήτησα μέρα');
  await page.getByText('Αυτόματα', { exact: true }).click();
  assert.equal(await night(), true);
});

test('ρυθμίσεις: αντίγραφο, αρχεία, έκδοση, και οι αρχικές οδηγίες ξανά', async () => {
  const page = await open();
  await openSettings(page);
  assert.equal(await page.getByRole('button', { name: 'Αποθήκευσε αντίγραφο' }).isVisible(), false, 'δεν υπάρχει τίποτα για αντίγραφο');
  assert.ok(await page.getByText('Πρόσθεσε αρχείο GPX', { exact: true }).isVisible());
  await expectText(page, '#version', /^Έκδοση \d+\.\d+\.\d+$/);
  await page.getByRole('button', { name: 'Δες ξανά τις οδηγίες' }).click();
  await expectText(page, '#welcome', /Στην τσέπη/);
  assert.ok(await page.locator('#welcome').isVisible());
  await page.getByRole('button', { name: 'Άνοιξε τον χάρτη' }).click();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.deepEqual(page.errors, []);
});

for (const [width, height] of [[320, 568], [393, 659]]) {
  test(`σε οθόνη ${width}x${height} ρυθμίσεις, άλμπουμ και βόλτες δεν σπάνε`, async () => {
    const page = await open({ device: 'iPhone SE', located: true });
    await page.setViewportSize({ width, height });
    await importFile(page, 'a.gpx', gpx());
    await importFile(page, 'b.gpx', gpx({ seconds: 300, fromMeters: 2000 }));
    await expectText(page, '#toast', /4[12]0 μ/);
    for (const [show, id, single] of [
      [openSettings, '#settings', '#settings legend, #settings .choice span, #settings .switch b, #settings .secondary'],
      [openStamps, '#stamps', '#near button span, #stamps h2'],
      [openWalks, '#walks', '#walks .pair button, #walks h2'],
    ]) {
      await show(page);
      await page.waitForTimeout(400);
      for (const line of await lines(page, single)) assert.match(line, /: 1$/, id);
      const bad = await page.locator(`${id} :is(button, label)`).evaluateAll((all, w) => all.filter((e) => e.checkVisibility()).map((e) => ({ name: e.innerText || e.ariaLabel, box: e.getBoundingClientRect() })).filter(({ box }) => box.height < 43.5 || box.left < 0 || box.right > w + 0.5).map(({ name, box }) => `${name}: ${box.width}x${box.height}`), width);
      assert.deepEqual(bad, [], id);
      assert.equal(await page.locator(id).evaluate((e) => e.scrollWidth > e.clientWidth), false, `${id} κυλά στο πλάι`);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${id.slice(1)}-${width}.png` });
      await page.keyboard.press('Escape');
    }
  });
}

/* ---------- Η αποκάλυψη ---------- */

/** Πόσο πυκνή είναι η ομίχλη πάνω σε ένα αξιοθέατο. */
const fogOver = (page, id) =>
  page.evaluate(async (which) => {
    const { SIGHTS } = await import('/fog-walk/js/sights-data.js');
    const { mercator } = await import('/fog-walk/js/geo.js');
    const view = JSON.parse(localStorage.getItem('view'));
    const world = 512 * 2 ** view.zoom;
    const [x, y] = mercator(...SIGHTS.find((s) => s.id === which).at);
    const [cx, cy] = mercator(view.lon, view.lat);
    const canvas = document.querySelector('canvas.fog');
    return canvas.getContext('2d').getImageData((x - cx) * world + canvas.width / 2, (y - cy) * world + canvas.height / 2, 1, 1).data[3];
  }, id);

test('όταν βρίσκω κάτι, η ομίχλη ανοίγει πάνω του με φως και ήχο, και μένει ανοιχτή', async () => {
  const page = await open();
  await start(page);
  await go(page, { from: -60, seconds: 1 });
  await settle(page);
  assert.equal(await page.locator('.burst').count(), 0);
  await go(page, { from: -60, seconds: 60 });
  await page.locator('.burst').first().waitFor({ state: 'attached', timeout: 2000 });
  if (SHOTS) {
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${SHOTS}/burst.png` });
  }
  assert.ok((await page.evaluate(() => window.tones)) > 0, 'χωρίς ήχο');
  await page.waitForFunction(() => !document.querySelector('.burst'), null, { timeout: 5000 });
  await settle(page);
  const [seen] = await page.locator('.sight.seen').evaluateAll((all) => all.map((e) => e.dataset.id));
  assert.equal(await fogOver(page, seen), 0, seen);
  await stop(page);
  await page.reload();
  await settle(page);
  assert.equal(await fogOver(page, seen), 0, `${seen} μετά από κλείσιμο`);
  assert.equal(await page.locator('.burst').count(), 0, 'γιορτάζει κάτι παλιό');
  assert.deepEqual(page.errors, []);
});

test('με μειωμένη κίνηση η ομίχλη ανοίγει χωρίς έκρηξη, και χωρίς ήχο αν τον έκλεισα', async () => {
  const page = await open({ reducedMotion: 'reduce' });
  await openSettings(page);
  await page.getByRole('switch', { name: /Ήχος/ }).click();
  await page.keyboard.press('Escape');
  await start(page);
  await go(page, { seconds: 30 });
  await page.locator('#found').waitFor();
  assert.equal(await page.locator('.burst').count(), 0);
  assert.equal(await page.evaluate(() => window.tones), 0);
  await settle(page);
  const [seen] = await page.locator('.sight.seen').evaluateAll((all) => all.map((e) => e.dataset.id));
  assert.equal(await fogOver(page, seen), 0);
});

/* ---------- Χνάρια ---------- */

/** Πόσο έντονα είναι τα χνάρια: το άθροισμα και η πιο δυνατή κουκκίδα. */
const prints = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('canvas.prints');
    if (!canvas?.width) return { ink: 0, peak: 0 };
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let [ink, peak] = [0, 0];
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 20) ink++;
      peak = Math.max(peak, data[i]);
    }
    return { ink, peak };
  });

test('τον χειμώνα αφήνω πατημασιές, και οι παλιές φαίνονται λιγότερο', async () => {
  const page = await open({ now: '2026-12-23T12:00:00+01:00' });
  assert.equal((await prints(page)).ink, 0);
  await start(page);
  await go(page, { seconds: 100 });
  await settle(page);
  const today = await prints(page);
  assert.ok(today.ink > 100, `${today.ink}`);
  if (SHOTS) {
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${SHOTS}/prints.png` });
  }
  await stop(page);
  await context.addInitScript(() => window.gps.advance(4 * 86400));
  await page.reload();
  await settle(page);
  const old = await prints(page);
  assert.ok(old.ink > 50, 'τα παλιά χνάρια χάθηκαν');
  assert.ok(old.peak < 0.75 * today.peak, `παλιά ${old.peak}, σημερινά ${today.peak}`);

  await openSettings(page);
  await page.getByRole('switch', { name: /Χιόνι/ }).click();
  assert.equal((await prints(page)).ink, 0, 'χωρίς χιόνι δεν υπάρχουν χνάρια');
  assert.deepEqual(page.errors, []);
});

test('το καλοκαίρι και από μακριά δεν υπάρχουν πατημασιές', async () => {
  let page = await open({ now: '2026-07-10T12:00:00+02:00' });
  await start(page);
  await go(page, { seconds: 60 });
  await settle(page);
  assert.equal((await prints(page)).ink, 0);
  await context.close();
  page = await open({ now: '2026-12-23T12:00:00+01:00' });
  await start(page);
  await go(page, { seconds: 60 });
  await settle(page);
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Πιο μακριά' }).click();
  await settle(page);
  assert.equal((await prints(page)).ink, 0);
});

/* ---------- Πλάσματα ---------- */

test('ένα πλάσμα εμφανίζεται, προχωρά όσο το ακολουθώ, και φεύγει στην παύση', async () => {
  const page = await open({ now: '2026-12-23T12:00:00+01:00', luck: 0 });
  await start(page);
  await go(page, { seconds: 180 }); // 250 μ.
  assert.equal(await page.locator('.creature').count(), 0);
  await go(page, { from: 252, seconds: 60 });
  const animal = page.locator('.creature');
  await animal.waitFor({ timeout: 8000 });
  assert.equal(await animal.getAttribute('aria-label'), 'Μια αλεπού');
  await expectText(page, '#guide-text', /^Η αλεπού πάει \d+ μ\. /);
  await settle(page);
  if (SHOTS) {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOTS}/creature.png` });
  }
  await pause(page);
  await page.waitForTimeout(700);
  assert.equal(await animal.count(), 0);
  assert.deepEqual(page.errors, []);
});

test('ακολουθώντας το πλάσμα φτάνω σε κάτι κρυμμένο, και η σφραγίδα λέει ποιος με έφερε', async () => {
  const page = await open({ now: '2026-12-23T12:00:00+01:00', luck: 0 });
  await start(page);
  await go(page, { seconds: 240 });
  await page.locator('.creature').waitFor({ timeout: 8000 });
  // Περπατώ ίσια προς τα εκεί που λέει ο οδηγός ότι πάει, όσα μέτρα γράφει.
  const goalAt = await page.evaluate(([lat, lon]) => {
    const meters = Number(document.getElementById('guide-text').textContent.match(/^Η αλεπού πάει (\d+) μ\./)[1]);
    const angle = (parseFloat(document.getElementById('guide-arrow').style.transform.slice(7)) * Math.PI) / 180;
    const steps = Math.ceil(meters / 1.4);
    return Array.from({ length: steps }, (_, i) => {
      const m = 1.4 * (i + 1);
      return [lat + (m * Math.cos(angle)) / 111195, lon + (m * Math.sin(angle)) / (111195 * Math.cos((lat * Math.PI) / 180)), 8];
    });
  }, [START.lat + (1.4 * 239) / M_PER_DEG_LAT, START.lon]);
  await page.evaluate((points) => window.gps.walk(points, 1), goalAt);
  await expectText(page, '#found', /Σε έφερε/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/led.png` });
  await page.waitForTimeout(3500);
  assert.equal(await page.locator('.creature').count(), 0, 'έμεινε εκεί');
  assert.deepEqual(page.errors, []);
});

test('στην τσέπη δεν εμφανίζονται πλάσματα, γιατί δεν τα βλέπω', async () => {
  const page = await open({ now: '2026-12-23T12:00:00+01:00', luck: 0 });
  await start(page);
  await toPocket(page);
  await go(page, { seconds: 240 });
  assert.equal(await page.locator('.creature').count(), 0);
  await page.keyboard.press('Escape');
  await go(page, { from: 336, seconds: 10 });
  await page.locator('.creature').waitFor({ timeout: 8000 });
});

/* ---------- Χιονόσφαιρα ---------- */

test('χιονόσφαιρα: ο χάρτης μου μέσα στο γυαλί, χιονίζει με κούνημα ή άγγιγμα, και στέλνεται', async () => {
  const page = await open({ now: '2026-12-23T12:00:00+01:00' });
  await openWalks(page);
  assert.equal(await page.getByRole('button', { name: 'Χιονόσφαιρα' }).isVisible(), false, 'χωρίς βόλτα δεν έχει χάρτη');
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /Προστέθηκε/);
  await openWalks(page);
  await page.getByRole('button', { name: 'Χιονόσφαιρα' }).click();
  await page.waitForFunction(() => document.getElementById('globe').dataset.state === 'ready', null, { timeout: 20_000 });
  const picture = () => page.locator('#globe-canvas').evaluate((c) => {
    const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    let [red, hash] = [0, 0];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 125 && data[i] < 190 && data[i + 1] < 80 && data[i + 2] < 70) red++;
      if (i % 404 === 0) hash = (hash * 31 + data[i]) | 0;
    }
    return { red, hash };
  });
  assert.ok((await picture()).red > 100, 'η διαδρομή δεν φαίνεται μέσα στη σφαίρα');
  const state = () => page.locator('#globe').getAttribute('data-state');
  const settled = () => page.waitForFunction(() => document.getElementById('globe').dataset.state === 'ready', null, { timeout: 30_000 });
  await settled();
  const still = (await picture()).hash;
  await page.waitForTimeout(400);
  assert.equal((await picture()).hash, still, 'κινείται χωρίς λόγο και τρώει μπαταρία');

  await page.locator('#globe-canvas').click();
  assert.equal(await state(), 'snowing');
  await page.waitForTimeout(700);
  assert.notEqual((await picture()).hash, still);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/globe.png` });
  await settled();
  await page.evaluate(() => {
    for (let t = 0; t < 800; t += 16) {
      const event = new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 15 * Math.sin(t / 45), y: 6, z: 8 }, interval: 16 });
      Object.defineProperty(event, 'timeStamp', { value: 1e6 + t });
      window.dispatchEvent(event);
    }
  });
  assert.equal(await state(), 'snowing', 'το κούνημα δεν έκανε τίποτα');

  await page.evaluate(() => (navigator.canShare = () => false));
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#globe').getByRole('button', { name: 'Στείλε' }).click()]);
  assert.match(download.suggestedFilename(), /^fog-walk-chionosfaira-.*\.jpg$/);
  if (SHOTS) await writeFile(`${SHOTS}/globe.jpg`, await readFile(await download.path()));
  assert.deepEqual(page.errors, []);
});

test('χιονόσφαιρα στο iPhone: η άδεια κίνησης ζητιέται από το άγγιγμα, και χωρίς αυτή αρκεί το δάχτυλο', async () => {
  const page = await open({ device: 'iPhone SE', motionPermission: 'denied' });
  await importFile(page, 'a.gpx', gpx());
  await expectText(page, '#toast', /Προστέθηκε/);
  await openWalks(page);
  await page.getByRole('button', { name: 'Χιονόσφαιρα' }).click();
  await expectText(page, '#globe-note', /^Άγγιξε τη σφαίρα/);
  assert.deepEqual(await page.evaluate(() => window.asked), ['κίνηση από άγγιγμα']);
  await page.waitForFunction(() => document.getElementById('globe').dataset.state, null, { timeout: 20_000 });
  const box = await page.locator('#globe').boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 568.5, 'δεν χωρά στην οθόνη');
  assert.equal(await page.locator('#globe').evaluate((e) => e.scrollHeight > e.clientHeight + 1), false, 'θέλει κύλιση');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/globe-se.png` });
});
