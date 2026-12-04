import { memoryOfSound } from "../rules/noise";
import { cellIndex, neighbors } from "../core/grid";
import type { Point } from "../core/geometry";
import type { LocationId } from "../core/ids";
import { TICKS_PER_MINUTE } from "../core/time";
import { combatant } from "../commands/actor-death";
import type { Actor, Entity, GameView, LocationState } from "../state/state";
import type { DeepReadonly } from "../state/readonly";
import type { ContentRegistry } from "../templates";
import type { GameEvent } from "../events/event";
import { initializeInventory } from "../rules/items";
import { tileAt } from "../rules/terrain";
import { areHostile } from "../rules/relations";
import { initializeActor } from "../state/actor";
import type { SpatialIndex } from "../state/spatial-index";
import { catchUp, catchUpActor } from "./catch-up";
import type { LocationStore } from "./location-store";
import { MINUTES_PER_DAY, minuteOfDay, scheduleCells, scheduledAtTime } from "./schedule";
import type { Appointment, ScheduleEntry, SchedulePlace } from "./schedule";
import type { LocationExit, WorldIndex } from "./world";

export function initializeNamedNpcs(
  state: GameView,
  locations: LocationStore,
  content: ContentRegistry,
): void {
  const { core } = state;
  const world = core.world;
  if (!world) {
    return;
  }
  for (const definition of Object.values(world.locations)) {
    const map = locations.get(definition.id);
    const spawns = definition.source.kind === "map" ? (definition.source.map.actors ?? []) : [];
    const register = (entity: Actor, point: Point) => {
      if (!entity.tag || Object.hasOwn(world.npcs ?? {}, entity.tag)) {
        return;
      }
      (world.npcs ??= {})[entity.tag] = {
        id: entity.id,
        home: definition.id,
        location: definition.id,
        homePosition: { ...point },
      };
    };
    if (map) {
      for (const entity of Object.values(map.entities)) {
        if (entity.actor && entity.tag && entity.position && entity.id !== core.playerId) {
          register(
            entity as Actor,
            spawns.find(({ tag }) => tag === entity.tag)?.position ?? entity.position,
          );
        }
      }
      continue;
    }
    for (const spawn of spawns) {
      if (!spawn.tag || Object.hasOwn(world.npcs ?? {}, spawn.tag)) {
        continue;
      }
      const allocate = () => {
        if (!Number.isSafeInteger(core.nextId + 1)) {
          throw new RangeError("NPC exceeds the safe ID range.");
        }
        return core.nextId++;
      };
      const entity: Actor = {
        id: allocate(),
        tag: spawn.tag,
        templateId: spawn.templateId,
        actor: { nextActAt: core.time },
        ...(spawn.faction ? { faction: spawn.faction } : {}),
        ...(spawn.activity ? { activity: spawn.activity } : {}),
        ...(spawn.schedule ? { schedule: spawn.schedule } : {}),
        ...(spawn.lightSource ? { lightSource: spawn.lightSource } : {}),
      };
      initializeActor(content, entity);
      initializeInventory(content, entity, allocate);
      register(entity, spawn.position);
      (world.offstage ??= {})[spawn.tag] = { entity, since: core.time };
    }
  }
}

interface NpcDuty {
  readonly location: LocationId;
  readonly place?: SchedulePlace;
  readonly position?: Point;
  readonly activity?: ScheduleEntry["activity"];
}

export function npcDuty(
  content: ContentRegistry,
  world: DeepReadonly<WorldIndex>,
  actor: DeepReadonly<Entity>,
  at: number,
): NpcDuty | undefined {
  const tag = actor.tag;
  const npc = tag && Object.hasOwn(world.npcs ?? {}, tag) && world.npcs?.[tag];
  if (!npc || npc.dead) {
    return;
  }
  const appointment = world.appointments?.[tag]
    ?.slice()
    .reverse()
    .find(({ from, to }) => from <= at && at < to);
  if (appointment) {
    return { ...appointment, activity: "work" } as const;
  }
  const entry = scheduledAtTime(content, actor, at);
  return entry
    ? { ...entry, location: entry.location ?? npc.home }
    : { location: npc.home, ...(world.appointments?.[tag] ? { position: npc.homePosition } : {}) };
}

export function npcDutyCells(location: DeepReadonly<LocationState>, duty: NpcDuty): Point[] {
  return duty.place
    ? scheduleCells(location, { place: duty.place })
    : duty.position
      ? [duty.position]
      : [];
}

