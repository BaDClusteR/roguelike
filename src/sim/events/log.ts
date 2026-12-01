import type { Point } from "../core/geometry";
import { isEffectId, isPsiAbilityId } from "../state/effects";
import { itemsOnFloor } from "../rules/items";
import type { GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import type { Combatant, GameEvent } from "./event";

export type LogParam =
  | string
  | number
  | boolean
  | { readonly kind: "player" }
  | { readonly kind: "nounKey"; readonly key: string };

export interface LogEntry {
  readonly key: string;
  readonly params: Readonly<Record<string, LogParam>>;
  readonly at: number;
  readonly priority?: "important";
}

export const LOG_LIMIT = 100;

export function appendLog(log: LogEntry[], entry: LogEntry): void {
  log.push(entry);
  if (log.length > LOG_LIMIT) {
    log.splice(0, log.length - LOG_LIMIT);
  }
}

export interface EventContext {
  readonly content: ContentRegistry;
  readonly isVisible: (point: Point) => boolean;
}

export function logEvent(
  state: GameView,
  event: GameEvent,
  { content, isVisible }: EventContext,
): void {
  const { playerId, log } = state.core;
  const name = (actor: Combatant): LogParam =>
    actor.id === playerId
      ? { kind: "player" }
      : {
          kind: "nounKey",
          key: creatureTemplate(content, actor.templateId)?.nameKey ?? "creature.unknown.name",
        };

  switch (event.type) {
    case "questEntryAdded": {
      const quest = content.quests?.[event.quest];
      if (quest) {
        appendLog(log, { key: "log.questUpdated", at: event.at, params: { name: quest.nameKey } });
      }
      break;
    }
    case "scriptMessage": {
      appendLog(log, {
        key: event.textKey,
        params: {},
        at: event.at,
        priority: event.important ? "important" : undefined,
      });
      break;
    }
    case "scriptError": {
      appendLog(log, {
        key: `log.script.${event.reason}`,
        params: { detail: event.detail },
        at: event.at,
      });
      break;
    }
    case "tradeCompleted": {
      appendLog(log, {
        key: "log.tradeCompleted",
        at: event.at,
        params: { paid: event.cost, received: event.proceeds },
      });
      break;
    }
    case "tradeOpened":
    case "tradeEnded":
    case "merchantRestocked":
    case "dialogStarted":
    case "dialogEnded":
    case "dialogChosen":
    case "reputationChanged":
    case "aggression":
    case "interacted":
    case "triggered":
    case "weaknessLearned":
    case "scriptItemChanged":
    case "doorLockChanged":
    case "flagSet": {
      break;
    }
    case "xpGained":
    case "levelUp":
    case "skillPointSpent": {
      if (event.actor === playerId) {
        const params: LogEntry["params"] =
          event.type === "xpGained"
            ? { amount: event.amount }
            : event.type === "levelUp"
              ? { level: event.level, points: event.points }
              : { attribute: `attribute.${event.attribute}`, value: event.value };
        appendLog(log, { key: `log.${event.type}`, at: event.at, params });
      }
      break;
    }
    case "effectApplied":
    case "effectExpired":
    case "actorHealed":
    case "effectDamage":
    case "psiUsed": {
      if (event.actor !== playerId && !isVisible(event.subject.position)) {
        break;
      }
      const actor = name(event.subject);
      if (event.type === "effectDamage") {
        const { cause, amount } = event;
        const psi = isPsiAbilityId(cause);
        const label = isEffectId(cause)
          ? content.effects?.[cause]?.nameKey
          : psi
            ? content.psiAbilities?.[cause]?.nameKey
            : content.items?.[cause]?.nameKey;
        appendLog(log, {
          key: psi ? "log.psiDamage" : "log.effectDamage",
          at: event.at,
          params: { actor, amount, cause: label ?? `${cause}.name` },
        });
      } else if (event.type === "actorHealed") {
        appendLog(log, {
          key: "log.actorHealed",
          at: event.at,
          params: { actor, amount: event.amount },
        });
      } else if (event.type === "psiUsed") {
        const ability = content.psiAbilities?.[event.ability]?.nameKey ?? `${event.ability}.name`;
        appendLog(log, { key: "log.psiUsed", at: event.at, params: { actor, ability } });
      } else {
        const effect = content.effects?.[event.effectId]?.nameKey ?? `${event.effectId}.name`;
        appendLog(log, {
          key: `log.${event.type}`,
          at: event.at,
          params: { actor, effect, stacks: event.stacks },
        });
      }
      break;
    }
    case "shotFired": {
      if (
        (event.actor === playerId || isVisible(event.shooter.position)) &&
        (event.impact.kind !== "actor" || !isVisible(event.impact.position))
      ) {
        appendLog(log, {
          key:
            event.impact.kind === "terrain" && isVisible(event.impact.position)
              ? "log.shotBlocked"
              : "log.shotFired",
          at: event.at,
          params: { actor: name(event.shooter) },
        });
      }
      break;
    }
    case "threatSpotted": {
      appendLog(log, {
        key: "log.threatSpotted",
        params: { threat: name(event.threat) },
        at: event.at,
        priority: "important",
      });
      break;
    }
    case "explosion": {
      if (event.actor === playerId || isVisible(event.center)) {
        appendLog(log, {
          key: event.destroyed ? "log.explosionBreach" : "log.explosion",
          at: event.at,
          params: { count: event.destroyed },
        });
      }
      break;
    }
    case "blastDamage": {
      if (event.subject.id === playerId || isVisible(event.subject.position)) {
        appendLog(log, {
          key: event.subject.id === playerId ? "log.playerBlastDamage" : "log.blastDamage",
          at: event.at,
          params: { target: name(event.subject), amount: event.amount },
        });
      }
      break;
    }
    case "itemPickedUp":
    case "itemDropped":
    case "itemEquipped":
    case "itemUnequipped":
    case "itemUsed":
    case "weaponReloaded":
    case "weaponUnloaded": {
      const template = content.items?.[event.item];
      if (template && (event.actor === playerId || isVisible(event.owner.position))) {
        appendLog(log, {
          key: `log.${event.type}`,
          params: {
            actor: name(event.owner),
            item: { kind: "nounKey", key: template.nameKey },
            count: event.count,
          },
          at: event.at,
        });
      }
      break;
    }
    case "locationEntered": {
      if (event.actor === playerId) {
        const name =
          state.core.world?.locations[event.location]?.nameKey ?? `${event.location}.name`;
        appendLog(log, {
          key: event.regenerated ? "log.locationRegenerated" : "log.locationEntered",
          params: { location: name },
          at: event.at,
        });
      }
      break;
    }
    case "doorOpened":
    case "doorForced":
    case "doorClosed": {
      if (event.actor === playerId || isVisible(event.position)) {
        appendLog(log, { key: `log.${event.type}`, params: {}, at: event.at });
      }
      break;
    }
    case "damageTaken":
    case "attackMissed": {
      if (
        event.target.id === playerId ||
        (isVisible(event.attacker.position) && isVisible(event.target.position))
      ) {
        const params = { actor: name(event.attacker), target: name(event.target) };
        if (event.type === "damageTaken") {
          appendLog(log, {
            key: event.zone
              ? `log.zonedHit.${event.quality}`
              : event.quality === "clean"
                ? "log.damageTaken"
                : `log.damageTaken.${event.quality}`,
            params: {
              ...params,
              verb: event.verbKey,
              amount: event.amount,
              zone: event.zone?.nameKey ?? "",
            },
            at: event.at,
          });
        } else {
          appendLog(log, { key: "log.attackMissed", params, at: event.at });
        }
      }
      break;
    }
    case "woundInflicted":
    case "woundTreated": {
      if (event.actor === playerId || isVisible(event.subject.position)) {
        appendLog(log, {
          key:
            event.type === "woundTreated"
              ? event.zone
                ? "log.woundTreated"
                : "log.bleedingStopped"
              : `log.wound.${event.severity}`,
          at: event.at,
          params: { actor: name(event.subject), zone: event.zone ?? "" },
          priority:
            event.type === "woundInflicted" &&
            event.severity === "heavy" &&
            event.actor === playerId
              ? "important"
              : undefined,
        });
      }
      break;
    }
    case "actorRested":
    case "actorStaggered": {
      if (event.actor === playerId) {
        appendLog(log, { key: `log.${event.type}`, at: event.at, params: {} });
      }
      break;
    }
    case "attackAimed": {
      if (event.actor === playerId || isVisible(event.attacker.position)) {
        const atPlayer = event.target.id === playerId;
        appendLog(log, {
          key: atPlayer ? "log.aimedAtPlayer" : "log.attackAimed",
          at: event.at,
          priority: atPlayer ? "important" : undefined,
          params: { actor: name(event.attacker), target: name(event.target), stacks: event.stacks },
        });
      }
      break;
    }
    case "attackPrepared":
    case "specialReleased": {
      if (event.actor === playerId || isVisible(event.subject.position)) {
        appendLog(log, {
          key: event.type === "attackPrepared" ? event.cueKey : "log.specialReleased",
          at: event.at,
          params: { actor: name(event.subject) },
          priority:
            event.type === "attackPrepared" && event.threatensPlayer ? "important" : undefined,
        });
      }
      break;
    }
    case "moraleChanged": {
      if (event.actor === playerId || isVisible(event.subject.position)) {
        appendLog(log, {
          key: `log.morale.${event.outcome}`,
          at: event.at,
          params: { actor: name(event.subject) },
        });
      }
      break;
    }
    case "actorDied": {
      if (event.actor !== playerId && isVisible(event.fallen.position)) {
        appendLog(log, {
          key: "log.actorDied",
          params: { actor: name(event.fallen) },
          at: event.at,
        });
      }
      break;
    }
    case "playerDied": {
      appendLog(log, { key: "log.playerDied", params: {}, at: event.at });
      break;
    }
    case "actorFled": {
      if (event.actor !== playerId && isVisible(event.runner.position)) {
        appendLog(log, {
          key: "log.actorFled",
          params: { actor: name(event.runner) },
          at: event.at,
        });
      }
      break;
    }
    case "actorMoved": {
      if (event.actor === playerId) {
        const item = itemsOnFloor(state.location, event.to)[0];
        const name = item && content.items?.[item.templateId]?.nameKey;
        if (name) {
          appendLog(log, { key: "log.itemSeen", at: event.at, params: { item: name } });
        }
      }
      break;
    }
    case "actorSpawned":
    case "terrainDestroyed":
    case "actorWaited": {
      break;
    }
  }
}
