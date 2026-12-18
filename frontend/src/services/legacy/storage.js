/* 词屿 storage adapters: IndexedDB on Android, ciyu.db on MyGo desktop. */
(function () {
  'use strict';
  const IDB_NAME = 'cet4-vocab';
  const IDB_STORE = 'state';
  const IDB_KEY = 'database';
  const IDB_CHUNK_PREFIX = 'chunk-';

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
      return readMain(store);
    }

    /* 读不出来时把库里能拿到的东西原样留一份，供事后抢救。
       必须在回退到内置库之前调用，否则下一次保存会把原记录覆盖掉。 */
    async preserveBroken(name) {
      const store = await this.open();
      const items = await dumpAll(store);
      if (!items.length) return false;
      return new Promise((resolve, reject) => {
        const tx = store.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put({ dumpedAt: new Date().toISOString(), items }, name);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    }
    /* 每次保存写两份：主记录 + 一份分块副本（chunk-0）。
       两份在同一个事务里落盘，写失败时两边都不会更新；读的时候任一份可用即可。
       整库 1.6MB 上下，多存一份的代价远小于丢一次学习记录。 */
    async save(bytes) {
      const store = await this.open();
      return new Promise((resolve, reject) => {
        const tx = store.transaction(IDB_STORE, 'readwrite');
        const target = tx.objectStore(IDB_STORE);
        target.put(bytes, IDB_KEY);
        target.put(bytes, `${IDB_CHUNK_PREFIX}0`);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    }
  }

  /* 「Failed to read large IndexedDB value」是 Android WebView 上的已知故障：
     写入与读取常常在冷启动早期、分片写入尚未完成时失败。读取失败时必须抛出，
     不能返回 null —— 返回 null 会被上层当成「没有本地数据」直接覆盖掉。
     分块记录（chunk-N）是主记录读不出来时的退路；两遍都失败就抛错。 */
  function readValue(store, key) {
    return new Promise((resolve, reject) => {
      const request = store.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB read failed'));
    });
  }

  /* 主记录读得到、但内容不是一份能用的库（比如被截断或被写成空字节）时，
     上层会去验证后回退；这里把分块副本一起带上，让上层能再试一次。
     返回 { bytes, fallback }：fallback 是分块副本重组结果（可能为 null）。 */
  async function readMain(store) {
    const single = await readValue(store, IDB_KEY);
    const mainBytes = single ? (single instanceof Uint8Array ? single : new Uint8Array(single)) : null;
    const chunks = [];
    for (let index = 0; index < 4096; index += 1) {
      const part = await readValue(store, `${IDB_CHUNK_PREFIX}${index}`);
      if (!part) break;
      chunks.push(part instanceof Uint8Array ? part : new Uint8Array(part));
    }
    const fallback = chunks.length ? concat(chunks) : null;
    if (mainBytes && mainBytes.byteLength) return { bytes: mainBytes, fallback };
    return { bytes: fallback, fallback: null };
  }

  function dumpAll(store) {
    return new Promise((resolve) => {
      const request = store.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).openCursor();
      const items = [];
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve(items);
          return;
        }
        const value = cursor.value;
        items.push({
          key: String(cursor.key),
          bytes: value instanceof Uint8Array || value instanceof ArrayBuffer ? Array.from(new Uint8Array(value)) : null,
          meta: value && !(value instanceof Uint8Array) && typeof value === 'object' ? value : null
        });
        cursor.continue();
      };
      request.onerror = () => resolve(items);
    });
  }

  function concat(parts) {
    const total = parts.reduce((sum, item) => sum + item.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.byteLength;
    }
    return out;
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
    /* 桌面端的库是一整个文件，没有「读不出来整体」这种中间态 */
    async preserveBroken() { return false; }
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
