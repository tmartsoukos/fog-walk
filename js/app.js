import * as maplibregl from '../vendor/maplibre-gl.mjs';
import { compass, distance, pixelsPerMeter } from './geo.js';
import { filterTrack } from './filter.js';
import { FogLayer, FogSegment } from './fog.js';
import { formatClock, formatDay, formatDistance, formatDuration, formatShortDay, formatSpan, formatSteps } from './format.js';
import { buildGpx, parseGpx } from './gpx.js';
import { MapPalette } from './palette.js';
import { walkPicture } from './picture.js';
import { RouteLayer, boundsOf, sketchSvg } from './route.js';
import { KINDS, collect, metersTo, nearest } from './sights.js';
import { SIGHTS } from './sights-data.js';
import { darkness, isWinter, sunAltitude } from './sky.js';
import { Snow } from './snow.js';
import { SightMarks, iconImage, renderAlbum, stampSvg } from './stamps.js';
import { Pedometer } from './steps.js';
import { Store } from './store.js';
import { Tracker, toFix } from './tracker.js';
import { Walker } from './walker.js';

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const STOCKHOLM = { lon: 18.0707, lat: 59.325, zoom: 14 };
const WALK_ZOOM = 16;
const ME_OFFSET = -80; // px πάνω από το κέντρο, γιατί το κάτω μέρος σκεπάζει τον χάρτη
const MAX_POINTS = 500; // ανά τμήμα, ώστε κάθε αποθήκευση να μένει μικρή
const THIN_AFTER = 10_000; // ms από την έναρξη ώσπου το πάνελ της βόλτας να γίνει λεπτή γραμμή

const $ = (id) => document.getElementById(id);
const tracks = new Map();
let store, map, fog, route, me, marks, palette, snow;
let found = new Map(); // σφραγίδες: id αξιοθέατου -> {t, trackId}
let walk = null; // η βόλτα που γράφεται τώρα
let viewing = null; // η βόλτα που δείχνει η σύνοψη
let following = false;
let target = null; // πού κοιτάει ή πηγαίνει τώρα ο χάρτης {lon, lat, zoom}
let inPocket = false;

/* ---------- Μηνύματα ---------- */

let toastTimer;
function toast(text, { action, onAction, sticky = false } = {}) {
  const box = $('toast');
  box.querySelector('p').textContent = text;
  const button = box.querySelector('button');
  button.hidden = !action;
  button.textContent = action ?? '';
  button.onclick = () => {
    box.hidden = true;
    onAction();
  };
  // Μέσα σε ανοιχτό φύλλο το μήνυμα πρέπει να μπει κι αυτό στο ίδιο επίπεδο.
  (document.querySelector('dialog[open]') ?? document.body).append(box);
  box.hidden = false;
  clearTimeout(toastTimer);
  if (!sticky) toastTimer = setTimeout(() => (box.hidden = true), action ? 9000 : 7000);
}

/* ---------- Χάρτης ---------- */

function savedView() {
  try {
    return { ...STOCKHOLM, ...JSON.parse(localStorage.getItem('view')) };
  } catch {
    return STOCKHOLM;
  }
}

