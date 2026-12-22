/** Τυχαίος θόρυβος από -1 έως 1, ίδιος σε κάθε εκτέλεση. */
export function noise(seed) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return (s / 2147483648) * 2 - 1;
  };
}

/**
 * Συνθετικό σήμα επιταχυνσιόμετρου για περπάτημα: μέτρο επιτάχυνσης μαζί με τη βαρύτητα.
 * Ο ρυθμός και η δύναμη αλλάζουν λίγο σε κάθε βήμα, όπως σε άνθρωπο.
 *
 * cadence: βήματα το δευτερόλεπτο, strength: m/s², harmonic: δεύτερο χτύπημα μέσα στο βήμα,
 * asymmetry: πόσο πιο αδύναμο είναι το ένα πόδι, hz: μετρήσεις το δευτερόλεπτο
 */
export function walkingSignal({ steps, cadence, strength, harmonic = 0.35, asymmetry = 0, hz = 60, seed = 1 }) {
  const random = noise(seed);
  const samples = [];
  let time = 0;
  let stepStart = 0;
  for (let n = 0; n < steps; n++) {
    const length = (1 / cadence) * (1 + 0.06 * random());
    const force = strength * (1 + 0.2 * random()) * (n % 2 ? 1 - asymmetry : 1);
    for (; time < stepStart + length; time += 1 / hz) {
      const phase = (2 * Math.PI * (time - stepStart)) / length;
      const wave = Math.sin(phase) + harmonic * Math.sin(2 * phase + 0.8);
      samples.push({ t: time * 1000, a: 9.81 + force * wave + 0.25 * random() });
    }
    stepStart += length;
  }
  // Λίγη ακινησία στο τέλος, για να βγει και το τελευταίο βήμα από το φίλτρο.
  for (const end = time + 1; time < end; time += 1 / hz) samples.push({ t: time * 1000, a: 9.81 + 0.1 * random() });
  return samples;
}
