import * as maplibregl from '../vendor/maplibre-gl.mjs';
import { compass, distance, pixelsPerMeter } from './geo.js';
import { filterTrack } from './filter.js';
import { FogLayer, FogSegment } from './fog.js';
import { formatClock, formatDay, formatDistance, formatDuration, formatPeriod, formatShortDay, formatSpan, formatSteps } from './format.js';
import { gapsOf, joinStrokes, lengthOf, withTimes } from './gaps.js';
import { buildGpx, parseGpx } from './gpx.js';
import { countDays, sameJourney } from './journey.js';
import { MapPalette } from './palette.js';
import { drawPicture } from './picture.js';
import { pinchAcross } from './pinch.js';
import { RouteLayer, boundsOf, sketchSvg } from './route.js';
import { KINDS, collect, metersTo, nearest, toward } from './sights.js';
import { SIGHTS } from './sights-data.js';
import { Sketch } from './sketch.js';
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
const FAR_ZOOM = 12; // από πιο μακριά το «Πού είμαι» πλησιάζει, αλλιώς κρατά το zoom σου
const RESUME_WITHIN = 12 * 3600_000; // ms, μια πιο παλιά βόλτα δεν συνεχίζεται, κλείνει

const $ = (id) => document.getElementById(id);
const tracks = new Map();
let store, map, fog, route, me, marks, palette, snow, sketch;
let found = new Map(); // σφραγίδες: id αξιοθέατου -> {t, trackId}
let walk = null; // η βόλτα που γράφεται τώρα
let viewing = null; // η βόλτα που δείχνει η σύνοψη
let filling = null; // το κενό που σχεδιάζεται τώρα
let goal = localStorage.getItem('goal'); // id του αξιοθέατου που διάλεξες για τον οδηγό
let following = false;
let touching = false; // ένα δάχτυλο κινεί τον χάρτη αυτή τη στιγμή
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
  map.on('dragstart', ({ originalEvent }) => {
    if (!(originalEvent?.touches?.length > 1)) setFollowing(false); // με δύο δάχτυλα ζουμάρεις, δεν φεύγεις
    if (walk && !walk.track.pausedAt) setThin(true); // κοιτάς τον χάρτη, άρα το πάνελ κάνει χώρο
  });
  map.on('moveend', ({ originalEvent }) => {
    const { lng, lat } = map.getCenter();
    localStorage.setItem('view', JSON.stringify({ lon: lng, lat, zoom: map.getZoom() }));
    if (originalEvent && following && me.position && !inView(me.position)) setFollowing(false);
  });
  const area = map.getCanvasContainer();
  for (const type of ['touchstart', 'touchend', 'touchcancel']) {
    area.addEventListener(type, ({ touches }) => (touching = [...touches].some((t) => area.contains(t.target))), { passive: true });
  }
  pinchAcross(map, () => (following ? me.position : null));
  fog = new FogLayer(map);
  route = new RouteLayer(map);
  palette = new MapPalette(map);
  marks = new SightMarks(map, { onPick: pickSight, onGroup: openGroup });
  marks.setGoal(goal);
  me = new Walker(map);
  sketch = new Sketch(map, renderDrawing);
}

/** Αν ένα σημείο φαίνεται στο μέρος του χάρτη που δεν σκεπάζει το πάνελ. */
function inView({ lon, lat }) {
  const { x, y } = map.project([lon, lat]);
  return x > 0 && y > 0 && x < innerWidth && y < innerHeight - panelHeight();
}
const panelHeight = () => document.querySelector('#panel section:not([hidden])').offsetHeight;