function createMap() {
  const view = savedView();
  map = new maplibregl.Map({
    container: 'map',
    style: STYLE,
    center: [view.lon, view.lat],
    zoom: view.zoom,
    minZoom: 2,
    maxZoom: 19,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    renderWorldCopies: false,
    attributionControl: false,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
  map.on('style.load', () => {
    // Με κλειστή κλίση τα τρισδιάστατα κτίρια μόνο κοστίζουν μπαταρία.
    if (map.getLayer('building-3d')) map.removeLayer('building-3d');
    if (map.getLayer('building')) map.setLayerZoomRange('building', 13, 24);
  });
  // Η αναφορά στο OpenStreetMap φαίνεται στην αρχή και μετά μαζεύεται στο (i).
  setTimeout(() => {
    const credit = document.querySelector('.maplibregl-ctrl-attrib');
    credit?.removeAttribute('open');
    credit?.classList.remove('maplibregl-compact-show');
  }, 6000);
  map.on('dragstart', () => {
    setFollowing(false);
    if (walk) setThin(true); // κοιτάς τον χάρτη, άρα το πάνελ κάνει χώρο
  });
  map.on('moveend', () => {
    const { lng, lat } = map.getCenter();
    localStorage.setItem('view', JSON.stringify({ lon: lng, lat, zoom: map.getZoom() }));
  });
  fog = new FogLayer(map);
  route = new RouteLayer(map);
  palette = new MapPalette(map);
  marks = new SightMarks(map, { onPick: pickSight, onGroup: openGroup });
  me = new Walker(map);
}

/* ---------- Ώρα και εποχή ---------- */

/** Ο χάρτης σκοτεινιάζει με τον ήλιο εκεί που βρίσκεσαι, και τον χειμώνα χιονίζει. */
function updateSky() {
  const { lng, lat } = map.getCenter();
  const place = me.position ?? { lon: lng, lat };
  const now = Date.now();
  const dark = Math.round(darkness(sunAltitude(now, place)) * 10) / 10; // λίγα βήματα, όχι συνεχές βάψιμο
  const winter = isWinter(now, place.lat);
  palette.set({ dark, snow: winter });
  fog.setDarkness(dark);
  snow.set(winter && !inPocket);
  document.documentElement.toggleAttribute('data-night', dark > 0.5);
  document.documentElement.toggleAttribute('data-winter', winter);
  document.querySelector('meta[name="theme-color"]').content = dark > 0.5 ? '#3a4854' : '#96a1a5';
}

function setFollowing(value) {
  following = value;
  target = null;
  $('locate').setAttribute('aria-pressed', value);
}

function showMe({ lon, lat }) {
  me.moveTo({ lon, lat }, { glide: !inPocket });
  if (!following || inPocket) return;
  // Το πρώτο στίγμα φέρνει τον χάρτη κοντά. Μετά το zoom είναι δικό σου.
  if (!target) return centerOn(lon, lat, Math.max(map.getZoom(), WALK_ZOOM));
  // Μικρές μετακινήσεις δεν αξίζουν συνεχή κίνηση του χάρτη. Η σύγκριση γίνεται με τον
  // προορισμό και όχι με την τωρινή θέα, που μπορεί να είναι στη μέση μιας κίνησης.
  const zoom = map.isZooming() ? target.zoom : map.getZoom();
  if (distance(target, { lon, lat }) * pixelsPerMeter(lat, zoom) > 40) centerOn(lon, lat, zoom);
}

function centerOn(lon, lat, zoom) {
  target = { lon, lat, zoom };
  map.easeTo({ center: [lon, lat], zoom, offset: [0, ME_OFFSET], duration: 700 });
}

function locate() {
  if (walk) {
    setFollowing(true);
    if (me.position) showMe(me.position);
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const fix = toFix(position);
      showMe(fix);
      centerOn(fix.lon, fix.lat, Math.max(map.getZoom(), WALK_ZOOM));
    },
    (error) => {
      if (error.code === 1) explainPermission();
      else toast('Δεν βρέθηκε σήμα GPS. Δοκίμασε ξανά σε ανοιχτό χώρο.');
    },
    { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5000 },
  );
}

function explainPermission() {
  const how = isIos()
    ? 'Ρυθμίσεις, Απόρρητο και ασφάλεια, Υπηρεσίες τοποθεσίας, Ιστότοποι Safari, και διάλεξε «Κατά τη χρήση».'
    : 'κράτα πατημένο το εικονίδιο του app, Πληροφορίες, Άδειες, και επίτρεψε την τοποθεσία.';
  toast(`Το app δεν έχει άδεια για την τοποθεσία σου. Για να τη δώσεις: ${how}`, { sticky: true });
}

/* ---------- Σφραγίδες ---------- */

const formatStamps = (n) => (n === 1 ? '1 νέα σφραγίδα' : `${n} νέες σφραγίδες`);
let foundTimer;
let fresh = []; // όσες δεν έχουν φανεί ακόμα στην οθόνη

/** Οι σφραγίδες βγαίνουν ξανά από όλες τις βόλτες, άρα ακολουθούν κάθε εισαγωγή και διαγραφή. */
async function refreshStamps() {
  const { segments } = await store.load();
  found = collect(segments, SIGHTS);
  renderStamps();
}

function renderStamps() {
  marks.update(found);
  $('stamp-count').textContent = `${found.size} από ${SIGHTS.length}`;
  if ($('stamps').open) renderAlbum($('album'), found, pickSight);
}

/** Κοιτά αν τα νέα κομμάτια της βόλτας πέρασαν δίπλα από κάτι. */
function discover(pieces) {
  const news = collect(pieces, SIGHTS.filter((s) => !found.has(s.id)));
  if (!news.size) return;
  for (const [id, visit] of news) found.set(id, visit);
  fresh.push(...SIGHTS.filter((s) => news.has(s.id)));
  renderStamps();
  navigator.vibrate?.([60, 90, 140]);
  if (inPocket) $('pocket-stamps').textContent = formatStamps(fresh.length);
  else announceStamps();
}

function announceStamps() {
  if (!fresh.length) return;
  const sight = fresh.at(-1);
  const names = fresh.map((s) => s.name).reverse();
  $('found-stamp').innerHTML = stampSvg(sight, found.get(sight.id)?.t);
  $('found-title').textContent = names.length === 1 ? 'Νέα σφραγίδα' : formatStamps(names.length);
  $('found-names').textContent = names.length < 3 ? names.join(' και ') : `${names[0]} και άλλες ${names.length - 1}`;
  $('found').onclick = () => {
    const single = fresh.length === 1;
    dismissFound();
    if (single) openStamp(sight);
    else openStamps();
  };
  $('found').hidden = false;
  me.cheer();
  clearTimeout(foundTimer);
  foundTimer = setTimeout(dismissFound, 12_000);
}

function dismissFound() {
  clearTimeout(foundTimer);
  $('found').hidden = true;
  fresh = [];
}

function openStamps() {
  $('toast').hidden = true;
  dismissFound();
  renderAlbum($('album'), found, pickSight);
  $('stamps').showModal();
}

function openStamp(sight) {
  const { t } = found.get(sight.id);
  $('stamp-art').innerHTML = stampSvg(sight, t);
  $('stamp-name').textContent = sight.name;
  $('stamp-when').textContent = t ? `Πέρασες πρώτη φορά ${formatDay(t)}` : 'Από βόλτα χωρίς ημερομηνία';
  $('stamp-note').textContent = sight.note;
  $('stamp-show').onclick = () => {
    $('stamp').close();
    showSight(sight);
  };
  $('stamp').showModal();
}

function showSight({ at: [lon, lat] }) {
  $('stamps').close();
  setFollowing(false);
  centerOn(lon, lat, Math.max(map.getZoom(), WALK_ZOOM));
}

/** Πάτημα σε αξιοθέατο, στον χάρτη ή στο άλμπουμ. Ένα κρυμμένο λέει μόνο τι είναι και πόσο μακριά. */
function pickSight(sight) {
  if (found.has(sight.id)) return openStamp(sight);
  if ($('stamps').open) showSight(sight);
  const far = me.position ? `, ${formatDistance(metersTo(sight, me.position.lon, me.position.lat))} από σένα` : '';
  toast(`Κάτι κρύβεται εδώ: ${KINDS[sight.kind].toLowerCase()}${far}. Πέρασε δίπλα του για να το βρεις.`);
}

/** Μαζεμένες σφραγίδες: ο χάρτης πλησιάζει ώσπου να χωρίσουν. */
function openGroup(sights) {
  const lon = sights.map((s) => s.at[0]);
  const lat = sights.map((s) => s.at[1]);
  setFollowing(false);
  fitTo([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], 17.5);
}

/** Μία φορά, σε όποιον είχε το app πριν από τις σφραγίδες. */
function introduceStamps() {
  if (localStorage.getItem('stamps')) return;
  localStorage.setItem('stamps', '1');
  if ($('welcome').open || !$('toast').hidden) return;
  if (found.size) toast(`Οι βόλτες σου έδωσαν ήδη ${found.size === 1 ? '1 σφραγίδα' : `${found.size} σφραγίδες`} από αξιοθέατα.`, { action: 'Δες τις', onAction: openStamps });
  else toast('Κάτι φέγγει μέσα στην ομίχλη. Πέρασε δίπλα του και παίρνεις τη σφραγίδα του.');
}

/* ---------- Καταγραφή ---------- */

const STATUS = {
  searching: 'Ψάχνω σήμα GPS…',
  waiting: 'Γράφει. Σε λίγο ανοίγει ο χάρτης.',
  ok: 'Γράφει.',
  weak: 'Αδύναμο σήμα GPS. Θα συνεχίσει μόλις βελτιωθεί.',
  vehicle: 'Πολύ γρήγορα για περπάτημα. Ο χάρτης θα ανοίγει ξανά όταν περπατήσεις.',
};

const tracker = new Tracker({
  onFix: showMe,
  onPoints: savePoints,
  onStatus: (status) => {
    walk.status = status;
    if ($('status').textContent !== STATUS[status]) $('status').textContent = STATUS[status];
    renderGuide();
  },
  onGap: (from, to) =>
    toast(`Από ${formatClock(from)} έως ${formatClock(to)} δεν γράφτηκε διαδρομή, γιατί έκλεισε η οθόνη ή άνοιξες άλλο app. Τώρα συνεχίζει.`),
  onDenied: () => {
    stopWalk({ quiet: true });
    explainPermission();
  },
  onAwake: (awake) => {
    if (!awake) toast('Το κινητό δεν αφήνει το app να κρατήσει την οθόνη ανοιχτή. Κλείσε την εξοικονόμηση ενέργειας, ή βάλε το αυτόματο κλείδωμα στο «Ποτέ» για όσο περπατάς.', { sticky: true });
  },
});

const pedometer = new Pedometer((count) => {
  walk.track.steps ??= 0; // υπάρχει αισθητήρας, άρα τα βήματα μετριούνται
  if (count && walk.status !== 'vehicle') {
    walk.track.steps += count;
    if (inPocket) me.stir();
    else me.walk(1500);
  }
  renderWalk();
});

function startWalk() {
  const now = Date.now();
  const current = {
    startedAt: now,
    track: { id: crypto.randomUUID(), key: `live:${now}`, source: 'live', name: '', startedAt: now, endedAt: now, meters: 0, open: true },
    segment: null,
    segmentCount: 0,
    last: null,
    timer: setInterval(renderWalk, 1000),
  };
  walk = current;
  navigator.storage?.persist?.().catch(() => {});
  $('toast').hidden = true;
  showPanel();
  setThin(false);
  thinTimer = setTimeout(setThin, THIN_AFTER, true);
  setFollowing(true);
  const sensor = Pedometer.allow();
  tracker.start(sensor);
  sensor.then((allowed) => {
    if (walk !== current) return;
    if (allowed) pedometer.start();
    else if ($('toast').hidden) toast('Χωρίς άδεια για την κίνηση, τα βήματα υπολογίζονται περίπου, από την απόσταση.');
  });
  renderWalk();
}

async function savePoints(points) {
  const { track } = walk;
  const touched = new Set();
  const pieces = [];
  for (const p of points) {
    const before = p.breakBefore || !walk.last ? [] : [walk.last.lon, walk.last.lat, walk.last.t];
    pieces.push({ trackId: track.id, pts: [...before, p.lon, p.lat, p.t] });
    if (!walk.segment || p.breakBefore) newSegment();
    else if (walk.segment.pts.length >= MAX_POINTS * 3) {
      newSegment(true);
      append(walk.last);
    }
    if (!p.breakBefore && walk.last) {
      track.meters += distance(walk.last, p);
      me.face(walk.last, p);
    }
    append(p);
    walk.last = p;
    track.endedAt = p.t;
    touched.add(walk.segment);
  }
  tracks.set(track.id, track);
  discover(pieces);
  // Χωρίς αισθητήρα το ανθρωπάκι περπατά όσο έρχονται νέα σημεία.
  if (track.steps === undefined && !inPocket) me.walk(6000);
  else me.stir();
  renderWalk();
  try {
    await store.saveTrackWithSegments(track, [...touched]);
  } catch {
    toast('Η βόλτα δεν αποθηκεύεται. Ελευθέρωσε χώρο στο κινητό.', { sticky: true });
  }
}

function newSegment(continues = false) {
  const { track } = walk;
  walk.segment = { id: segmentId(track.id, walk.segmentCount++), trackId: track.id, continues, pts: [] };
}

function append(p) {
  walk.segment.pts.push(p.lon, p.lat, p.t);
  fog.extend(walk.segment.id, p.lon, p.lat);
}

const segmentId = (trackId, index) => `${trackId}:${String(index).padStart(5, '0')}`;

function stopWalk({ quiet = false } = {}) {
  tracker.stop();
  pedometer.stop();
  me.stand();
  clearInterval(walk.timer);
  const { track } = walk;
  walk = null;
  setFollowing(false);
  if (tracks.has(track.id)) {
    delete track.open;
    track.endedAt = Date.now();
    store.saveTrack(track);
    viewWalk(track, { fresh: true });
  } else {
    showPanel();
    if (!quiet) toast('Δεν γράφτηκε διαδρομή. Περπάτησε λίγο σε ανοιχτό χώρο πριν πατήσεις τέλος.');
  }
  renderTotals();
}

/** Κάτω φαίνεται πάντα ένα από τα τρία: σύνοψη μίας βόλτας, καταγραφή, ή η αρχική κατάσταση. */
function showPanel() {
  $('summary').hidden = !viewing;
  $('recording').hidden = Boolean(viewing) || !walk;
  $('idle').hidden = Boolean(viewing || walk);
}

let thinTimer;
/** Το πάνελ της βόλτας, σαν λεπτή γραμμή ή ανοιχτό με βήματα και κουμπιά. */
function setThin(thin) {
  clearTimeout(thinTimer);
  $('recording').classList.toggle('thin', thin);
  $('walk-bar').setAttribute('aria-expanded', !thin);
}

/** Κάτω από τα νούμερα: ό,τι θέλει προσοχή, αλλιώς προς τα πού είναι το κοντινότερο κρυμμένο αξιοθέατο. */
function renderGuide() {
  const near = walk.status === 'ok' ? nearest(SIGHTS.filter((s) => !found.has(s.id)), me.position, walk.aim) : null;
  walk.aim = near?.sight.id;
  $('status').hidden = Boolean(near);
  $('guide').hidden = !near;
  if (!near) return;
  const beside = near.meters < 10;
  $('guide-text').textContent = beside ? 'Κάτι κρύβεται δίπλα σου' : `Κάτι κρύβεται ${formatDistance(near.meters)} ${compass(near.angle)}`;
  $('guide-arrow').style.visibility = beside ? 'hidden' : '';
  $('guide-arrow').style.transform = `rotate(${Math.round(near.angle)}deg)`;
}

function renderWalk() {
  if (!walk) return;
  $('walk-distance').textContent = $('pocket-distance').textContent = formatDistance(walk.track.meters);
  $('walk-steps').textContent = formatSteps([walk.track], '~');
  $('pocket-steps').textContent = formatSteps([walk.track]);
  if (!inPocket) $('walk-time').textContent = formatDuration(Date.now() - walk.startedAt);
}

/* ---------- Λειτουργία τσέπης ---------- */

let dimTimer, holdTimer;

function enterPocket() {
  inPocket = true;
  me.stand();
  dismissFound();
  setThin(true); // βγαίνοντας θα θες τον χάρτη
  $('pocket-stamps').textContent = '';
  updateSky();
  $('map').style.visibility = 'hidden'; // χωρίς σχεδίαση χάρτη, λιγότερη μπαταρία
  $('pocket').hidden = false;
  $('panel').inert = true;
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  wakePocket();
}

function leavePocket() {
  inPocket = false;
  clearTimeout(dimTimer);
  $('pocket').hidden = true;
  $('panel').inert = false;
  $('map').style.visibility = '';
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  fog.draw();
  renderWalk();
  updateSky();
  announceStamps();
  if (me.position) showMe(me.position);
}

function wakePocket() {
  $('pocket').classList.remove('dark-out');
  clearTimeout(dimTimer);
  dimTimer = setTimeout(() => $('pocket').classList.add('dark-out'), 6000);
}

function setupPocket() {
  const unlock = $('pocket-unlock');
  const release = () => {
    clearTimeout(holdTimer);
    unlock.classList.remove('holding');
  };
  $('pocket').addEventListener('pointerdown', wakePocket);
  $('pocket').addEventListener('contextmenu', (e) => e.preventDefault());
  $('pocket').addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  unlock.addEventListener('pointerdown', () => {
    unlock.classList.add('holding');
    holdTimer = setTimeout(() => {
      release();
      leavePocket();
    }, 2000);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) unlock.addEventListener(type, release);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inPocket) leavePocket();
  });
}

