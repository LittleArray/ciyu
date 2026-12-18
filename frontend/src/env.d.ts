/// <reference types="vite/client" />

declare const __CIYU_TARGET__: string;
declare const __CIYU_VERSION__: string;
declare const __CIYU_GIT_SHA__: string;
declare const __CIYU_BUILD_TIME__: string;

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

interface AndroidThemeBridge {
  setDark?: (dark: boolean) => void;
  getSafeArea?: () => string | { top: number; bottom: number; left: number; right: number };
  getImeHeight?: () => string | number;
  shareSummary?: (left: number, top: number, width: number, height: number, filename: string) => void;
  saveText?: (filename: string, content: string) => string;
}

interface MyGoBridge {
  call: <T = unknown>(method: string, ...args: unknown[]) => Promise<T>;
}

interface Window {
  AndroidTheme?: AndroidThemeBridge;
  mygo?: MyGoBridge;
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      CapacitorHttp?: {
        request: (opts: Record<string, unknown>) => Promise<{ status: number; data: unknown }>;
      };
    };
  };
  Go?: new () => {
    importObject: WebAssembly.Imports;
    env: Record<string, string>;
    run: (instance: WebAssembly.Instance) => void;
  };
  CiyuCore?: {
    invoke: (method: string, payload: string) => string;
  };
  initSqlJs?: (config?: { locateFile?: (file: string) => string }) => Promise<unknown>;
  __setSafeArea?: (left: number, top: number, right: number, bottom: number) => void;
  __setImeHeight?: (height: number) => void;
  __handleBack?: () => boolean;
  __markBackConsumed?: () => void;
}
