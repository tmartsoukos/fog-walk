import { Marker } from '../vendor/maplibre-gl.mjs';
import { compass, group, mercator } from './geo.js';
import { formatDistance } from './format.js';
import { KINDS } from './sights.js';
import { AREAS, SIGHTS } from './sights-data.js';

/** Ένα σχέδιο για κάθε είδος, γύρω από το (0, 0), περίπου 36 μονάδες πλατύ. */
const ICONS = {
  palace: '<path d="M-16 13h32M-15 7l-3-17 9 7 9-13 9 13 9-7-3 17z"/>',
  church: '<path d="M0-20v7M-3-17h6M-6 15V-3l6-10 6 10v18M-6 3l-10 4v8M6 3l10 4v8M-18 15h36M-2 15V8h4v7"/>',
  museum: '<path d="M-17-5L0-15 17-5zM-13 0v11M-4.500 0v11M4.500 0v11M13 0v11M-17 15h34"/>',
  ship: '<path d="M-17 7h34l-5 8h-24zM0 7v-25M-3-14C-11-9-14-4-14 2h11zM3-14c7 4 11 10 11 16H3z"/>',
  square: '<path d="M-15-15h30v30h-30zM-15-15l10 10M15-15L5-5M-15 15L-5 5M15 15L5 5"/><circle r="7"/>',
  statue: '<circle cy="-13" r="4"/><path d="M-5 5l1-10q4-3 8 0l1 10M-7 15V5H7v10M-12 15h24"/>',
  building: '<path d="M-13 15v-30H4v30M4-3h10v18M-17 15h34M-8-9h2M-3-9h2M-8-2h2M-3-2h2M-8 5h2M-3 5h2M9 3v1M9 9v1"/>',
  stage: '<path d="M-14-13q14 5 28 0v11Q14 12 0 16-14 12-14-2zM-8-3q3-3.500 6 0M2-3q3-3.500 6 0M-7 5q7 7 14 0"/>',
  park: '<path d="M0-18L-9-6h5l-8 11h24L4-6h5zM0 5v11M-7 16H7"/>',
  view: '<path d="M-18 13Q-6 2 3 8t15-1M-9 1a9 9 0 0 1 17 2M0-18v5M-15-11l3.500 3.500M15-11l-3.500 3.500"/>',
  bridge: '<path d="M-18 1h36M-12 14V-12M12 14V-12M-12-12Q0 10 12-12M-18-3l6-9M18-3l-6-9M-4 1v-4M4 1v-4"/>',
  fun: '<circle cy="-4" r="12"/><circle cy="-4" r="2"/><path d="M0-16V8M-12-4h24M-8.500-12.500L8.500 4.500M8.500-12.500L-8.500 4.500M-3-2l-6 18M3-2l6 18M-12 16h24"/>',
  alley: '<path d="M-17 15h9V7h7V-1h7v-8h7v24M-17 1v-17M17-16v31M-17-16l4 4M17-16l-4 4"/>',
};

const INK = { palace: 'red', church: 'blue', museum: 'red', ship: 'blue', square: 'ochre', statue: 'ochre', building: 'red', stage: 'blue', park: 'green', view: 'green', bridge: 'blue', fun: 'ochre', alley: 'ochre' };

/** Μικρή σταθερή κλίση, σαν να χτυπήθηκε με το χέρι. */
const tilt = (id) => ([...id].reduce((sum, c) => sum + c.charCodeAt(0) * 7, 0) % 23) - 11;

