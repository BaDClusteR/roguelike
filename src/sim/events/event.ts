import type { Point } from "../core/geometry";
import type { EntityId, LocationId, TemplateId } from "../core/ids";
import type { ItemTemplateId } from "../state/items";
import type { LineOfFire } from "../rules/line-of-fire";

export interface Combatant {
  readonly id: EntityId;
  readonly position: Point;
  readonly templateId?: TemplateId;
}

interface AttackEvent {
  readonly actor: EntityId;
  readonly at: number;
  readonly attacker: Combatant;
  readonly target: Combatant;
}

export type GameEvent =
  | (LineOfFire & {
      readonly type: "shotFired";
      readonly actor: EntityId;
      readonly at: number;
      readonly shooter: Combatant;
    })
  | {
      readonly type: "weaponReloaded";
      readonly actor: EntityId;
      readonly at: number;
      readonly owner: Combatant;
      readonly item: ItemTemplateId;
      readonly count: number;
      readonly loaded: number;
    }
  | {
      readonly type: "itemPickedUp" | "itemDropped" | "itemEquipped" | "itemUnequipped";
      readonly actor: EntityId;
      readonly at: number;
      readonly owner: Combatant;
      readonly item: ItemTemplateId;
      readonly count: number;
    }
  | {
      readonly type: "actorMoved";
      readonly actor: EntityId;
      readonly at: number;
      readonly from: Point;
      readonly to: Point;
    }
  | { readonly type: "actorWaited"; readonly actor: EntityId; readonly at: number }
  | {
      readonly type: "actorSpawned";
      readonly actor: EntityId;
      readonly at: number;
      readonly position: Point;
    }
  | (AttackEvent & { readonly type: "attackMissed" })
  | (AttackEvent & {
      readonly type: "damageTaken";
      readonly amount: number;
      readonly verbKey: string;
    })
  | {
      readonly type: "actorDied";
      readonly actor: EntityId;
      readonly at: number;
      readonly fallen: Combatant;
    }
  | { readonly type: "playerDied"; readonly actor: EntityId; readonly at: number }
  | {
      readonly type: "threatSpotted";
      readonly actor: EntityId;
      readonly at: number;
      readonly threat: Combatant;
    }
  | {
      readonly type: "actorFled";
      readonly actor: EntityId;
      readonly at: number;
      readonly runner: Combatant;
    }
  | {
      readonly type: "locationEntered";
      readonly location: LocationId;
      readonly actor: EntityId;
      readonly at: number;
    };
