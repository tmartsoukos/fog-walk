import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { VERSION, readSettings } from '../js/settings.js';

const DEFAULTS = { snow: true, sound: true, sky: 'auto' };

test('χωρίς αποθηκευμένες ρυθμίσεις ισχύουν οι αρχικές', () => {
  assert.deepEqual(readSettings(null), DEFAULTS);
});

test('κρατά ό,τι άλλαξα και αγνοεί ό,τι δεν βγάζει νόημα', () => {
  assert.deepEqual(readSettings('{"snow":false,"sky":"night"}'), { snow: false, sound: true, sky: 'night' });
  assert.deepEqual(readSettings('{"snow":"όχι","sky":"μωβ","x":1}'), DEFAULTS);
  for (const broken of ['', '{', 'null', '3', '[]']) assert.deepEqual(readSettings(broken), DEFAULTS, broken);
});

test('το app λέει την έκδοση που έχει το package.json', async () => {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, version);
});

test('κάθε αρχείο του app υπάρχει στη λίστα του service worker, αλλιώς δεν ανοίγει χωρίς ίντερνετ', async () => {
  const { readdir } = await import('node:fs/promises');
  const listed = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  for (const file of await readdir(new URL('../js/', import.meta.url))) assert.ok(listed.includes(`'js/${file}'`), file);
});
