<script setup lang="ts">
import { useAppStore } from '@/stores/app';
import SvgIcon from './SvgIcon.vue';

const app = useAppStore();
</script>

<template>
  <div
    class="snackbar"
    :class="{
      'is-open': app.toastState.open,
      'is-error': app.toastState.type === 'error'
    }"
    role="status"
    aria-live="polite"
  >
    <SvgIcon :name="app.toastState.type === 'error' ? 'i-alert' : 'i-info'" />
    <span>{{ app.toastState.message }}</span>
  </div>
</template>