/* ---------- Οι βόλτες μου ---------- */

function renderTotals() {
  const today = new Date(Date.now()).toDateString();
  const all = [...tracks.values()];
  const recent = all.filter((t) => t.startedAt && new Date(t.startedAt).toDateString() === today);
  for (const [id, list] of [['today', recent], ['total', all]]) {
    $(id).textContent = formatDistance(list.reduce((sum, t) => sum + t.meters, 0));
    $(`${id}-steps`).textContent = formatSteps(list, '~');
  }
}

const nameOf = (track) => track.name || (track.startedAt ? formatDay(track.startedAt) : 'Χωρίς ημερομηνία');

function renderWalks() {
  const sorted = [...tracks.values()].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  $('walk-list').replaceChildren(...sorted.map((track) => {
    const recording = track.id === walk?.track.id;
    let when = 'Από αρχείο GPX';
    if (recording) when = 'Γράφεται τώρα';
    else if (track.startedAt) when = track.name ? formatShortDay(track.startedAt) : formatClock(track.startedAt);

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'open';
    open.innerHTML = `${sketchSvg(linesOf(track.id))}<span class="text"><strong></strong><span class="detail"></span></span><span class="km"></span>`;
    open.querySelector('strong').textContent = nameOf(track);
    open.querySelector('.detail').textContent = `${when}, ${formatSteps([track], '~')}`;
    open.querySelector('.km').textContent = formatDistance(track.meters);
    open.onclick = () => {
      $('walks').close();
      if (!recording) return viewWalk(track);
      closeView();
      setFollowing(false);
      fitTo(boundsOf(linesOf(track.id)));
    };
    const item = document.createElement('li');
    item.append(open);
    return item;
  }));
  $('no-walks').hidden = tracks.size > 0;
  $('backup').hidden = $('backup-info').hidden = tracks.size === 0;
  const last = Number(localStorage.getItem('backupAt'));
  $('backup-state').textContent = last ? `Τελευταίο: ${formatShortDay(last)}` : 'Χωρίς αντίγραφο';
  $('backup-info').textContent = last
    ? `Τελευταίο αντίγραφο: ${formatDay(last)}.`
    : 'Αν σβήσεις το app ή τα δεδομένα του browser, οι βόλτες χάνονται. Το αντίγραφο τις επαναφέρει από το «Πρόσθεσε αρχείο GPX».';
}

