import type { Point } from "../core/geometry";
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
    case "itemPickedUp":
    case "itemDropped":
    case "itemEquipped":
    case "itemUnequipped":
    case "weaponReloaded": {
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
        appendLog(log, {
          key: "log.locationEntered",
          params: { location: `${event.location}.name` },
          at: event.at,
        });
      }
      break;
    }
    case "damageTaken":
    case "attackMissed": {
      if (isVisible(event.attacker.position) && isVisible(event.target.position)) {
        const params = { actor: name(event.attacker), target: name(event.target) };
        if (event.type === "damageTaken") {
          appendLog(log, {
            key: "log.damageTaken",
            params: { ...params, verb: event.verbKey, amount: event.amount },
            at: event.at,
          });
        } else {
          appendLog(log, { key: "log.attackMissed", params, at: event.at });
        }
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
    case "actorMoved":
    case "actorSpawned":
    case "actorWaited": {
      break;
    }
  }
}
