import { detectPlatform } from '@/services';

export function resolveTheme(pref: string): 'dark' | 'light' {
  if (pref === 'system') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return pref === 'dark' ? 'dark' : 'light';
}

function readEnvSafeArea() {
  try {
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding-top:env(safe-area-inset-top, 0px);padding-bottom:env(safe-area-inset-bottom, 0px);' +
      'padding-left:env(safe-area-inset-left, 0px);padding-right:env(safe-area-inset-right, 0px);';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const value = {
      top: parseFloat(cs.paddingTop) || 0,
      bottom: parseFloat(cs.paddingBottom) || 0,
      left: parseFloat(cs.paddingLeft) || 0,
      right: parseFloat(cs.paddingRight) || 0
    };
    probe.remove();
    return value;
  } catch {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }
}

export function applySafeArea(top: number, bottom: number, left: number, right: number) {
  const root = document.documentElement;
  const env = readEnvSafeArea();
  const pick = (a: number, b: number) => Math.max(0, Math.round(Math.max(Number(a) || 0, Number(b) || 0)));
  root.style.setProperty('--safe-top', `${pick(top, env.top)}px`);
  root.style.setProperty('--safe-bottom', `${pick(bottom, env.bottom)}px`);
  root.style.setProperty('--safe-left', `${pick(left, env.left)}px`);
  root.style.setProperty('--safe-right', `${pick(right, env.right)}px`);
}

export function syncChatViewport() {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const layoutHeight = window.innerHeight || root.clientHeight;
  const offsetTop = viewport ? viewport.offsetTop : 0;
  const viewportHeight = viewport ? viewport.height : layoutHeight;
  const nativeIme = parseFloat(getComputedStyle(root).getPropertyValue('--ime-height')) || 0;
  const keyboard = Math.max(nativeIme, Math.max(0, layoutHeight - viewportHeight - offsetTop));
  const visibleHeight = Math.max(0, Math.min(viewportHeight, layoutHeight - keyboard));
  root.style.setProperty('--keyboard-height', `${Math.round(keyboard)}px`);
  root.style.setProperty('--visual-height', `${Math.round(visibleHeight)}px`);
  root.classList.toggle('is-keyboard-open', keyboard > 24);
  requestAnimationFrame(() => {
    const composer = document.querySelector('.chat-composer');
    const scale = viewport && viewport.scale ? viewport.scale : 1;
    const viewportBottomGap = Math.max(0, Math.floor((layoutHeight - offsetTop - viewportHeight) / scale));
    const sheetBottom = composer
      ? Math.max(0, Math.floor((layoutHeight - composer.getBoundingClientRect().top) / scale + 8))
      : viewportBottomGap;
    root.style.setProperty('--chat-sheet-bottom', `${sheetBottom}px`);
  });
}

export function syncChromeHeight() {
  const root = document.documentElement;
  const topbar = document.getElementById('topbar');
  const navbar = document.getElementById('bottom-nav');
  if (topbar) root.style.setProperty('--topbar-h', `${topbar.offsetHeight}px`);
  const docked = Boolean(navbar) && getComputedStyle(navbar!).display !== 'none';
  root.style.setProperty('--navbar-h', `${docked ? navbar!.offsetHeight : 0}px`);
}

export function syncSystemTheme(resolved: 'dark' | 'light', pref: string) {
  document.documentElement.dataset.theme = resolved;
  try {
    localStorage.setItem('cet4.theme', pref);
  } catch {
    /* ignore */
  }
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', resolved === 'dark' ? '#101511' : '#f7fbf6');
  }
  if (window.AndroidTheme && typeof window.AndroidTheme.setDark === 'function') {
    try {
      window.AndroidTheme.setDark(resolved === 'dark');
    } catch {
      /* ignore */
    }
  }
}

export function readNativeSafeArea() {
  try {
    if (window.AndroidTheme && typeof window.AndroidTheme.getSafeArea === 'function') {
      const raw = window.AndroidTheme.getSafeArea();
      const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (value && typeof value === 'object') {
        applySafeArea(value.top, value.bottom, value.left, value.right);
      }
      if (typeof window.AndroidTheme.getImeHeight === 'function' && window.__setImeHeight) {
        window.__setImeHeight(Number(window.AndroidTheme.getImeHeight()) || 0);
      }
      return;
    }
  } catch {
    /* fallback to env() */
  }
  applySafeArea(0, 0, 0, 0);
}