function openWalks() {
  $('toast').hidden = true;
  $('files').open = tracks.size === 0;
  renderWalks();
  $('walks').showModal();
}

/** Οι γραμμές μίας βόλτας στον χάρτη, με τη σειρά που γράφτηκαν. */
const linesOf = (trackId) =>
  [...fog.segments]
    .filter(([id]) => id.startsWith(`${trackId}:`))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, line]) => line);

/** Δείχνει ολόκληρη μια περιοχή, στο μέρος του χάρτη που δεν σκεπάζει το πάνελ. */
function fitTo(bounds, maxZoom = WALK_ZOOM) {
  const panel = document.querySelector('#panel section:not([hidden])').offsetHeight;
  const top = innerHeight - panel < 360 ? 70 : 100; // το ανθρωπάκι στέκεται πάνω από το τέλος της διαδρομής
  map.fitBounds(bounds, { padding: { top, bottom: panel + 30, left: 40, right: 80 }, maxZoom, duration: 900 });
}

/* ---------- Σύνοψη μίας βόλτας ---------- */

/** Η διαδρομή στον χάρτη, και από κάτω τα νούμερα, οι σφραγίδες και ό,τι μπορείς να κάνεις με αυτή. */
function viewWalk(track, { fresh = false } = {}) {
  viewing = track;
  dismissFound();
  $('toast').hidden = true;
  $('summary-saved').hidden = !fresh;
  renderSummary();
  showPanel();
  setFollowing(false);
  const lines = linesOf(track.id);
  route.show(lines);
  fitTo(boundsOf(lines));
}

