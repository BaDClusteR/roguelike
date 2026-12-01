import type { Point } from "../core/geometry";
import { cellIndex, neighbors } from "../core/grid";
import type { EntityId } from "../core/ids";
import { actionCost } from "../core/time";
import type { GameEvent } from "../events/event";
import { effectiveStats } from "../rules/combat";
import { exitAt, tileAt } from "../rules/terrain";
import { SpatialIndex } from "../state/spatial-index";
import type { Actor, GameView, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { catchUp } from "../world/catch-up";
import { prepareLocation } from "../world/generate-location";
import type { LocationStore } from "../world/location-store";
import type { DevWorldCommand, RejectedCommand, TravelCommand } from "./command";

function landing(
  content: ContentRegistry,
  location: LocationState,
  spatial: SpatialIndex,
  point: Point,
  player: EntityId,
): Point | undefined {
  if (!tileAt(content, location, point)?.passable) {
    return;
  }
  const frontier = [point];
  const visited = new Set([cellIndex(point, location.width)]);
  for (const cell of frontier) {
    const occupant = spatial.actorAt(cell);
    if (occupant === undefined || occupant === player) {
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
        prepareLocation(definition, content, core.meta.worldSeed, revision, core.nextId),
      );
  const destination = existing ?? generated?.location;
  if (!destination) {
    return { ok: false, reason: "command.noArrival" };
  }
  const spatial = new SpatialIndex(destination);
  const arrival = landing(
    content,
    destination,
    spatial,
    exit?.arrival ?? definition.entry,
    actor.id,
  );
  if (!arrival) {
    return { ok: false, reason: "command.noArrival" };
  }
  if (destination !== previous) {
    catchUp(destination, content, core.time);
  }
  if (generated) {
    core.nextId = generated.nextId;
    definition.generated = true;
    definition.revision = revision;
    locations.put(destination);
  }
  previous.lastSimulatedAt = core.time;
  delete previous.entities[actor.id];
  locations.markDirty(previous.id);
  if (destination === previous && actor.position) {
    spatial.remove(actor.position);
  }
  actor.position = { ...arrival };
  if (actor.combat) {
    delete actor.combat.aim;
    delete actor.combat.preparation;
  }
  actor.actor.nextActAt = nextActAt;
  destination.entities[actor.id] = actor;
  spatial.add(actor.id, arrival);
  core.activeLocationId = id;
  state.location = destination;
  locations.markDirty(id);

  const event = { type: "locationEntered", location: id, actor: actor.id, at: core.time } as const;
  return { ok: true, events: [regenerate ? { ...event, regenerated: true } : event], spatial };
}
