// Φτιάχνει το js/sights-data.js: η λίστα από κάτω, μαζί με περιγράμματα από το OpenStreetMap.
// Χρήση: node tools/build-sights.mjs
import { writeFile } from 'node:fs/promises';

const AREAS = {
  gamla: 'Gamla Stan',
  center: 'Κέντρο',
  skepps: 'Skeppsholmen',
  djur: 'Djurgården',
  soder: 'Södermalm',
  far: 'Πιο μακριά',
};

// id, περιοχή, είδος, ελληνικό όνομα, τοπικό όνομα για τη σφραγίδα, σημείωση, στοιχεία του OpenStreetMap
const LIST = [
  ['slottet', 'gamla', 'palace', 'Βασιλικό Παλάτι', 'Kungliga slottet', 'Πάνω από 600 δωμάτια, χτισμένα εκεί που κάηκε το κάστρο Tre Kronor το 1697.', 'relation/34394'],
  ['storkyrkan', 'gamla', 'church', 'Καθεδρικός Storkyrkan', 'Storkyrkan', 'Εκκλησία του 13ου αιώνα, δίπλα στο παλάτι. Μέσα στέκει ένας ξύλινος Άγιος Γεώργιος με τον δράκο, του 1489.', 'way/8049504'],
  ['stortorget', 'gamla', 'square', 'Πλατεία Stortorget', 'Stortorget', 'Η πιο παλιά πλατεία της πόλης. Εδώ έγινε το Λουτρό Αίματος της Στοκχόλμης, το 1520.', 'way/332635708'],
  ['nobel', 'gamla', 'museum', 'Μουσείο Νόμπελ', 'Nobelprismuseet', 'Στο παλιό Χρηματιστήριο, για τους νικητές των βραβείων και τις ιδέες τους.', 'relation/255059'],
  ['tyska', 'gamla', 'church', 'Γερμανική Εκκλησία', 'Tyska kyrkan', 'Των Γερμανών εμπόρων, που στον Μεσαίωνα είχαν μεγάλη δύναμη στην πόλη.', 'way/8049509'],
  ['riddarholmskyrkan', 'gamla', 'church', 'Εκκλησία Riddarholmen', 'Riddarholmskyrkan', 'Εδώ είναι θαμμένοι οι περισσότεροι βασιλιάδες της Σουηδίας. Το βέλος του πύργου είναι από χυτοσίδηρο.', 'way/23841420'],
  ['riddarhuset', 'gamla', 'palace', 'Οίκος των Ευγενών', 'Riddarhuset', 'Παλάτι του 17ου αιώνα όπου συνεδρίαζαν οι ευγενείς. Στους τοίχους του κρέμονται τα οικόσημά τους.', 'way/8049544'],
  ['riksdagen', 'gamla', 'building', 'Κοινοβούλιο', 'Riksdagshuset', 'Πιάνει σχεδόν το μισό από το νησάκι Helgeandsholmen. Χτίστηκε από το 1897 ως το 1905.', 'relation/34395'],
  ['medeltidsmuseet', 'gamla', 'museum', 'Μουσείο Μεσαιωνικής Στοκχόλμης', 'Medeltidsmuseet', 'Κάτω από τη γέφυρα, γύρω από ένα κομμάτι του τείχους της πόλης που βρέθηκε σε ανασκαφές.', 'node/304618213'],
  ['jarnpojke', 'gamla', 'statue', 'Το αγόρι που κοιτά το φεγγάρι', 'Järnpojke', 'Το πιο μικρό μνημείο της πόλης, μόλις 15 εκατοστά. Τον χειμώνα του φορούν σκουφί.', 'node/5263468910'],
  ['trotzig', 'gamla', 'alley', 'Δρομάκι Mårten Trotzig', 'Mårten Trotzigs gränd', 'Το πιο στενό δρομάκι της παλιάς πόλης. Στο στενότερο σημείο του έχει πλάτος 90 εκατοστά.', 'way/27347607 way/27347613 way/970706900 way/1145180527'],
  ['goran', 'gamla', 'statue', 'Ο Άγιος Γεώργιος και ο δράκος', 'Sankt Göran och draken', 'Χάλκινο αντίγραφο του ξύλινου αγάλματος που βρίσκεται μέσα στη Storkyrkan.', 'node/1030332716'],
  ['taube', 'gamla', 'view', 'Ταράτσα Evert Taube', 'Evert Taubes terrass', 'Στην άκρη του Riddarholmen, με θέα στο νερό και στο Δημαρχείο. Έχει το όνομα ενός τραγουδοποιού.', 'way/26224594'],

  ['stadshuset', 'center', 'building', 'Δημαρχείο', 'Stockholms stadshus', 'Εδώ γίνεται το δείπνο των Νόμπελ κάθε Δεκέμβριο. Στην κορυφή του πύργου έχει τρεις κορόνες.', 'relation/29368'],
  ['operan', 'center', 'stage', 'Βασιλική Όπερα', 'Kungliga Operan', 'Στην προηγούμενη όπερα, στο ίδιο σημείο, πυροβόλησαν τον βασιλιά Γουσταύο Γ΄ σε χορό μεταμφιεσμένων, το 1792.', 'way/16108358'],
  ['kungstradgarden', 'center', 'park', 'Πάρκο Kungsträdgården', 'Kungsträdgården', 'Ο παλιός κήπος των βασιλιάδων. Τον χειμώνα έχει παγοδρόμιο και την άνοιξη ανθισμένες κερασιές.', 'way/4490189'],
  ['sergels', 'center', 'square', 'Πλατεία Sergel', 'Sergels torg', 'Η πλατεία με τα ασπρόμαυρα τρίγωνα και τη γυάλινη κολόνα. Εδώ γίνονται συχνά διαδηλώσεις.', 'way/12108162'],
  ['konserthuset', 'center', 'stage', 'Μέγαρο Μουσικής', 'Konserthuset', 'Εδώ δίνονται τα βραβεία Νόμπελ, κάθε χρόνο στις 10 Δεκεμβρίου.', 'way/18779818'],
  ['klara', 'center', 'church', 'Εκκλησία Klara', 'Klara kyrka', 'Ο πύργος της φτάνει τα 116 μέτρα και ξεχωρίζει πάνω από όλο το κέντρο.', 'way/163637452'],
  ['dramaten', 'center', 'stage', 'Βασιλικό Δραματικό Θέατρο', 'Dramaten', 'Κτίριο αρ νουβό του 1908. Εδώ σπούδασε η Γκρέτα Γκάρμπο και σκηνοθέτησε ο Μπέργκμαν.', 'way/24210110'],
  ['hallwyl', 'center', 'museum', 'Παλάτι Hallwyl', 'Hallwylska museet', 'Σπίτι πλούσιας οικογένειας του 1898, που έμεινε όπως ήταν, με όλα τα πράγματά της μέσα.', 'relation/2440883'],
  ['saluhallen', 'center', 'building', 'Αγορά του Östermalm', 'Östermalms saluhall', 'Σκεπαστή αγορά τροφίμων από το 1888, σε κτίριο από κόκκινο τούβλο.', 'way/120023281'],
  ['stureplan', 'center', 'square', 'Πλατεία Stureplan', 'Stureplan', 'Τα ραντεβού δίνονται κάτω από το «μανιτάρι», το τσιμεντένιο στέγαστρο στη μέση της.', 'relation/1694360'],
  ['kb', 'center', 'building', 'Εθνική Βιβλιοθήκη', 'Kungliga biblioteket', 'Μέσα στο πάρκο Humlegården. Κρατά αντίτυπο από σχεδόν ό,τι τυπώνεται στη Σουηδία.', 'way/15803083'],
  ['historiska', 'center', 'museum', 'Ιστορικό Μουσείο', 'Historiska museet', 'Βίκινγκς, μεσαιωνική τέχνη και μια υπόγεια αίθουσα γεμάτη χρυσό.', 'relation/93398'],
  ['armemuseum', 'center', 'museum', 'Μουσείο Στρατού', 'Armémuseum', 'Στις παλιές αποθήκες του πυροβολικού, με την ιστορία των πολέμων της Σουηδίας.', 'way/40190534'],
  ['hedvig', 'center', 'church', 'Εκκλησία Hedvig Eleonora', 'Hedvig Eleonora kyrka', 'Ο μεγάλος θόλος του Östermalm. Έχει το όνομα μιας βασίλισσας του 17ου αιώνα.', 'way/27741605'],
  ['stadsbiblioteket', 'center', 'building', 'Δημοτική Βιβλιοθήκη', 'Stadsbiblioteket', 'Του Gunnar Asplund, από το 1928, με μια στρογγυλή αίθουσα γεμάτη βιβλία. Κλειστή για ανακαίνιση ως το 2028.', 'way/31990167'],
  ['observatoriet', 'center', 'building', 'Παλιό Αστεροσκοπείο', 'Observatoriet', 'Πάνω στον λόφο από τον 18ο αιώνα. Οι μετρήσεις του καιρού ξεκίνησαν εδώ τη δεκαετία του 1750.', 'way/771856432'],
  ['adolf', 'center', 'church', 'Εκκλησία Adolf Fredrik', 'Adolf Fredriks kyrka', 'Στην αυλή της είναι ο τάφος του πρωθυπουργού Ούλοφ Πάλμε.', 'way/42038493'],
  ['stadion', 'center', 'building', 'Ολυμπιακό Στάδιο', 'Stockholms stadion', 'Χτίστηκε για τους Ολυμπιακούς Αγώνες του 1912 και χρησιμοποιείται ακόμα.', 'way/885949238'],

  ['nationalmuseum', 'skepps', 'museum', 'Εθνικό Μουσείο', 'Nationalmuseum', 'Το μουσείο καλών τεχνών της Σουηδίας, με Ρέμπραντ ανάμεσα στους ζωγράφους του.', 'way/24968329'],
  ['skeppsholmsbron', 'skepps', 'bridge', 'Γέφυρα Skeppsholmen', 'Skeppsholmsbron', 'Η χρυσή κορόνα στο κάγκελό της, με την παλιά πόλη πίσω, είναι από τις πιο γνωστές φωτογραφίες της Στοκχόλμης.', 'way/660513753'],
  ['chapman', 'skepps', 'ship', 'Ιστιοφόρο af Chapman', 'af Chapman', 'Τρικάταρτο του 1888. Σήμερα είναι ξενώνας και μπορείς να κοιμηθείς μέσα του.', 'way/27742012'],
  ['moderna', 'skepps', 'museum', 'Μουσείο Μοντέρνας Τέχνης', 'Moderna museet', 'Πικάσο, Νταλί και Ματίς πάνω σε ένα μικρό νησί.', 'way/24968443'],
  ['ostasiatiska', 'skepps', 'museum', 'Μουσείο Άπω Ανατολής', 'Östasiatiska museet', 'Τέχνη και ευρήματα από την Κίνα, την Ιαπωνία, την Κορέα και την Ινδία.', 'way/24968447'],
  ['kastellet', 'skepps', 'building', 'Καστέλο', 'Kastellet', 'Η σημαία που υψώνεται κάθε μέρα στον πύργο του δείχνει ότι η Σουηδία έχει ειρήνη.', 'way/49744847'],

  ['djurgardsbron', 'djur', 'bridge', 'Γέφυρα Djurgården', 'Djurgårdsbron', 'Η κύρια είσοδος στο νησί. Στις κολόνες της στέκουν τέσσερις θεοί της σκανδιναβικής μυθολογίας.', 'way/421206372'],
  ['nordiska', 'djur', 'museum', 'Σκανδιναβικό Μουσείο', 'Nordiska museet', 'Πώς ζούσαν οι άνθρωποι στον Βορρά, από τον 16ο αιώνα ως σήμερα.', 'way/348345482'],
  ['vasa', 'djur', 'ship', 'Μουσείο Vasa', 'Vasamuseet', 'Το πολεμικό πλοίο Vasa βυθίστηκε στο πρώτο του ταξίδι, το 1628. Το ανέσυραν 333 χρόνια μετά.', 'way/27288534'],
  ['junibacken', 'djur', 'fun', 'Junibacken', 'Junibacken', 'Ο κόσμος της Πίπης Φακιδομύτης και των άλλων ηρώων της Άστριντ Λίντγκρεν.', 'way/27288509'],
  ['vikingaliv', 'djur', 'museum', 'Μουσείο Βίκινγκς', 'The Viking Museum', 'Η ζωή των Βίκινγκς, με μια διαδρομή με βαγονάκι μέσα σε μια ιστορία της εποχής.', 'way/27288390'],
  ['spritmuseum', 'djur', 'museum', 'Μουσείο Ποτού', 'Spritmuseum', 'Η σχέση των Σουηδών με το αλκοόλ, μέσα σε παλιά υπόστεγα του ναυτικού.', 'way/33100785'],
  ['biologiska', 'djur', 'museum', 'Βιολογικό Μουσείο', 'Biologiska museet', 'Ξύλινο κτίριο του 1893, εμπνευσμένο από τις μεσαιωνικές εκκλησίες της Νορβηγίας.', 'way/33114307'],
  ['liljevalchs', 'djur', 'museum', 'Πινακοθήκη Liljevalchs', 'Liljevalchs konsthall', 'Σύγχρονη τέχνη από το 1916. Στην ετήσια έκθεσή της μπορεί να στείλει έργο ο καθένας.', 'way/33114705'],
  ['abba', 'djur', 'museum', 'Μουσείο ABBA', 'ABBA The Museum', 'Κοστούμια, χρυσοί δίσκοι και μια σκηνή για να τραγουδήσεις μαζί τους.', 'way/33275424'],
  ['gronalund', 'djur', 'fun', 'Λούνα παρκ Gröna Lund', 'Gröna Lund', 'Λούνα παρκ δίπλα στη θάλασσα, από το 1883.', 'way/116336788'],
  ['skansen', 'djur', 'park', 'Skansen', 'Skansen', 'Υπαίθριο μουσείο από το 1891, με παλιά σπίτια από όλη τη Σουηδία και ζώα του Βορρά.', 'way/377977591'],
  ['rosendal', 'djur', 'palace', 'Παλάτι Rosendal', 'Rosendals slott', 'Εξοχικό του πρώτου βασιλιά της δυναστείας των Μπερναντότ, από τη δεκαετία του 1820.', 'way/145662484'],
  ['waldemarsudde', 'djur', 'museum', 'Waldemarsudde', 'Waldemarsudde', 'Το σπίτι του πρίγκιπα Ευγένιου, που ήταν ζωγράφος. Σήμερα είναι μουσείο τέχνης με κήπο στο νερό.', 'way/34838579'],
  ['thielska', 'djur', 'museum', 'Πινακοθήκη Thiel', 'Thielska galleriet', 'Η συλλογή ενός τραπεζίτη στην άκρη του Djurgården, με πολλά έργα του Μουνκ.', 'way/143603510'],

  ['katarinahissen', 'soder', 'view', 'Ανελκυστήρας Katarina', 'Katarinahissen', 'Συνδέει το Slussen με τα ψηλά του Södermalm. Ο πρώτος, της δεκαετίας του 1880, δούλευε με ατμό.', 'way/103570725'],
  ['stadsmuseet', 'soder', 'museum', 'Μουσείο της Πόλης', 'Stadsmuseet', 'Η ιστορία της Στοκχόλμης, μέσα σε παλιό δημαρχείο του 17ου αιώνα.', 'way/37265277'],
  ['fotografiska', 'soder', 'museum', 'Μουσείο Φωτογραφίας', 'Fotografiska', 'Σύγχρονη φωτογραφία σε παλιό τελωνείο του 1906, με θέα στο λιμάνι.', 'way/40153273'],
  ['katarina', 'soder', 'church', 'Εκκλησία Katarina', 'Katarina kyrka', 'Κάηκε δύο φορές, το 1723 και το 1990, και ξαναχτίστηκε και τις δύο.', 'way/37079169'],
  ['fjallgatan', 'soder', 'view', 'Οδός Fjällgatan', 'Fjällgatan', 'Παλιά σπίτια στην άκρη του γκρεμού, με θέα στην παλιά πόλη και στο Djurgården.', 'way/131896502 way/387682052 way/41180701 way/193098247 way/1283195459'],
  ['sofia', 'soder', 'church', 'Εκκλησία Sofia', 'Sofia kyrka', 'Πάνω στον λόφο Vita bergen, από το 1906. Έχει το όνομα της βασίλισσας Σοφίας.', 'way/1350868500'],
  ['mariatorget', 'soder', 'square', 'Πλατεία Mariatorget', 'Mariatorget', 'Στο σιντριβάνι της ο θεός Θωρ παλεύει με το φίδι του κόσμου.', 'relation/9248348'],
  ['monteliusvagen', 'soder', 'view', 'Μονοπάτι Monteliusvägen', 'Monteliusvägen', 'Μισό χιλιόμετρο ψηλά πάνω από το νερό, με θέα στο Δημαρχείο και στο Riddarholmen.', 'way/144024295'],
  ['skinnarviksberget', 'soder', 'view', 'Βράχος Skinnarviksberget', 'Skinnarviksberget', 'Το ψηλότερο φυσικό σημείο στο κέντρο της πόλης, 53 μέτρα. Εδώ μαζεύονται για το ηλιοβασίλεμα.', 'node/1551627364'],
  ['hogalid', 'soder', 'church', 'Εκκλησία Högalid', 'Högalidskyrkan', 'Οι δίδυμοι πύργοι της φαίνονται από μακριά. Χτίστηκε από το 1916 ως το 1923.', 'relation/1257127'],
  ['vasterbron', 'soder', 'bridge', 'Γέφυρα Västerbron', 'Västerbron', 'Από το 1935. Από το ψηλότερο σημείο της φαίνεται όλο το κέντρο.', 'way/386452685'],
  ['langholmen', 'soder', 'park', 'Νησί Långholmen', 'Långholmen', 'Είχε φυλακή ως το 1975. Σήμερα έχει πάρκο, παραλίες και ξενοδοχείο μέσα στα κελιά.', 'way/4230935'],

  ['etnografiska', 'far', 'museum', 'Εθνογραφικό Μουσείο', 'Etnografiska museet', 'Αντικείμενα από όλο τον κόσμο, και στον κήπο ένα ιαπωνικό σπίτι για το τσάι.', 'way/10502303'],
  ['sjohistoriska', 'far', 'ship', 'Ναυτικό Μουσείο', 'Sjöhistoriska museet', 'Μοντέλα πλοίων σε κτίριο του Ragnar Östberg, του αρχιτέκτονα του Δημαρχείου.', 'way/10502251'],
  ['tekniska', 'far', 'museum', 'Μουσείο Τεχνολογίας', 'Tekniska museet', 'Το μεγαλύτερο μουσείο τεχνολογίας της Σουηδίας, από ατμομηχανές ως πειράματα.', 'way/10502173'],
  ['kaknas', 'far', 'building', 'Πύργος Kaknäs', 'Kaknästornet', 'Πύργος τηλεπικοινωνιών 155 μέτρων, από το 1967.', 'way/593144774'],
  ['millesgarden', 'far', 'park', 'Millesgården', 'Millesgården', 'Ο κήπος του γλύπτη Carl Milles, με αγάλματα που στέκουν ψηλά πάνω από το νερό.', 'way/26771788'],
  ['riksmuseet', 'far', 'museum', 'Μουσείο Φυσικής Ιστορίας', 'Naturhistoriska riksmuseet', 'Δεινόσαυροι, ορυκτά και ζώα από όλο τον κόσμο, σε κτίριο που άνοιξε το 1916.', 'relation/3723258'],
  ['bergianska', 'far', 'park', 'Βοτανικός Κήπος Bergius', 'Bergianska trädgården', 'Θερμοκήπια με φυτά από όλο τον κόσμο, δίπλα στο νερό.', 'way/4880009'],
  ['koppartalten', 'far', 'building', 'Χάλκινες Σκηνές', 'Koppartälten', 'Μοιάζουν με σκηνές σουλτάνου, αλλά χτίστηκαν για τη φρουρά του βασιλιά Γουσταύου Γ΄, το 1787.', 'way/23512289 way/23512291'],
  ['ulriksdal', 'far', 'palace', 'Παλάτι Ulriksdal', 'Ulriksdals slott', 'Βασιλικό παλάτι του 17ου αιώνα, στην όχθη του Edsviken.', 'way/148212373'],
  ['drottningholm', 'far', 'palace', 'Παλάτι Drottningholm', 'Drottningholms slott', 'Εδώ μένει η βασιλική οικογένεια. Είναι Μνημείο Παγκόσμιας Κληρονομιάς από το 1991.', 'relation/3182815'],
  ['kina', 'far', 'palace', 'Κινέζικο Περίπτερο', 'Kina slott', 'Στον κήπο του Drottningholm. Ήταν δώρο γενεθλίων για τη βασίλισσα Λοβίζα Ουλρίκα, το 1753.', 'way/81984870'],
  ['avicii', 'far', 'stage', 'Avicii Arena', 'Avicii Arena', 'Ένα από τα μεγαλύτερα σφαιρικά κτίρια του κόσμου, από το 1989. Παλιά λεγόταν Globen.', 'way/25431325'],
  ['skogskyrkogarden', 'far', 'park', 'Κοιμητήριο του Δάσους', 'Skogskyrkogården', 'Μνημείο Παγκόσμιας Κληρονομιάς μέσα στα πεύκα. Εδώ είναι θαμμένη η Γκρέτα Γκάρμπο.', 'way/1349122414'],
];