function closeView() {
  if (!viewing) return;
  viewing = null;
  route.show([]);
  showPanel();
  if (!walk) return;
  setFollowing(true);
  if (me.position) showMe(me.position);
}

/** Οι σφραγίδες που πήρες πρώτη φορά σε αυτή τη βόλτα. */
const stampsOf = (track) => SIGHTS.filter((s) => found.get(s.id)?.trackId === track.id);

function detailsOf(track) {
  const time = track.startedAt && track.endedAt > track.startedAt ? `, ${formatSpan(track.endedAt - track.startedAt)}` : '';
  return `${formatSteps([track])}${time}`;
}

function renderSummary() {
  const track = viewing;
  $('summary-title').textContent = nameOf(track);
  const day = track.name && track.startedAt ? `${formatDay(track.startedAt)}, ` : '';
  $('summary-when').textContent = track.startedAt ? `${day}${formatClock(track.startedAt)} έως ${formatClock(track.endedAt)}` : 'Από αρχείο GPX χωρίς ώρες';
  $('summary-distance').textContent = formatDistance(track.meters);
  $('summary-details').textContent = detailsOf(track);
  const stamps = stampsOf(track);
  $('summary-stamps').hidden = !stamps.length;
  $('summary-count').textContent = formatStamps(stamps.length);
  $('summary-strip').replaceChildren(...stamps.map((sight) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', sight.name);
    button.innerHTML = stampSvg(sight, found.get(sight.id).t);
    button.onclick = () => openStamp(sight);
    return button;
  }));
}

