/* 词屿 storage adapters: IndexedDB on Android, ciyu.db on MyGo desktop. */
(function () {
  'use strict';
  const IDB_NAME = 'cet4-vocab';
  const IDB_STORE = 'state';
  const IDB_KEY = 'database';

  class IndexedDbStorage {
    constructor() { this.store = null; }
    open() {
      if (this.store) return Promise.resolve(this.store);
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(IDB_NAME, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(IDB_STORE)) {
            request.result.createObjectStore(IDB_STORE);
          }
        };
        request.onsuccess = () => { this.store = request.result; resolve(this.store); };
        request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
      });
    }
    async load() {
      const store = await this.open();
      return new Promise((resolve, reject) => {
        const request = store.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_KEY);
        request.onsuccess = () => resolve(request.result ? new Uint8Array(request.result) : null);
        request.onerror = () => reject(request.error);
      });
    }
    async save(bytes) {
      const store = await this.open();
      return new Promise((resolve, reject) => {
        const tx = store.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    }
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunk));
    }
    return btoa(binary);
  }

  function base64ToBytes(text) {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  class DesktopFileStorage {
    constructor(fallback) { this.fallback = fallback; }
    async load() {
      const encoded = await window.mygo.call('DesktopService.LoadDatabase');
      if (encoded) return base64ToBytes(encoded);
      const bytes = await this.fallback.load();
      if (bytes) await this.save(bytes); // one-time IndexedDB -> ciyu.db migration
      return bytes;
    }
    async save(bytes) {
      await window.mygo.call('DesktopService.SaveDatabase', bytesToBase64(bytes));
      try { await this.fallback.save(bytes); } catch (error) { /* file is authoritative */ }
      return true;
    }
  }

  window.CiyuStorage = {
    create() {
      if (window.mygo && typeof window.mygo.call === 'function') {
        return new DesktopFileStorage(new IndexedDbStorage());
      }
      return new IndexedDbStorage();
    }
  };
})();
