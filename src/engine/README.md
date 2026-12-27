# D&D 5e System — Архитектура расчётов

Движок правил D&D 5e: типы, расчёты, боевой пайплайн, справочные данные.
Живёт в `src/engine/` этого репозитория, точка входа — `index.ts`.

## Границы: ядро не знает D&D

D&D-кластер **приватен для системы dnd5e**. Ядро (клиентское/серверное `core`,
сторы, сокеты, hooks, транспорт) работает только с нейтральными типами и с
контрактом `VttSystem` — про содержимое D&D-правил оно не знает ничего.

### Импорт только через субпуть

В ядре движка нет: `@vtt/shared` подпути `./system/dnd.js` не экспортирует.
Спецификатор `@vtt/shared/system/dnd.js` — алиас этой репы на
`src/engine/index.ts`: `vite.config.ts` (`resolve.alias`),
`scripts/lib/serverBuildOptions.mjs` (`alias`) и `tsconfig.json` (`paths`); в
бандл движок инлайнится.

Код системы импортит его так:

```ts
import { calculateWeaponAttackModifier, dnd5eSystemInstance } from '@vtt/shared/system/dnd.js';
```

### Нейтральное ↔ D&D-форма

| Слой | Где | Что знает |
|------|-----|-----------|
| Нейтральные типы (ядро, `@vtt/shared`) | `types/index.ts`, `types/base.ts` | `BaseActor`, `BaseCreature`, `BaseGameItem`, `SceneEntity`, `CompendiumEntry`. Поле `system: Record<string, unknown>` — «чёрный ящик» |
| Нейтральные контракты | `system/contracts/**` | `BaseActiveEffect`, `EffectOrigin`, `EffectDuration`, `EffectAura` — кросс-катные VTT-концепты (зрение, ауры, состояния) |
| Контракт системы | `system/vttSystem.ts` | Интерфейс `VttSystem` — единственная дверь, через которую ядро зовёт правила |
| D&D-форма | `src/engine/dndEntities.ts` | `DnDActor`, `DnDCreature`, `DnDGameItem` — сужения нейтральных баз; `Spell` — собственная форма |
| D&D-правила | остальной `src/engine/**` | расчёты, эффекты, урон, отдых, справочники |

**Типы ядра не знают движка.** Из `types/index.ts` ядра есть ровно один
импорт в сторону систем — нейтральный контракт
`system/contracts/activeEffect.js` (`BaseActiveEffect`); D&D-типов в
`@vtt/shared` нет.

### Носитель инвентаря — свойство записи, а не сорт сущности

Обмен предметами не спрашивает, кто перед ним. `entityGuards.ts` объявляет тип
`DnDInventoryEntity` (сущность сцены с массивом `equipment`) и структурный гвард
`hasInventory`; правило переноса живёт отдельным модулем `itemTransfer.ts` и
знает только этот тип.

Следствие: появится третий носитель предметов — сундук, транспорт, фамильяр —
он вступит в обмен, как только заведёт у себя `equipment`. Править правила
переноса при этом не придётся. Метод контракта
`Dnd5eVttSystem.transferItemBetweenEntities` — тонкая обёртка над
`transferItem`, чтобы у ядра и у листа был один расчёт, а не две копии.

Хранилища предметов (мешки, сундуки, кучи на земле) — сущность ядра, а не
системы. Система отдаёт ядру два шага переноса — `takeItemFromEntity` (весь
предмет или часть стопки) и `giveItemToEntity` (новый id, снят «надет»,
`storageId` мешка сохраняется), — и `transferItem` собран из тех же двух шагов.
Что считается мешком и сколько в него влезает — `itemContainer.ts`
(`isContainerItem`, `canStoreItem`), а формы хранилищ (`ItemStorage`,
`ItemStorageFitInput`, `ItemStorageVerdict`) берутся из `@vtt/shared`. Можно ли
класть мешок в мешок, решает ядро (`canStorageHoldStorages`) до вызова
`canStoreItem` — система эту проверку не повторяет.

