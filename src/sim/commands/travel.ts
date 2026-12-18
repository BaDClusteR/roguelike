import type { Point } from "../core/geometry";
import { actionCost } from "../core/time";
import type { GameEvent } from "../events/event";
import { effectiveStats } from "../rules/combat";
import { carriedLoad } from "../rules/carrying";
import { exitAt } from "../rules/terrain";
import { SpatialIndex } from "../state/spatial-index";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { buildLocation } from "../world/build-location";
import { catchUp } from "../world/catch-up";
import { prepareFacilityPlan, prepareLocation } from "../world/generate-location";
import type { LocationStore } from "../world/location-store";
import { findLanding } from "../world/npc-travel";
import { companionsOf } from "../rules/party";
import { facilityTemplate, MAIN_CIRCUIT, powered, powerFailure } from "../world/facility";
import { cellIndex, cellPoint, isInBounds } from "../core/grid";
import { CELL_FACES, step } from "../core/geometry";
import { enterFacilityRoom } from "./facility";
import { releaseSurrender } from "./parley";
import type { DevWorldCommand, RejectedCommand, TravelCommand } from "./command";

export function travel(
  state: GameView,
  content: ContentRegistry,
  locations: LocationStore,
  actor: Actor,
  command: TravelCommand | DevWorldCommand,
  generate: (work: () => ReturnType<typeof prepareLocation>) => ReturnType<typeof prepareLocation>,
): { ok: true; events: GameEvent[]; spatial: SpatialIndex } | RejectedCommand {
  const { core, location: previous } = state;
  const exit =
    command.type === "travel" && actor.position ? exitAt(previous, actor.position) : undefined;
  if (command.type === "travel" && !exit) {
    return { ok: false, reason: "command.noExit" };
  }
  if (exit && !powered(previous, exit.powered, core.world)) {
    return { ok: false, reason: powerFailure(exit.powered) };
  }
  if (exit && carriedLoad(content, actor).blocked) {
    return { ok: false, reason: "command.overloaded" };
  }
  const id = exit?.destination ?? (command.type === "dev.goto" ? command.location : previous.id);
  const index = core.world?.locations;
  const definition = index && Object.hasOwn(index, id) ? index[id] : undefined;
  if (!definition) {
    return { ok: false, reason: "command.unknownLocation" };
  }
  const regenerate = command.type === "dev.regen";
  if (regenerate && definition.source.kind === "map") {
    return { ok: false, reason: "command.cannotRegenerate" };
  }
  const cost =
    command.type === "travel" ? actionCost("move", effectiveStats(content, actor).speed) : 0;
  const nextActAt = core.time + cost;
  if (!Number.isSafeInteger(nextActAt)) {
    return { ok: false, reason: "command.invalidTime" };
  }

  const revision = definition.revision + Number(regenerate);
  const existing = regenerate ? undefined : locations.get(id);
  const facility = existing ? undefined : facilityTemplate(content, id);
  const priorPlan = facility && core.world?.facilities?.[facility.id];
  const plan =
    facility &&
    prepareFacilityPlan(
      content,
      facility,
      core.meta.worldSeed,
      Object.values(index ?? {}),
      core.world?.traces,
      facility.levels.map(({ id }) => id).filter((id) => !!index?.[id]?.generated),
      priorPlan || undefined,
    );
  const generated = existing
    ? undefined
    : generate(() =>
        prepareLocation(
          definition,
          content,
          core.meta.worldSeed,
          revision,
          core.nextId,
          core.world?.npcs,
          plan || undefined,
          Object.values(index ?? {}),
        ),
      );
  const party = companionsOf(previous, actor.id).map(({ id }) => previous.entities[id] as Actor);
  const destination =
    existing && existing !== previous && party.length
      ? structuredClone(existing)
      : (existing ?? generated?.location);
  if (!destination) {
    return { ok: false, reason: "command.noArrival" };
  }
  let spatial = new SpatialIndex(destination);
  const arrival = findLanding(
    content,
    destination,
    exit?.arrival ?? definition.entry,
    (point: Point) => {
      const occupant = spatial.actorAt(point);
      return occupant === undefined || occupant === actor.id;
    },
  );
  if (!arrival) {
    return { ok: false, reason: "command.noArrival" };
  }
  if (destination !== previous) {
    catchUp(destination, content, core.time, arrival);
    spatial = new SpatialIndex(destination);
  }
  const onOverworld = definition.kind === "overworld";
  const reserved = new Set([cellIndex(arrival, destination.width)]);
  const partyArrivals: { member: Actor; position?: Point }[] = [];
  for (const member of party) {
    if (onOverworld) {
      partyArrivals.push({ member });
      continue;
    }
    const position = findLanding(content, destination, arrival, (point) => {
      const occupant = spatial.actorAt(point);
      return (
        !reserved.has(cellIndex(point, destination.width)) &&
        (occupant === undefined ||
          (destination === previous &&
            (occupant === actor.id || party.some(({ id }) => id === occupant))))
      );
    });
    if (!position) {
      return { ok: false, reason: "command.partyNoArrival" };
    }
    reserved.add(cellIndex(position, destination.width));
    partyArrivals.push({ member, position });
  }
  if (generated) {
    if (core.world && plan && plan !== priorPlan) {
      (core.world.facilities ??= {})[plan.id] = plan;
    }
    const departure = destination.facility?.traces?.departure;
    const overworld = core.world?.overworld;
    const atlas = overworld && core.world?.locations[overworld]?.source;
    const sites = Object.values(core.world?.sites ?? {});
    const surface = sites.find(({ location }) => location === facility?.levels[0]?.id);
    if (departure !== undefined && overworld && atlas && atlas.kind === "map" && surface) {
      const map = buildLocation(atlas.map);
      const position = CELL_FACES.map((direction) => step(surface.position, direction)).find(
        (point) =>
          isInBounds(map, point) &&
          !!content.tiles[map.tiles[cellIndex(point, map.width)]!]?.passable &&
          sites.every(({ position }) => position.x !== point.x || position.y !== point.y),
      );
      if (position) {
        (destination.exits ??= {})[departure] = {
          kind: "overworld",
          position: cellPoint(departure, destination.width),
          destination: overworld,
          arrival: position,
          powered: { circuit: MAIN_CIRCUIT },
        };
      }
    }
    for (const { dependency } of destination.facility?.traces?.patterns ?? []) {
      if (dependency?.codeKey && dependency.code !== undefined) {
        (core.flags ??= {})[dependency.codeKey] = dependency.code;
      }
    }
    core.nextId = generated.nextId;
    definition.generated = true;
    definition.revision = revision;
    locations.put(destination);
  } else if (destination !== existing) {
    locations.put(destination);
  }
  previous.lastSimulatedAt = core.time;
  if (destination !== previous) {
    for (const entity of Object.values(previous.entities)) {
      releaseSurrender(entity, core.time);
    }
  }
  delete previous.entities[actor.id];
  locations.markDirty(previous.id);
  if (destination === previous && actor.position) {
    spatial.remove(actor.position);
    for (const { member } of partyArrivals) {
      if (member.position) {
        spatial.remove(member.position);
      }
    }
  }
  actor.position = { ...arrival };
  if (actor.combat) {
    delete actor.combat.aim;
    delete actor.combat.reloadItem;
    delete actor.combat.preparation;
  }
  actor.actor.nextActAt = nextActAt;
  destination.entities[actor.id] = actor;
  spatial.add(actor.id, arrival);
  for (const { member, position } of partyArrivals) {
    delete previous.entities[member.id];
    if (position) {
      member.position = { ...position };
    } else {
      delete member.position;
    }
    member.actor.nextActAt = Math.max(nextActAt, member.actor.nextActAt);
    if (member.brain && destination !== previous) {
      member.brain.memory = {};
    }
    if (member.combat) {
      delete member.combat.aim;
      delete member.combat.preparation;
    }
    const named = member.tag && core.world?.npcs?.[member.tag];
    if (named) {
      named.location = id;
    }
    destination.entities[member.id] = member;
    if (position) {
      spatial.add(member.id, position);
    }
  }
  core.activeLocationId = id;
  state.location = destination;
  locations.markDirty(id);
  if (id !== previous.id && index?.[previous.id]?.temporary) {
    locations.remove(previous.id);
    delete index[previous.id];
  }
  const visited = Object.values(core.world?.sites ?? {}).find((site) => site.location === id);
  if (visited) {
    visited.known = true;
  }

  const event = { type: "locationEntered", location: id, actor: actor.id, at: core.time } as const;
  return {
    ok: true,
    events: [
      regenerate ? { ...event, regenerated: true } : event,
      ...enterFacilityRoom(state, actor),
    ],
    spatial,
  };
}
