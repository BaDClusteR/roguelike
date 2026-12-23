import type { ChatTemplate } from "./dialog/chatter";
import type { MemoRule } from "./rules/memo";
import type { StaffBadge } from "./world/staff-badges";
import type { TracesContent } from "./world/traces";
import type { NpcGroupMembership } from "./ai/groups";
import type { FacilityTemplate, RoomRole } from "./world/facility";
import type { GenerationTheme } from "./world/generators/dungeon";
import type { CalendarStart } from "./core/calendar";
import type { QuestId, QuestTemplate } from "./quests/types";
import type { MerchantId, TradeSettings } from "./trade/types";
import type { DialogId, DialogTemplate } from "./dialog/types";
import type { Point } from "./core/geometry";
import type { GridSize } from "./core/grid";
import type { BrainProfileId, FactionId, LocationId, TemplateId } from "./core/ids";
import type { EffectId, PsiAbilityId } from "./state/effects";
import type { PartySituation } from "./state/state";
import type { BloodProfile } from "./state/blood";
import type { LiquidProfile } from "./rules/liquids";
import type { Throwable } from "./rules/devices";
import type { NeedGauge, NeedsRules } from "./rules/needs";
import type { LightingRules, LightSource } from "./rules/light";
import type { NoiseKind, NoiseReaction, NoiseRules } from "./rules/noise";
import type { TerminalId, TerminalTemplate } from "./terminal/types";
import type { DoorCode, HackDifficulty, HackProgram, HackWords, Lockout } from "./security/types";
import type { DayCycle, ScheduleEntry, ScheduleId } from "./world/schedule";
import type { ProgressionRules } from "./state/progression";
import type { Attribute } from "./state/progression";
import type { Morale, PerkRule, SpecialShape } from "./state/combat";
import type { ObjectId, ObjectTemplate } from "./script/types";
import type {
  BodyId,
  BodyZone,
  RecoveryRules,
  Treatment,
  WoundProfile,
  ZoneId,
} from "./state/wounds";

export const DEFAULT_CREATURE_MASS = 72_000;
import type { Stats } from "./state/state";
import type { Cry } from "./events/event";
import type { ItemStack, ItemTemplateId } from "./state/items";

import type { RadioRules } from "./rules/radio";
import type { WalkieRules } from "./rules/walkie";
import type { OverworldRules } from "./world/overworld";
import type { WeatherRules } from "./world/weather";

export interface Glyph {
  readonly ch: string;
  readonly fg?: string;
}

export interface TileTemplate {
  readonly id: `tile.${string}`;
  readonly passable: boolean;
  readonly transparent: boolean;
  /** One can hide behind it from a shooter on the other side. */
  readonly cover?: true;
  readonly drag?: number;
  /** A step on it is heard this far, unless the step is louder by itself. */
  readonly rattle?: number;
  readonly travelMinutes?: number;
  readonly light?: LightSource;
  readonly hiddenLight?: true;
  readonly nameKey?: string;
  readonly glyph?: Glyph;
  readonly wallStyle?: "double";
  readonly stainSurface?: "floor" | "wall";
  readonly destructible?: {
    readonly hp: number;
    readonly becomes: TileTemplate["id"];
    readonly partition?: true;
    /** A bullet breaks it, though it stops the bullet. */
    readonly shootable?: true;
    /** Bullets fly through and break it, and any blow is enough. */
    readonly fragile?: true;
    /** Any weapon wears it down, and even a fist does; every blow is heard this far. */
    readonly blow?: { readonly loudness: number };
    /** Pieces that fall onto the bare floor around. */
    readonly scatter?: { readonly tile: TileTemplate["id"]; readonly count: number };
    /** How far it is heard when it breaks. */
    readonly loudness?: number;
    /** Breaking it while it has power strikes everybody next to it. */
    readonly discharge?: { readonly effectId: EffectId };
  };
  /** Its color while its circuit is on. */
  readonly running?: string;
  /** Pictures a running machine turns through, one after another: the blades of a fan. */
  readonly spin?: readonly string[];
  /** One can sleep on it, though not stand there. */
  readonly bed?: true;
  /** The color of a whole cell of water, under anything that is in it. */
  readonly pool?: string;
  /** Plain floor: water may spread over it, and pieces may fall on it. */
  readonly bare?: true;
  /** Water runs out of it for a while, then it becomes dry. */
  readonly leak?: {
    readonly every: number;
    readonly drips: number;
    /** How wet the floor gets, from a single drop to a puddle. */
    readonly spills: readonly TileTemplate["id"][];
    readonly becomes: TileTemplate["id"];
  };
  /** Wood that the years turn to wreckage and dust, and what stands in its place in metal. */
  readonly decay?: {
    readonly metal: TileTemplate["id"];
    readonly wreck: TileTemplate["id"];
    readonly dust: TileTemplate["id"];
  };
  /** It is flat and takes the half of its cell next to a wall. */
  readonly flat?: true;
}

