<script setup lang="ts">
  /**
   * Карточка существа у фишки под курсором — статблок, как в книге. Показ,
   * клавишу, закрепление и права берёт на себя приложение
   * (`api.entityPreview`), здесь только содержимое. Имя и портрет — в
   * `CreatureStatBlockHeader`: шапка не прокручивается.
   *
   * Числа — те же, что на листе: с эффектами и аурами. Нажимается всё, что
   * бросается: характеристики, спасброски, навыки, инициатива и действия.
   */
  import type { SceneEntity } from '@vtt/shared';
  import type {
    AbilityType,
    CreatureSkillEntry,
  } from '@vtt/shared/system/dnd.js';

  import type { CreatureCheckRoll } from '../../../composables/creatureCheckRoll';

  import { computed } from 'vue';

  import ItemDescriptionRenderer from '@/shared_ui/components/ItemDescriptionRenderer.vue';
  import {
    formatCreatureInitiative,
    getCreaturePassivePerception,
    getLanguageLabel,
    getMovementList,
    isDndCreature,
    listCreatureSkills,
    listEntitySenses,
    SENSE_LABELS,
  } from '@vtt/shared/system/dnd.js';

  import {
    buildCreatureAbilityRoll,
    buildCreatureInitiativeRoll,
    buildCreatureSavingThrowRoll,
    buildCreatureSkillRoll,
  } from '../../../composables/creatureCheckRoll';
  import { openDiceRollWindow } from '../../../composables/diceRollWindow';
  import { useResolvedStats } from '../../../composables/useResolvedStats';
  import {
    useWorldDistance,
    useWorldSpeed,
  } from '../../../composables/worldDistance';
  import {
    FEET_UNIT_LABEL,
    GRANT_FIELD_LABELS,
    GRANT_SECTION_LABELS,
    INITIATIVE_ROLL_LABELS,
    SHEET_TILE_LABELS,
  } from '../../actor/constants';
  import { formatSignedNumber } from '../../actor/utils/formatSignedNumber';
  import { useCreatureDefenseLabels } from '../composables/useCreatureDefenseLabels';
  import {
    CREATURE_ACTION_SECTIONS,
    CREATURE_ACTIONS_BLOCK_LABELS,
    CREATURE_SHEET_LABELS,
    CREATURE_STAT_BLOCK_LABELS,
    CREATURE_STAT_BLOCK_LIST_SEPARATOR,
  } from '../constants';
  import {
    formatCreatureChallenge,
    formatCreatureExtraExperience,
  } from '../utils/creatureIdentity';
  import {
    getCreatureSectionActions,
    getCreatureSectionDescription,
  } from '../utils/creatureSections';
  import CreatureStatBlockAbilities from './CreatureStatBlockAbilities.vue';
  import CreatureStatBlockEntry from './CreatureStatBlockEntry.vue';
  import CreatureStatBlockSpells from './CreatureStatBlockSpells.vue';
  import StatBlockHeading from './StatBlockHeading.vue';
  import StatBlockLine from './StatBlockLine.vue';
  import StatBlockRollButton from './StatBlockRollButton.vue';

  // Приложение передаёт и то, что карточке не нужно (сцена, фишка, права): на
  // корневой элемент это попасть не должно
  defineOptions({ inheritAttrs: false });

  const props = defineProps<{
    /** Сущность фишки — живой объект мира, только для чтения */
    entity: SceneEntity;
  }>();

  const { formatRulesFeet, unitLabel } = useWorldDistance();
  const { getDefenseLabel } = useCreatureDefenseLabels();

  const creature = computed(() =>
    isDndCreature(props.entity) ? props.entity : null,
  );

  const { resolvedStats } = useResolvedStats(creature);

  // ── Бой ─────────────────────────────────────────────────────────────────

  const challengeLabel = computed(() =>
    creature.value
      ? [
          formatCreatureChallenge(creature.value.system.challengeRating),
          formatCreatureExtraExperience(creature.value.system),
        ]
          .filter(Boolean)
          .join(' ')
      : '',
  );

  /** «11 / 11» и формула; особый случай («половина хитов призывателя») — текстом */
  const hitPoints = computed(() => {
    const record = creature.value?.system.hitPoints;

    return {
      current: record?.current ?? record?.average ?? 0,
      max: record?.max ?? record?.average ?? 0,
      temporary: record?.temp ?? 0,
      formula: record?.formula ?? '',
      text: record?.text ?? '',
    };
  });

  /** Инициатива и её пассивное значение: «+2» и «12» */
  const initiative = computed(() => {
    const total = resolvedStats.value?.initiative ?? 0;

    return {
      modifier: formatSignedNumber(total),
      passive: formatCreatureInitiative(total).label,
    };
  });

  const { toWorldSpeed } = useWorldSpeed(
    () => creature.value?.system.movement.units,
  );

  /** «40 фт., полёт 60 фт. (парит)» — ходьба без названия, как в книге */
  const speedLabel = computed(() => {
    const movement = creature.value?.system.movement;

    if (!movement) {
      return '';
    }

    const speeds = getMovementList({
      ...movement,
      ...resolvedStats.value?.movement,
    });

    return (
      [
        ...speeds.filter(({ type }) => type === 'walk'),
        ...speeds.filter(({ type }) => type !== 'walk'),
      ]
        .map(({ type, value, label }) => {
          const speed = `${toWorldSpeed(value)} ${unitLabel(FEET_UNIT_LABEL)}`;

          if (type === 'walk') {
            return speed;
          }

          const hover =
            type === 'fly' && movement.hover
              ? ` (${CREATURE_STAT_BLOCK_LABELS.hover})`
              : '';

          return `${label.toLocaleLowerCase('ru')} ${speed}${hover}`;
        })
        .join(CREATURE_STAT_BLOCK_LIST_SEPARATOR)
      || CREATURE_STAT_BLOCK_LABELS.none
    );
  });

  // ── Навыки, защиты, чувства ─────────────────────────────────────────────

  const skills = computed(() =>
    creature.value
      ? listCreatureSkills(creature.value, resolvedStats.value)
      : [],
  );

  /** Строки защит: пустых в статблоке не бывает */
  const defenseLines = computed(() => {
    const defenses = creature.value?.system.defenses;

    if (!defenses) {
      return [];
    }

    return [
      {
        label: CREATURE_SHEET_LABELS.vulnerabilities,
        keys: defenses.vulnerabilities,
        text: defenses.vulnerabilitiesText,
      },
      {
        label: CREATURE_SHEET_LABELS.resistances,
        keys: defenses.resistances,
        text: defenses.resistancesText,
      },
      {
        label: CREATURE_SHEET_LABELS.immunities,
        keys: defenses.immunities,
        text: defenses.immunitiesText,
      },
      {
        label: GRANT_FIELD_LABELS.conditionImmunities,
        keys: defenses.conditionImmunities,
        text: undefined,
      },
    ]
      .map(({ label, keys, text }) => ({
        label,
        value: [...keys.map(getDefenseLabel), text]
          .filter(Boolean)
          .join(CREATURE_STAT_BLOCK_LIST_SEPARATOR),
      }))
      .filter(({ value }) => value !== '');
  });

  /** «тёмное зрение 60 фт., пассивная Внимательность 15» */
  const sensesLabel = computed(() => {
    if (!creature.value || !resolvedStats.value) {
      return '';
    }

    const senses = listEntitySenses(resolvedStats.value.senses).map(
      ({ type, range }) =>
        `${SENSE_LABELS[type].toLocaleLowerCase('ru')} ${formatRulesFeet(range, FEET_UNIT_LABEL)}`,
    );

    return [
      ...senses,
      `${CREATURE_STAT_BLOCK_LABELS.passivePerception} ${getCreaturePassivePerception(
        creature.value,
        resolvedStats.value,
      )}`,
    ].join(CREATURE_STAT_BLOCK_LIST_SEPARATOR);
  });

  const languagesLabel = computed(() => {
    const system = creature.value?.system;

    return (
      [
        ...(system?.languages ?? []).map(getLanguageLabel),
        system?.languagesNote,
      ]
        .filter(Boolean)
        .join(CREATURE_STAT_BLOCK_LIST_SEPARATOR)
      || CREATURE_STAT_BLOCK_LABELS.none
    );
  });

  // ── Действия ────────────────────────────────────────────────────────────

  /** Разделы, в которых есть что показать, в порядке книги */
  const actionSections = computed(() => {
    const system = creature.value?.system;

    if (!system) {
      return [];
    }

    return CREATURE_ACTION_SECTIONS.map(({ key, title }) => ({
      key,
      title,
      note:
        key === 'legendary'
          ? `${system.legendary.count}${CREATURE_ACTIONS_BLOCK_LABELS.legendaryPerRoundSuffix}`
          : undefined,
      description: getCreatureSectionDescription(system, key),
      actions: getCreatureSectionActions(system, key),
    })).filter(
      ({ actions, description }) => actions.length > 0 || description !== '',
    );
  });

  // ── Броски ──────────────────────────────────────────────────────────────

  /** Кто бросает: существо читается в момент броска */
  const checkRoller = computed(() => ({
    getCreature: () => creature.value ?? undefined,
    stats: resolvedStats.value,
  }));

  /**
   * Открывает окно броска. Через менеджер окон, а не внутри карточки: та
   * исчезает, как только отпустили клавишу, и унесла бы окно с собой.
   *
   * @param roll - чем открыть окно
   */
  function openRoll(roll: CreatureCheckRoll): void {
    openDiceRollWindow({ ...roll, actorName: creature.value?.name });
  }

  /**
   * Бросает проверку характеристики.
   *
   * @param ability - характеристика
   */
  function handleAbilityCheck(ability: AbilityType): void {
    if (resolvedStats.value) {
      openRoll(
        buildCreatureAbilityRoll(
          checkRoller.value,
          ability,
          resolvedStats.value.abilityMods[ability],
        ),
      );
    }
  }

  /**
   * Бросает спасбросок.
   *
   * @param ability - характеристика спасброска
   */
  function handleSavingThrow(ability: AbilityType): void {
    if (resolvedStats.value) {
      openRoll(
        buildCreatureSavingThrowRoll(
          checkRoller.value,
          ability,
          resolvedStats.value.saves[ability],
        ),
      );
    }
  }

  /**
   * Бросает проверку навыка.
   *
   * @param skill - навык
   */
  function handleSkillCheck(skill: CreatureSkillEntry): void {
    openRoll(buildCreatureSkillRoll(checkRoller.value, skill));
  }

  /** Бросает инициативу */
  function handleInitiativeRoll(): void {
    if (resolvedStats.value) {
      openRoll(buildCreatureInitiativeRoll(resolvedStats.value));
    }
  }