function askName() {
  $('name').value = viewing.name;
  $('name').placeholder = nameOf({ ...viewing, name: '' });
  $('naming').showModal();
}

function saveName() {
  viewing.name = $('name').value.trim();
  store.saveTrack(viewing);
  renderSummary();
}

/** Ετοιμάζει την εικόνα και τη δείχνει. Φεύγει από το κινητό μόνο αν πατηθεί το κουμπί. */
async function openPicture() {
  const track = viewing;
  const image = $('picture-image');
  const button = $('picture-send');
  image.hidden = button.disabled = true;
  $('picture-note').textContent = 'Ετοιμάζω την εικόνα…';
  $('picture').showModal();
  try {
    const blob = await walkPicture({
      style: map.getStyle(),
      lines: linesOf(track.id),
      dark: fog.dark,
      title: nameOf(track),
      distance: formatDistance(track.meters),
      details: detailsOf(track),
      icons: await Promise.all(stampsOf(track).map(iconImage)),
    });
    if (!$('picture').open || viewing !== track) return;
    const day = new Date(track.startedAt ?? Date.now()).toISOString().slice(0, 10);
    const file = new File([blob], `fog-walk-${day}.jpg`, { type: blob.type });
    URL.revokeObjectURL(image.src);
    image.src = URL.createObjectURL(file);
    image.hidden = button.disabled = false;
    $('picture-note').textContent = 'Δείχνει από πού ξεκίνησες και πού σταμάτησες.';
    button.onclick = async () => {
      if (await send(file)) $('picture').close();
    };
  } catch (error) {
    console.error(error);
    $('picture-note').textContent = 'Η εικόνα δεν φτιάχτηκε. Κλείσε και δοκίμασε ξανά.';
  }
}

