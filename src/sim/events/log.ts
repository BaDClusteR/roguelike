import type { Point } from "../core/geometry";
import { cellIndex } from "../core/grid";
import { TICKS_PER_SECOND } from "../core/time";
import { BLOOD_POOL_MIN, bloodFacing } from "../state/blood";
import { isEffectId, isPsiAbilityId } from "../state/effects";
import { itemsOnFloor } from "../rules/items";
import { corpseAt } from "../rules/corpses";
import { areHostile } from "../rules/relations";
import { doorAt, tileAt } from "../rules/terrain";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry, ItemTemplate } from "../templates";
import { ordnanceOf } from "../rules/ordnance";
import { ageOf, wearStage } from "../rules/rust";
import { creatureTemplate } from "../templates";
import { facilitySwitchName, isRoomLightCircuit, MAIN_CIRCUIT, powered } from "../world/facility";
import type { Combatant, GameEvent } from "./event";
import type { LogKind } from "./log-kind";
import { logKind } from "./log-kind";

export type LogParam =
  | string
  | number
  | boolean
  | { readonly kind: "player" }
  | { readonly kind: "nounKey"; readonly key: string }
  | {
      readonly kind: "nounList";
      readonly keys: readonly string[];
      readonly counts?: readonly number[];
    }
  | {
      readonly kind: "list";
      readonly parts: readonly {
        readonly key: string;
        readonly params: Readonly<Record<string, LogParam>>;
      }[];
    };

export interface LogEntry {
  readonly key: string;
  readonly params: Readonly<Record<string, LogParam>>;
  readonly at: number;
  readonly priority?: "important";
  readonly kind?: LogKind;
  /** The name of the location where it happened. */
  readonly place?: string;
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
  readonly quiet?: boolean;
  readonly progressionPlayer?: Entity;
}

