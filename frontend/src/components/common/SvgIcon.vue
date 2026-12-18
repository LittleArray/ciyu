<script setup lang="ts">
defineProps<{
  name: string;
  extraClass?: string;
}>();
</script>

<template>
  <svg :class="['icon', extraClass]" aria-hidden="true">
    <use :href="`#${name}`"></use>
  </svg>
</template>
