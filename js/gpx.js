// Τα δικά μας αρχεία αναγνωρίζονται από το creator και επαναφέρονται χωρίς φίλτρο.
const CREATOR = 'fog-walk';
const NAMESPACE = 'https://tmartsoukos.github.io/fog-walk/';

const childText = (node, tag) => {
  for (const c of node.children) if (c.localName === tag) return c.textContent.trim();
  return '';
};

/** @returns {{own: boolean, tracks: {name: string, key: string, steps?: number, segments: {lon, lat, t}[][]}[]}} */
export function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const gpx = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length || gpx.localName !== 'gpx') {
    throw new Error('Το αρχείο δεν είναι GPX.');
  }
  const own = gpx.getAttribute('creator') === CREATOR;
  const tracks = [];
  for (const trk of gpx.getElementsByTagNameNS('*', 'trk')) {
    const segments = [...trk.getElementsByTagNameNS('*', 'trkseg')]
      .map((seg) => [...seg.getElementsByTagNameNS('*', 'trkpt')].map(readPoint).filter(Boolean))
      .filter((seg) => seg.length);
    if (!segments.length) continue;
    const track = {
      name: childText(trk, 'name'),
      key: (own && childText(trk, 'desc')) || fingerprint(segments),
      segments,
    };
    const steps = own ? parseInt(trk.getElementsByTagNameNS(NAMESPACE, 'steps')[0]?.textContent, 10) : NaN;
    if (steps >= 0) track.steps = steps;
    tracks.push(track);
  }
  if (!tracks.length) throw new Error('Το αρχείο δεν περιέχει διαδρομή.');
  return { own, tracks };
}

function readPoint(node) {
  const lon = parseFloat(node.getAttribute('lon'));
  const lat = parseFloat(node.getAttribute('lat'));
  if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 85)) return null;
  const t = Date.parse(childText(node, 'time'));
  return { lon, lat, t: Number.isNaN(t) ? null : t };
}

function fingerprint(segments) {
  const first = segments[0][0];
  const last = segments.at(-1).at(-1);
  const count = segments.reduce((n, s) => n + s.length, 0);
  return ['gpx', first.t, last.t, count, first.lon.toFixed(5), first.lat.toFixed(5)].join(':');
}

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** @param {{key: string, name: string, steps?: number, lines: {lon, lat, t}[][]}[]} tracks */
export function buildGpx(tracks) {
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${CREATOR}" xmlns="http://www.topografix.com/GPX/1/1">`,
  ];
  for (const track of tracks) {
    out.push(`<trk><name>${escape(track.name)}</name><desc>${escape(track.key)}</desc>`);
    if (track.steps !== undefined) out.push(`<extensions><steps xmlns="${NAMESPACE}">${track.steps}</steps></extensions>`);
    for (const line of track.lines) {
      out.push('<trkseg>');
      for (const p of line) {
        const time = p.t == null ? '' : `<time>${new Date(p.t).toISOString()}</time>`;
        out.push(`<trkpt lat="${p.lat}" lon="${p.lon}">${time}</trkpt>`);
      }
      out.push('</trkseg>');
    }
    out.push('</trk>');
  }
  out.push('</gpx>');
  return out.join('\n');
}
