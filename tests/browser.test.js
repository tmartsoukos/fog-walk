import test, { before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, contrast, rgb, serve } from './helpers.js';

let server, browser, context, page;
before(async () => {
  server = await serve();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});
beforeEach(async () => {
  context = await browser.newContext();
  page = await context.newPage();
  await page.goto(`${server.origin}/blank`);
});
afterEach(() => context.close());

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Open GPX Tracker" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>Södermalm &amp; Slussen</name>
    <trkseg>
      <trkpt lat="59.3200" lon="18.0720"><ele>12</ele><time>2026-12-20T10:00:00Z</time></trkpt>
      <trkpt lon="18.0721" lat="59.3205"><time>2026-12-20T10:01:00Z</time></trkpt>
    </trkseg>
    <trkseg><trkpt lat="59.33" lon="18.08"><time>2026-12-20T11:00:00Z</time></trkpt></trkseg>
  </trk>
</gpx>`;

const parse = (text) =>
  page.evaluate(async (t) => {
    const { parseGpx } = await import('/fog-walk/js/gpx.js');
    try {
      return parseGpx(t);
    } catch (e) {
      return { error: e.message };
    }
  }, text);

test('GPX: διαβάζει τμήματα, ώρες και όνομα', async () => {
  const { own, tracks } = await parse(GPX);
  assert.equal(own, false);
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].name, 'Södermalm & Slussen');
  assert.deepEqual(tracks[0].segments.map((s) => s.length), [2, 1]);
  assert.deepEqual(tracks[0].segments[0][1], { lon: 18.0721, lat: 59.3205, t: Date.parse('2026-12-20T10:01:00Z') });
});

test('GPX: το ίδιο αρχείο δίνει το ίδιο κλειδί, άλλο αρχείο άλλο', async () => {
  const a = await parse(GPX);
  const b = await parse(GPX);
  const c = await parse(GPX.replace('59.3200', '59.3100'));
  assert.equal(a.tracks[0].key, b.tracks[0].key);
  assert.notEqual(a.tracks[0].key, c.tracks[0].key);
});

test('GPX: χαλασμένο ή άσχετο αρχείο δίνει καθαρό μήνυμα', async () => {
  assert.match((await parse('δεν είναι xml')).error, /δεν είναι GPX/);
  assert.match((await parse('<html><body/></html>')).error, /δεν είναι GPX/);
  assert.match((await parse('<gpx version="1.1"></gpx>')).error, /δεν περιέχει διαδρομή/);
});

test('GPX: εξαγωγή και επαναφορά δίνουν τα ίδια δεδομένα', async () => {
  const result = await page.evaluate(async () => {
    const { buildGpx, parseGpx } = await import('/fog-walk/js/gpx.js');
    const tracks = [
      {
        key: 'live:1766221200000',
        name: 'Gamla <Stan> & "Slottet"',
        steps: 1234,
        lines: [
          [{ lon: 18.07, lat: 59.325, t: 1766221200000 }, { lon: 18.0701, lat: 59.3251, t: 1766221215500 }],
          [{ lon: 18.08, lat: 59.33, t: null }],
        ],
      },
    ];
    return { tracks, back: parseGpx(buildGpx(tracks)) };
  });
  assert.equal(result.back.own, true);
  const [t] = result.back.tracks;
  assert.equal(t.key, result.tracks[0].key);
  assert.equal(t.name, result.tracks[0].name);
  assert.equal(t.steps, 1234);
  assert.deepEqual(t.segments, result.tracks[0].lines);
});

test('GPX: βόλτα χωρίς μετρημένα βήματα δεν αποκτά βήματα από το αντίγραφο', async () => {
  const steps = await page.evaluate(async () => {
    const { buildGpx, parseGpx } = await import('/fog-walk/js/gpx.js');
    const back = parseGpx(buildGpx([{ key: 'k', name: '', lines: [[{ lon: 18, lat: 59, t: 1 }]] }]));
    return 'steps' in back.tracks[0];
  });
  assert.equal(steps, false);
});

test('GPX: το αντίγραφο θυμάται τι σχεδιάστηκε με το χέρι και πόσο κράτησε η παύση', async () => {
  const [track, plain] = await page.evaluate(async () => {
    const { buildGpx, parseGpx } = await import('/fog-walk/js/gpx.js');
    const line = (lat) => [{ lon: 18, lat, t: 1000 }, { lon: 18, lat: lat + 0.001, t: 2000 }];
    const lines = [line(59), line(59.001), line(59.002)];
    return parseGpx(buildGpx([{ key: 'k', name: '', rest: 600000, drawn: [1], lines }, { key: 'l', name: '', drawn: [], lines }])).tracks;
  });
  assert.deepEqual(track.drawn, [1]);
  assert.equal(track.rest, 600000);
  assert.equal(track.segments.length, 3);
  assert.equal(plain.drawn, undefined);
  assert.equal(plain.rest, undefined);
});

test('αποθήκευση: η βόλτα υπάρχει και μετά από κλείσιμο της σελίδας', async () => {
  await page.evaluate(async () => {
    const { Store } = await import('/fog-walk/js/store.js');
    const s = await Store.open();
    await s.saveTrack({ id: 'a', key: 'k1', startedAt: 1, meters: 10 });
    await s.saveSegment({ id: 'a:00000', trackId: 'a', pts: [18, 59, 1] });
    await s.saveSegment({ id: 'a:00000', trackId: 'a', pts: [18, 59, 1, 18.1, 59.1, 2] });
  });
  await page.close();
  page = await context.newPage();
  await page.goto(`${server.origin}/blank`);
  const data = await page.evaluate(async () => {
    const { Store } = await import('/fog-walk/js/store.js');
    return (await Store.open()).load();
  });
  assert.equal(data.tracks.length, 1);
  assert.deepEqual(data.segments, [{ id: 'a:00000', trackId: 'a', pts: [18, 59, 1, 18.1, 59.1, 2] }]);
});

test('αποθήκευση: η διαγραφή σβήνει μόνο τη συγκεκριμένη βόλτα', async () => {
  const data = await page.evaluate(async () => {
    const { Store } = await import('/fog-walk/js/store.js');
    const s = await Store.open();
    await s.saveTrackWithSegments({ id: 'a' }, [{ id: 'a:00000', trackId: 'a', pts: [] }]);
    await s.saveTrackWithSegments({ id: 'b' }, [{ id: 'b:00000', trackId: 'b', pts: [] }]);
    await s.deleteTrack('a');
    return s.load();
  });
  assert.deepEqual(data.tracks.map((t) => t.id), ['b']);
  assert.deepEqual(data.segments.map((x) => x.id), ['b:00000']);
});

/** Ζωγραφίζει ομίχλη με μία οριζόντια βόλτα 200 μ. και επιστρέφει δείγματα alpha. */
const fogAlpha = (zoom, samples) =>
  page.evaluate(
    async ({ zoom, samples }) => {
      const { drawFog, FogSegment } = await import('/fog-walk/js/fog.js');
      const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 400 });
      const ctx = canvas.getContext('2d');
      const lon = 18.0707, lat = 59.325;
      const half = 100 / (111195 * Math.cos((lat * Math.PI) / 180));
      const seg = new FogSegment([lon - half, lat, 0, lon + half, lat, 1]);
      drawFog(ctx, { width: 400, height: 400, dpr: 1, lon, lat, zoom }, [seg]);
      return samples.map(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3]);
    },
    { zoom, samples },
  );

test('ομίχλη: καθαρή πάνω στη βόλτα, πυκνή μακριά, μαλακή στην άκρη', async () => {
  // Σε zoom 16 και πλάτος 59,3° ένα pixel είναι περίπου 0,61 μ.
  const [center, inside, edge, far] = await fogAlpha(16, [[200, 200], [200, 170], [200, 148], [200, 40]]);
  assert.equal(center, 0);
  assert.equal(inside, 0);
  assert.ok(far > 200, `μακριά ${far}`);
  assert.ok(edge > 0 && edge < far, `άκρη ${edge}`);
});

test('ομίχλη: η άκρη σβήνει ομαλά, χωρίς σκαλοπάτια', async () => {
  const column = await fogAlpha(16, Array.from({ length: 45 }, (_, i) => [200, 160 - i]));
  const biggest = Math.max(...column.slice(1).map((a, i) => Math.abs(a - column[i])));
  assert.ok(biggest < 40, `μεγαλύτερο άλμα ${biggest}: ${column}`);
});

test('ομίχλη: η βόλτα φαίνεται και από μακρινό zoom', async () => {
  const [center, far] = await fogAlpha(8, [[200, 200], [200, 40]]);
  assert.ok(center < 60, `κέντρο ${center}`);
  assert.ok(far > 200);
});

test('ομίχλη: με 50.000 σημεία ο χάρτης μένει ομαλός', async () => {
  const ms = await page.evaluate(async () => {
    const { drawFog, FogSegment } = await import('/fog-walk/js/fog.js');
    const segs = [];
    let lon = 18.07, lat = 59.325, a = 0;
    for (let i = 0; i < 100; i++) {
      const pts = [];
      for (let j = 0; j < 500; j++) {
        a += Math.sin(i * 7 + j) * 0.5;
        lon += Math.cos(a) * 0.0001;
        lat += Math.sin(a) * 0.00005;
        pts.push(lon, lat, j);
      }
      segs.push(new FogSegment(pts));
    }
    const canvas = Object.assign(document.createElement('canvas'), { width: 390, height: 844 });
    const ctx = canvas.getContext('2d');
    const result = {};
    for (const zoom of [10, 13, 16]) {
      const t = performance.now();
      for (let k = 0; k < 10; k++) drawFog(ctx, { width: 390, height: 844, dpr: 1, lon, lat, zoom }, segs);
      ctx.getImageData(0, 0, 1, 1);
      result[zoom] = (performance.now() - t) / 10;
    }
    return result;
  });
  console.log('ms ανά καρέ με 50.000 σημεία:', ms);
  for (const [zoom, t] of Object.entries(ms)) assert.ok(t < 33, `zoom ${zoom}: ${t.toFixed(1)} ms`);
});

const repaint = (value, layer, property, sky) =>
  page.evaluate(async (args) => (await import('/fog-walk/js/palette.js')).repaint(...args), [value, layer, property, sky]);

test('παλέτα: τη μέρα ο χάρτης κρατά τα χρώματά του, ακόμα και μέσα σε εκφράσεις', async () => {
  const day = { dark: 0, snow: false };
  assert.deepEqual(rgb(await repaint('#f8f4f0', 'background', 'background-color', day)), [248, 244, 240, 1]);
  const expression = ['interpolate', ['linear'], ['zoom'], 9, 'hsla(0,3%,85%,0.84)', 12, '#fff'];
  const painted = await repaint(expression, 'landuse_residential', 'fill-color', day);
  assert.deepEqual(painted.slice(0, 4), ['interpolate', ['linear'], ['zoom'], 9]);
  assert.equal(rgb(painted[4])[3], 0.84);
});

test('παλέτα: τη νύχτα τα γράμματα διαβάζονται, οι δρόμοι φέγγουν και το νερό ξεχωρίζει', async () => {
  const night = { dark: 1, snow: false };
  const land = await repaint('#f8f4f0', 'background', 'background-color', night);
  const water = await repaint('rgb(158,189,255)', 'water', 'fill-color', night);
  const street = await repaint('#fff', 'road_minor', 'line-color', night);
  for (const label of ['#666', '#000', '#495e91', 'hsl(30,23%,62%)']) {
    const text = await repaint(label, 'poi_r1', 'text-color', night);
    for (const ground of [land, water]) assert.ok(contrast(text, ground) > 7, `${label}: ${contrast(text, ground)}`);
  }
  assert.ok(contrast(street, land) > 2.5, `δρόμος ${contrast(street, land)}`);
  assert.ok(contrast(land, water) > 1.3, `νερό ${contrast(land, water)}`);
});

test('το μέρος που περπάτησα ξεχωρίζει από την ομίχλη, μέρα και νύχτα', async () => {
  for (const dark of [0, 1]) {
    const land = await repaint('#f8f4f0', 'background', 'background-color', { dark, snow: false });
    const fogged = await page.evaluate(
      async ({ land, dark }) => {
        const { drawFog } = await import('/fog-walk/js/fog.js');
        const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 400 });
        const ctx = canvas.getContext('2d');
        drawFog(ctx, { width: 400, height: 400, dpr: 1, lon: 18.07, lat: 59.32, zoom: 16 }, [], dark);
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = land;
        ctx.fillRect(0, 0, 400, 400);
        const { data } = ctx.getImageData(0, 0, 400, 400);
        const sum = [0, 0, 0];
        for (let i = 0; i < data.length; i++) if (i % 4 < 3) sum[i % 4] += data[i];
        return `rgb(${sum.map((v) => v / (400 * 400)).join(',')})`;
      },
      { land, dark },
    );
    assert.ok(contrast(land, fogged) > 1.6, `${dark ? 'νύχτα' : 'μέρα'}: ${contrast(land, fogged).toFixed(2)}`);
    assert.ok(rgb(land)[0] > rgb(fogged)[0], 'το ανοιχτό κομμάτι πρέπει να είναι το πιο φωτεινό');
  }
});

test('παλέτα: τα γράμματα διαβάζονται σε όλη τη διάρκεια του σούρουπου', async () => {
  const read = async (dark) => {
    const sky = { dark, snow: false };
    return contrast(await repaint('#666', 'poi_r1', 'text-color', sky), await repaint('rgba(255,255,255,0.8)', 'poi_r1', 'text-halo-color', sky));
  };
  const day = await read(0);
  for (let step = 1; step <= 10; step++) assert.ok((await read(step / 10)) >= day - 0.01, `σκοτάδι ${step / 10}: ${(await read(step / 10)).toFixed(2)}`);
});

test('παλέτα: με χιόνι ασπρίζουν τα πάρκα και όχι το νερό', async () => {
  const change = async (color, layer) => {
    const [before, after] = [await repaint(color, layer, 'fill-color', { dark: 0, snow: false }), await repaint(color, layer, 'fill-color', { dark: 0, snow: true })].map(rgb);
    return after[2] - before[2];
  };
  assert.ok((await change('#d8e8c8', 'park')) > 20);
  assert.equal(await change('rgb(158,189,255)', 'water'), 0);
});