Набор снаряжения («Набор путешественника») — тоже мешок: предмет с составом
(`contents`, позиции в формате стартового снаряжения) считается контейнером без
вместимости и без поля `container`. При первом открытии лист собирает предметы
состава из компендиума и отдаёт их ядру в запросе открытия — мешок заводится
уже наполненным, мимо инвентаря (не приняло ядро состав — он возвращается в
инвентарь, `returnKitContentsToInventory`), а `planKitFill`
(`itemKit.ts`) считает инвентарь: набор теряет состав и получает
`container: {}`, его вес становится весом рюкзака из состава (книжный вес
набора считает и содержимое, а оно теперь весит само), сам рюкзак отдельным
предметом не появляется — мешок в мешок ядро не кладёт.

Порядок предметов на листе — это их порядок в массиве `equipment`: своего поля
порядка у предмета нет, и хост хранит массив как есть. Перестановку
перетаскиванием считает `moveInventoryItem` (`inventoryOrder.ts`); лист
двигает предмет только внутри своей группы списка.

Свою картинку предмету и заклинанию может поставить модуль мира. Где они лежат
в листе (`equipment`, `spells`), приложение не знает и зовёт методы контракта
`setEntityItemImage` и `setItemImage`; расчёт — в `itemImage.ts`. У предмета с
заклинанием внутри картинка меняется в обоих местах, иначе после сброса строка
показала бы прежнюю.

### `dndEntities.ts` — D&D-сущности верхнего уровня

Определения `DnDActor`/`DnDCreature`/`DnDGameItem`/`Spell` **переехали сюда из
`types/index.ts`** — именно этот переезд и развязал ядро типов от движка правил.

Каждая сущность наследует нейтральную базу и добавляет D&D-форму:

```mermaid
graph LR
  BA[BaseActor] --> DA[DnDActor]
  BC[BaseCreature] --> DC[DnDCreature]
  BG[BaseGameItem] --> DG[DnDGameItem]
  BAE[BaseActiveEffect<br/>system/contracts] --> AE[ActiveEffect<br/>src/engine/activeEffectTypes.ts]
```

Алиасов `Actor` / `Creature` / `GameItem` нет: `DnD*` — для D&D-специфичного
кода, `Base*` — для нейтрального.

### Страж: `no-system-dnd-value-outside-systems`

Это правила dependency-cruiser монорепы VTTG (`.dependency-cruiser.cjs`,
`.dependency-cruiser.client.cjs`, проверка `pnpm arch:check` там): они не дают
вернуть D&D-движок в ядро. В этой репе такой проверки нет — граница держится
тем, что движок не импортирует `vue`, `@/…` и `src/client`, а ядро ходит к
правилам только через контракт `VttSystem`.

### Реализация контракта

`dnd5eSystem.ts` → `class Dnd5eVttSystem implements VttSystem` и синглтон
`dnd5eSystemInstance`. Это и есть D&D-движок, который клиентский код системы
регистрирует через `api.defineSystem(dnd5eSystemInstance)`.

---

## Структура данных Actor

```mermaid
graph TD
  A[DnDActor extends BaseActor] --> B[system: DnDActorSystem]
  B --> C[abilities: DnDAbilityScores]
  B --> D[classes: ActorClassEntry - уровень считается из них]
  B --> E[proficiencies: DnDProficiencies]
  B --> F[movement, armorClass, hitPoints]
  B --> G[initiativeBonus, initiativeAbility]
  B --> K[species, background, size, currency, classCounters]
  A --> H[equipment: DnDGameItem]
  A --> J[spells, features, activeEffects, notes]
  A --> L[BaseActor: id, entityType, name, avatar, token, ownerIds]
```

### Поля в `system` (DnDActorSystem)

Всё, что определяется **правилами D&D 5e** (`types.ts`). Тип несёт
`[key: string]: unknown` — index signature для совместимости с
`BaseActor.system: Record<string, unknown>`.

