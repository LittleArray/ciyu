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
      /* 「Failed to read large IndexedDB value」是 Android WebView 上的已知故障
         （多半与存储空间紧张或在持久化中间态被杀有关）。整条记录读不出来时退回
         分块读取：早期版本把整库写成单个 BufferSource，新版写成 Uint8Array 分片，
         两种都能还原；实在还原不了才当没有数据。 */
      const single = await new Promise((resolve, reject) => {
        const request = store.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_KEY);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }).catch(() => 'unreadable');
      if (single !== 'unreadable') return single ? new Uint8Array(single) : null;

      const chunks = await new Promise((resolve) => {
        const request = store.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => resolve([]);
      });
      const bytes = chunks.filter((item) => item instanceof Uint8Array || item instanceof ArrayBuffer);
      if (!bytes.length) throw new Error('IndexedDB 记录读取失败且没有可用的分块备份');
      const total = bytes.reduce((sum, item) => sum + item.byteLength, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const item of bytes) {
        const view = item instanceof Uint8Array ? item : new Uint8Array(item);
        out.set(view, offset);
        offset += view.byteLength;
      }
      return out;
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
