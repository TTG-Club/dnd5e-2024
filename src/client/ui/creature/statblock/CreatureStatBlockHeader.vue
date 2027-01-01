<script setup lang="ts">
  /**
   * Шапка карточки существа: имя, вид и портрет. Приложение держит её на месте,
   * пока содержимое карточки прокручивают (`header` в `api.entityPreview`).
   */
  import type { SceneEntity } from '@vtt/shared';

  import { computed } from 'vue';

  import { useWorldStore } from '@/stores/worldStore';
  import { isDndCreature } from '@vtt/shared/system/dnd.js';

  import { CREATURE_STAT_BLOCK_LIST_SEPARATOR } from '../constants';
  import CreaturePortrait from '../CreaturePortrait.vue';
  import { describeCreatureKind } from '../utils/creatureIdentity';

  // Приложение передаёт и то, что шапке не нужно (сцена, фишка, права)
  defineOptions({ inheritAttrs: false });

  const props = defineProps<{
    /** Сущность фишки — живой объект мира, только для чтения */
    entity: SceneEntity;
  }>();

  const worldStore = useWorldStore();

  const worldPort = computed(() => worldStore.currentWorld?.port);

  const creature = computed(() =>
    isDndCreature(props.entity) ? props.entity : null,
  );

  /**
   * «Большой, аберрация, хаотичное нейтральное» — через запятую: размер
   * подписан в мужском роде, и «Большой аберрация» читалось бы ошибкой.
   */
  const kindLabel = computed(() => {
    if (!creature.value) {
      return '';
    }

    const { size, type, alignment } = describeCreatureKind(creature.value);

    return [
      size,
      type.toLocaleLowerCase('ru'),
      alignment.toLocaleLowerCase('ru'),
    ].join(CREATURE_STAT_BLOCK_LIST_SEPARATOR);
  });
</script>

<template>
  <div
    v-if="creature"
    class="flex items-start justify-between gap-3 text-sm"
  >
    <div class="min-w-0">
      <h3
        class="font-serif text-xl leading-tight font-semibold tracking-wide wrap-break-word text-highlighted"
      >
        {{ creature.name }}
      </h3>

      <p
        v-if="creature.nameEn"
        class="text-xs text-dimmed"
      >
        {{ creature.nameEn }}
      </p>

      <p class="mt-1 text-muted italic">
        {{ kindLabel }}
      </p>
    </div>

    <div class="size-16 shrink-0">
      <CreaturePortrait
        :creature="creature"
        :world-port="worldPort"
      />
    </div>
  </div>
</template>
