import { defineStore } from 'pinia';
import { ref } from 'vue';

export interface ConfirmOptions {
  title: string;
  body: string;
  confirmText?: string;
  danger?: boolean;
}

export const useOverlayStore = defineStore('overlay', () => {
  const statsOpen = ref(false);
  const chatSheetOpen = ref(false);
  const chatHistoryOpen = ref(false);
  const confirmState = ref<(ConfirmOptions & { open: boolean }) | null>(null);
  let confirmResolver: ((ok: boolean) => void) | null = null;

  function openStats() {
    statsOpen.value = true;
  }

  function closeStats() {
    statsOpen.value = false;
  }

  function setChatSheetOpen(open: boolean) {
    chatSheetOpen.value = Boolean(open);
  }

  function setChatHistoryOpen(open: boolean) {
    chatHistoryOpen.value = Boolean(open);
  }

  function confirm(options: ConfirmOptions): Promise<boolean> {
    if (confirmResolver) {
      confirmResolver(false);
      confirmResolver = null;
    }
    return new Promise((resolve) => {
      confirmResolver = resolve;
      confirmState.value = { ...options, open: true };
    });
  }

  function resolveConfirm(ok: boolean) {
    confirmState.value = null;
    if (confirmResolver) {
      const fn = confirmResolver;
      confirmResolver = null;
      fn(ok);
    }
  }

  /**
   * 给 Android 原生返回键（window.__handleBack）调用：
   * 按浮层优先级关掉最顶层，返回 true 表示已消费，false 交给系统退出应用。
   */
  function closeTop(): boolean {
    if (confirmState.value?.open) {
      resolveConfirm(false);
      return true;
    }
    if (statsOpen.value) {
      closeStats();
      return true;
    }
    if (chatHistoryOpen.value) {
      setChatHistoryOpen(false);
      return true;
    }
    if (chatSheetOpen.value) {
      setChatSheetOpen(false);
      return true;
    }
    return false;
  }

  return {
    statsOpen,
    chatSheetOpen,
    chatHistoryOpen,
    confirmState,
    openStats,
    closeStats,
    setChatSheetOpen,
    setChatHistoryOpen,
    confirm,
    resolveConfirm,
    closeTop
  };
});