| Поле | Тип | Описание |
|------|-----|----------|
| `abilities` | `DnDAbilityScores` | 6 характеристик (strength, dexterity, constitution, intelligence, wisdom, charisma) |
| `classes` | `ActorClassEntry[]` | Классы персонажа (массив — мультикласс). **Уровень отдельным полем не хранится** |
| `experience` | `number` | Опыт персонажа |
| `species` | `ActorSpeciesEntry \| null` | Вид (бывшая раса) + выборы особенностей |
| `background` | `ActorBackgroundEntry \| null` | Предыстория |
| `size` | `CreatureSize` | Размер (`tiny` … `gargantuan`) |
| `proficiencies` | `DnDProficiencies` | Владения: `armor`, `weapons`, `weaponMasteries` (ключи ОРУЖИЯ, чей приём достался персонажу), `masteryProperties` (сами приёмы — «Тактический мастер»), `tools`, `languages`, `savingThrows`, `skills` |
| `savingThrowSettings` | `DnDSavingThrowSettings?` | Поправки расчёта спасбросков: подменённая характеристика и свои бонусы (`savingThrows.ts`). Поля нет — всё по правилам |
| `skillSettings` | `DnDSkillSettings?` | Поправки расчёта навыков: подменённая характеристика, свои бонусы, свои навыки и группировка списка (`skills.ts`). Поля нет — всё по правилам |
| `movement` | `ActorMovement` | Типы движения (walk, swim, fly, climb, burrow, hover) + `units` |
| `armorClass` | `ActorArmorClass` | КД с формулой расчёта |
| `hitPoints` | `DnDHitPoints` | Хиты: `{ current, max, temp }` |
| `initiativeBonus` | `number` | Дополнительный бонус к инициативе |
| `initiativeAbility` | `AbilityType` | Характеристика для инициативы |
| `currency` | `DnDCurrency` | Валюта (`cp`, `sp`, `ep`, `gp`, `pp`) |
| `classCounters` | `ActorCounterState[]` | Счётчики ресурсов: класса (очки чародейства, кости превосходства), черт (очки удачи), вида (`featureId` = `species:<источник>`, «Скороход» лесного эльфа) и свои ресурсы игрока (`classKey: 'custom'`). Выданный ресурс без зарядов лист не показывает |
| `spellSlotsUsed` | `number[]?` | Использованные ячейки [1–9 круг], индекс 0 = 1-й круг |
| `pactSlotsUsed` | `number?` | Использованные ячейки Pact Magic (колдун) |
| `spellcastingAbility` | `AbilityType?` | Переопределение характеристики заклинаний |
| `spellcastingSettings` | `DnDSpellcastingSettings?` | Поправки расчёта сложности спасброска и бонуса атаки заклинанием: своё число вместо расчёта по правилам и свои бонусы (`spellcastingSettings.ts`). Поля нет — оба числа по правилам |
| `inspiration` | `boolean?` | Вдохновение (переключают ГМ и владелец, каждое изменение пишется в чат) |
| `manualHitDice` | `ManualHitDieGroup[]?` | Ручные кости хитов (NPC/кастомные актёры без классов) |

> **Уровня `system.level` НЕТ.** Суммарный уровень вычисляется:
> `getTotalLevel(actor.system.classes)` (`classTypes.ts`) — сумма `entry.level`
> по всем классам; без классов — 1.

### Поля на корне (DnDActor)

Привязаны к конкретному актору, не к правилам:

- **Добавляет `DnDActor`:** `spells`, `equipment`, `features`, `activeEffects`, `notes`
- **Наследует от `BaseActor`:** `id`, `entityType`, `name`, `description`, `avatar`, `token`, `ownerIds` (и прежний `ownerId`), `isPublic`, `autoSaves`, `system`

**У `DnDCreature` корневые коллекции свои и все необязательные:** `spells?`,
`equipment?`, `activeEffects?`. Нейтральные базы (`BaseActor`/`BaseCreature`) о
корневых коллекциях не знают, кроме нейтрального
`activeEffects?: BaseActiveEffect[]` (D&D-наследники сужают его до
`ActiveEffect[]`), — их описывает наследник конкретной системы,
а хост хранит запись целиком (`JSON.stringify`) и ничего не вырезает.

