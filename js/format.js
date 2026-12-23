import { estimateSteps } from './steps.js';

export const formatDistance = (m) =>
  m < 995
    ? `${Math.round(m / 10) * 10} μ.`
    : `${(m / 1000).toLocaleString('el-GR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} χλμ.`;

/**
 * Βόλτες χωρίς αισθητήρα, όπως όσες έρχονται από αρχείο, μετρούν με εκτίμηση από την απόσταση.
 * Το ίδιο και τα κομμάτια που σχεδιάστηκαν με το χέρι (drawn), γιατί εκεί ο αισθητήρας κοιμόταν.
 * @param about πώς λέγεται η εκτίμηση. Στα στενά σημεία «~», για να μένουν όλα σε μία γραμμή.
 */
export function formatSteps(tracks, about = 'περίπου ') {
  let steps = 0;
  let estimated = false;
  for (const { steps: measured, meters, drawn = 0 } of tracks) {
    const guessed = measured === undefined ? meters : drawn;
    steps += (measured ?? 0) + estimateSteps(guessed);
    if (guessed > 0) estimated = true;
  }
  const text = (n) => `${n.toLocaleString('el-GR')} βήματα`;
  return estimated ? `${about}${text(Math.round(steps / 10) * 10)}` : text(steps);
}

export const formatClock = (t) => new Date(t).toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false });
export const formatDay = (t) => new Date(t).toLocaleDateString('el-GR', { weekday: 'long', day: 'numeric', month: 'long' });
export const formatShortDay = (t) => new Date(t).toLocaleDateString('el-GR', { day: 'numeric', month: 'short' });
/** Από πότε ως πότε, χωρίς να επαναλαμβάνεται ο μήνας. */
export function formatPeriod(from, to) {
  const [a, b] = [new Date(from), new Date(to)];
  const full = (d) => d.toLocaleDateString('el-GR', { day: 'numeric', month: 'long' });
  if (a.toDateString() === b.toDateString()) return full(b);
  const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  return `${sameMonth ? a.getDate() : full(a)} έως ${full(b)}`;
}
/** Διάρκεια με λέξεις, εκεί που το «10:02» θα διαβαζόταν σαν ώρα. */
export function formatSpan(ms) {
  const total = Math.max(1, Math.round(ms / 60_000));
  const [h, m] = [Math.floor(total / 60), total % 60];
  const parts = [];
  if (h) parts.push(h === 1 ? '1 ώρα' : `${h} ώρες`);
  if (m) parts.push(m === 1 ? '1 λεπτό' : `${m} λεπτά`);
  return parts.join(' ');
}
/** Διάρκεια που τρέχει, σαν χρονόμετρο. */
export const formatDuration = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  const tail = `${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
  return h ? `${h}:${tail}` : tail;
};
