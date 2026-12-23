// Άλλαξε το VERSION σε κάθε δημοσίευση. Η νέα έκδοση ισχύει από το επόμενο άνοιγμα,
// ποτέ στη μέση μιας βόλτας.
const VERSION = '7';
const SHELL = `shell-${VERSION}`;
const MAP = 'map';
const MAX_MAP_FILES = 1500;
const TILE_HOST = 'tiles.openfreemap.org';

const FILES = [
  './',
  'styles.css',
  'manifest.webmanifest',
  'js/animal.js',
  'js/app.js',
  'js/creatures.js',
  'js/filter.js',
  'js/flurry.js',
  'js/fog.js',
  'js/footprints.js',
  'js/format.js',
  'js/gaps.js',
  'js/geo.js',
  'js/globe.js',
  'js/gpx.js',
  'js/journey.js',
  'js/palette.js',
  'js/picture.js',
  'js/pinch.js',
  'js/route.js',
  'js/settings.js',
  'js/sheets.js',
  'js/sights-data.js',
  'js/sights.js',
  'js/sketch.js',
  'js/sky.js',
  'js/snow.js',
  'js/sound.js',
  'js/stamps.js',
  'js/steps.js',
  'js/store.js',
  'js/toast.js',
  'js/tracker.js',
  'js/walker.js',
  'vendor/maplibre-gl.mjs',
  'vendor/maplibre-gl-worker.mjs',
  'vendor/maplibre-gl.css',
  'vendor/commissioner-greek.woff2',
  'vendor/commissioner-latin.woff2',
  'icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('shell-') && n !== SHELL).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === location.origin) {
    if (url.href.startsWith(self.registration.scope)) event.respondWith(fromShell(request));
  } else if (url.host === TILE_HOST) {
    // Το style και ο κατάλογος αλλάζουν. Τα tiles, οι γραμματοσειρές και τα εικονίδια όχι.
    const changes = url.pathname.startsWith('/styles/') || url.pathname === '/planet';
    event.respondWith(changes ? freshOrCached(request) : cachedOrFetched(request));
  }
});

async function fromShell(request) {
  const cache = await caches.open(SHELL);
  const target = request.mode === 'navigate' ? './' : request;
  return (await cache.match(target, { ignoreSearch: true })) ?? fetch(request);
}

async function freshOrCached(request) {
  const cache = await caches.open(MAP);
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(5000) });
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

let writes = 0;
async function cachedOrFetched(request) {
  const cache = await caches.open(MAP);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    cache.put(request, response.clone()).catch(() => {});
    if (++writes % 50 === 0) trim(cache);
  }
  return response;
}

async function trim(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_MAP_FILES)).map((k) => cache.delete(k)));
}