> **Хиты на корне отсутствуют.** `currentHitPoints`/`maxHitPoints`/`tempHitPoints`
> удалены — источник истины один: `system.hitPoints.{current,max,temp}`.
> Поле `effects` тоже удалено — актуальное имя `activeEffects: ActiveEffect[]`.

## Расчёт атаки и урона оружием

Итог собирается из разбора: `describeWeapon*` отдаёт слагаемые
(`WeaponModifierPart[]`), а число — их сумма. Один источник и для бейджа на
листе, и для расшифровки в подсказке: разойтись им негде.

Владелец оружия — `DnDSceneEntity`, то есть **и персонаж, и существо**: инвентарь
есть у обоих, и весь расчёт ниже общий. Расходятся они ровно в двух точках —
владение оружием (см. ниже) и основа бонуса мастерства (`getEntityProficiencyBonus`:
у актёра от суммарного уровня классов, у существа от показателя опасности).

```
calculateWeaponAttackModifier(actor, weapon, resolvedStats?)
└─ sum(describeWeaponAttack(actor, weapon, resolvedStats))
   ├─ характеристика: модификатор по ключу
   │  └─ ключ = resolveWeaponAttackAbility(actor, weapon, resolvedStats)
   │     ├─ замена от эффекта (resolveWeaponOverride) → она ← сильнее finesse и своей
   │     ├─ "finesse" → та из Силы/Ловкости, что больше   ← фехтовальное
   │     └─ иначе weapon.attackAbility ?? getDefaultWeaponAbility(rangeType)
   │        ← без явной характеристики: ranged → Ловкость, melee → Сила
   ├─ мастерство: resolveWeaponProficiency ? бонус мастерства листа : 0
   │              ← строка остаётся с нулём и пометкой «нет владения»
   ├─ weapon.attackBonus                                  ← свой бонус оружия
   ├─ weapon.magicBonus (при isMagical)                    ← магический бонус
   ├─ getWeaponAmmunitionParts(weapon)                     ← боеприпас
   ├─ resolvedStats.attackBonuses[melee|ranged]            ← Active Effects
   ├─ resolvedStats.weaponConditionalBonuses (attack)      ← эффекты с условием только
   │                                                          об оружии и листе: сверяет
   │                                                          weaponConditions.ts
   └─ weapon.attackCustomBonuses[]                         ← свои бонусы оружия (в т. ч. формулы: навык, хиты, уровни — README, § «Свои бонусы «от чего угодно»»)

calculateWeaponDamageModifier(actor, weapon, resolvedStats?)
└─ sum(describeWeaponDamage(actor, weapon, resolvedStats))
   ├─ характеристика: resolveWeaponDamageAbility(...)
   │  ├─ замена от эффекта (resolveWeaponOverride) → она
   │  ├─ weapon.damageAbility === "none" → слагаемого нет
   │  ├─ weapon.damageAbility → она
   │  └─ поля нет → характеристика атаки
   │  (оружие во второй руке, isOffHandWeapon: плюс характеристики → 0 с
   │   пометкой, минус остаётся; флаг offHand.abilityDamage плюс возвращает)
   ├─ weapon.damageBonus
   ├─ weapon.magicBonus (при isMagical)   ← входит в прибавку урона,
   │                                        отдельно её не добавляют
   ├─ getWeaponAmmunitionParts(weapon)    ← боеприпас
   ├─ resolvedStats.damageBonuses[melee|ranged]
   │  (+ abilityDamageBonuses: урон «при атаке характеристикой»)
   │  (+ weaponConditionalBonuses (damage): условие об оружии и листе)
   └─ weapon.damageCustomBonuses[]
```

Бросок оружием берёт модификатор отсюда и прибавляет только условные бонусы,
которых в разборе нет (`evaluateConditionalBonuses` пропускает строки
`isWeaponSheetChange`, когда в контексте `weaponBreakdown`): число листа и
бросок совпадают, бонус не считается дважды.

Реализация — `calculations.ts`.

### resolveWeaponProficiency

Проверяет три режима (`weapon.proficiencyMode ?? 'auto'`):