let zoomGoal = null;
/** Ένα βήμα zoom από τα κουμπιά. Γρήγορα πατήματα προστίθενται, δεν περιμένουν την κίνηση. */
function zoomBy(step) {
  const from = map.isZooming() && zoomGoal !== null ? zoomGoal : map.getZoom();
  zoomGoal = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), from + step));
  if (following && me.position) centerOn(me.position.lon, me.position.lat, zoomGoal);
  else map.easeTo({ zoom: zoomGoal, duration: 300 });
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
  if (!following || inPocket || touching) return; // μια κίνηση του χάρτη τώρα θα σκάλωνε το zoom των δαχτύλων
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
  if (walk && !walk.track.pausedAt) {
    // Πρώτα στη μέση με το δικό σου zoom. Αν είσαι ήδη εκεί, κοντά.
    const zoom = following || map.getZoom() < FAR_ZOOM ? Math.max(map.getZoom(), WALK_ZOOM) : map.getZoom();
    setFollowing(true);
    if (me.position) centerOn(me.position.lon, me.position.lat, zoom);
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
  if (found.has(goal)) setGoal(null); // τον βρήκες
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

/**
 * Πάτημα σε αξιοθέατο, στον χάρτη ή στο άλμπουμ. Ένα κρυμμένο γίνεται ο στόχος του οδηγού,
 * και λέει μόνο τι είναι και πόσο μακριά. Δεύτερο πάτημα στον χάρτη αφαιρεί τον στόχο.
 */
function pickSight(sight) {
  if (found.has(sight.id)) return openStamp(sight);
  const fromAlbum = $('stamps').open;
  if (fromAlbum) showSight(sight);
  const previous = goal;
  if (previous === sight.id && !fromAlbum) {
    setGoal(null);
    return toast('Ο οδηγός δείχνει ξανά το κοντινότερο κρυμμένο αξιοθέατο.');
  }
  setGoal(sight.id);
  const far = me.position ? `, ${formatDistance(metersTo(sight, me.position.lon, me.position.lat))} από σένα` : '';
  const when = walk ? 'Ο οδηγός δείχνει προς τα εκεί.' : 'Ο οδηγός θα δείχνει προς τα εκεί στη βόλτα σου.';
  toast(`Στόχος: ${KINDS[sight.kind].toLowerCase()}${far}. ${when}`, { action: 'Άκυρο', onAction: () => setGoal(previous === sight.id ? null : previous) });
}

function setGoal(id) {
  goal = id;
  if (id) localStorage.setItem('goal', id);
  else localStorage.removeItem('goal');
  marks.setGoal(id);
  if (walk) renderGuide();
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
    renderGuide();
  },
  onGap: (from, to) => {
    walk.track.lost = true; // ώσπου να έρθει το επόμενο σημείο
    toast(`Από ${formatClock(from)} έως ${formatClock(to)} δεν γράφτηκε διαδρομή, γιατί έκλεισε η οθόνη ή άνοιξες άλλο app. Τώρα συνεχίζει, και στο τέλος μπορείς να σχεδιάσεις ό,τι λείπει.`);
  },
  onDenied: () => {
    if (tracks.has(walk.track.id)) pauseWalk();
    else stopWalk({ quiet: true });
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
  takeWalk({ id: crypto.randomUUID(), key: `live:${now}`, source: 'live', name: '', startedAt: now, endedAt: now, meters: 0, open: true });
  navigator.storage?.persist?.().catch(() => {});
  record();
}

/** @param segmentCount πόσα τμήματα έχει ήδη, αν είναι βόλτα που συνεχίζεται */
function takeWalk(track, segmentCount = 0) {
  walk = { track, segment: null, segmentCount, last: null, timer: setInterval(renderWalk, 1000) };
}

/** Αρχίζει να γράφει, είτε η βόλτα είναι νέα είτε συνεχίζεται. */
function record() {
  const current = walk;
  $('toast').hidden = true;
  showPanel();
  setThin(false);
  thinTimer = setTimeout(setThin, THIN_AFTER, true);
  setFollowing(true);
  const sensor = Pedometer.allow();
  tracker.start(sensor);
  sensor.then((allowed) => {
    if (walk !== current || current.track.pausedAt) return;
    if (allowed) pedometer.start();
    else if ($('toast').hidden) toast('Χωρίς άδεια για την κίνηση, τα βήματα υπολογίζονται περίπου, από την απόσταση.');
  });
  renderWalk();
}

function pauseWalk() {
  const { track } = walk;
  tracker.stop();
  pedometer.stop();
  me.stand();
  track.pausedAt = Date.now();
  if (tracks.has(track.id)) store.saveTrack(track);
  showPaused();
}

function resumeWalk() {
  const { track } = walk;
  track.rest = (track.rest ?? 0) + Math.max(0, Date.now() - track.pausedAt);
  delete track.pausedAt;
  delete walk.question;
  if (tracks.has(track.id)) store.saveTrack(track);
  record();
}

function showPaused() {
  setFollowing(false);
  showPanel();
  setThin(false);
  renderGuide();
  renderWalk();
}

/** Μια βόλτα που κόπηκε επειδή έκλεισε το app περιμένει σε παύση, ώσπου να πεις αν συνεχίζεται. */
function askToResume(track, segments) {
  const ids = segments.filter((s) => s.trackId === track.id).map((s) => parseInt(s.id.split(':').at(-1), 10));
  takeWalk(track, Math.max(...ids) + 1);
  walk.question = track.pausedAt ? `Σε παύση από τις ${formatClock(track.pausedAt)}.` : `Στις ${formatClock(track.endedAt)} έκλεισε το app.`;
  if (!track.pausedAt) track.lost = true;
  track.pausedAt ??= track.endedAt;
  showPaused();
}

/** Πόση ώρα περπατήθηκε, χωρίς τις παύσεις. */
const timeOf = ({ startedAt, endedAt, rest = 0 }) => endedAt - startedAt - rest;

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
    delete track.lost;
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
    closeTrack(track, track.pausedAt ?? Date.now());
    viewWalk(track, { fresh: true });
  } else {
    showPanel();
    if (!quiet) toast('Δεν γράφτηκε διαδρομή. Περπάτησε λίγο σε ανοιχτό χώρο πριν πατήσεις τέλος.');
  }
  renderTotals();
}