export function nextNpcDuty(
  content: ContentRegistry,
  world: DeepReadonly<WorldIndex>,
  actor: DeepReadonly<Entity>,
  at: number,
) {
  const current = npcDuty(content, world, actor, at);
  if (!current) {
    return;
  }
  const minute = minuteOfDay(content, at);
  const entries = actor.schedule ? (content.schedules?.[actor.schedule] ?? []) : [];
  const appointments = actor.tag ? (world.appointments?.[actor.tag] ?? []) : [];
  const boundaries = entries
    .flatMap(({ from, to }) => [from, to])
    .map((boundary) => {
      const offset = (boundary - minute + MINUTES_PER_DAY) % MINUTES_PER_DAY || MINUTES_PER_DAY;
      return at - (at % TICKS_PER_MINUTE) + offset * TICKS_PER_MINUTE;
    });
  boundaries.push(
    ...appointments.flatMap(({ from, to }) => [from, to]).filter((time) => time > at),
  );
  for (const time of boundaries.sort((a, b) => a - b)) {
    const next = npcDuty(content, world, actor, time);
    if (
      next &&
      (next.location !== current.location ||
        next.place !== current.place ||
        next.activity !== current.activity)
    ) {
      return { time, location: next.location };
    }
  }
}

export function appointmentAllowed(
  world: DeepReadonly<WorldIndex>,
  tag: string,
  entry: Appointment,
): boolean {
  if (
    !Object.hasOwn(world.npcs ?? {}, tag) ||
    world.npcs?.[tag]?.dead ||
    !Object.hasOwn(world.locations, entry.location)
  ) {
    return false;
  }
  const source = world.locations[entry.location]?.source;
  if (source?.kind !== "map") {
    return false;
  }
  const { place } = entry;
  return "zone" in place
    ? Object.hasOwn(source.map.zones ?? {}, place.zone)
    : [source.map.actors, source.map.objects, source.map.doors].some((items) =>
        items?.some(({ tag }) => tag === place.tag),
      );
}

export function exitRoute(
  world: DeepReadonly<WorldIndex>,
  from: LocationId,
  to: LocationId,
): readonly LocationExit[] | undefined {
  const steps: { location: LocationId; path: readonly LocationExit[] }[] = [
    { location: from, path: [] },
  ];
  const visited = new Set<LocationId>([from]);
  for (const { location, path } of steps) {
    if (location === to) {
      return path;
    }
    for (const exit of world.locations[location]?.exits ?? []) {
      if (exit.kind !== "overworld" && exit.kind !== "site" && !visited.has(exit.destination)) {
        visited.add(exit.destination);
        steps.push({ location: exit.destination, path: [...path, exit] });
      }
    }
  }
}

export function findLanding(
  content: ContentRegistry,
  location: LocationState,
  point: Point,
  available: (point: Point) => boolean,
): Point | undefined {
  if (!tileAt(content, location, point)?.passable) {
    return;
  }
  const frontier = [point];
  const visited = new Set([cellIndex(point, location.width)]);
  for (const cell of frontier) {
    if (available(cell)) {
      return cell;
    }
    for (const neighbor of neighbors(location, cell)) {
      const index = cellIndex(neighbor, location.width);
      if (!visited.has(index) && tileAt(content, location, neighbor)?.passable) {
        visited.add(index);
        frontier.push(neighbor);
      }
    }
  }
}

export function npcMayTravel(
  state: GameView,
  content: ContentRegistry,
  actor: Entity,
  source?: LocationState,
): boolean {
  const { core, location } = state;
  const interaction = core.interaction;
  const hero = location.entities[core.playerId];
  const targetId = actor.brain?.memory.targetId ?? actor.combat?.aim?.target;
  const target = targetId === undefined ? undefined : source?.entities[targetId];
  const afraid =
    actor.brain && memoryOfSound(actor.brain.memory, core.time).noise?.reaction === "flee";
  return !(
    afraid ||
    actor.companion ||
    (hero &&
      source?.id === location.id &&
      areHostile(content, hero, actor, core, location.entities)) ||
    (interaction && "npcId" in interaction && interaction.npcId === actor.id) ||
    actor.combat?.preparation ||
    actor.combat?.morale ||
    (target && areHostile(content, actor, target, core, source?.entities))
  );
}