1. **always** — бонус всегда добавляется
2. **never** — бонус никогда не добавляется
3. **auto** — сверяет `weapon.baseType` и `weapon.weaponCategory` со списком
   `actor.system.proficiencies.weapons[]`. Без `baseType` → `false`

**У существа список владений не заводится.** По статблокам 2024-й монстр умеет
то, чем вооружён, поэтому в режиме `auto` он владеет любым своим оружием, и
бонус мастерства по показателю опасности идёт в атаку всегда. Снять его точечно
можно режимом `never` на самом предмете — он проверяется раньше.

⚠️ Заводить существу `system.proficiencies` **нельзя**: ветка `system.savingThrows`
существа стоит в `effectPipeline` третьим `else if` и перехватывается ЛЮБЫМ
объектом `proficiencies` — владения спасбросками погаснут безусловно. Навыки
переживут (у них есть запасная ветка по `system.skills`) и погаснут, только если
завести в `proficiencies` ещё и `skills`.

Профициенции хранятся **по английским ключам**:
- Конкретные: `"longsword"`, `"shortbow"`, `"handaxe"`
- Категории: `"simple"`, `"martial"`

В данных класса (`weaponProficiencies`, `multiclassProficiencies.weapons`) есть
ещё ключ «категория со свойством» — `<simple|martial>:<свойство>`, где свойство —
ключ из `weapon-properties.json`: плут 2024 — `["simple", "martial:finesse",
"martial:light"]`, несколько ключей читаются как «или». Разделитель —
`WEAPON_PROFICIENCY_PROPERTY_SEPARATOR` (`consts.ts`).

Мастер класса разворачивает ключи правилом `expandWeaponProficiencyKeys`
(`weaponProficiency.ts`) по полю `properties` видов из
`weapon-base-types.json` (все виды оружия с сайта: PHB, DMG и сторонние
книги — кастеты «Кулачника», пистоль на чёрном порохе), так что **на актёре
владение по свойству хранится уже развёрнутым** — конкретными видами (рапира,
скимитар, короткий меч, кнут, ручной арбалет), как и `simple` у мастера.
Поэтому `resolveWeaponProficiency` свойств не знает. Ключ с разделителем, у
которого нет совпадений (неизвестное свойство), пропускается, а не ложится во
владения сырой строкой; текст `weaponProficienciesCustom` остаётся подписью.

Тот же ключ можно дать и даром (`featData.weaponProficiencies` или выбор вида
`weapon` — черта, предыстория, вид, умение класса): применение и откат даров
(`featDataApply.ts`, `featChoices.ts`) разворачивают его
`expandWeaponPropertyProficiencies` по справочнику системы, а категории и
конкретные виды кладут как раньше — `simple` из дара остаётся категорией.

## Критически важные поля для расчётов

| Расчёт | Поле актёра | Поле оружия |
|--------|-------------|-------------|
| Модификатор атаки | `system.abilities[attackAbility]` | `attackAbility` (по умолчанию — от `rangeType`), `weaponProperties` (finesse) |
| Прибавка к урону | `system.abilities[damageAbility]` | `damageAbility` (нет поля — как у атаки, `none` — без характеристики) |
| Бонус мастерства | `system.classes` (через `getTotalLevel`) | `proficiencyMode` |
| Владение оружием | `system.proficiencies.weapons[]` | `baseType`, `weaponCategory` |
| Бонус к атаке и урону | — | `attackBonus`, `damageBonus` |
| Магический бонус | — | `isMagical`, `magicBonus` |
| Бонусы от эффектов | `ResolvedActorStats.attackBonuses` / `damageBonuses` | `rangeType` (melee/ranged) |
| Свои бонусы оружия | `ResolvedActorStats.abilityBonusContext` | `attackCustomBonuses`, `damageCustomBonuses` |

## Каст, запись и формулы: модули, общие для всех путей