async function deleteWalk(track) {
  const { segments } = await store.load();
  const own = segments.filter((s) => s.trackId === track.id);
  await store.deleteTrack(track.id);
  tracks.delete(track.id);
  fog.remove(`${track.id}:`);
  closeView();
  refresh();
  await refreshStamps();
  toast('Η βόλτα διαγράφηκε.', {
    action: 'Αναίρεση',
    onAction: async () => {
      await store.saveTrackWithSegments(track, own);
      addToMap(track, own);
      refresh();
      await refreshStamps();
    },
  });
}

function addToMap(track, segments) {
  tracks.set(track.id, track);
  for (const s of segments) fog.set(s.id, new FogSegment(s.pts));
  fog.draw();
}

function refresh() {
  renderTotals();
  renderWalks();
}

/* ---------- Αρχεία GPX ---------- */

async function importFiles(files) {
  const known = new Set([...tracks.values()].map((t) => t.key));
  const added = [];
  let duplicates = 0;
  let vehicles = 0;
  const failed = [];
  for (const file of files) {
    try {
      const { own, tracks: found } = parseGpx(await file.text());
      for (const { name, key, steps, segments } of found) {
        if (known.has(key)) {
          duplicates++;
          continue;
        }
        const lines = own ? segments : filterTrack(segments);
        if (!lines.length) {
          vehicles++;
          continue;
        }
        const track = await saveImported(name, key, lines, steps);
        known.add(key);
        added.push(track);
      }
    } catch (error) {
      failed.push(`${file.name}: ${error.message}`);
    }
  }
  refresh();
  await refreshStamps();
  const parts = [];
  if (added.length) {
    const meters = added.reduce((sum, t) => sum + t.meters, 0);
    parts.push(`${added.length === 1 ? 'Προστέθηκε 1 βόλτα' : `Προστέθηκαν ${added.length} βόλτες`}, ${formatDistance(meters)}`);
    $('walks').close();
    closeView();
    setFollowing(false);
    fitTo(boundsOf(added.flatMap((t) => linesOf(t.id))));
  }
  if (duplicates) parts.push(duplicates === 1 ? 'Μία βόλτα υπάρχει ήδη.' : `${duplicates} βόλτες υπάρχουν ήδη.`);
  if (vehicles) parts.push('Μια διαδρομή δεν προστέθηκε, γιατί έγινε με όχημα και όχι με τα πόδια.');
  parts.push(...failed);
  toast(parts.join(' '));
}

async function saveImported(name, key, lines, steps) {
  const id = crypto.randomUUID();
  const segments = [];
  let meters = 0;
  for (const line of lines) {
    for (let i = 0; i < line.length; i += MAX_POINTS) {
      const chunk = line.slice(Math.max(0, i - 1), i + MAX_POINTS); // ξεκινά από το τελευταίο του προηγούμενου
      segments.push({ id: segmentId(id, segments.length), trackId: id, continues: i > 0, pts: chunk.flatMap((p) => [p.lon, p.lat, p.t]) });
    }
    for (let i = 1; i < line.length; i++) meters += distance(line[i - 1], line[i]);
  }
  const track = { id, key, source: 'gpx', name, startedAt: lines[0][0].t, endedAt: lines.at(-1).at(-1).t, meters };
  if (steps !== undefined) track.steps = steps;
  await store.saveTrackWithSegments(track, segments);
  addToMap(track, segments);
  return track;
}