export function reconcileNpcTravel(
  state: GameView,
  locations: LocationStore,
  content: ContentRegistry,
  walking: boolean,
  departure?: { readonly actor: Actor; readonly exit: LocationExit },
): GameEvent[] {
  const { core, location: active } = state;
  const world = core.world;
  if (!world?.npcs) {
    return [];
  }
  const events: GameEvent[] = [];
  for (const [tag, npc] of Object.entries(world.npcs)) {
    if (npc.dead || (departure && departure.actor.id !== npc.id)) {
      continue;
    }
    const waiting = world.offstage?.[tag];
    const source = waiting ? undefined : locations.get(npc.location);
    const entity = waiting?.entity ?? source?.entities[npc.id];
    if (!entity?.actor) {
      continue;
    }
    const duty = npcDuty(content, world, entity, core.time);
    if (!duty) {
      continue;
    }
    if (npc.location === duty.location && !waiting) {
      if (
        source?.id !== active.id ||
        walking ||
        !entity.position ||
        !npcMayTravel(state, content, entity, source) ||
        (!world.appointments?.[tag] &&
          !(
            entity.schedule &&
            content.schedules?.[entity.schedule]?.some(({ location }) => location)
          ))
      ) {
        continue;
      }
      const position = npcDutyCells(source, duty).find(
        (point) =>
          tileAt(content, source, point)?.passable &&
          !Object.values(source.entities).some(
            (other) =>
              other.actor &&
              other.id !== entity.id &&
              other.position?.x === point.x &&
              other.position.y === point.y,
          ),
      );
      if (position) {
        entity.position = { ...position };
        locations.markDirty(source.id);
      }
      continue;
    }
    if (waiting && npc.location === duty.location && !locations.has(duty.location)) {
      continue;
    }
    const materializing = waiting && npc.location === duty.location;
    if (
      (source === active && walking && !departure) ||
      (!materializing && !npcMayTravel(state, content, entity, source))
    ) {
      continue;
    }
    const sourceId = npc.location;
    const path = exitRoute(world, sourceId, duty.location);
    if (!path) {
      continue;
    }
    const destination = locations.get(duty.location);
    const from = entity.position;
    const showingArrival = walking && destination === active && path.length > 0;
    const available = (point: Point) =>
      !Object.values(destination?.entities ?? {}).some(
        ({ actor, position }) => actor && position?.x === point.x && position.y === point.y,
      );
    let arrival: Point | undefined;
    if (destination) {
      const fallback = world.locations[destination.id]!.entry;
      const position = showingArrival
        ? path.at(-1)!.arrival
        : (npcDutyCells(destination, duty).find(
            (point) => tileAt(content, destination, point)?.passable && available(point),
          ) ??
          (npc.home === destination.id ? npc.homePosition : undefined) ??
          fallback);
      arrival =
        findLanding(content, destination, position, available) ??
        findLanding(content, destination, fallback, available);
      if (!arrival) {
        continue;
      }
    }
    if (!source && waiting) {
      catchUpActor(content, entity as Actor, waiting.since, core.time);
    } else if (source && source !== active && source.lastSimulatedAt !== core.time) {
      catchUp(source, content, core.time);
    }
    if (source) {
      delete source.entities[entity.id];
      locations.markDirty(source.id);
    }
    if (entity.brain) {
      entity.brain.memory = {};
    }
    if (entity.combat) {
      delete entity.combat.aim;
    }
    if (destination && arrival) {
      if (destination !== active && destination.lastSimulatedAt !== core.time) {
        catchUp(destination, content, core.time, arrival);
      }
      entity.position = { ...arrival };
      entity.actor.nextActAt = core.time;
      destination.entities[entity.id] = entity;
      locations.markDirty(destination.id);
      if (world.offstage) {
        delete world.offstage[tag];
        if (!Object.keys(world.offstage).length) {
          delete world.offstage;
        }
      }
    } else {
      delete entity.position;
      entity.actor.nextActAt = core.time;
      (world.offstage ??= {})[tag] = { entity: entity as Actor, since: core.time };
    }
    const previous = npc.location;
    npc.location = duty.location;
    if (departure && from) {
      events.push({
        type: "actorLeft",
        actor: entity.id,
        at: core.time,
        traveler: combatant(entity, from),
        location: departure.exit.destination,
      });
    } else if (showingArrival && arrival) {
      events.push({
        type: "actorArrived",
        actor: entity.id,
        at: core.time,
        traveler: combatant(entity, arrival),
        location: previous,
      });
    }
  }
  return events;
}

export function npcExit(
  spatial: SpatialIndex,
  world: DeepReadonly<WorldIndex>,
  state: GameView,
  content: ContentRegistry,
  actor: Actor,
): LocationExit | undefined {
  const point = actor.position;
  const duty = npcDuty(content, world, actor, state.core.time);
  if (
    !point ||
    !duty ||
    duty.location === state.location.id ||
    spatial.actorAt(point) !== actor.id
  ) {
    return;
  }
  return exitRoute(world, state.location.id, duty.location)?.[0];
}
