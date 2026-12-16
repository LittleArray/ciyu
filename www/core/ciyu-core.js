/* 词屿 core loader (classic script for the Capacitor WebView). */
(function () {
  'use strict';

  /* 同一个 WebView 里只实例化一次 core：每次 new Go() + instantiate 都是
     ~4.5MB 的编译与内存，切换路由时重复加载没有意义。 */
  let ready = null;

  /* Go 的 time.Local 来自 TZ 环境变量，不在 WebView 里取系统时区，
     会退回 UTC；core 里所有「今天」的判定都依赖它。把设备的 UTC 偏移
     （按当前时刻取，含夏令时）写进去，和前端 todayKey() 一致。 */
  function timezoneSpec() {
    const offset = -new Date().getTimezoneOffset();
    const sign = offset < 0 ? '-' : '+';
    const abs = Math.abs(offset);
    return `CST${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  }

  function envWithTimezone() {
    const env =
      globalThis.process && globalThis.process.env && typeof globalThis.process.env === 'object'
        ? globalThis.process.env
        : {};
    try {
      env.TZ = timezoneSpec();
    } catch (error) {
      /* env 只读时保持原样：Go 仍按 UTC 运行，仅影响跨零点半小时的日期判定 */
    }
    return env;
  }

  async function loadCiyuCore(options = {}) {
    if (ready) return ready;
    ready = start(options).catch((error) => {
      ready = null;
      throw error;
    });
    return ready;
  }

  async function start(options) {
    const wasmURL = options.wasmURL || 'core/core.wasm';
    const execURL = options.execURL || 'core/wasm_exec.js';
    /* wasm_exec.js 把 Go 构造器挂到全局；其它脚本也可能占用 window.Go，
       所以这里认的是「可 new 且带 importObject」的构造器。 */
    if (!window.Go || typeof window.Go !== 'function') {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = execURL;
        script.onload = resolve;
        script.onerror = () => reject(new Error('wasm_exec.js load failed'));
        document.head.appendChild(script);
      });
    }
    if (typeof window.Go !== 'function') throw new Error('wasm_exec.js 未注册 Go 运行时');
    const go = new Go();
    const response = await fetch(wasmURL);
    if (!response.ok) throw new Error(`core.wasm ${response.status}`);
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), go.importObject);
    /* 必须在 go.run 之前写好：Go 启动时读取 env 决定 time.Local */
    go.env = envWithTimezone();
    go.run(instance);
    await new Promise((resolve, reject) => {
      const started = performance.now();
      const timer = setInterval(() => {
        if (window.CiyuCore) { clearInterval(timer); resolve(); }
        else if (performance.now() - started > 15000) { clearInterval(timer); reject(new Error('core start timeout')); }
      }, 20);
    });
    const invoke = (method, payload) => {
      if (!window.CiyuCore) throw new Error('core 已退出，请重启应用');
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