const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const stampDate = (t) => (t ? new Date(t).toLocaleDateString('el-GR', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '');

let arcs = 0;
/** Η σφραγίδα ενός αξιοθέατου που βρέθηκε: το τοπικό όνομα γύρω γύρω και η ημερομηνία κάτω. */
export function stampSvg(sight, t) {
  const id = `arc${arcs++}`;
  const size = Math.min(12.5, 235 / sight.local.length);
  return `<svg class="stamp ink-${INK[sight.kind]}" viewBox="-60 -60 120 120" aria-hidden="true" style="transform:rotate(${tilt(sight.id)}deg)">
    <defs><path id="${id}" d="M-37.900 21.500A43.500 43.500 0 1 1 37.900 21.500"/></defs>
    <circle r="57" class="rim"/><circle r="32"/>
    <text class="around" font-size="${size.toFixed(1)}"><textPath href="#${id}" startOffset="50%">${escape(sight.local)}</textPath></text>
    <g class="icon">${ICONS[sight.kind]}</g>
    <text class="date" y="45.500">${stampDate(t)}</text>
  </svg>`;
}

/** Το σήμα ενός αξιοθέατου, χωρίς γράμματα. */
const iconSvg = (sight, attributes) => `<svg ${attributes} viewBox="-30 -30 60 60" aria-hidden="true"><circle r="27"/><g class="icon">${ICONS[sight.kind]}</g></svg>`;

/** Το ίδιο σήμα ως αυτόνομη εικόνα, για να μπει σε καμβά. */
export async function iconImage(sight) {
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(`--${name}`).trim();
  const look = `xmlns="http://www.w3.org/2000/svg" width="120" height="120" fill="none" stroke="${color(`ink-${INK[sight.kind]}`)}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"`;
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(iconSvg(sight, look))}`;
  await image.decode();
  return image;
}

/** Η άδεια θέση για ένα αξιοθέατο που δεν έχει βρεθεί. */
const blankSvg = (sight) => `<svg class="stamp blank" viewBox="-60 -60 120 120" aria-hidden="true"><circle r="55"/><g class="icon">${ICONS[sight.kind]}</g></svg>`;

/**
 * Το άλμπουμ, ανά περιοχή.
 * @param found Map id -> {t}
 * @param onPick(sight) όταν πατηθεί μία θέση
 */
export function renderAlbum(container, found, onPick) {
  container.replaceChildren(
    ...Object.entries(AREAS).map(([area, title]) => {
      const sights = SIGHTS.filter((s) => s.area === area);
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      const count = document.createElement('span');
      heading.textContent = title;
      count.textContent = `${sights.filter((s) => found.has(s.id)).length} από ${sights.length}`;
      heading.append(count);
      const grid = document.createElement('div');
      grid.className = 'album';
      // Πρώτα όσα βρέθηκαν, με τη σειρά που βρέθηκαν.
      const when = (s) => (found.has(s.id) ? found.get(s.id).t ?? 0 : Infinity);
      for (const sight of [...sights].sort((a, b) => (when(a) === when(b) ? 0 : when(a) - when(b)))) {
        const slot = document.createElement('button');
        slot.type = 'button';
        const seen = found.get(sight.id);
        slot.innerHTML = seen ? stampSvg(sight, seen.t) : blankSvg(sight);
        const label = document.createElement('span');
        label.textContent = seen ? sight.name : KINDS[sight.kind];
        slot.append(label);
        if (!seen) {
          slot.className = 'unseen';
          slot.setAttribute('aria-label', `Δεν το έχεις βρει: ${KINDS[sight.kind]}`);
        }
        slot.onclick = () => onPick(sight);
        grid.append(slot);
      }
      section.append(heading, grid);
      return section;
    }),
  );
}

/** Πόσο μακριά και προς τα πού, ή «δίπλα σου». @param way όπως το επιστρέφει το toward */
export const whereIs = ({ meters, angle }) => (meters < 10 ? 'δίπλα σου' : `${formatDistance(meters)} ${compass(angle)}`);

/** Τα κοντινότερα κρυμμένα: τι είναι και πού, όχι ποιο είναι. @param ways όπως τα επιστρέφει το closestTo */
export function renderNear(container, ways, onPick) {
  container.replaceChildren(...ways.map((way) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = `${blankSvg(way.sight)}<strong></strong> <span></span>`;
    button.querySelector('strong').textContent = KINDS[way.sight.kind];
    button.querySelector('span').textContent = whereIs(way);
    button.onclick = () => onPick(way.sight);
    return button;
  }));
}

const FLASH = 1600; // ms, όσο το animation του .burst στο styles.css
const GAP = { near: 38, far: 26 }; // px: το μέγεθος που έχει το σήμα στο styles.css, και λίγος αέρας

/**
 * Τα σημάδια πάνω στον χάρτη: φως μέσα στην ομίχλη για τα κρυμμένα, σήμα για όσα βρέθηκαν.
 * Σήματα που θα έπεφταν το ένα πάνω στο άλλο μαζεύονται σε ένα, με τον αριθμό τους.
 */
export class SightMarks {
  #map;
  #marks = new Map();
  #found = new Map();
  #groups = new Map(); // id που φαίνεται -> όλα όσα εκπροσωπεί
  #goal = null;

  /** @param handlers {onPick(sight), onGroup(sights)} */
  constructor(map, { onPick, onGroup }) {
    this.#map = map;
    for (const sight of SIGHTS) {
      const element = document.createElement('button');
      element.type = 'button';
      element.tabIndex = -1; // το πληκτρολόγιο τα βρίσκει όλα στο άλμπουμ
      element.className = 'sight';
      element.dataset.id = sight.id;
      element.onclick = () => {
        const sights = this.#groups.get(sight.id) ?? [sight];
        if (sights.length > 1) onGroup(sights);
        else onPick(sight);
      };
      this.#marks.set(sight.id, element);
      new Marker({ element }).setLngLat(sight.at).addTo(map);
    }
    const container = map.getContainer();
    const scale = () => {
      container.classList.toggle('far', map.getZoom() < 14);
      container.classList.toggle('very-far', map.getZoom() < 11.5);
      this.#gather();
    };
    map.on('zoom', scale);
    scale();
  }

  update(found) {
    this.#found = found;
    for (const sight of SIGHTS) {
      const element = this.#marks.get(sight.id);
      const seen = found.has(sight.id);
      if (element.childElementCount && element.classList.contains('seen') === seen) continue;
      element.classList.toggle('seen', seen);
      delete element.dataset.count;
      element.innerHTML = seen ? `${iconSvg(sight, `class="ink-${INK[sight.kind]}"`)}<b hidden></b>` : '<i></i>';
      if (!seen) {
        element.classList.remove('tucked');
        element.setAttribute('aria-label', `Κρυμμένο αξιοθέατο: ${KINDS[sight.kind]}`);
      }
    }
    this.#gather();
  }

  /** Ξεχωρίζει το φως που διάλεξες για στόχο. @param id ή null */
  setGoal(id) {
    this.#marks.get(this.#goal)?.classList.remove('goal');
    this.#goal = id;
    this.#marks.get(id)?.classList.add('goal');
  }

  /** Το φως σκάει και η σφραγίδα χτυπά πάνω στον χάρτη. @param at [lon, lat] πού φαίνεται το φως */
  celebrate(sight, at) {
    const mark = this.#marks.get(sight.id);
    mark.classList.add('fresh');
    const element = Object.assign(document.createElement('div'), { className: 'burst', innerHTML: '<i></i><i></i>' });
    const flash = new Marker({ element }).setLngLat(at).addTo(this.#map);
    setTimeout(() => {
      flash.remove();
      mark.classList.remove('fresh');
    }, FLASH);
  }

  #gather() {
    const zoom = this.#map.getZoom();
    const world = 512 * 2 ** zoom;
    const points = SIGHTS.filter((s) => this.#found.has(s.id)).map((sight) => {
      const [x, y] = mercator(...sight.at);
      return { sight, x: x * world, y: y * world };
    });
    this.#groups = new Map(group(points, zoom < 14 ? GAP.far : GAP.near).map((g) => [g[0].sight.id, g.map((p) => p.sight)]));
    for (const { sight } of points) {
      const element = this.#marks.get(sight.id);
      const count = this.#groups.get(sight.id)?.length ?? 0;
      if (element.dataset.count === String(count)) continue;
      element.dataset.count = count;
      element.classList.toggle('tucked', !count);
      const badge = element.querySelector('b');
      badge.hidden = count < 2;
      badge.textContent = count;
      element.setAttribute('aria-label', count > 1 ? `${count} σφραγίδες εδώ` : sight.name);
    }
  }
}
