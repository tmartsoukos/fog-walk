const RAD = Math.PI / 180;
const J2000 = Date.UTC(2000, 0, 1, 12);

/** Ύψος του ήλιου πάνω από τον ορίζοντα, σε μοίρες. Ακρίβεια λίγων λεπτών της ώρας. */
export function sunAltitude(t, { lat, lon }) {
  const d = (t - J2000) / 86_400_000;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const ecliptic = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const tilt = 23.439 * RAD;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(ecliptic));
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic));
  const hour = (280.46061837 + 360.98564736629 * d + lon) * RAD - ascension;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(declination) + Math.cos(lat * RAD) * Math.cos(declination) * Math.cos(hour)) / RAD;
}

const DUSK = 1; // μοίρες: εδώ αρχίζει να σκοτεινιάζει
const NIGHT = -8; // και εδώ είναι πια νύχτα

/** 0 όσο είναι μέρα, 1 όταν είναι νύχτα, ενδιάμεσα στο σούρουπο και στην αυγή. */
export function darkness(altitude) {
  const x = Math.min(1, Math.max(0, (DUSK - altitude) / (DUSK - NIGHT)));
  return x * x * (3 - 2 * x);
}

const MIN_SNOW_LATITUDE = 30;

/** Χειμώνας με το ημερολόγιο του κάθε ημισφαιρίου. Δεν είναι πρόγνωση καιρού. */
export function isWinter(t, lat) {
  if (Math.abs(lat) < MIN_SNOW_LATITUDE) return false;
  const month = new Date(t).getUTCMonth();
  return lat > 0 ? month === 11 || month < 2 : month >= 5 && month <= 7;
}
