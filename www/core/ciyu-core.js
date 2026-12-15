/* 词屿 core loader (classic script for the Capacitor WebView). */
(function () {
  'use strict';
  async function loadCiyuCore(options = {}) {
    const wasmURL = options.wasmURL || 'core/core.wasm';
    const execURL = options.execURL || 'core/wasm_exec.js';
    if (!window.Go) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = execURL;
        script.onload = resolve;
        script.onerror = () => reject(new Error('wasm_exec.js load failed'));
        document.head.appendChild(script);
      });
    }
    const go = new Go();
    const response = await fetch(wasmURL);
    if (!response.ok) throw new Error(`core.wasm ${response.status}`);
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), go.importObject);
    go.run(instance);
    await new Promise((resolve, reject) => {
      const started = performance.now();
      const timer = setInterval(() => {
        if (window.CiyuCore) { clearInterval(timer); resolve(); }
        else if (performance.now() - started > 15000) { clearInterval(timer); reject(new Error('core start timeout')); }
      }, 20);
    });
    const invoke = (method, payload) => {
      const parsed = JSON.parse(window.CiyuCore.invoke(method, JSON.stringify(payload || {})));
      if (!parsed.ok) throw new Error(parsed.error || 'core call failed');
      return parsed.data;
    };
    return {
      invoke,
      selectSession: (payload) => invoke('selectSession', payload),
      answer: (payload) => invoke('answer', payload),
      summary: (payload) => invoke('summary', payload),
      diagnose: (payload) => invoke('diagnose', payload),
      version: () => invoke('version', {})
    };
  }
  window.loadCiyuCore = loadCiyuCore;
})();
