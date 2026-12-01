import type { Rng } from "../core/rng";
import type { TemplateId } from "../core/ids";
import type { DeepReadonly } from "../state/readonly";
import type { CoreState, Entity } from "../state/state";
import type { BodyZone, Treatment, WoundSeverity, ZoneId } from "../state/wounds";
import type { HitQuality } from "../state/combat";
import { creatureTemplate } from "../templates";
import type { ContentRegistry, WeaponAccuracy } from "../templates";

type Subject = DeepReadonly<Pick<Entity, "effects" | "templateId">>;

const EMPTY_ZONES: readonly BodyZone[] = [];
export const CALLED_ATTACK_COST = 40;

export function bodyZones(
  content: ContentRegistry,
  target: Pick<Entity, "templateId">,
): readonly BodyZone[] {
  const body = creatureTemplate(content, target.templateId)?.body;
  return (body && content.bodies?.[body]) || EMPTY_ZONES;
}

export function chooseZone(zones: readonly BodyZone[], rng: Rng): BodyZone | undefined {
  if (zones.length <= 1) {
    return zones[0];
  }
  let roll = rng.int(
    1,
    zones.reduce((total, zone) => total + zone.weight, 0),
  );
  return zones.find((zone) => (roll -= zone.weight) <= 0);
}

export function woundSeverity(
  quality: HitQuality,
  damage: number,
  maxHp: number,
  called: boolean,
  vulnerable = false,
): WoundSeverity | undefined {
  if (quality === "graze") {
    return;
  }
  const bonus = vulnerable ? 8 : 0;
  if (damage * 100 >= maxHp * ((called ? 38 : 50) - bonus)) {
    return "heavy";
  }
  if (quality === "critical" || damage * 100 >= maxHp * ((called ? 18 : 28) - bonus)) {
    return "light";
  }
}

export function woundsOf(content: ContentRegistry, subject: Subject) {
  return (subject.effects ?? []).flatMap((effect) => {
    const { wound } = effect;
    const template = content.effects?.[effect.effectId];
    const profile = template?.wound;
    const zone = wound && bodyZones(content, subject).find(({ id }) => id === wound.zone);
    return wound && profile && zone && template ? [{ effect, wound, profile, zone, template }] : [];
  });
}

export function woundPenalties(content: ContentRegistry, subject: Subject) {
  if (subject.effects?.some(({ effectId }) => content.effects?.[effectId]?.suppressesWounds)) {
    return [];
  }
  return woundsOf(content, subject).map(
    ({ wound, profile }) => profile[wound.treated ? "light" : wound.severity],
  );
}

export function canGrip(
  content: ContentRegistry,
  subject: Subject,
  weapon: WeaponAccuracy,
): boolean {
  return (
    !weapon.twoHanded || !woundPenalties(content, subject).some(({ blockedGrip }) => blockedGrip)
  );
}

export function sightRadius(content: ContentRegistry, subject: Subject): number {
  let radius = creatureTemplate(content, subject.templateId)?.sightRadius ?? 0;
  for (const wound of woundPenalties(content, subject)) {
    radius = Math.min(wound.sightCap ?? Infinity, radius - (wound.sight ?? 0));
  }
  return Math.max(0, radius);
}

export function canTreat(
  content: ContentRegistry,
  subject: DeepReadonly<Entity>,
  treatment: Treatment,
): boolean {
  return (
    (treatment === "bandage" && !!subject.bleeding) ||
    woundsOf(content, subject).some(
      ({ wound, profile }) =>
        wound.severity === "heavy" && !wound.treated && profile.treatment === treatment,
    )
  );
}

export function treatmentCost(base: number, intelligence: number): number {
  return Math.max(Math.ceil(base / 2), base - Math.max(0, intelligence - 5) * 5);
}

export function learnZone(core: CoreState, template: TemplateId, zone: ZoneId): void {
  const known = (core.knownZones ??= {});
  const entries = (known[template] ??= []);
  if (!entries.includes(zone)) {
    entries.push(zone);
  }
}