function closeTrack(track, endedAt) {
  delete track.open;
  delete track.pausedAt;
  track.endedAt = endedAt;
  store.saveTrack(track);
}

/** Κάτω φαίνεται πάντα ένα από τα τέσσερα: σχεδίαση, σύνοψη μίας βόλτας, καταγραφή, ή η αρχική κατάσταση. */
function showPanel() {
  $('drawing').hidden = !filling;
  $('summary').hidden = !viewing || Boolean(filling);
  $('recording').hidden = Boolean(viewing) || !walk;
  $('idle').hidden = Boolean(viewing || walk);
  const paused = Boolean(walk?.track.pausedAt);
  $('recording').classList.toggle('paused', paused);
  $('enter-pocket').hidden = paused;
  $('pause').className = paused ? 'primary' : 'secondary';
  $('pause').textContent = paused ? 'Συνέχισε' : 'Παύση';
}

let thinTimer;
/** Το πάνελ της βόλτας, σαν λεπτή γραμμή ή ανοιχτό με βήματα και κουμπιά. */
function setThin(thin) {
  clearTimeout(thinTimer);
  $('recording').classList.toggle('thin', thin);
  $('walk-bar').setAttribute('aria-expanded', !thin);
}

/** Τι λέει το πάνελ όσο δεν δείχνει ο οδηγός. */
function statusText() {
  if (walk.question) return `Συνεχίζεις την ίδια βόλτα; ${walk.question}`;
  if (walk.track.pausedAt) return `Σε παύση από τις ${formatClock(walk.track.pausedAt)}.`;
  return STATUS[walk.status] ?? '';
}