const M_PER_DEG = 111195;
const TOLERANCE = 3; // μ. που επιτρέπεται να χάσει το περίγραμμα

const ids = (type) => LIST.flatMap((s) => s[6].split(' ')).filter((r) => r.startsWith(type)).map((r) => r.split('/')[1]);
const query = `[out:json][timeout:90];(node(id:${ids('node')});way(id:${ids('way')});relation(id:${ids('relation')}););out geom;`;
const response = await fetch('https://overpass-api.de/api/interpreter', {
  method: 'POST',
  headers: { 'user-agent': 'fog-of-war-map-data/1.0', 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ data: query }),
});
if (!response.ok) throw new Error(`Overpass: ${response.status}`);
const elements = new Map((await response.json()).elements.map((e) => [`${e.type}/${e.id}`, e]));

const same = (a, b) => a[0] === b[0] && a[1] === b[1];

/** Οι εξωτερικές γραμμές μιας σχέσης έρχονται σε κομμάτια. Εδώ ενώνονται σε κλειστά περιγράμματα. */
function stitch(parts) {
  const rings = [];
  const left = parts.map((p) => [...p]);
  while (left.length) {
    const ring = left.shift();
    for (let i = 0; !same(ring[0], ring.at(-1)) && i < left.length; ) {
      const next = left[i];
      if (same(ring.at(-1), next.at(-1))) next.reverse();
      if (!same(ring.at(-1), next[0])) {
        i++;
        continue;
      }
      ring.push(...next.slice(1));
      left.splice(i, 1);
      i = 0;
    }
    rings.push(ring);
  }
  return rings;
}