export interface CreatureTemplate {
  readonly id: `creature.${string}`;
  readonly speed: number;
  readonly mass?: number;
  readonly sightRadius?: number;
  readonly nightSight?: number;
  readonly hearing?: number;
  readonly formerStaff?: true;
  /** What it does on a sudden loud sound, and when a flare falls beside it. */
  readonly voice?: { readonly noise?: Cry; readonly light?: Cry };
  readonly nameKey?: string;
  readonly glyph?: Glyph;
  readonly maxHp?: number;
  readonly occupationKey?: string;
  readonly talker?: DialogId;
  /** Single lines said over the head instead of a conversation. */
  readonly barks?: DialogId;
  readonly merchant?: MerchantId;
  readonly stats?: Stats;
  readonly faction?: FactionId;
  readonly brain?: BrainProfileId;
  readonly npcGroup?: NpcGroupMembership;
  readonly naturalWeapon?: NaturalWeapon;
  readonly startingItems?: readonly ItemStack[];
  readonly psiAbilities?: readonly PsiAbilityId[];
  readonly blood?: BloodProfile;
  readonly debris?: { readonly hit: ItemTemplateId; readonly blast: ItemTemplateId };
  readonly xp?: number;
  readonly specialAttack?: SpecialAttack;
  readonly body?: BodyId;
  readonly remains?: "human" | "small" | "machine";
  /** Sleeps under a blanket or in a sleeping bag, even away from a bed. */
  readonly bedding?: true;
}

export interface WeaponAccuracy {
  readonly loudness?: number;
  readonly dice: readonly [count: number, sides: number];
  /** Added to every damage roll; a silencer takes a point away. */
  readonly damageBonus?: number;
  readonly verbKey: string;
  readonly hitBonus?: number;
  readonly aimCost?: number;
  readonly minStrength?: number;
  readonly critical?: number;
  readonly twoHanded?: boolean;
}

export interface NaturalWeapon extends WeaponAccuracy {
  readonly attackCost?: number;
  readonly drawsBlood?: boolean;
  readonly onHit?: { readonly effectId: EffectId; readonly chance: number };
}

export type ActionEffect =
  | { readonly type: "effect"; readonly effectId: EffectId }
  | { readonly type: "heal" | "damage"; readonly amount: number }
  | { readonly type: "push"; readonly force: number };

export interface EffectTemplate {
  readonly nameKey: string;
  readonly descriptionKey?: string;
  readonly duration: number;
  readonly kind: "buff" | "debuff";
  readonly modifiers?: Readonly<Partial<Record<keyof Stats | "speed" | "hitBonus", number>>>;
  readonly periodic?: { readonly interval: number; readonly damage: number };
  readonly stacking:
    { readonly kind: "refresh" } | { readonly kind: "stack"; readonly max: number };
  readonly after?: EffectId;
  readonly interruptsPreparation?: boolean;
  readonly wound?: WoundProfile;
  readonly suppressesWounds?: boolean;
  readonly need?: NeedGauge;
  readonly healthRecovery?: number;
  readonly psiRecovery?: number;
}

export interface PsiAbility {
  readonly nameKey: string;
  readonly cost: number;
  readonly time: number;
  readonly aim:
    { readonly kind: "self" } | { readonly kind: "actor" | "cell"; readonly range: number };
  readonly effects: readonly ActionEffect[];
  readonly diversion?: { readonly search: number; readonly ticks: number };
}

