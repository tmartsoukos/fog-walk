const promisify = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });

/**
 * Όλα τα δεδομένα θέσης, μόνο σε αυτή τη συσκευή.
 * tracks:   {id, key, source, name, startedAt, endedAt, meters}
 *   open: γράφεται ακόμα, pausedAt: πότε σταμάτησε προσωρινά, rest: ms παύσης ως τώρα,
 *   lost: το κινητό κλείδωσε και δεν γράφτηκε τίποτα από τότε, drawn: μέτρα που σχεδιάστηκαν με το χέρι
 * segments: {id: `${trackId}:00000`, trackId, continues, pts: [lon, lat, t, ...]}
 *   drawn: σχεδιάστηκε με το χέρι. Το id του είναι του προηγούμενου τμήματος με «+», για να μπαίνει ανάμεσα.
 */
export class Store {
  static async open(name = 'fog-walk') {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('tracks', { keyPath: 'id' });
      request.result.createObjectStore('segments', { keyPath: 'id' }).createIndex('trackId', 'trackId');
    };
    const store = new Store();
    store.db = await promisify(request);
    return store;
  }

  #write(stores, action) {
    const tx = this.db.transaction(stores, 'readwrite');
    action(tx);
    return finished(tx);
  }

  saveTrack(track) {
    return this.#write(['tracks'], (tx) => tx.objectStore('tracks').put(track));
  }

  saveSegment(segment) {
    return this.#write(['segments'], (tx) => tx.objectStore('segments').put(segment));
  }

  saveTrackWithSegments(track, segments) {
    return this.#write(['tracks', 'segments'], (tx) => {
      tx.objectStore('tracks').put(track);
      for (const s of segments) tx.objectStore('segments').put(s);
    });
  }

  removeSegments(track, ids) {
    return this.#write(['tracks', 'segments'], (tx) => {
      tx.objectStore('tracks').put(track);
      for (const id of ids) tx.objectStore('segments').delete(id);
    });
  }

  /** Τα τμήματα μίας βόλτας, με τη σειρά που περπατήθηκαν. */
  segmentsOf(trackId) {
    return promisify(this.db.transaction('segments').objectStore('segments').index('trackId').getAll(trackId));
  }

  deleteTrack(id) {
    return this.#write(['tracks', 'segments'], (tx) => {
      tx.objectStore('tracks').delete(id);
      const cursor = tx.objectStore('segments').index('trackId').openCursor(IDBKeyRange.only(id));
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        cursor.result.delete();
        cursor.result.continue();
      };
    });
  }

  async load() {
    const tx = this.db.transaction(['tracks', 'segments']);
    const [tracks, segments] = await Promise.all([
      promisify(tx.objectStore('tracks').getAll()),
      promisify(tx.objectStore('segments').getAll()),
    ]);
    return { tracks, segments };
  }
}
