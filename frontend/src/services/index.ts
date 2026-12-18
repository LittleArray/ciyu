import './legacy/storage.js';
import './legacy/ciyu-core.js';
import './legacy/db.js';
import './legacy/llm.js';
import './legacy/prompts.js';
import './legacy/diagnosis.js';

export type PlatformKind = 'android' | 'desktop' | 'web';

export function detectPlatform(): PlatformKind {
  if (typeof window !== 'undefined') {
    if (window.mygo && typeof window.mygo.call === 'function') return 'desktop';
    if (window.AndroidTheme || window.Capacitor?.isNativePlatform?.()) return 'android';
  }
  return 'web';
}

export interface CoreClient {
  selectSession: (payload: Record<string, unknown>) => Promise<any>;
  answer: (payload: Record<string, unknown>) => Promise<any>;
  summary: (payload: Record<string, unknown>) => Promise<any>;
  diagnose: (payload: Record<string, unknown>) => Promise<any>;
  version: () => Promise<any>;
}

/**
 * 统一启动决策核心：
 * - Desktop (MyGo)：直接走 Go 原生 CoreService，不加载 core.wasm
 * - Android / Web：加载 core.wasm
 */
export async function bootCore(): Promise<CoreClient> {
  const win = window as any;
  if (win.mygo && typeof win.mygo.call === 'function') {
    const client: CoreClient = {
      selectSession: (payload) => win.mygo.call('CoreService.SelectSession', payload),
      answer: (payload) => win.mygo.call('CoreService.Answer', payload),
      summary: (payload) => win.mygo.call('CoreService.Summary', payload),
      diagnose: (payload) => win.mygo.call('CoreService.Diagnose', payload),
      version: () => win.mygo.call('CoreService.Version')
    };
    win.CiyuCoreClient = client;
    return client;
  }
  if (typeof win.loadCiyuCore !== 'function') {
    throw new Error('Core loader 未初始化');
  }
  const client = await win.loadCiyuCore();
  win.CiyuCoreClient = client;
  return client;
}

const cet4 = (window as any).CET4 || {};

export const db: any = cet4.db;
export const llm: any = cet4.llm;
export const prompts: any = cet4.prompts;
export const diagnosis: any = cet4.diagnosis;
