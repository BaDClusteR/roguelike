import { cellIndex } from "../core/grid";
import type { EntityId, TemplateId } from "../core/ids";
import type { Cry } from "../events/event";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import { localWeather } from "../world/weather";
import { activityOf } from "./activity";
import { activeFlares, flareLightAt } from "./flares";
import { noiseBearing, noiseField, nearbyNoiseMarker } from "./noise";
import { smokeField } from "./smoke";

/** Whether the hero has seen the creature and can tell its voice. */
export const metFlag = (creature: TemplateId) => `met.${creature}`;

/** What the hero hears: of several equal voices only the closest one. */
export function cries(
  { core, location }: DeepReadonly<GameView>,
  content: ContentRegistry,
  callers: readonly { readonly id: EntityId; readonly cry: Cry }[],
  isVisible: (point: { readonly x: number; readonly y: number }) => boolean,
) {
  const hero = location.entities[core.playerId];
  const loudness = content.noise?.cries;
  if (!hero?.position || !loudness) {
    return [];
  }
  const ear = cellIndex(hero.position, location.width);
  const hearing = creatureTemplate(content, hero.templateId)?.hearing ?? content.noise.hearing;
  const weather = localWeather(content, core, location);
  const loudest = new Map<Cry, { caller: DeepReadonly<Entity>; volume: number }>();
  for (const { id, cry } of callers) {
    const caller = location.entities[id];
    if (!caller?.position) {
      continue;
    }
    const { levels } = noiseField(
      content,
      location as GameView["location"],
      caller.position,
      loudness[cry],
      weather,
    );
    const volume = levels[ear] ?? 0;
    if (volume >= hearing && volume > (loudest.get(cry)?.volume ?? 0)) {
      loudest.set(cry, { caller, volume });
    }
  }
  return [...loudest].map(([cry, { caller, volume }]) => {
    const seen = isVisible(caller.position!);
    return {
      type: "creatureCried" as const,
      actor: caller.id,
      at: core.time,
      cry,
      loudness: volume,
      direction: noiseBearing(hero.position!, caller.position!),
      ...(caller.templateId && {
        creature: caller.templateId,
        known: seen || core.flags?.[metFlag(caller.templateId)] === true,
      }),
      ...(!seen && { marker: nearbyNoiseMarker(caller.position!, hero.position!) }),
    };
  });
}

/** Beasts that the burning flare has caught in its light. */
export function frightenedByFlare(
  { core, location }: DeepReadonly<GameView>,
  content: ContentRegistry,
  device: EntityId,
): { id: EntityId; cry: Cry }[] {
  const flare = activeFlares(content, location, core.time).find(({ id }) => id === device);
  if (!flare?.scary) {
    return [];
  }
  const smoke = smokeField(content, location, core.time);
  return Object.values(location.entities).flatMap((entity) => {
    const cry = creatureTemplate(content, entity.templateId)?.voice?.light;
    const brain = entity.brain && content.brains?.[entity.brain.profileId];
    return cry &&
      entity.actor &&
      entity.position &&
      brain?.behaviors.includes("fearLight") &&
      activityOf(content, entity, core.time, location) !== "sleep" &&
      flareLightAt(content, location, entity.position, flare, smoke) > 0
      ? [{ id: entity.id, cry }]
      : [];
  });
}
