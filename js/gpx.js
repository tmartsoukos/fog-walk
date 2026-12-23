// Τα δικά μας αρχεία αναγνωρίζονται από το creator και επαναφέρονται χωρίς φίλτρο.
const CREATOR = 'fog-walk';
const NAMESPACE = 'https://tmartsoukos.github.io/fog-walk/';

const childText = (node, tag) => {
  for (const c of node.children) if (c.localName === tag) return c.textContent.trim();
  return '';
};

/**
 * @returns {{own: boolean, tracks: {name: string, key: string, steps?: number, rest?: number, drawn?: number[], segments: {lon, lat, t}[][]}[]}}
 *   rest: ms παύσης, drawn: ποια segments σχεδιάστηκαν με το χέρι
 */
export function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const gpx = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length || gpx.localName !== 'gpx') {
    throw new Error('Το αρχείο δεν είναι GPX.');
  }
  const own = gpx.getAttribute('creator') === CREATOR;
  const tracks = [];
  for (const trk of gpx.getElementsByTagNameNS('*', 'trk')) {
    const parts = [...trk.getElementsByTagNameNS('*', 'trkseg')]
      .map((seg) => ({
        points: [...seg.getElementsByTagNameNS('*', 'trkpt')].map(readPoint).filter(Boolean),
        drawn: own && seg.getElementsByTagNameNS(NAMESPACE, 'drawn').length > 0,
      }))
      .filter(({ points }) => points.length);
    if (!parts.length) continue;
    const segments = parts.map(({ points }) => points);
    const track = {
      name: childText(trk, 'name'),
      key: (own && childText(trk, 'desc')) || fingerprint(segments),
      segments,
    };
    for (const name of own ? ['steps', 'rest'] : []) {
      const value = parseInt(trk.getElementsByTagNameNS(NAMESPACE, name)[0]?.textContent, 10);
      if (value >= 0) track[name] = value;
    }
    const drawn = parts.flatMap((part, i) => (part.drawn ? [i] : []));
    if (drawn.length) track.drawn = drawn;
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

/** @param {{key: string, name: string, steps?: number, rest?: number, drawn?: number[], lines: {lon, lat, t}[][]}[]} tracks */
export function buildGpx(tracks) {
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${CREATOR}" xmlns="http://www.topografix.com/GPX/1/1">`,
  ];
  for (const track of tracks) {
    out.push(`<trk><name>${escape(track.name)}</name><desc>${escape(track.key)}</desc>`);
    const extras = ['steps', 'rest'].filter((name) => track[name] !== undefined).map((name) => `<${name} xmlns="${NAMESPACE}">${track[name]}</${name}>`);
    if (extras.length) out.push(`<extensions>${extras.join('')}</extensions>`);
    for (const [i, line] of track.lines.entries()) {
      out.push('<trkseg>');
      for (const p of line) {
        const time = p.t == null ? '' : `<time>${new Date(p.t).toISOString()}</time>`;
        out.push(`<trkpt lat="${p.lat}" lon="${p.lon}">${time}</trkpt>`);
      }
      if (track.drawn?.includes(i)) out.push(`<extensions><drawn xmlns="${NAMESPACE}"/></extensions>`);
      out.push('</trkseg>');
    }
    out.push('</trk>');
  }
  out.push('</gpx>');
  return out.join('\n');
}