/**
 * 在 Vue 挂载前注册全局原生桥接钩子，确保 Android MainActivity.readyPoll
 * 能在首帧捕获到 __setSafeArea / __setImeHeight / __handleBack。
 */
export function installNativeHooks(onBack: () => boolean) {
  window.__setSafeArea = (left: number, top: number, right: number, bottom: number) => {
    applySafeArea(top, bottom, left, right);
  };

  window.__setImeHeight = (height: number) => {
    const root = document.documentElement;
    const raw = Math.max(0, Math.round(Number(height) || 0));
    root.style.setProperty('--ime-raw', `${raw}px`);
    root.style.setProperty('--ime-height', `${raw}px`);
    syncChatViewport();
  };

  window.__handleBack = () => {
    try {
      return Boolean(onBack());
    } catch {
      return false;
    }
  };

  window.__markBackConsumed = () => {
    /* 兼容旧桥接，Vue 统一由 overlayStore 消费返回键 */
  };

  window.addEventListener('resize', () => {
    syncChromeHeight();
    syncChatViewport();
  });
  window.visualViewport?.addEventListener('resize', syncChatViewport);
  window.visualViewport?.addEventListener('scroll', syncChatViewport);

  readNativeSafeArea();
}

export function vibrate(enabled: boolean, pattern: number | number[] = 18) {
  if (!enabled) return;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
  }
}

export function speakText(text: string, onError: (msg: string) => void) {
  if (!('speechSynthesis' in window)) {
    onError('当前浏览器不支持语音朗读');
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.rate = 0.9;
    utter.pitch = 1;
    utter.onerror = () => onError('系统缺少英语语音包，可在系统设置里安装');
    window.speechSynthesis.speak(utter);
    const voices = window.speechSynthesis.getVoices();
    if (voices.length === 0) {
      setTimeout(() => {
        if (!window.speechSynthesis.speaking) {
          onError('系统缺少英语语音包，可在系统设置里安装');
        }
      }, 1200);
    }
  } catch {
    onError('朗读失败，请检查系统语音服务');
  }
}

export async function saveTextFile(filename: string, content: string): Promise<{ ok: boolean; path?: string }> {
  const platform = detectPlatform();
  if (platform === 'android' && window.AndroidTheme?.saveText) {
    const saved = window.AndroidTheme.saveText(filename, content);
    return { ok: Boolean(saved), path: saved || undefined };
  }
  if (platform === 'desktop' && window.mygo?.call) {
    const saved = await window.mygo.call<string>('DesktopService.SaveText', filename, content);
    return { ok: Boolean(saved), path: saved || undefined };
  }
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { ok: true, path: filename };
}

export async function shareStatsCard(
  card: HTMLElement,
  dialog: HTMLElement | null
): Promise<{ ok: boolean; message: string }> {
  const platform = detectPlatform();
  const rect = card.getBoundingClientRect();
  const filename = `cet4-stats-${Date.now()}.png`;

  if (platform === 'android' && window.AndroidTheme?.shareSummary) {
    window.AndroidTheme.shareSummary(
      Math.round(rect.left),
      Math.round(rect.top),
      Math.round(rect.width),
      Math.round(rect.height),
      filename
    );
    return { ok: true, message: '正在生成分享图片' };
  }

  if (platform === 'desktop' && window.mygo?.call) {
    const saved = await window.mygo.call<string>(
      'DesktopService.CaptureStats',
      Math.round(rect.left),
      Math.round(rect.top),
      Math.round(rect.width),
      Math.round(rect.height),
      window.innerWidth
    );
    if (saved) return { ok: true, message: `截图已保存：${saved}` };
    return { ok: false, message: '截图保存失败' };
  }

  void dialog;
  return { ok: false, message: '截图分享请在 Android 或桌面客户端内使用' };
}