export function logEvent(
  state: GameView,
  event: GameEvent,
  { content, isVisible, quiet }: EventContext,
): void {
  if (quiet) {
    return;
  }
  const { playerId, log, world } = state.core;
  const kind = logKind(event, playerId, content);
  const location = event.type === "locationEntered" ? event.location : state.location.id;
  const place = world?.locations[location]?.nameKey;
  const write = (entry: LogEntry) =>
    appendLog(log, { ...entry, ...(kind && { kind }), ...(place && { place }) });
  const name = (actor: Combatant): LogParam =>
    actor.id === playerId
      ? { kind: "player" }
      : {
          kind: "nounKey",
          key: isVisible(actor.position)
            ? (creatureTemplate(content, actor.templateId)?.nameKey ?? "creature.unknown.name")
            : "creature.silhouette.name",
        };

  switch (event.type) {
    case "weatherChanged": {
      write({
        key: "log.weatherChanged",
        at: event.at,
        params: { weather: `weather.kind.${event.weather}` },
      });
      break;
    }
    case "terminalDestroyed": {
      if (event.actor === playerId || isVisible(event.position)) {
        write({
          key: "log.terminalDestroyed",
          at: event.at,
          params: { device: event.nameKey },
        });
      }
      break;
    }
    case "objectPushed":
      break;
    case "partyJoined":
    case "partyLeft":
    case "partyDied":
    case "partyBetrayed":
    case "partySpeech": {
      write({
        key: event.textKey ?? `log.${event.type}`,
        at: event.at,
        params: {
          actor: {
            kind: "nounKey",
            key:
              creatureTemplate(content, event.subject.templateId)?.nameKey ??
              "creature.unknown.name",
          },
        },
      });
      break;
    }
    case "powerChanged": {
      if (isRoomLightCircuit(event.circuit)) {
        write({
          key: event.on ? "log.roomLightOn" : "log.roomLightOff",
          at: event.at,
          params: {},
        });
        break;
      }
      if (event.circuit === MAIN_CIRCUIT) {
        write({
          key: event.on ? "log.mainPowerOn" : "log.mainPowerOff",
          at: event.at,
          params: {},
        });
        break;
      }
      write({
        key: event.on ? "log.powerOn" : "log.powerOff",
        at: event.at,
        params: { circuit: `facility.zone.${event.circuit}` },
      });
      break;
    }
    case "schematicRead": {
      write({
        key: "log.schematic",
        at: event.at,
        params: { zone: `facility.zone.${event.zone}` },
      });
      break;
    }
    case "lightingChanged":
    case "itemsTransferred":
    case "blastTriggered": {
      break;
    }
    case "objectDamaged": {
      const name = content.objects?.[event.object]?.nameKey;
      if (name && isVisible(event.position)) {
        write({
          key: event.destroyed ? "log.objectDestroyed" : "log.objectDamaged",
          at: event.at,
          params: { name },
        });
      }
      break;
    }
    case "noiseEmitted": {
      break;
    }
    case "noiseHeard": {
      if (event.marker) {
        write({
          key: "log.noiseHeard",
          at: event.at,
          params: {
            sound: `noise.kind.${event.kind}`,
            direction: `noise.direction.${event.direction}`,
          },
        });
      }
      break;
    }
    case "creatureCried": {
      const { creature, cry, known, marker } = event;
      const name = known && creature && content.creatures[creature]?.nameKey;
      write({
        key: `log.cry.${cry}${name ? (marker ? ".known" : ".seen") : ""}`,
        at: event.at,
        params: {
          direction: `noise.direction.${event.direction}`,
          ...(name && { actor: { kind: "nounKey" as const, key: name } }),
        },
      });
      break;
    }
    case "noiseAnswered": {
      write({ key: "log.noiseAnswered", at: event.at, params: {} });
      break;
    }
    case "documentRead":
      break;
    case "storyFragmentFound": {
      write({ key: "log.storyFragmentFound", at: event.at, params: {} });
      break;
    }
    case "factLearned": {
      const person = content.people?.[event.person];
      if (person) {
        write({ key: "log.factLearned", at: event.at, params: { name: person.nameKey } });
      }
      break;
    }
    case "questEntryAdded": {
      const quest = content.quests?.[event.quest];
      if (quest) {
        write({ key: "log.questUpdated", at: event.at, params: { name: quest.nameKey } });
      }
      break;
    }
    case "territoryWarned": {
      if (isVisible(event.subject.position)) {
        write({
          at: event.at,
          key: event.textKey,
          params: { actor: name(event.subject) },
        });
      }
      break;
    }
    case "scriptMessage": {
      write({
        key: event.textKey,
        params: {},
        at: event.at,
        priority: event.important ? "important" : undefined,
      });
      break;
    }
    case "scriptError": {
      write({
        key: `log.script.${event.reason}`,
        params: { detail: event.detail },
        at: event.at,
      });
      break;
    }
    case "tradeCompleted": {
      write({
        key: "log.tradeCompleted",
        at: event.at,
        params: { paid: event.cost, received: event.proceeds },
      });
      break;
    }
    case "keypadAlarm": {
      write({ key: "log.keypadAlarm", at: event.at, params: {} });
      break;
    }
    case "tradeOpened":
    case "terminalOpened":
    case "terminalClosed":
    case "terminalMailRead":
    case "terminalActionCompleted":
    case "keypadOpened":
    case "keypadRejected":
    case "hackStarted":
    case "hackAttempted":
    case "hackProgramUsed":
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
    case "flagSet":
    case "barkSpoken": {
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
        write({ key: `log.${event.type}`, at: event.at, params });
      }
      break;
    }
    case "lightToggled": {
      if (event.actor === playerId) {
        write({
          key: event.enabled ? "log.light.on" : "log.light.off",
          at: event.at,
          params: {},
        });
      }
      break;
    }
    case "needChanged": {
      if (event.actor === playerId) {
        write({
          key: event.effectId ? "log.need.changed" : `log.need.${event.gauge}.normal`,
          at: event.at,
          params: event.effectId
            ? { name: content.effects?.[event.effectId]?.nameKey ?? `${event.effectId}.name` }
            : {},
        });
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
        write({
          key: psi ? "log.psiDamage" : "log.effectDamage",
          at: event.at,
          params: { actor, amount, cause: label ?? `${cause}.name` },
        });
      } else if (event.type === "actorHealed") {
        write({
          key: "log.actorHealed",
          at: event.at,
          params: { actor, amount: event.amount },
        });
      } else if (event.type === "psiUsed") {
        const ability = content.psiAbilities?.[event.ability]?.nameKey ?? `${event.ability}.name`;
        write({ key: "log.psiUsed", at: event.at, params: { actor, ability } });
      } else {
        const effect = content.effects?.[event.effectId]?.nameKey ?? `${event.effectId}.name`;
        write({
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
        write({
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
    case "actorLeft":
    case "actorArrived": {
      if (isVisible(event.traveler.position)) {
        write({
          key: `log.${event.type}`,
          at: event.at,
          params: { actor: name(event.traveler) },
        });
      }
      break;
    }
    case "threatSpotted": {
      const group = event.otherThreats?.length ? [event.threat, ...event.otherThreats] : undefined;
      const names = (threats: readonly Combatant[]): LogParam => {
        const counts = new Map<string, number>();
        for (const { templateId } of threats) {
          const key = creatureTemplate(content, templateId)?.nameKey ?? "creature.unknown.name";
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return { kind: "nounList", keys: [...counts.keys()], counts: [...counts.values()] };
      };
      if (event.preparing?.length) {
        write({
          key: group ? "log.threatSpotted.groupPreparing" : "log.threatSpotted.preparing",
          params: group
            ? { threats: names(group), preparing: names(event.preparing) }
            : { threat: name(event.threat) },
          at: event.at,
          priority: "important",
        });
        break;
      }
      write({
        key: group
          ? "log.threatSpotted.group"
          : event.interrupting
            ? `log.threatSpotted.${event.interrupting}`
            : "log.threatSpotted",
        params: group ? { threats: names(group) } : { threat: name(event.threat) },
        at: event.at,
        priority: "important",
      });
      break;
    }
    case "ordnanceFailed": {
      const template = content.items?.[event.item];
      if (template && (event.actor === playerId || isVisible(event.position))) {
        write({
          key: `log.ordnance.${event.failure}${event.actor === playerId ? "" : ".other"}`,
          at: event.at,
          params: {
            item: { kind: "nounKey", key: template.nameKey },
            actor: name({
              id: event.actor,
              position: event.position,
              ...(state.location.entities[event.actor] && {
                templateId: state.location.entities[event.actor]!.templateId,
              }),
            }),
          },
        });
      }
      break;
    }
    case "mineLaid": {
      if (event.actor === playerId) {
        write({ key: "log.mineLaid", at: event.at, params: {} });
      }
      break;
    }
    case "mineTriggered": {
      if (event.subject.id === playerId || isVisible(event.subject.position)) {
        write({
          key: event.subject.id === playerId ? "log.mineTriggered" : "log.mineTriggered.other",
          at: event.at,
          params: { target: name(event.subject) },
        });
      }
      break;
    }
    case "mineDisarmed": {
      if (event.actor === playerId) {
        write({ key: `log.mineDisarmed.${event.outcome}`, at: event.at, params: {} });
      }
      break;
    }
    case "mineNoticed": {
      if (event.actor === playerId) {
        write({ key: "log.mineNoticed", at: event.at, params: {} });
      }
      break;
    }
    case "mineSidestepped": {
      if (event.actor === playerId) {
        const key = event.noticed ? "log.mineSidestepped" : "log.mineSidestepped.late";
        write({ key, at: event.at, params: {} });
      }
      break;
    }
    case "explosion": {
      if (event.actor === playerId || isVisible(event.center)) {
        write({
          key: "log.explosion",
          at: event.at,
          params: {},
        });
      }
      break;
    }
    case "blastDamage": {
      if (event.subject.id === playerId || isVisible(event.subject.position)) {
        write({
          key: event.subject.id === playerId ? "log.playerBlastDamage" : "log.blastDamage",
          at: event.at,
          params: { target: name(event.subject), amount: event.amount },
        });
      }
      break;
    }
    case "weaponMisfired":
    case "weaponCleaned": {
      const template = content.items?.[event.item];
      const mine = event.actor === playerId;
      if (template && (mine || ("owner" in event && isVisible(event.owner.position)))) {
        write({
          key: `log.${event.type}`,
          params: {
            ...("owner" in event && { actor: name(event.owner) }),
            item: { kind: "nounKey", key: template.nameKey },
          },
          at: event.at,
        });
      }
      break;
    }
    case "weaponReloadStarted": {
      if (event.actor === playerId) {
        write({ key: "log.weaponReloadStarted", at: event.at, params: {} });
      }
      break;
    }
    case "weaponFitted":
    case "weaponUnfitted": {
      const gun = content.items?.[event.item];
      const part = content.items?.[event.part];
      if (gun && part && (event.actor === playerId || isVisible(event.owner.position))) {
        write({
          key: `log.${event.type}${event.spilled ? ".spilled" : ""}`,
          params: {
            actor: name(event.owner),
            item: { kind: "nounKey", key: gun.nameKey },
            part: { kind: "nounKey", key: part.nameKey },
            count: event.spilled ?? 0,
          },
          at: event.at,
        });
      }
      break;
    }
    case "itemPickedUp":
    case "itemDropped":
    case "itemEquipped":
    case "itemUnequipped":
    case "itemUsed":
    case "itemThrown":
    case "weaponReloaded":
    case "weaponUnloaded": {
      const template = content.items?.[event.item];
      if (template && (event.actor === playerId || isVisible(event.owner.position))) {
        write({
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
    case "overworldEncounter": {
      write({
        key: "log.overworldEncounter",
        at: event.at,
        params: {},
        priority: "important",
      });
      break;
    }
    case "locationEntered": {
      if (event.actor === playerId) {
        const name =
          state.core.world?.locations[event.location]?.nameKey ?? `${event.location}.name`;
        write({
          key: event.regenerated ? "log.locationRegenerated" : "log.locationEntered",
          params: { location: name },
          at: event.at,
        });
      }
      break;
    }
    case "badgesCopied":
      if (event.actor === playerId) {
        write({
          key: "log.badgesCopied",
          params: { added: event.added, unreadable: event.unreadable },
          at: event.at,
        });
      }
      break;
    case "memoOpened":
    case "lockInspected":
    case "stationHeard":
      // The screens tell about these themselves.
      break;
    case "badgeRejected":
      // The reader displays its verdict on the device.
      break;
    case "doorOpened":
    case "doorForced":
    case "doorClosed": {
      if (event.actor === playerId || isVisible(event.position)) {
        write({ key: `log.${event.type}`, params: {}, at: event.at });
      }
      break;
    }
    case "damageTaken":
    case "attackMissed": {
      if (event.actor === playerId && !isVisible(event.target.position)) {
        write({
          key: event.type === "damageTaken" ? "log.shadowHit" : "log.shadowMiss",
          params: {},
          at: event.at,
        });
        break;
      }
      if (
        event.target.id === playerId ||
        (isVisible(event.attacker.position) && isVisible(event.target.position))
      ) {
        const params = { actor: name(event.attacker), target: name(event.target) };
        if (event.type === "damageTaken") {
          write({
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
          write({
            key: event.cover ? "log.attackCovered" : "log.attackMissed",
            params: { ...params, cover: event.cover?.nameKey ?? "" },
            at: event.at,
          });
        }
      }
      break;
    }
    case "woundInflicted":
    case "woundTreated": {
      if (event.actor === playerId || isVisible(event.subject.position)) {
        write({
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
    case "actorFellAsleep":
    case "actorStaggered": {
      if (event.actor === playerId) {
        write({ key: `log.${event.type}`, at: event.at, params: {} });
      }
      break;
    }
    case "timePassed": {
      const elapsed = Math.floor(event.elapsed / TICKS_PER_SECOND);
      write({
        key: event.interrupted ? `log.break.${event.interrupted}` : `log.break.${event.activity}`,
        at: event.at,
        params: {
          hours: Math.floor(elapsed / 3600),
          minutes: Math.floor(elapsed / 60) % 60,
          seconds: elapsed % 60,
        },
      });
      break;
    }
    case "attackAimed": {
      if (event.actor === playerId || isVisible(event.attacker.position)) {
        const atPlayer = event.target.id === playerId;
        write({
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
        write({
          key: event.type === "attackPrepared" ? event.cueKey : "log.specialReleased",
          at: event.at,
          params: {
            actor: name(event.subject),
            ...(event.type === "attackPrepared" && event.threatensPlayer
              ? { attackerId: event.actor }
              : {}),
          },
          priority:
            event.type === "attackPrepared" && event.threatensPlayer ? "important" : undefined,
        });
      }
      break;
    }
    case "moraleChanged": {
      if (event.actor === playerId || isVisible(event.subject.position)) {
        write({
          key: `log.morale.${event.outcome}`,
          at: event.at,
          params: { actor: name(event.subject) },
          priority: event.outcome === "surrender" ? "important" : undefined,
        });
      }
      break;
    }
    case "actorDied": {
      if (
        event.actor !== playerId &&
        event.partyLeader !== playerId &&
        isVisible(event.fallen.position)
      ) {
        write({
          key: "log.actorDied",
          params: { actor: name(event.fallen) },
          at: event.at,
        });
      }
      break;
    }
    case "playerDied": {
      write({ key: "log.playerDied", params: {}, at: event.at });
      break;
    }
    case "actorFled": {
      if (event.actor !== playerId && isVisible(event.runner.position)) {
        write({
          key: "log.actorFled",
          params: { actor: name(event.runner) },
          at: event.at,
        });
      }
      break;
    }
    case "actorMoved": {
      if (event.actor === playerId) {
        const { location, core } = state;
        // Things of one kind are counted together; too many kinds make a mere heap.
        const heaps: { key: string; count: number; age: number; template: ItemTemplate }[] = [];
        for (const item of itemsOnFloor(location, event.to)) {
          const template = content.items?.[item.templateId];
          const same = heaps.find((heap) => heap.template === template);
          if (same) {
            same.count += item.count;
          } else if (template) {
            heaps.push({ key: template.nameKey, count: item.count, age: ageOf(item), template });
          }
        }
        const seen: { key: string; params: Readonly<Record<string, LogParam>> }[] = [];
        const remains = corpseAt(location, event.to);
        if (remains) {
          const tile = tileAt(content, location, event.to);
          const stain = location.blood?.[cellIndex(event.to, location.width)];
          const blood = bloodFacing(stain, event.to, event.from);
          const pool = tile?.stainSurface === "floor" && blood && blood.amount >= BLOOD_POOL_MIN;
          const creature = creatureTemplate(content, remains.corpse.templateId);
          const hero = location.entities[playerId];
          const hostile =
            hero &&
            areHostile(
              content,
              { id: remains.id, faction: creature?.faction },
              hero,
              core,
              location.entities,
            );
          seen.push({
            key: `log.seen.remains.${hostile ? "hostile" : "neutral"}${pool ? ".pool" : ""}`,
            params: {
              name: { kind: "nounKey", key: creature?.nameKey ?? "creature.unknown.name" },
            },
          });
        }
        if (heaps.length > 3) {
          seen.push({ key: "log.seen.pile", params: {} });
        } else {
          for (const { key, count, age, template } of heaps) {
            const worn =
              count === 1 && ("weapon" in template || ordnanceOf(template)) ? wearStage(age) : 0;
            seen.push(
              worn
                ? { key: `log.seen.worn.${worn}`, params: { item: { kind: "nounKey", key } } }
                : {
                    key: "log.seen.item",
                    params: { item: { kind: "nounList", keys: [key], counts: [count] } },
                  },
            );
          }
        }
        if (doorAt(location, event.to)?.open) {
          const door = tileAt(content, location, event.to)?.nameKey ?? "tile.openDoor.name";
          seen.push({ key: "log.seen.fixture", params: { fixture: door } });
        }
        for (const fixture of Object.values(location.entities)) {
          if (
            fixture.position?.x !== event.to.x ||
            fixture.position.y !== event.to.y ||
            (remains &&
              fixture.object &&
              (fixture.object === content.traces?.materials.remains ||
                fixture.object === content.traces?.materials.corpse)) ||
            (!fixture.object && !fixture.terminal && !fixture.schematic)
          ) {
            continue;
          }
          const object = fixture.object && content.objects?.[fixture.object];
          const controls = fixture.controls;
          const label = controls
            ? facilitySwitchName(
                powered(location, controls, core.world),
                isRoomLightCircuit(controls.circuit),
              )
            : (fixture.terminal && content.terminals?.[fixture.terminal]?.nameKey) ||
              (object && object.nameKey);
          if (label) {
            const interactive =
              fixture.terminal ||
              controls ||
              fixture.schematic ||
              fixture.container ||
              fixture.readable ||
              (object &&
                (object.bed ||
                  object.bump ||
                  object.pushStrength !== undefined ||
                  object.do.length));
            seen.push({
              key: interactive ? "log.seen.fixture" : "log.seen.decoration",
              params: { fixture: label },
            });
          }
        }
        // Everything in the cell is named in one sentence.
        if (seen.length === 1 && seen[0]!.key === "log.seen.pile") {
          write({ key: "log.pileSeen", at: event.at, params: {} });
        } else if (seen.length) {
          write({
            key: "log.seen",
            at: event.at,
            params: { things: { kind: "list", parts: seen } },
          });
        }
      }
      break;
    }
    case "fixtureStruck": {
      if (event.actor === playerId || isVisible(event.position)) {
        write({
          key: event.broken ? "log.objectDestroyed" : "log.objectDamaged",
          at: event.at,
          params: { name: event.nameKey },
        });
      }
      break;
    }
    case "electricDischarge": {
      if (isVisible(event.position)) {
        write({ key: "log.electricDischarge", at: event.at, params: {} });
      }
      break;
    }
    case "partitionStruck": {
      if (event.actor === playerId || isVisible(event.position)) {
        write({
          key: event.broken ? "log.partitionBroken" : "log.partitionHit",
          at: event.at,
          params: {},
        });
      }
      break;
    }
    case "parleyHandover":
    case "actorSpawned":
    case "terrainDestroyed":
    case "actorWaited": {
      break;
    }
  }
}