async function backup() {
  const { segments } = await store.load();
  const lines = new Map([...tracks.keys()].map((id) => [id, []]));
  for (const s of segments.sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const points = [];
    for (let i = 0; i < s.pts.length; i += 3) points.push({ lon: s.pts[i], lat: s.pts[i + 1], t: s.pts[i + 2] });
    const own = lines.get(s.trackId);
    if (!own) continue;
    if (s.continues) own.at(-1).push(...points.slice(1));
    else own.push(points);
  }
  const gpx = buildGpx([...tracks.values()].map((t) => ({ key: t.key, name: t.name, steps: t.steps, lines: lines.get(t.id) })));
  const day = new Date(Date.now()).toISOString().slice(0, 10);
  const file = new File([gpx], `fog-walk-${day}.gpx`, { type: 'application/gpx+xml' });
  if (!(await send(file))) return;
  localStorage.setItem('backupAt', Date.now());
  renderWalks();
}

/** Ανοίγει το μενού κοινοποίησης του κινητού, ή κατεβάζει το αρχείο. @returns false αν το μενού έκλεισε */
async function send(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error.name === 'AbortError') return false;
    }
  }
  download(file);
  return true;
}

function download(file) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/* ---------- Εγκατάσταση ---------- */

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function setupWelcome() {
  if (!isInstalled()) {
    const steps = isIos()
      ? ['Άνοιξε τη σελίδα στο Safari και πάτα κοινοποίηση.', 'Διάλεξε «Προσθήκη στην οθόνη Αφετηρίας».', 'Συνέχισε από το νέο εικονίδιο.']
      : ['Άνοιξε τη σελίδα στο Chrome και πάτα τις τρεις τελείες.', 'Διάλεξε «Προσθήκη στην αρχική οθόνη».', 'Συνέχισε από το νέο εικονίδιο.'];
    $('install-steps').replaceChildren(...steps.map((s) => Object.assign(document.createElement('li'), { textContent: s })));
    $('install-why').textContent = isIos()
      ? 'Οι βόλτες που γράφεις μέσα στο Safari δεν μεταφέρονται στο εικονίδιο.'
      : 'Έτσι ανοίγει σαν κανονικό app, και χωρίς ίντερνετ.';
    $('install').hidden = false;
    addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      $('install-steps').hidden = true;
      $('install-now').hidden = false;
      $('install-now').onclick = () => event.prompt();
    });
  }
  if (localStorage.getItem('welcomed')) return;
  $('welcome').showModal();
  $('welcome').addEventListener('close', () => localStorage.setItem('welcomed', '1'));
}

/* ---------- Εκκίνηση ---------- */

async function main() {
  setupWelcome();
  setupPocket();
  createMap();
  snow = new Snow($('snow'));
  updateSky();
  setInterval(updateSky, 60_000);
  document.addEventListener('visibilitychange', updateSky);
  store = await Store.open();
  const data = await store.load();
  for (const track of data.tracks) tracks.set(track.id, track);
  for (const s of data.segments) fog.set(s.id, new FogSegment(s.pts));
  fog.draw();

  const interrupted = data.tracks.filter((t) => t.open);
  for (const track of interrupted) {
    delete track.open;
    store.saveTrack(track);
  }
  if (interrupted.length) {
    toast(`Η τελευταία βόλτα σταμάτησε στις ${formatClock(interrupted.at(-1).endedAt)}, όταν έκλεισε το app. Ό,τι είχε γραφτεί υπάρχει.`);
  }
  renderTotals();
  found = collect(data.segments, SIGHTS);
  renderStamps();

  $('start').onclick = startWalk;
  $('stop').onclick = () => stopWalk();
  $('locate').onclick = locate;
  $('enter-pocket').onclick = enterPocket;
  $('recording').addEventListener('pointerdown', () => clearTimeout(thinTimer));
  $('recording').addEventListener('click', (event) => {
    if (!event.target.closest('.pair')) setThin(!$('recording').classList.contains('thin'));
  });
  $('summary-close').onclick = closeView;
  $('share').onclick = openPicture;
  $('delete').onclick = () => deleteWalk(viewing);
  $('rename').onclick = askName;
  $('naming-form').onsubmit = saveName;
  $('naming-cancel').onclick = () => $('naming').close();
  $('open-stamps').onclick = openStamps;
  $('open-walks').onclick = openWalks;
  $('backup').onclick = backup;
  $('gpx-file').onchange = async (event) => {
    const files = [...event.target.files];
    event.target.value = '';
    if (files.length) await importFiles(files);
  };
  introduceStamps();
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
main().catch((error) => {
  console.error(error);
  toast('Το app δεν μπόρεσε να ανοίξει τα δεδομένα του. Κλείσε την ιδιωτική περιήγηση και δοκίμασε ξανά.', { sticky: true });
});
