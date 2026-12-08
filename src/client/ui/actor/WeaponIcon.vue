<script setup lang="ts">
  import type { WeaponRangeType } from '@vtt/shared/system/dnd.js';

  import { computed } from 'vue';

  import { resolveWeaponIcon } from '@vtt/shared/system/dnd.js';

  const props = defineProps<{
    /** Ключ базового типа оружия */
    baseType?: string;
    /** Дальность боя самого оружия */
    rangeType?: WeaponRangeType;
  }>();

  /** Значок по дальности боя: меч для ближнего, лук для дальнобойного */
  const iconName = computed(() =>
    resolveWeaponIcon({
      rangeType: props.rangeType,
      baseType: props.baseType,
    }),
  );
</script>

<template>
  <UIcon :name="iconName" />
</template>