function linesOf(ref) {
  const e = elements.get(ref);
  if (!e) throw new Error(`Δεν βρέθηκε το ${ref}`);
  const points = (geometry) => geometry.map((p) => [p.lon, p.lat]);
  if (e.type === 'node') return [[[e.lon, e.lat]]];
  if (e.type === 'way') return [points(e.geometry)];
  return stitch(e.members.filter((m) => m.role === 'outer' && m.geometry).map((m) => points(m.geometry)));
}

/** Απλοποίηση Douglas–Peucker. */
function simplify(line) {
  if (line.length < 3) return line;
  const kx = M_PER_DEG * Math.cos((line[0][1] * Math.PI) / 180);
  const [a, b] = [line[0], line.at(-1)];
  const [dx, dy] = [(b[0] - a[0]) * kx, (b[1] - a[1]) * M_PER_DEG];
  let worst = 0;
  let index = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const [px, py] = [(line[i][0] - a[0]) * kx, (line[i][1] - a[1]) * M_PER_DEG];
    const part = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
    const off = Math.hypot(px - part * dx, py - part * dy);
    if (off > worst) [worst, index] = [off, i];
  }
  if (worst <= TOLERANCE) return [a, b];
  return [...simplify(line.slice(0, index + 1)).slice(0, -1), ...simplify(line.slice(index))];
}

