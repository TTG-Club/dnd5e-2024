<script setup lang="ts">
  /**
   * Шаг мастера класса «Замена заклинаний»: умение, взятое раньше, разрешает
   * при повышении уровня заменить одно из выбранных заклинаний другим из того
   * же пула («Магические открытия» барда). Так же сделано в листе персонажа на
   * сайте: «какое заменить» и «на какое» — двумя полями, замена необязательна,
   * а наполовину сделанная держит шаг.
   *
   * Пул «на какое» собирается тем же разбором, что и исходный выбор, но с
   * кругом ячеек на получаемом уровне и без уже выбранных заклинаний.
   */

  import type {
    ChoiceSpellSwapOffer,
    DnDActor,
    Spell,
  } from '@vtt/shared/system/dnd.js';

  import type { ChoicePickerOption } from '../../ChoicePickerModal.vue';

  import { computed } from 'vue';

  import { countIncompleteChoiceSpellSwaps } from '@vtt/shared/system/dnd.js';

  import ChoicePickerField from '../../ChoicePickerField.vue';
  import { CHOICE_SPELL_SWAP_LABELS } from '../../constants';
  import FeatChoicesFields from '../../feat/FeatChoicesFields.vue';
  import { spellPickerOption } from '../../utils/spellPickerOption';

  const props = defineProps<{
    /** Замены, которые можно сделать на этом уровне */
    offers: ReadonlyArray<ChoiceSpellSwapOffer>;
    /** Ответы замен: ключи «какое» и «на какое» → id компендиума */
    selections: Record<string, string[]>;
    /** Лист персонажа: по нему сужается пул */
    actor: DnDActor;
    /** Бонус мастерства — от него зависит количество у части выборов */
    proficiencyBonus: number;
    /** Заклинания каталога: пул «на какое» и названия выбранного раньше */
    spells: ReadonlyArray<Spell>;
    /** Наибольший круг ячеек на получаемом уровне */
    maxSpellSlotLevel: number;
  }>();

  const emit = defineEmits<{
    'update:selections': [selections: Record<string, string[]>];
  }>();

  /** Заклинания каталога по id — для названий выбранного раньше */
  const spellById = computed(
    () => new Map(props.spells.map((spell) => [spell.id, spell])),
  );

  /**
   * Строки замен: варианты «какое заменить» и выбор «на какое». Что заменить,
   * уже сужено движком до заклинаний, которые умение выдало на лист и которые
   * есть в каталоге: без записи компендиума не узнать названия, а по названию
   * лист и снимает заклинание.
   */
  const swapRows = computed(() =>
    props.offers.map((offer) => {
      const removeOptions = offer.knownSpellIds.flatMap<ChoicePickerOption>(
        (spellId) => {
          const spell = spellById.value.get(spellId);

          return spell ? [spellPickerOption(spell)] : [];
        },
      );

      return {
        offer,
        removeOptions,
        removeSelected: props.selections[offer.removeKey] ?? [],
        takeChoices: [
          { ...offer.takeChoice, label: CHOICE_SPELL_SWAP_LABELS.take },
        ],
        isPending:
          countIncompleteChoiceSpellSwaps([offer], props.selections) > 0,
      };
    }),
  );

  /**
   * Записывает, какое заклинание заменить: заменяют по одному.
   *
   * @param removeKey - ключ ответа «какое заменить»
   * @param values - выбранные id
   */
  function setRemove(removeKey: string, values: string[]): void {
    emit('update:selections', {
      ...props.selections,
      [removeKey]: values.slice(0, 1),
    });
  }

  /**
   * Записывает ответ «на какое»: поле выбора отдаёт ответы целиком.
   *
   * @param selections - ответы замен
   */
  function setTake(selections: Record<string, string[]>): void {
    emit('update:selections', selections);
  }
</script>

<template>
  <div class="flex flex-col gap-4">
    <p class="text-sm text-dimmed">
      {{ CHOICE_SPELL_SWAP_LABELS.hint }}
    </p>

    <div
      v-for="row in swapRows"
      :key="row.offer.removeKey"
      class="flex flex-col gap-3 rounded-xl border border-default/50 bg-elevated/30 p-3"
    >
      <span class="text-sm font-medium text-highlighted">
        {{ row.offer.featureName }}
      </span>

      <ChoicePickerField
        :label="CHOICE_SPELL_SWAP_LABELS.remove"
        :subtitle="row.offer.featureName"
        :options="row.removeOptions"
        :selected="row.removeSelected"
        :max="1"
        :empty-text="CHOICE_SPELL_SWAP_LABELS.emptyKnown"
        @update:selected="setRemove(row.offer.removeKey, $event)"
      />

      <FeatChoicesFields
        :model-value="selections"
        :choices="row.takeChoices"
        :actor="actor"
        :proficiency-bonus="proficiencyBonus"
        :spells="spells"
        :max-spell-slot-level="maxSpellSlotLevel"
        :excluded-values="row.offer.excludedSpellIds"
        @update:model-value="setTake"
      />

      <p
        v-if="row.isPending"
        class="text-xs text-warning"
      >
        {{ CHOICE_SPELL_SWAP_LABELS.pending }}
      </p>
    </div>
  </div>
</template>