export interface Consumable {
  readonly time: number;
  readonly effects: readonly ActionEffect[];
  readonly inCombat?: boolean;
  readonly treatment?: Treatment;
  readonly satiety?: number;
  /** Takes the rust off a weapon, see rules/rust.ts. */
  readonly cleans?: true;
}

export interface RangedWeapon extends WeaponAccuracy {
  readonly ammo: ItemTemplateId;
  readonly capacity: number;
  readonly range: number;
  readonly fireCost: number;
  readonly reloadCost: number;
  readonly burst?: number;
  readonly reloadMode?: "single" | "staged";
  readonly effectiveRange?: number;
  /** The farthest shot at a part of the body; past it only plain shots. */
  readonly aimedRange?: number;
  readonly recoilCost?: number;
}

export interface SpecialAttack {
  readonly shape: SpecialShape;
  readonly range: number;
  readonly prepareCost: number;
  readonly recoverCost: number;
  readonly damage: number;
  readonly force?: number;
  readonly effectId?: EffectId;
  readonly cueKey: string;
}

export interface Perk {
  readonly attribute: Attribute;
  readonly threshold: number;
  readonly rule: PerkRule;
  readonly nameKey: string;
}

export interface BlastProfile {
  readonly radius: number;
  readonly damage: number;
  readonly force: number;
  readonly edgePercent: number;
  readonly terrainDamage: number;
  readonly stagger?: true;
  /** A grenade bursts into iron rather than rolls out as a wall of fire. */
  readonly look?: "shrapnel";
}

interface ItemBase {
  readonly value?: number;
  readonly id: ItemTemplateId;
  readonly nameKey: string;
  readonly descriptionKey: string;
  readonly glyph: Glyph;
  readonly tone?: "tech" | "psi";
  readonly weight: number;
  readonly explosion?: BlastProfile;
  readonly throwable?: Throwable;
  readonly light?: LightSource;
  readonly loudness?: number;
}

export type ItemTemplate = ItemBase &
  (
    | { readonly kind: "melee"; readonly stackable: false; readonly weapon: NaturalWeapon }
    | { readonly kind: "ranged"; readonly stackable: false; readonly weapon: RangedWeapon }
    | {
        readonly kind: "armor";
        readonly stackable: false;
        readonly protection: number;
        readonly covers?: readonly ZoneId[];
      }
    | {
        readonly kind: "misc";
        readonly badgeCopier?: true;
        readonly radio?: true;
        /** A walkie-talkie: the one frequency it is set to, in kilohertz. */
        readonly frequency?: number;
        readonly stackable: boolean;
        readonly use?: Consumable;
        readonly bloodSpread?: number;
        /** A part screwed onto a gun: a silencer, a long magazine. */
        readonly fitting?: Fitting;
      }
  );

export type FittingSlot = "muzzle" | "magazine";

export interface Fitting {
  readonly slot: FittingSlot;
  /** The guns it goes on. */
  readonly fits: readonly ItemTemplateId[];
  /** Extra rounds in the magazine. */
  readonly capacity?: number;
  /** Change of the shot's loudness. */
  readonly loudness?: number;
  /** Change of every damage roll. */
  readonly damage?: number;
  /** The grey words about what it does, without numbers. */
  readonly effectKey: string;
}

export type Attitude = "hostile" | "neutral" | "friendly";
export type Behavior =
  | "followLeader"
  | "followSchedule"
  | "fearLight"
  | "flee"
  | "useItem"
  | "keepDistance"
  | "rangedAttack"
  | "meleeAttack"
  | "chase"
  | "investigate"
  | "investigateNoise"
  | "throwExplosive"
  | "wander"
  | "idle";