| Модуль | Что решает |
|--------|------------|
| `spellCastPlan.ts` | Вид каста: окно (`none` / `confirm` / `roll`), вид броска, путь применения, признаки разбора целей — `resolveSpellCastPlan`. Без частей урона и без атаки окна броска нет ни при каком спасброске. Существо передаёт свой тип атаки (`attackType`) и многочастный путь (`forceMultiPart`) |
| `combatEffectChanges.ts` | Разница в боевом снимке: основа копии (`recordCombatBaseline` — хиты, эффекты и журнал срабатываний, WeakMap по копии, как удары в `damageHits.ts`), `diffEffects`, слияние со списком сервера `applyEffectChanges`, Zod-схема `EffectChangesSchema`. Разница журнала — `diffTriggerUsage` / `applyTriggerUsageChanges` / `TriggerUsageChangesSchema` в `effectTriggerUsage.ts`. Снимок без разницы — прежняя полная замена |
| `combatHitPoints.ts` | Хиты в боевом снимке: изменение клиента поверх хитов сервера — `settleSnapshotHitPoints` (удары наносятся заново, остальное разницей), удар по хитам `landHit`, деление урона серии на попадания `splitStrikes` |
| `resolvedFormulaContext.ts` | Контекст формул от итоговых чисел листа — `buildResolvedFormulaContext` (от `resolveActorStats`). Внутри конвейера (`effectPipeline.ts`) запрещён: там строки `ability.*` считаются от сырых чисел, остальные — вторым проходом, производные ключи Фазы 3 — от итогов (`withResolvedSheetNumbers`) |
| `counterResource.ts` → `resizeCounterCurrent` | Текущее значение счётчика при смене максимума: рост прибавляется, падение обрезает |
| `spellSlotTable.ts` → `withSpentSpellSlot`, `spellUtils.ts` → `withSpentSpellUse` | Списание ячейки и заряда заклинания без правки на месте — одним расчётом на лист, горячую панель и существо |
| `damageTargetGate.ts` → `isTargetAtFullHp` | «Цель на полных хитах» для `@target.full` — с эффектами на максимум, одно правило на заклинания и оружие |

## Единицы измерения расстояния

Конфигурация единиц — в ядре, `packages/shared/src/utils/unitConverter.ts`.

> Модуль **нейтральный** — лежит вне движка и доступен из корневого barrel
> `@vtt/shared`. Им пользуются ядро и любая игровая система, не только D&D.

### Поддерживаемые единицы (`DistanceUnit`)

| Ключ | Название | Коэффициент к метрам |
|------|----------|---------------------|
| `ft` | Футы | 0.3048 |
| `m` | Метры | 1 |
| `mi` | Мили | 1609.344 |
| `km` | Километры | 1000 |

### API

- `convertDistance(value, fromUnit, toUnit)` — конвертация между единицами
- `formatDistance(value, unit)` — форматирование с локализованной меткой (`30 фт`)
- `isDistanceUnit(value)` — type guard
- `DISTANCE_UNIT_OPTIONS` — опции для `USelectMenu`
- `DISTANCE_UNIT_LABELS` — полные названия (`Футы (ft)`)
- `DISTANCE_UNIT_SHORT` — короткие метки (`фт`, `м`, `мили`, `км`)
- `CONVERSION_TO_METERS` — **редактируемый конфиг** коэффициентов

### Где используется

| Поле | Где объявлено | Слой |
|------|---------------|------|
| `Scene.gridSettings.units` | `types/base.ts` ядра | нейтральное (обязательное; новой сцене заполняет `fillNewSceneGrid` по `getDefaultGridSettings` системы) |
| `ActorMovement.units` | `src/engine/types.ts` | D&D-форма |
| `DnDGameItem.distanceUnit` | `src/engine/dndEntities.ts` | D&D-форма — reach/range оружия (default `ft`) |
| `CreatureAction.distanceUnit` | `src/engine/creatureTypes.ts` | D&D-форма — досягаемость действия существа |
| `RULES_DISTANCE_UNIT` | `attackUtils.ts` | единица правил системы (`ft`) — запасная, когда у сцены, оружия или действия своей нет; сетку новой сцены система отдаёт через `getDefaultGridSettings` |