/** Προς τα πού δείχνει ο οδηγός: τον στόχο σου, αλλιώς το κοντινότερο κρυμμένο αξιοθέατο. */
function guideTo() {
  if (walk.status !== 'ok' || walk.track.pausedAt || !me.position) return null;
  const chosen = SIGHTS.find((s) => s.id === goal);
  return chosen ? toward(chosen, me.position) : nearest(SIGHTS.filter((s) => !found.has(s.id)), me.position, walk.aim);
}

/** Κάτω από τα νούμερα: ό,τι θέλει προσοχή, αλλιώς ο οδηγός. */
function renderGuide() {
  const near = guideTo();
  const text = statusText();
  if ($('status').textContent !== text) $('status').textContent = text; // ίδιο κείμενο δεν ξαναδιαβάζεται δυνατά
  walk.aim = near?.sight.id;
  $('status').hidden = Boolean(near);
  $('guide').hidden = !near;
  if (!near) return;
  const beside = near.meters < 10;
  const mine = near.sight.id === goal;
  const where = `${formatDistance(near.meters)} ${compass(near.angle)}`;
  $('guide').classList.toggle('goal', mine);
  if (mine) $('guide-text').textContent = beside ? 'Ο στόχος σου είναι δίπλα σου' : `Στόχος: ${where}`;
  else $('guide-text').textContent = beside ? 'Κάτι κρύβεται δίπλα σου' : `Κάτι κρύβεται ${where}`;
  $('guide-arrow').style.visibility = beside ? 'hidden' : '';
  $('guide-arrow').style.transform = `rotate(${Math.round(near.angle)}deg)`;
}

function renderWalk() {
  if (!walk) return;
  $('walk-distance').textContent = $('pocket-distance').textContent = formatDistance(walk.track.meters);
  $('walk-steps').textContent = formatSteps([walk.track], '~');
  $('pocket-steps').textContent = formatSteps([walk.track]);
  if (!inPocket) $('walk-time').textContent = formatDuration(timeOf({ ...walk.track, endedAt: walk.track.pausedAt ?? Date.now() }));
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
    if (recording) when = track.pausedAt ? 'Σε παύση' : 'Γράφεται τώρα';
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
  $('journey').hidden = tracks.size < 2; // μία βόλτα έχει τη δική της εικόνα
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
  const panel = panelHeight();
  const top = innerHeight - panel < 360 ? 70 : 100; // το ανθρωπάκι στέκεται πάνω από το τέλος της διαδρομής
  map.fitBounds(bounds, { padding: { top, bottom: panel + 30, left: 40, right: 80 }, maxZoom, duration: 900 });
}

/* ---------- Σύνοψη μίας βόλτας ---------- */

/** Η διαδρομή στον χάρτη, και από κάτω τα νούμερα, οι σφραγίδες και ό,τι μπορείς να κάνεις με αυτή. */
async function viewWalk(track, { fresh = false } = {}) {
  viewing = track;
  dismissFound();
  $('toast').hidden = true;
  $('summary-saved').hidden = !fresh;
  $('summary-gap').hidden = $('summary-drawn').hidden = true;
  renderSummary();
  showPanel();
  setFollowing(false);
  const lines = linesOf(track.id);
  route.show(lines);
  await renderGaps();
  if (viewing === track && !filling) fitTo(boundsOf(lines)); // τώρα που το πάνελ έχει το τελικό του ύψος
}

function closeView() {
  if (!viewing) return;
  viewing = null;
  route.show([]);
  showPanel();
  if (!walk || walk.track.pausedAt) return;
  setFollowing(true);
  if (me.position) showMe(me.position);
}

/** Οι σφραγίδες που πήρες πρώτη φορά σε αυτή τη βόλτα. */
const stampsOf = (track) => SIGHTS.filter((s) => found.get(s.id)?.trackId === track.id);