export interface BrainProfile {
  readonly companion?: {
    readonly keepClose?: true;
    readonly lines: Readonly<Partial<Record<PartySituation, readonly string[]>>>;
  };
  readonly noise?: Readonly<Partial<Record<NoiseKind | "default", NoiseReaction>>>;
  readonly protectsFaction?: true;
  readonly behaviors: readonly Behavior[];
  readonly fleeBelow: number;
  readonly preferredRange?: number;
  readonly opensDoors?: boolean;
  readonly tactics?: {
    readonly breakLineOfFire?: { readonly reach: number; readonly search: number };
    readonly ambush?: { readonly search: number; readonly ticks: number };
    readonly stalk?: true;
    readonly hitAndRun?: { readonly ticks: number };
    readonly pack?: { readonly rally: number; readonly engage: number; readonly minimum: number };
    readonly guardTerritory?: {
      readonly radius: number;
      readonly warningKey: string;
      readonly gates?: readonly string[];
    };
    readonly takeCover?: { readonly search: number; readonly ticks: number };
    readonly holdPosition?: { readonly search: number };
    readonly callForHelp?: { readonly range: number };
    readonly patrol?: { readonly radius: number };
  };
  readonly morale?: {
    readonly outcome: Morale;
    readonly below: number;
    readonly returnAfter?: number;
  };
}

/** Pictures drawn with half blocks: two dot rows fill one terminal row. */
export interface PictureSet {
  /** A letter of a picture row mapped to a color role; any other character is an empty dot. */
  readonly tones: Readonly<Record<string, string>>;
  readonly items: Readonly<Partial<Record<ItemTemplateId, readonly string[]>>>;
  /** A gun with its parts on, by "gun+part+part" with parts in the order of their slots. */
  readonly fitted?: Readonly<Record<string, readonly string[]>>;
}

/** A portrait put together from the same parts as the photo on a badge. */
export interface Face extends Pick<StaffBadge, "hair" | "skin" | "clothing"> {
  readonly head: "short" | "long" | "turned";
}

/** What a card over the map shows about a template. */
export type PersonId = `person.${string}`;

/** Someone the Courier can get to know: a line in the book and what can be learned of them. */
export interface PersonTemplate {
  readonly id: PersonId;
  readonly nameKey: string;
  /** A couple of words under the name: what they do. */
  readonly jobKey: string;
  /** Where to find them, as a heading of the list. */
  readonly placeKey: string;
  /** The head the Courier draws on a leaf in the book. */
  readonly face?: Face;
  readonly facts: Readonly<Record<string, { readonly textKey: string; readonly psi?: true }>>;
}

export interface Look {
  readonly picture?: string;
  /** Several looks of one thing: every cell keeps its own one, the weights tell how often. */
  readonly variants?: readonly (Pick<Look, "picture" | "lines"> & { readonly weight: number })[];
  /** Iron: the older the place is, the more rust there is on the picture. */
  readonly rusts?: true;
  /** More pictures that take turns with the first one while the thing works. */
  readonly frames?: readonly string[];
  readonly face?: Face;
  /** Worn armor is drawn over the picture, see WearSet. */
  readonly dressed?: true;
  readonly strip?: { readonly key: string; readonly tone: string };
  readonly lines?: readonly string[];
  /** The same thing while its circuit is off. */
  readonly unpowered?: Pick<Look, "picture" | "lines">;
}

/** Layers that put armor on a portrait. The letters of a cut are painted by the item. */
export interface WearSet {
  readonly cuts: Readonly<Record<"helmet" | "vest" | "jacket" | "plate", readonly string[]>>;
  readonly items: Readonly<
    Partial<
      Record<
        ItemTemplateId,
        {
          readonly cut: keyof WearSet["cuts"];
          readonly tones: Readonly<Record<1 | 2 | 3, string>>;
        }
      >
    >
  >;
}

export interface LookSet {
  readonly wear?: WearSet;
  readonly creatures: Readonly<Partial<Record<TemplateId, Look>>>;
  readonly objects: Readonly<Partial<Record<ObjectId, Look>>>;
  readonly tiles: Readonly<Partial<Record<TileTemplate["id"], Look>>>;
  readonly pictures: Readonly<Record<string, readonly string[]>>;
}

