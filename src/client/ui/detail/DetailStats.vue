<script setup lang="ts">
  /**
   * Показатели записи плитками: ряд сам делится по ширине окна, а плитки
   * последнего ряда растягиваются — пустых мест справа не остаётся.
   */
</script>

<template>
  <!-- `empty:hidden`: у записи без показателей не остаётся лишнего отступа -->
  <dl class="flex flex-wrap gap-2 empty:hidden">
    <slot />
  </dl>
</template>
