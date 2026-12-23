export const VERSION = '1.5.0'; // ίδια με το package.json, το ελέγχει ένα test

const DEFAULTS = { snow: true, sound: true, sky: 'auto' };
const SKIES = ['auto', 'day', 'night'];

/** Ρυθμίσεις από αποθηκευμένο κείμενο. Ό,τι λείπει ή δεν βγάζει νόημα παίρνει την αρχική του τιμή. */
export function readSettings(text) {
  let saved;
  try {
    saved = JSON.parse(text) ?? {};
  } catch {
    saved = {};
  }
  const settings = { ...DEFAULTS };
  for (const name of ['snow', 'sound']) if (typeof saved[name] === 'boolean') settings[name] = saved[name];
  if (SKIES.includes(saved.sky)) settings.sky = saved.sky;
  return settings;
}

export const loadSettings = () => readSettings(localStorage.getItem('settings'));
export const saveSettings = (settings) => localStorage.setItem('settings', JSON.stringify(settings));