export interface ContentRegistry {
  readonly looks?: LookSet;
  readonly memo?: readonly MemoRule[];
  readonly pictures?: PictureSet;
  readonly traces?: TracesContent;
  readonly facilities?: readonly FacilityTemplate[];
  readonly roomRoles?: Readonly<Record<string, RoomRole>>;
  /** Letters in the plans of room fittings. */
  readonly fittings?: Readonly<Record<string, TileTemplate["id"]>>;
  readonly generationThemes?: Readonly<Record<string, GenerationTheme>>;
  readonly overworld?: OverworldRules;
  readonly weather?: WeatherRules;
  readonly radio?: RadioRules;
  readonly walkie?: WalkieRules;
  /** Rooms of outdoor maps that keep the weather out. */
  readonly roofs?: Readonly<Record<LocationId, readonly (Point & GridSize)[]>>;
  readonly party?: {
    readonly limit: number;
    readonly distance: number;
    readonly friendlyHits: number;
    readonly cooldown: number;
    readonly dialog: DialogId;
  };
  readonly habits?: Readonly<Partial<Record<TemplateId, Readonly<Record<string, string>>>>>;
  readonly people?: Readonly<Partial<Record<PersonId, PersonTemplate>>>;
  readonly dayCycle?: DayCycle;
  readonly schedules?: Readonly<Partial<Record<ScheduleId, readonly ScheduleEntry[]>>>;
  readonly doorCodes?: Readonly<Record<string, DoorCode>>;
  /** How every code lock answers to guessing. */
  readonly keypadLockout?: Lockout;
  /** The words on a lock whose room has no name. */
  readonly namelessLockKey?: string;
  readonly hackLevels?: Readonly<Partial<Record<number, HackDifficulty>>>;
  readonly hackPrograms?: readonly HackProgram[];
  readonly hackWords?: HackWords;
  readonly terminals?: Readonly<Partial<Record<TerminalId, TerminalTemplate>>>;
  readonly liquids?: Readonly<Partial<Record<TemplateId, LiquidProfile>>>;
  readonly quests?: Readonly<Partial<Record<QuestId, QuestTemplate>>>;
  readonly calendar?: CalendarStart;
  readonly trade?: TradeSettings;
  readonly surrenderDialog?: DialogId;
  readonly sparedDialog?: DialogId;
  readonly dialogs?: Readonly<Partial<Record<DialogId, DialogTemplate>>>;
  readonly chats?: Readonly<Record<string, ChatTemplate>>;
  readonly tiles: readonly TileTemplate[];
  readonly creatures: Readonly<Partial<Record<TemplateId, CreatureTemplate>>>;
  readonly items?: Readonly<Partial<Record<ItemTemplateId, ItemTemplate>>>;
  readonly effects?: Readonly<Partial<Record<EffectId, EffectTemplate>>>;
  readonly psiAbilities?: Readonly<Partial<Record<PsiAbilityId, PsiAbility>>>;
  readonly brains?: Readonly<Partial<Record<BrainProfileId, BrainProfile>>>;
  readonly progression?: ProgressionRules;
  readonly perks?: readonly Perk[];
  readonly objects?: Readonly<Partial<Record<ObjectId, ObjectTemplate>>>;
  readonly bodies?: Readonly<Partial<Record<BodyId, readonly BodyZone[]>>>;
  readonly recovery?: RecoveryRules;
  readonly needs?: NeedsRules;
  readonly lighting?: LightingRules;
  readonly noise?: NoiseRules;
  readonly duels?: readonly {
    readonly weapon?: ItemTemplateId;
    readonly attacker: TemplateId;
    readonly defender: TemplateId;
    readonly minimum: number;
    readonly maximum: number;
  }[];
  readonly factionNames?: Readonly<Partial<Record<FactionId, string>>>;
  readonly relations?: Readonly<
    Partial<Record<FactionId, Readonly<Partial<Record<FactionId, Attitude>>>>>
  >;
}

export function creatureTemplate(
  content: ContentRegistry,
  id: TemplateId | undefined,
): CreatureTemplate | undefined {
  return id === undefined ? undefined : content.creatures[id];
}

export function creatureSpeed(
  content: ContentRegistry,
  templateId: TemplateId | undefined,
): number {
  const speed = creatureTemplate(content, templateId)?.speed;
  if (speed === undefined || !Number.isSafeInteger(speed) || speed <= 0) {
    throw new Error(`Invalid creature speed for template ${templateId}.`);
  }
  return speed;
}
