# Ξέφωτο

Ένας χάρτης σκεπασμένος με ομίχλη που ανοίγει όπου περπατάς, και μένει ανοιχτός.

**https://tmartsoukos.github.io/fog-walk/**

PWA χωρίς server και χωρίς λογαριασμό. Οι διαδρομές αποθηκεύονται μόνο στο κινητό (IndexedDB).

## Τι κάνει

- Live καταγραφή με GPS όσο η οθόνη είναι ανοιχτή, και μαύρη οθόνη για την τσέπη.
- Ανοίγει περίπου 25 μ. γύρω από κάθε βήμα. Αγνοεί οχήματα (πάνω από 15 χλμ/ώρα) και κακό σήμα.
- Εισαγωγή GPX από άλλα app καταγραφής. Αντίγραφο ασφαλείας σε GPX.
- Ανοίγει και χωρίς ίντερνετ, με όσα κομμάτια χάρτη έχουν ήδη φορτωθεί.

## Ανάπτυξη

Απλή JavaScript χωρίς build. Αρκεί ένας στατικός server στον φάκελο.

```
npm test            # λογική καταγραφής
npm run test:e2e    # ολόκληρο το app, θέλει global Playwright με Chromium
```

Σε κάθε δημοσίευση αλλάζει το `VERSION` στο `sw.js`, αλλιώς τα κινητά κρατούν την παλιά έκδοση.

## Πηγές

Χάρτης: [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://openmaptiles.org), δεδομένα [OpenStreetMap](https://www.openstreetmap.org/copyright). Σχεδίαση χάρτη: [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause). Γραμματοσειρά: Commissioner (OFL). Οι άδειες είναι στον φάκελο `vendor/`.
