import { Rng } from "../core/rng";
import { TICKS_PER_SECOND } from "../core/time";
import type { EntityId } from "../core/ids";
import type { GameEvent } from "../events/event";
import { maximumHealth } from "../rules/combat";
import { recoveryPercent } from "../rules/needs";
import { pdaWearOdds, wearPda } from "../rules/pda";
import { slotItem } from "../rules/items";
import { woundsOf } from "../rules/wounds";
import type { Actor, Entity, GameView } from "../state/state";
import type { BodyZone, Treatment, WoundSeverity } from "../state/wounds";
import type { ContentRegistry } from "../templates";
import { combatant } from "./actor-death";
import { startBleeding } from "./blood";
import { executeInventory } from "./inventory-turn";

export function inflictWound(
  state: GameView,
  content: ContentRegistry,
  target: Actor,
  zone: BodyZone,
  severity: WoundSeverity,
  source?: EntityId,
): GameEvent[] {
  const id = zone.injury;
  const profile = id && content.effects?.[id]?.wound;
  const position = target.position;
  if (!id || !profile || !position) {
    return [];
  }
  const existing = woundsOf(content, target).find(({ wound }) => wound.zone === zone.id);
  if (existing?.wound.severity === "heavy" && (severity === "light" || !existing.wound.treated)) {
    return [];
  }
  const at = state.core.time;
  const expiresAt =
    severity === "heavy"
      ? Number.MAX_SAFE_INTEGER
      : Math.min(Number.MAX_SAFE_INTEGER, at + (content.recovery?.lightWound ?? 720_000));
  const wound = {
    effectId: id,
    stacks: 1,
    expiresAt,
    wound: { zone: zone.id, severity },
    sourceId: source,
  };
  const effects = (target.effects ??= []);
  if (existing) {
    effects.splice(
      effects.findIndex((effect) => effect === existing.effect),
      1,
      wound,
    );
  } else {
    effects.push(wound);
  }
  const penalty = profile[severity];
  if (penalty.stagger) {
    (target.combat ??= {}).staggered = true;
  }
  if ((penalty.stagger || penalty.blockedLeap) && target.combat) {
    delete target.combat.preparation;
  }
  if (penalty.bleeding) {
    startBleeding(
      target,
      at,
      penalty.bleeding === "persistent" ? Number.MAX_SAFE_INTEGER - at : 8 * TICKS_PER_SECOND,
    );
  }
  batterPda(state, content, target);
  const events: GameEvent[] = [
    {
      type: "woundInflicted",
      actor: target.id,
      at,
      subject: combatant(target, position),
      zone: zone.nameKey,
      severity,
      effectId: id,
      source,
    },
  ];
  if (penalty.blockedGrip) {
    const held = slotItem(target, "hand");
    if (held) {
      const result = executeInventory(state, content, target, {
        type: "drop",
        actor: target.id,
        item: held.id,
      });
      if (result.ok) {
        events.push(...result.events);
      }
    }
  }
  return events;
}

// A wound can soil or crack one of the devices the victim carries. Nothing is rolled
// for those who carry none, so their fights keep the same random sequence.
function batterPda(state: GameView, content: ContentRegistry, carrier: Entity): void {
  const devices = (carrier.inventory?.items ?? []).flatMap(({ readable }) =>
    readable?.device && content.traces?.documents[readable.template]?.media === "device"
      ? [{ document: readable, device: readable.device }]
      : [],
  );
  if (!devices.length) {
    return;
  }
  const rng = new Rng(state.core.rng);
  const { document, device } = rng.pick(devices);
  const wear = wearPda(rng, pdaWearOdds.wounded, device.wear);
  if (wear) {
    document.device = { ...device, wear };
  }
}

export function treatWounds(
  state: GameView,
  content: ContentRegistry,
  target: Actor,
  treatment: Treatment,
): GameEvent[] {
  if (treatment === "bandage") {
    delete target.bleeding;
  }
  const entry = woundsOf(content, target).find(
    ({ wound, profile }) =>
      wound.severity === "heavy" && !wound.treated && profile.treatment === treatment,
  );
  const at = state.core.time;
  if (entry) {
    const effect = target.effects?.find((effect) => effect === entry.effect);
    if (effect) {
      effect.wound = { ...entry.wound, treated: true };
      effect.expiresAt = Math.min(
        Number.MAX_SAFE_INTEGER,
        at + (content.recovery?.treatedWound ?? 1_440_000),
      );
    }
  }
  return target.position
    ? [
        {
          type: "woundTreated",
          actor: target.id,
          at,
          subject: combatant(target, target.position),
          treatment,
          zone: entry?.zone.nameKey,
        },
      ]
    : [];
}

export function recoverHealth(
  content: ContentRegistry,
  entity: Entity,
  from: number,
  at: number,
  resting = false,
): void {
  const maximum = maximumHealth(content, entity);
  if (!entity.health || maximum === undefined) {
    return;
  }
  const rules = content.recovery;
  const percent = recoveryPercent(content, entity, "healthRecovery");
  if (percent === 0) {
    return;
  }
  const interval = Math.max(
    1,
    Math.ceil(
      ((rules?.interval ?? 10 * TICKS_PER_SECOND) * 100) /
        ((resting ? (rules?.restRate ?? 1) : 1) * percent),
    ),
  );
  const healing = rules
    ? Math.floor(at / interval) - Math.floor(from / interval)
    : Math.floor((at - from) / interval);
  const untreated = entity.effects?.some(
    ({ wound }) => wound?.severity === "heavy" && !wound.treated,
  );
  const limit = untreated
    ? Math.max(1, Math.floor((maximum * (rules?.heavyLimit ?? 60)) / 100))
    : maximum;
  if (entity.health.hp < limit) {
    entity.health.hp = Math.min(limit, entity.health.hp + healing);
  }
}
