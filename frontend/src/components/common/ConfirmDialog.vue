<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import { useOverlayStore } from '@/stores/overlay';
import SvgIcon from './SvgIcon.vue';

const overlay = useOverlayStore();
const dialogRef = ref<HTMLDialogElement | null>(null);

watch(
  () => overlay.confirmState?.open,
  async (open) => {
    await nextTick();
    const el = dialogRef.value;
    if (!el) return;
    if (open) {
      if (typeof el.showModal === 'function' && !el.open) el.showModal();
      else el.setAttribute('open', '');
    } else if (el.open) {
      el.close();
    }
  }
);

function onBackdropClick(event: MouseEvent) {
  const el = dialogRef.value;
  if (!el || event.target !== el) return;
  const rect = el.getBoundingClientRect();
  const outside =
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom;
  if (outside) overlay.resolveConfirm(false);
}

function onCancel(event: Event) {
  event.preventDefault();
  overlay.resolveConfirm(false);
}
</script>

<template>
  <dialog
    v-if="overlay.confirmState?.open"
    ref="dialogRef"
    class="md-dialog"
    @click="onBackdropClick"
    @cancel="onCancel"
  >
    <div class="dialog-icon">
      <SvgIcon :name="overlay.confirmState.danger ? 'i-alert' : 'i-info'" />
    </div>
    <h3>{{ overlay.confirmState.title }}</h3>
    <p>{{ overlay.confirmState.body }}</p>
    <div class="dialog-actions">
      <button class="btn btn--text" type="button" @click="overlay.resolveConfirm(false)">取消</button>
      <button
        class="btn"
        :class="overlay.confirmState.danger ? 'btn--danger' : 'btn--filled'"
        type="button"
        @click="overlay.resolveConfirm(true)"
      >
        {{ overlay.confirmState.confirmText || '确定' }}
      </button>
    </div>
  </dialog>
</template>
