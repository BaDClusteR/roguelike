import type { Point } from "../core/geometry";
import type { BrainProfileId, EntityId } from "../core/ids";
import type { ItemInstance, ItemTemplateId } from "../state/items";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry, ItemTemplate } from "../templates";
import { ageOf, SEIZED_AGE } from "./rust";

/*
 * Grenades and mines hang on the belt and go off when their time comes. Old ones grow as unsure as
 * old guns: they may stay silent, go off too soon or right in the hand.
 */

/** A mine that waits in its cell for a foot. */
export interface LaidMine {
  readonly templateId: ItemTemplateId;
  readonly position: Point;
  /** Whoever laid it knows where it is and never steps on it. */
  readonly owner?: EntityId;
  readonly age?: number;
  readonly laidAt: number;
}

export type Ordnance = "grenade" | "mine";

export function ordnanceOf(template: ItemTemplate | undefined): Ordnance | undefined {
  const effect = template?.throwable?.effect.kind;
  return effect === "blast" ? "grenade" : effect === "mine" ? "mine" : undefined;
}

/** What hangs on the belt: anything that is thrown to do something, not a mere stone. */
export function beltable(template: ItemTemplate | undefined): boolean {
  const effect = template?.throwable?.effect.kind;
  return effect !== undefined && effect !== "noise";
}

/** Iron of a grenade or a mine past this age does nothing at all. */
export function isDead(template: ItemTemplate | undefined, item: Pick<ItemInstance, "age">) {
  return !!ordnanceOf(template) && ageOf(item) >= SEIZED_AGE;
}

/** The chance, in percent, that a charge stays silent when its time comes. */
export function dudChance(age: number): number {
  return age >= SEIZED_AGE ? 100 : age < 20 ? 0 : Math.ceil((age - 20) / 2);
}

/** The chance, in percent for every second of the fuse, that a rusty one goes off sooner. */
export function earlyChance(age: number): number {
  return age < 30 ? 0 : Math.ceil((age - 30) / 6);
}

/** The chance, in percent, that the charge goes off while it is still in the hand. */
export function handBurstChance(age: number): number {
  return age < 75 || age >= SEIZED_AGE ? 0 : age - 74;
}

/** How likely a pair of hands is to take a mine out of the ground safely, in percent. */
export function disarmChance(technique: number, age: number): number {
  const rust = age < 50 ? 0 : Math.floor((age - 50) / 4);
  return Math.max(10, Math.min(95, 40 + Math.max(0, technique) * 7 - rust));
}

/** One of four failures blows the mine up in the hands of who was working on it. */
export const DISARM_BLAST_SHARE = 25;

export function mineAt(
  location: DeepReadonly<Pick<LocationState, "mines">>,
  point: Point,
): { readonly id: EntityId; readonly mine: DeepReadonly<LaidMine> } | undefined {
  for (const [id, mine] of Object.entries(location.mines ?? {})) {
    if (mine.position.x === point.x && mine.position.y === point.y) {
      return { id: Number(id), mine };
    }
  }
}

/** Mines that someone keeps away from: their own and, while they keep their head, any. */
export function avoidsMine(
  content: ContentRegistry,
  actor: {
    readonly id: EntityId;
    readonly brainProfile?: BrainProfileId;
    readonly fleeing: boolean;
  },
  mine: DeepReadonly<LaidMine>,
): boolean {
  if (mine.owner === actor.id) {
    return true;
  }
  const brain = actor.brainProfile ? content.brains?.[actor.brainProfile] : undefined;
  return !!brain?.opensDoors && !actor.fleeing;
}