</script>

<template>
  <article
    v-if="creature && resolvedStats"
    class="flex flex-col gap-3 text-sm text-default"
  >
    <div class="flex flex-col">
      <div class="flex flex-wrap gap-x-5">
        <StatBlockLine :label="SHEET_TILE_LABELS.armorClass">
          {{ resolvedStats.armorClass }}
        </StatBlockLine>

        <StatBlockLine :label="SHEET_TILE_LABELS.initiative">
          <StatBlockRollButton
            :label="initiative.modifier"
            :hint="INITIATIVE_ROLL_LABELS.button"
            @roll="handleInitiativeRoll"
          />
          ({{ initiative.passive }})
        </StatBlockLine>
      </div>

      <StatBlockLine :label="CREATURE_STAT_BLOCK_LABELS.hitPoints">
        <span class="font-semibold text-highlighted tabular-nums">
          {{ hitPoints.current }} / {{ hitPoints.max }}
        </span>

        <span
          v-if="hitPoints.temporary > 0"
          class="ml-1 text-shield"
        >
          +{{ hitPoints.temporary }}
          {{ CREATURE_STAT_BLOCK_LABELS.temporaryHitPointsSuffix }}
        </span>

        <span
          v-if="hitPoints.formula"
          class="ml-1 text-muted"
        >
          ({{ hitPoints.formula }})
        </span>

        <span
          v-if="hitPoints.text"
          class="ml-1"
        >
          {{ hitPoints.text }}
        </span>
      </StatBlockLine>

      <StatBlockLine :label="CREATURE_STAT_BLOCK_LABELS.speed">
        {{ speedLabel }}
      </StatBlockLine>
    </div>

    <CreatureStatBlockAbilities
      :creature="creature"
      :stats="resolvedStats"
      @check="handleAbilityCheck"
      @save="handleSavingThrow"
    />

    <div class="flex flex-col border-b border-default pb-2">
      <StatBlockLine
        v-if="skills.length > 0"
        :label="GRANT_SECTION_LABELS.skills"
      >
        <span
          v-for="skill in skills"
          :key="skill.id"
          class="mr-2 whitespace-nowrap"
        >
          {{ skill.name }}
          <StatBlockRollButton
            :label="formatSignedNumber(skill.modifier)"
            :hint="`${CREATURE_STAT_BLOCK_LABELS.rollCheck}, ${skill.name}`"
            @roll="handleSkillCheck(skill)"
          />
        </span>
      </StatBlockLine>

      <StatBlockLine
        v-for="line in defenseLines"
        :key="line.label"
        :label="line.label"
      >
        {{ line.value }}
      </StatBlockLine>

      <StatBlockLine :label="CREATURE_STAT_BLOCK_LABELS.senses">
        {{ sensesLabel }}
      </StatBlockLine>

      <StatBlockLine :label="GRANT_SECTION_LABELS.languages">
        {{ languagesLabel }}
      </StatBlockLine>

      <div class="flex flex-wrap gap-x-5">
        <StatBlockLine :label="CREATURE_STAT_BLOCK_LABELS.challenge">
          {{ challengeLabel }}
        </StatBlockLine>

        <StatBlockLine :label="SHEET_TILE_LABELS.proficiency">
          {{ formatSignedNumber(resolvedStats.proficiencyBonus) }}
        </StatBlockLine>
      </div>
    </div>

    <section
      v-if="creature.system.traits.length > 0"
      class="flex flex-col gap-2"
    >
      <StatBlockHeading :title="GRANT_SECTION_LABELS.features" />

      <CreatureStatBlockEntry
        v-for="(trait, index) in creature.system.traits"
        :key="trait.id ?? index"
        :creature="creature"
        :action="trait"
      />
    </section>

    <section
      v-for="section in actionSections"
      :key="section.key"
      class="flex flex-col gap-2"
    >
      <StatBlockHeading
        :title="section.title"
        :note="section.note"
      />

      <ItemDescriptionRenderer
        v-if="section.description"
        :content="section.description"
        class="md-content--compact text-sm text-muted"
      />

      <CreatureStatBlockEntry
        v-for="(action, index) in section.actions"
        :key="action.id ?? index"
        :creature="creature"
        :action="action"
        :section="section.key"
      />
    </section>

    <CreatureStatBlockSpells :creature="creature" />
  </article>
</template>
