import type { DialogId } from "../dialog/types";
import type { QuestEffect, QuestId, QuestStatus } from "../quests/types";
import type { Point } from "../core/geometry";
import type { NoiseKind } from "../rules/noise";
import type { BlastProfile } from "../templates";
import type { FactionId, LocationId, TemplateId } from "../core/ids";
import type { EffectId } from "../state/effects";
import type { ItemTemplateId } from "../state/items";
import type { Attribute } from "../state/progression";
import type { ZoneId } from "../state/wounds";
import type { Glyph, PersonId } from "../templates";
import type { Appointment, DayPeriod } from "../world/schedule";
import type { WeatherKind } from "../world/weather";

export type FlagValue = boolean | number | string;
export type ObjectId = `object.${string}`;

export type Condition =
  | { readonly type: "powered"; readonly circuit: string }
  | { readonly type: "timeOfDay"; readonly period: DayPeriod }
  | { readonly type: "weather"; readonly kind: WeatherKind }
  | { readonly type: "npcAt"; readonly npc: string; readonly location: LocationId }
  | { readonly type: "questStage"; readonly quest: QuestId; readonly stage: string }
  | {
      readonly type: "questStatus";
      readonly quest: QuestId;
      readonly status: QuestStatus | "unstarted";
    }
  | { readonly type: "reputation"; readonly faction?: FactionId; readonly atLeast: number }
  | { readonly type: "flag"; readonly key: string; readonly equals: FlagValue }
  | { readonly type: "hasItem"; readonly item: ItemTemplateId; readonly count?: number }
  | { readonly type: "psi"; readonly atLeast: number }
  | { readonly type: "stat"; readonly stat: Attribute; readonly atLeast: number }
  | { readonly type: "all" | "any"; readonly of: readonly Condition[] }
  | { readonly type: "not"; readonly of: Condition };

import type { SiteId } from "../world/overworld";

export type Effect =
  | { readonly type: "setPower"; readonly circuit: string; readonly on: boolean }
  | { readonly type: "revealSite"; readonly site: SiteId }
  | { readonly type: "stepAside" }
  /** Ends a talk on the walkie, whether it is in the hand or put away. */
  | { readonly type: "hangUp" }
  | { readonly type: "joinParty" | "leaveParty"; readonly tag?: string }
  | { readonly type: "openTransfer" }
  | QuestEffect
  | ({ readonly type: "scheduleAppointment"; readonly npc: string } & Appointment)
  | { readonly type: "searchSurrendered"; readonly found: string; readonly empty: string }
  | { readonly type: "openTrade" }
  | {
      readonly type: "changeReputation";
      readonly faction: FactionId;
      readonly delta: number;
      /** Why, as the Courier reads it on the sheet of relations. */
      readonly reasonKey?: string;
    }
  | { readonly type: "setFlag"; readonly key: string; readonly value: FlagValue }
  | {
      readonly type: "giveItem" | "takeItem";
      readonly item: ItemTemplateId;
      readonly count?: number;
    }
  | { readonly type: "giveXp"; readonly amount: number }
  | {
      readonly type: "setDoor";
      readonly tag: string;
      readonly open?: boolean;
      readonly locked?: boolean;
    }
  /** Opens a locked door, and locks an open one again. */
  | { readonly type: "toggleDoor"; readonly tag: string }
  | { readonly type: "applyEffect"; readonly effect: EffectId; readonly duration: number }
  | { readonly type: "spawn"; readonly creature: TemplateId; readonly at: string }
  | { readonly type: "message"; readonly textKey: string; readonly important?: true }
  | { readonly type: "emitNoise"; readonly kind: NoiseKind; readonly loudness?: number }
  | { readonly type: "toggleLighting" }
  | { readonly type: "explode"; readonly blast: BlastProfile; readonly position?: Point }
  | { readonly type: "learnWeakness"; readonly creature: TemplateId; readonly zone: ZoneId }
  | { readonly type: "learnFact"; readonly person: PersonId; readonly fact: string }
  /** An open conversation of this kind goes over to another of its places, as if the voice spoke up. */
  | { readonly type: "jumpDialog"; readonly dialog: DialogId; readonly node: string }
  /** Someone tagged goes to a free cell of the zone and stays there, sitting or standing. */
  | { readonly type: "settle"; readonly tag: string; readonly zone: string; readonly sit?: true };

export interface Script {
  readonly if?: Condition;
  readonly do: readonly Effect[];
}

export type EventPattern =
  | { readonly type: "weatherChanged"; readonly kind?: WeatherKind }
  | { readonly type: "enterZone"; readonly zone: string; readonly playerOnly?: boolean }
  | { readonly type: "enterCell"; readonly position: Point; readonly playerOnly?: boolean }
  | { readonly type: "actorDied"; readonly tag: string }
  | { readonly type: "itemPickedUp"; readonly item?: ItemTemplateId }
  | { readonly type: "locationEntered"; readonly location?: string }
  | {
      readonly type: "dialogChosen";
      readonly dialog: DialogId;
      readonly node: string;
      readonly choice: string;
    };

export interface Trigger extends Script {
  readonly id: string;
  readonly on: EventPattern;
  readonly once?: boolean;
}

export interface ObjectTemplate extends Script {
  readonly nameKey: string;
  readonly glyph?: Glyph;
  readonly deniedKey?: string;
  readonly cost?: number;
  readonly bed?: true;
  readonly bump?: true;
  /** It takes its whole cell, so nobody can stand there. */
  readonly solid?: true;
  /** It is flat and hangs on the wall behind its cell, taking half a cell there. */
  readonly flat?: true;
  /** It hangs on a wall like a breaker does, and a step into it pulls it. */
  readonly lever?: true;
  readonly pushStrength?: number;
  readonly explosive?: { readonly hp: number; readonly blast: BlastProfile };
}

export interface ScriptZone extends Point {
  readonly width: number;
  readonly height: number;
}

export function isFlagValue(value: unknown): value is FlagValue {
  return (
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

export function isScriptKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/u.test(value);
}

export function inZone(point: Point, zone: ScriptZone): boolean {
  return (
    point.x >= zone.x &&
    point.y >= zone.y &&
    point.x < zone.x + zone.width &&
    point.y < zone.y + zone.height
  );
}
