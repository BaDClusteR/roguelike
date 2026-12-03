import type { Point } from "../core/geometry";
import { actionCost } from "../core/time";
import type { GameEvent } from "../events/event";
import { effectiveStats } from "../rules/combat";
import { exitAt } from "../rules/terrain";
import { SpatialIndex } from "../state/spatial-index";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { catchUp } from "../world/catch-up";
import { prepareLocation } from "../world/generate-location";
import type { LocationStore } from "../world/location-store";
import { findLanding } from "../world/npc-travel";
import { companionsOf } from "../rules/party";
import { cellIndex } from "../core/grid";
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
  const reserved = new Set([cellIndex(arrival, destination.width)]);
  const partyArrivals: { member: Actor; position: Point }[] = [];
  for (const member of party) {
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
    core.nextId = generated.nextId;
    definition.generated = true;
    definition.revision = revision;
    locations.put(destination);
  } else if (destination !== existing) {
    locations.put(destination);
  }
  previous.lastSimulatedAt = core.time;
  delete previous.entities[actor.id];
  locations.markDirty(previous.id);
  if (destination === previous && actor.position) {
    spatial.remove(actor.position);
    for (const { member } of partyArrivals) {
      spatial.remove(member.position!);
    }
  }
  actor.position = { ...arrival };
  if (actor.combat) {
    delete actor.combat.aim;
    delete actor.combat.preparation;
  }
  actor.actor.nextActAt = nextActAt;
  destination.entities[actor.id] = actor;
  spatial.add(actor.id, arrival);
  for (const { member, position } of partyArrivals) {
    delete previous.entities[member.id];
    member.position = { ...position };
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
    spatial.add(member.id, position);
  }
  core.activeLocationId = id;
  state.location = destination;
  locations.markDirty(id);

  const event = { type: "locationEntered", location: id, actor: actor.id, at: core.time } as const;
  return { ok: true, events: [regenerate ? { ...event, regenerated: true } : event], spatial };
}