/** Πού μπαίνει το σημάδι: στο κέντρο της έκτασης ή στη μέση της γραμμής. */
function middle(lines) {
  const line = lines.reduce((a, b) => (b.length > a.length ? b : a));
  if (line.length < 4 || !same(line[0], line.at(-1))) return line[Math.floor(line.length / 2)];
  let [area, x, y] = [0, 0, 0];
  const [ox, oy] = line[0];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay, bx, by] = [line[i - 1][0] - ox, line[i - 1][1] - oy, line[i][0] - ox, line[i][1] - oy];
    const cross = ax * by - bx * ay;
    area += cross;
    x += (ax + bx) * cross;
    y += (ay + by) * cross;
  }
  return [ox + x / (3 * area), oy + y / (3 * area)];
}

const round = (p) => p.map((v) => Number(v.toFixed(5)));
const sights = LIST.map(([id, area, kind, name, local, note, refs]) => {
  const full = refs.split(' ').flatMap(linesOf);
  return { id, area, kind, name, local, note, at: round(middle(full)), lines: full.map((line) => simplify(line).flatMap(round)) };
});

const text = `// Παράγεται από το tools/build-sights.mjs. Μην το αλλάζεις με το χέρι.
// Περιγράμματα: © OpenStreetMap contributors, άδεια ODbL.
export const AREAS = ${JSON.stringify(AREAS)};

/** {id, area, kind, name, local, note, at: [lon, lat], lines: [[lon, lat, lon, lat, ...], ...]} */
export const SIGHTS = [
${sights.map((s) => `  ${JSON.stringify(s)},`).join('\n')}
];
`;
await writeFile(new URL('../js/sights-data.js', import.meta.url), text);
console.log(`${sights.length} αξιοθέατα, ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