function detailsOf(track) {
  const time = track.startedAt && timeOf(track) > 0 ? `, ${formatSpan(timeOf(track))}` : '';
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

/* ---------- Συμπλήρωση κενού ---------- */

/** Λέει αν λείπει κάτι από τη διαδρομή, και πόση σχεδιάστηκε με το χέρι. */
async function renderGaps() {
  const track = viewing;
  const segments = await store.segmentsOf(track.id);
  if (viewing !== track) return;
  // Πρώτα το μεγαλύτερο κενό. Το τέλος που λείπει δεν έχει μήκος, οπότε έρχεται τελευταίο.
  const [gap] = gapsOf(segments, track).sort((a, b) => (b.meters ?? 0) - (a.meters ?? 0));
  $('summary-gap').hidden = !gap;
  if (gap) {
    $('summary-gap').querySelector('span').textContent = gap.to ? `Κενό ${formatDistance(gap.meters)}` : 'Λείπει το τέλος;';
    $('summary-gap').querySelector('button').onclick = () => startDrawing(gap);
  }
  $('summary-drawn').hidden = !track.drawn;
  if (track.drawn) {
    $('summary-drawn').querySelector('span').textContent = `Σχεδιασμένα ${formatDistance(track.drawn)}`;
    $('summary-drawn').querySelector('button').onclick = () => removeDrawn(track, segments.filter((s) => s.drawn));
  }
}

function startDrawing(gap) {
  filling = gap;
  $('toast').hidden = true;
  sketch.start();
  showPanel();
  renderDrawing();
  const ends = gap.to ? [gap.from, gap.to] : [gap.from];
  fitTo(boundsOf([new FogSegment(ends.flatMap((p) => [p.lon, p.lat, p.t]))]), 17);
}

function stopDrawing() {
  sketch.stop();
  filling = null;
  showPanel();
}

/** Η γραμμή όπως είναι ως τώρα. Όσο δεν έχει φτάσει στην άλλη άκρη, τη συνεχίζει μια ευθεία. */
function renderDrawing() {
  const line = joinStrokes(sketch.strokes, filling);
  const drew = sketch.strokes.length > 0;
  $('drawing-note').hidden = drew;
  $('drawing-row').hidden = !drew;
  $('drawing-length').textContent = formatDistance(lengthOf(line));
  $('drawing-save').disabled = !drew;
  const own = linesOf(viewing.id);
  const after = own.indexOf(fog.segments.get(filling.after));
  own.splice(after + 1, 0, new FogSegment(line.flatMap((p) => [p.lon, p.lat, null]), true));
  route.show(own, filling.to ? [filling.from, filling.to] : [filling.from]);
}

async function saveDrawing() {
  if (!filling) return; // δεύτερο πάτημα
  const track = viewing;
  const { after, from, to } = filling;
  const line = withTimes(joinStrokes(sketch.strokes, filling), from.t, to ? to.t : track.endedAt);
  const segment = { id: `${after}+`, trackId: track.id, continues: false, drawn: true, pts: line.flatMap((p) => [p.lon, p.lat, p.t]) };
  stopDrawing();
  const meters = lengthOf(line);
  track.meters += meters;
  track.drawn = (track.drawn ?? 0) + meters;
  await store.saveTrackWithSegments(track, [segment]);
  addToMap(track, [segment]);
  await refreshWalk(track);
  toast('Το κομμάτι μπήκε στη βόλτα.', { action: 'Αναίρεση', onAction: () => removeDrawn(track, [segment]) });
}

async function removeDrawn(track, segments) {
  const present = segments.filter((s) => fog.segments.has(s.id)); // κενό αν σβήστηκαν ήδη
  if (!present.length) return;
  const meters = present.reduce((sum, { pts }) => sum + lengthOf(pointsOf(pts)), 0);
  track.meters -= meters;
  track.drawn -= meters;
  if (track.drawn < 1) delete track.drawn;
  for (const { id } of present) fog.segments.delete(id);
  fog.draw();
  await store.removeSegments(track, present.map((s) => s.id));
  await refreshWalk(track);
}

/** Μετά από αλλαγή στη διαδρομή μίας βόλτας, αλλάζουν σφραγίδες, σύνολα και ό,τι φαίνεται. */
async function refreshWalk(track) {
  renderTotals();
  await refreshStamps();
  if (viewing === track) await viewWalk(track);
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

const iconsOf = (sights) => Promise.all(sights.map(iconImage));

function openWalkPicture() {
  const track = viewing;
  openPicture({
    lines: linesOf(track.id),
    title: nameOf(track),
    distance: formatDistance(track.meters),
    details: detailsOf(track),
    sights: stampsOf(track),
    day: track.startedAt ?? Date.now(),
    note: 'Δείχνει από πού ξεκίνησες και πού σταμάτησες.',
  });
}

/** Μία εικόνα με όλες τις βόλτες του ταξιδιού. Βόλτες από άλλη χώρα θα έκαναν τον χάρτη μια κουκκίδα. */
function openJourney() {
  const walks = [...tracks.values()].map((track) => {
    const [[west, south], [east, north]] = boundsOf(linesOf(track.id));
    return { track, lon: (west + east) / 2, lat: (south + north) / 2 };
  });
  const journey = sameJourney(walks);
  const ids = new Set(journey.map((t) => t.id));
  const sights = SIGHTS.filter((s) => ids.has(found.get(s.id)?.trackId));
  const dates = journey.filter((t) => t.startedAt).map((t) => t.startedAt);
  const days = countDays(journey);
  const away = tracks.size - journey.length;
  openPicture({
    lines: journey.flatMap((t) => linesOf(t.id)),
    many: true,
    title: dates.length ? `Το ταξίδι μου, ${formatPeriod(Math.min(...dates), Math.max(...dates))}` : 'Το ταξίδι μου',
    distance: formatDistance(journey.reduce((sum, t) => sum + t.meters, 0)),
    details: [
      days && (days === 1 ? '1 μέρα' : `${days} μέρες`),
      formatSteps(journey),
      sights.length && (sights.length === 1 ? '1 σφραγίδα' : `${sights.length} σφραγίδες`),
    ].filter(Boolean).join(', '),
    sights,
    day: Date.now(),
    note: `Δείχνει κάθε δρόμο που περπάτησες.${away ? ` Έμεινε έξω ${away === 1 ? '1 βόλτα' : `${away} βόλτες`} από άλλη περιοχή.` : ''}`,
  });
}

let pictureJob;
/** Ετοιμάζει την εικόνα και τη δείχνει. Φεύγει από το κινητό μόνο αν πατηθεί το κουμπί. */
async function openPicture({ sights, day, note, ...content }) {
  const job = (pictureJob = {});
  const image = $('picture-image');
  const button = $('picture-send');
  image.hidden = button.disabled = true;
  $('picture-note').textContent = 'Ετοιμάζω την εικόνα…';
  $('picture').showModal();
  try {
    const blob = await drawPicture({ ...content, style: map.getStyle(), dark: fog.dark, icons: await iconsOf(sights) });
    if (!$('picture').open || pictureJob !== job) return;
    const file = new File([blob], `fog-walk-${content.many ? 'taxidi-' : ''}${new Date(day).toISOString().slice(0, 10)}.jpg`, { type: blob.type });
    URL.revokeObjectURL(image.src);
    image.src = URL.createObjectURL(file);
    image.alt = `Χάρτης με τη διαδρομή. ${content.title}: ${content.distance}, ${content.details}`;
    image.hidden = button.disabled = false;
    $('picture-note').textContent = note;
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
  for (const s of segments) fog.set(s.id, new FogSegment(s.pts, s.drawn));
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
      for (const { name, key, segments, ...extras } of found) {
        if (known.has(key)) {
          duplicates++;
          continue;
        }
        const lines = own ? segments : filterTrack(segments);
        if (!lines.length) {
          vehicles++;
          continue;
        }
        const track = await saveImported(name, key, lines, extras);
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

/** @param extras {steps, rest, drawn} από δικό μας αντίγραφο. drawn: ποιες γραμμές σχεδιάστηκαν με το χέρι */
async function saveImported(name, key, lines, { steps, rest, drawn = [] }) {
  const id = crypto.randomUUID();
  const segments = [];
  for (const [n, line] of lines.entries()) {
    for (let i = 0; i < line.length; i += MAX_POINTS) {
      const chunk = line.slice(Math.max(0, i - 1), i + MAX_POINTS); // ξεκινά από το τελευταίο του προηγούμενου
      const segment = { id: segmentId(id, segments.length), trackId: id, continues: i > 0, pts: chunk.flatMap((p) => [p.lon, p.lat, p.t]) };
      if (drawn.includes(n)) segment.drawn = true;
      segments.push(segment);
    }
  }
  const total = (list) => list.reduce((sum, line) => sum + lengthOf(line), 0);
  const track = { id, key, source: 'gpx', name, startedAt: lines[0][0].t, endedAt: lines.at(-1).at(-1).t, meters: total(lines) };
  if (steps !== undefined) track.steps = steps;
  if (rest !== undefined) track.rest = rest;
  if (drawn.length) track.drawn = total(lines.filter((_, n) => drawn.includes(n)));
  await store.saveTrackWithSegments(track, segments);
  addToMap(track, segments);
  return track;
}

function pointsOf(pts) {
  const points = [];
  for (let i = 0; i < pts.length; i += 3) points.push({ lon: pts[i], lat: pts[i + 1], t: pts[i + 2] });
  return points;
}

async function backup() {
  const { segments } = await store.load();
  const content = new Map([...tracks.values()].map(({ id, key, name, steps, rest }) => [id, { key, name, steps, rest, drawn: [], lines: [] }]));
  for (const s of segments.sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const own = content.get(s.trackId);
    if (!own) continue;
    if (s.continues) {
      own.lines.at(-1).push(...pointsOf(s.pts).slice(1));
      continue;
    }
    if (s.drawn) own.drawn.push(own.lines.length);
    own.lines.push(pointsOf(s.pts));
  }
  const gpx = buildGpx([...content.values()]);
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
  for (const s of data.segments) fog.set(s.id, new FogSegment(s.pts, s.drawn));
  fog.draw();
  found = collect(data.segments, SIGHTS);
  renderStamps();

  const interrupted = data.tracks.filter((t) => t.open).sort((a, b) => a.startedAt - b.startedAt);
  const last = interrupted.at(-1);
  const stoppedAt = (track) => track.pausedAt ?? track.endedAt;
  const recent = last && Date.now() - stoppedAt(last) < RESUME_WITHIN;
  for (const track of interrupted) if (track !== last || !recent) closeTrack(track, stoppedAt(track));
  if (recent) askToResume(last, data.segments);
  else if (last) toast(`Η τελευταία βόλτα σταμάτησε στις ${formatClock(last.endedAt)}, όταν έκλεισε το app. Ό,τι είχε γραφτεί υπάρχει.`);
  renderTotals();

  $('start').onclick = startWalk;
  $('stop').onclick = () => stopWalk();
  $('pause').onclick = () => (walk.track.pausedAt ? resumeWalk() : pauseWalk());
  $('locate').onclick = locate;
  $('zoom-in').onclick = () => zoomBy(1);
  $('zoom-out').onclick = () => zoomBy(-1);
  $('enter-pocket').onclick = enterPocket;
  $('recording').addEventListener('pointerdown', () => clearTimeout(thinTimer));
  $('recording').addEventListener('click', (event) => {
    if (!event.target.closest('.pair')) setThin(!$('recording').classList.contains('thin'));
  });
  $('summary-close').onclick = closeView;
  $('share').onclick = openWalkPicture;
  $('journey').onclick = openJourney;
  $('drawing-undo').onclick = () => sketch.undo();
  $('drawing-save').onclick = saveDrawing;
  $('drawing-cancel').onclick = () => {
    stopDrawing();
    viewWalk(viewing);
  };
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
