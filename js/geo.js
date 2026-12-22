const EARTH_RADIUS = 6371008.8;
const EARTH_CIRCUMFERENCE = 40075016.686;
const RAD = Math.PI / 180;

/** Απόσταση σε μέτρα (haversine). */
export function distance(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Πόσα px του χάρτη αντιστοιχούν σε ένα μέτρο. Ο κόσμος έχει πλάτος 512 px στο zoom 0. */
export const pixelsPerMeter = (lat, zoom) => (512 * 2 ** zoom) / (EARTH_CIRCUMFERENCE * Math.cos(lat * RAD));

/** Web Mercator με τιμές 0..1, όπως τη χρησιμοποιεί ο χάρτης. */
export function mercator(lon, lat) {
  const s = Math.sin(lat * RAD);
  return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}
