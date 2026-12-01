import { validateQuests } from "./quests/validate";
import { executeTrade } from "./commands/trade-turn";
import { validateTrade } from "./trade/validate";
import { executeDialog } from "./commands/dialog-turn";
import { validateDialogs } from "./dialog/validate";
import {
  validateLocationScripts,
  validateMapScripts,
  validateObjectScripts,
} from "./script/validate";
import { decide, observeEnemies } from "./ai/decide";
import { combatant } from "./commands/actor-death";
import type { BlastObserver } from "./commands/blast";
import type {
  Command,
  DevWorldCommand,
  RejectedCommand,
  TravelCommand,
  TurnCommand,
} from "./commands/command";
import { isDevCommand, isDialogCommand } from "./commands/command";
import { executeDev } from "./commands/dev-turn";
import { reactToMorale } from "./commands/morale";
import { advanceTimedEffects } from "./commands/effects";
import { travel } from "./commands/travel";
import type { NpcTurnPlan } from "./commands/turn";
import { executeTurn } from "./commands/turn";
import type {
  DebugEntry,
  DebugMessage,
  DebugSink,
  Profiler,
  TraceChannel,
} from "./core/diagnostics";
import { noopDebugSink, noopProfiler } from "./core/diagnostics";
import type { Point } from "./core/geometry";
import { chebyshevDistance } from "./core/geometry";
import { cellIndex } from "./core/grid";
import type { EntityId } from "./core/ids";
import type { RngState } from "./core/rng";
import { Rng } from "./core/rng";
import { nextActor, TICKS_PER_SECOND } from "./core/time";
import type { GameEvent } from "./events/event";
import { runReactors } from "./events/reactors";
import { lineOfFire } from "./rules/line-of-fire";
import { areHostile } from "./rules/relations";
import { clearExpiredSmoke, SIGHT_UNITS_PER_CELL, smokeSightCost } from "./rules/smoke";
import { doorAt, hasLineOfSight, tileAt } from "./rules/terrain";
import { locationVision, seesCombatTarget } from "./rules/vision";
import { specialArea } from "./rules/special-attack";
import { learnZone, sightRadius, woundPenalties } from "./rules/wounds";
import type { GameStart } from "./state/create-state";
import { createState } from "./state/create-state";
import type { DeepReadonly } from "./state/readonly";
import { SpatialIndex } from "./state/spatial-index";
import type { Actor, GameView } from "./state/state";
import type { ContentRegistry } from "./templates";
import { creatureTemplate } from "./templates";
import { installExits } from "./world/generate-location";
import { createLocationStore } from "./world/location-store";
import type { GameSnapshot } from "./save/types";
import type { LocationReader, LocationStore } from "./world/location-store";
import type { LocationDefinition } from "./world/world";

export type CommandResult =
  { readonly ok: true; readonly events: readonly GameEvent[] } | RejectedCommand;

type Listener = (events: readonly GameEvent[]) => void;

export interface Game {
  readonly state: DeepReadonly<GameView>;
  readonly locations: LocationReader;
  actorAt(point: Point): EntityId | undefined;
  isVisible(point: Point): boolean;
  visionDistance(point: Point): number;
  execute(command: Command, observeBlast?: BlastObserver): CommandResult;
  snapshot(): GameSnapshot;
  markSaved(versions: Readonly<Record<string, number>>): void;
  subscribe(listener: Listener): () => void;
}

interface RuntimeOptions {
  readonly profiler?: Profiler;
  readonly debug?: DebugSink;
  readonly allowDevCommands?: boolean;
}

export interface CreateGameOptions extends RuntimeOptions {
  readonly content: ContentRegistry;
  readonly seed: string;
  readonly start: GameStart;
  readonly world?: readonly LocationDefinition[];
}

export function createGame({ content, seed, start, world, ...options }: CreateGameOptions): Game {
  validateObjectScripts(content);
  validateDialogs(content);
  validateQuests(content, world);
  validateTrade(content);
  validateLocationScripts(content, start.location);
  const state = createState(content, seed, start);
  const locations = createLocationStore();
  locations.put(state.location);
  if (world) {
    const index = Object.fromEntries(
      world.map((definition) => [
        definition.id,
        {
          ...structuredClone(definition),
          generated: definition.id === state.location.id,
          revision: 0,
        },
      ]),
    );
    if (Object.keys(index).length !== world.length || !Object.hasOwn(index, state.location.id)) {
      throw new Error("Invalid world location index.");
    }
    for (const definition of world) {
      if (definition.source.kind === "map") {
        validateMapScripts(content, definition.source.map);
      }
      if (definition.exits.some((exit) => !Object.hasOwn(index, exit.destination))) {
        throw new Error(`Unknown linked location in ${definition.id}.`);
      }
    }
    state.core.world = { locations: index };
    installExits(state.location, index[state.location.id]!, content);
    state.location.lastSimulatedAt = state.core.time;
  }
  return bindGame(state, locations, content, options, true);
}

export function loadGame(
  snapshot: GameSnapshot,
  content: ContentRegistry,
  options: RuntimeOptions = {},
): Game {
  const { core, locations: maps } = structuredClone(snapshot);
  const locations = createLocationStore();
  for (const map of maps) {
    locations.put(map);
    locations.clearDirty(map.id);
  }
  const location = locations.get(core.activeLocationId);
  if (!location) {
    throw new Error("The active saved location is missing.");
  }
  return bindGame({ core, location }, locations, content, options, false);
}

function bindGame(
  state: GameView,
  locations: LocationStore,
  content: ContentRegistry,
  { profiler = noopProfiler, debug = noopDebugSink, allowDevCommands = false }: RuntimeOptions,
  fresh: boolean,
): Game {
  let spatial = new SpatialIndex(state.location);
  const listeners = new Set<Listener>();
  let executing = false;
  let present: BlastObserver | undefined;
  let vision: ReturnType<typeof locationVision> | undefined;
  let visionRadius = 0;
  let visionAt = state.core.time;
  const eventContext = {
    content,
    isVisible,
    script: {
      spatial: () => spatial,
      trace,
      beforeDerived(event: GameEvent) {
        const hero = state.location.entities[state.core.playerId];
        if (
          event.type === "doorOpened" ||
          event.type === "doorClosed" ||
          (hero && sightRadius(content, hero) !== visionRadius)
        ) {
          refreshVision();
        }
      },
    },
  };

  function isVisible(point: Point): boolean {
    return vision?.canSee(point) ?? false;
  }

  function refreshVision(): void {
    const { location, core } = state;
    const player = location.entities[core.playerId];
    const origin = player?.position;
    visionAt = core.time;
    if (!origin) {
      vision = undefined;
      return;
    }
    visionRadius = sightRadius(content, player);
    vision = profile("game.fieldOfView", () =>
      locationVision(content, location, origin, visionRadius, core.time),
    );
    const { visible } = vision;
    for (let i = 0; i < visible.length; i += 1) {
      if (visible[i] === 1) {
        location.explored[i] = 1;
      }
    }
  }

  function refreshChangingSmoke(): void {
    const { location, core } = state;
    if (!location.smoke || visionAt === core.time) {
      return;
    }
    const expired = clearExpiredSmoke(location, core.time);
    if (
      expired ||
      Math.floor(visionAt / TICKS_PER_SECOND) !== Math.floor(core.time / TICKS_PER_SECOND)
    ) {
      refreshVision();
    }
  }

  function react(events: readonly GameEvent[]): GameEvent[] {
    const resolved: GameEvent[] = [];
    const terrainChanged = events.some(
      ({ type }) =>
        type === "terrainDestroyed" ||
        type === "doorOpened" ||
        type === "doorClosed" ||
        type === "doorForced" ||
        type === "explosion",
    );
    const hero = state.location.entities[state.core.playerId];
    const heroMoved = events.some(
      ({ type, actor }) => type === "actorMoved" && actor === state.core.playerId,
    );
    if (terrainChanged || heroMoved || (hero && sightRadius(content, hero) !== visionRadius)) {
      refreshVision();
    }
    for (const event of events) {
      if (
        event.type === "damageTaken" &&
        event.zone &&
        event.target.templateId &&
        isVisible(event.target.position)
      ) {
        learnZone(state.core, event.target.templateId, event.zone.id);
      }
      resolved.push(event, ...runReactors(state, event, eventContext));
      for (const morale of reactToMorale(state, content, event)) {
        resolved.push(morale, ...runReactors(state, morale, eventContext));
      }
    }
    refreshCombat();
    return resolved;
  }

  function refreshCombat(): void {
    const { core, location } = state;
    for (const actor of Object.values(location.entities)) {
      const combat = actor.combat;
      if (!combat) {
        continue;
      }
      if (combat.fleeUntil !== undefined && combat.fleeUntil <= core.time) {
        delete combat.morale;
        delete combat.fleeUntil;
      }
      if (combat.aim) {
        const target = location.entities[combat.aim.target]?.position;
        if (
          !target ||
          !(actor.id === core.playerId
            ? isVisible(target)
            : seesCombatTarget(content, location, actor, target, core.time))
        ) {
          delete combat.aim;
        }
      }
      if (
        combat.preparation &&
        creatureTemplate(content, actor.templateId)?.specialAttack?.shape === "leap" &&
        woundPenalties(content, actor).some(({ blockedLeap }) => blockedLeap)
      ) {
        delete combat.preparation;
      }
    }
  }

  function performTurn(actor: Actor, command: TurnCommand, plan?: NpcTurnPlan) {
    const result = executeTurn(state, content, spatial, actor, command, plan, trace, present);
    return result.ok ? { ok: true as const, events: react(result.events) } : result;
  }

  function changeLocation(actor: Actor, command: TravelCommand | DevWorldCommand) {
    const result = travel(state, content, locations, actor, command, (generate) =>
      profile("game.generateLocation", generate),
    );
    if (!result.ok) {
      return result;
    }
    spatial = result.spatial;
    refreshVision();
    return { ok: true as const, events: react(result.events) };
  }

  function planNpc(actor: Actor): { command: TurnCommand; plan: NpcTurnPlan } {
    const { location, core } = state;
    const from = actor.position;
    const template = creatureTemplate(content, actor.templateId);
    const radius = sightRadius(content, actor);
    const special = template?.specialAttack;
    const hero = location.entities[core.playerId];
    const heroSharesVision =
      hero &&
      sightRadius(content, hero) === (creatureTemplate(content, hero.templateId)?.sightRadius ?? 0);
    const observation = observeEnemies(content, state, actor, (target) => {
      if (!from) {
        return false;
      }
      const distance = chebyshevDistance(from, target.position);
      if (
        distance > radius ||
        smokeSightCost(location, from, target.position, core.time) >
          (radius - distance) * SIGHT_UNITS_PER_CELL
      ) {
        return false;
      }
      return target.id === core.playerId &&
        heroSharesVision &&
        distance <= sightRadius(content, hero)
        ? (vision?.hasLineOfSight(from) ?? false)
        : hasLineOfSight(
            from,
            target.position,
            (point) => !tileAt(content, location, point)?.transparent,
          );
    });
    const rng: RngState = [...core.rng];
    const opensDoors =
      actor.brain !== undefined && content.brains?.[actor.brain.profileId]?.opensDoors === true;
    const danger = new Set(
      Object.values(location.entities).flatMap((other) =>
        other.id === actor.id
          ? []
          : (other.combat?.preparation?.cells ?? []).map((cell) => cellIndex(cell, location.width)),
      ),
    );
    const command = decide({
      grid: location,
      content,
      actor,
      observation,
      rng: new Rng(rng),
      trace,
      closedDoor: (point) => doorAt(location, point)?.open === false,
      playerPosition: location.entities[core.playerId]?.position,
      danger: danger.size > 0 ? (point) => danger.has(cellIndex(point, location.width)) : undefined,
      canPrepare:
        from &&
        special &&
        (special.shape !== "leap" ||
          !woundPenalties(content, actor).some(({ blockedLeap }) => blockedLeap))
          ? (point) =>
              specialArea(content, location, from, point, special).some(
                (cell) => cell.x === point.x && cell.y === point.y,
              )
          : undefined,
      shotFrom(from, to) {
        return lineOfFire(
          content,
          location,
          (point) => {
            const id = spatial.actorAt(point);
            return id === actor.id ? undefined : id;
          },
          from,
          to,
        );
      },
      canEnter(point) {
        const occupant = spatial.actorAt(point);
        return (
          (tileAt(content, location, point)?.passable === true ||
            (opensDoors &&
              doorAt(location, point)?.open === false &&
              !doorAt(location, point)?.locked)) &&
          (occupant === undefined || occupant === actor.id)
        );
      },
    });
    return { command, plan: { rng, memory: observation.memory } };
  }

  function advanceToPlayer(events?: GameEvent[], resting = false): void {
    while (state.location.entities[state.core.playerId]) {
      const hero = state.location.entities[state.core.playerId]!;
      if (
        resting &&
        hero.actor &&
        visibleActors().some((actor) => areHostile(content, hero, actor, state.core))
      ) {
        hero.actor.nextActAt = state.core.time;
        resting = false;
      }
      const next = nextActor(state.location.entities);
      if (!next) {
        throw new Error("Expected an actor in the turn queue.");
      }
      advanceTimedEffects(
        state,
        content,
        spatial,
        next.actor.nextActAt,
        (timed) => {
          refreshChangingSmoke();
          const resolved = react(timed);
          events?.push(...resolved);
        },
        resting ? hero.id : undefined,
      );
      refreshChangingSmoke();
      refreshCombat();
      if (!state.location.entities[state.core.playerId]) {
        return;
      }
      const actor = nextActor(state.location.entities)!;
      if (actor.actor.nextActAt > state.core.time) {
        continue;
      }
      if (actor.id === state.core.playerId) {
        return;
      }
      const wait: TurnCommand = { type: "wait", actor: actor.id };
      const decision = actor.brain ? profile("game.ai", () => planNpc(actor)) : undefined;
      let result = performTurn(actor, decision?.command ?? wait, decision?.plan);
      if (!result.ok && decision) {
        result = performTurn(actor, wait, decision.plan);
      }
      if (!result.ok) {
        throw new Error(`Scheduled wait was rejected: ${result.reason}.`);
      }
      events?.push(...result.events);
      if (
        resting &&
        hero.actor &&
        result.events.some(
          (event) =>
            (event.type === "damageTaken" && event.target.id === hero.id) ||
            ((event.type === "blastDamage" || event.type === "effectDamage") &&
              event.subject.id === hero.id),
        )
      ) {
        hero.actor.nextActAt = state.core.time;
        resting = false;
      }
    }
  }

  function visibleActors() {
    return Object.values(state.location.entities).filter(
      (entity) =>
        entity.actor &&
        entity.id !== state.core.playerId &&
        entity.position &&
        isVisible(entity.position),
    );
  }

  function playRound(command: Command): CommandResult {
    if (isDevCommand(command) && !allowDevCommands) {
      return { ok: false, reason: "command.devDisabled" };
    }
    if (command.actor !== state.core.playerId) {
      return { ok: false, reason: "command.notPlayer" };
    }
    const { core, location } = state;
    const player = location.entities[core.playerId];
    if (!player?.actor) {
      return { ok: false, reason: "command.playerDead" };
    }
    const actor = core.interaction ? (player as Actor) : nextActor(location.entities);
    if (!actor || actor.id !== command.actor) {
      return { ok: false, reason: "command.notYourTurn" };
    }
    if (
      isDialogCommand(command) ||
      command.type === "dev.dialog" ||
      command.type === "tradeCommit"
    ) {
      const result =
        command.type === "tradeCommit" ||
        (command.type === "endInteraction" && core.interaction?.kind === "trade")
          ? executeTrade(actor, command, state, content)
          : executeDialog(actor, command, { state, content, spatial, trace });
      if (!result.ok) {
        return result;
      }
      const events = react(result.events);
      if (!core.interaction) {
        advanceToPlayer(events);
      }
      return { ok: true, events };
    }
    if (core.interaction) {
      return { ok: false, reason: "command.interactionActive" };
    }
    if (command.type === "readQuest") {
      const quest = Object.hasOwn(core.quests ?? {}, command.quest) && core.quests?.[command.quest];
      if (!quest) {
        return { ok: false, reason: "command.noQuest" };
      }
      quest.read = quest.entries.length;
      return { ok: true, events: [] };
    }
    if (command.type === "dev.goto" || command.type === "dev.regen") {
      const result = changeLocation(actor, command);
      if (result.ok) {
        advanceToPlayer(result.events);
      }
      return result;
    }
    if (isDevCommand(command)) {
      const result = executeDev(state, content, spatial, actor, command, trace);
      if (result.ok) {
        const events = react(result.events);
        if (command.type === "dev.advanceTime") {
          advanceToPlayer(events);
        }
        return { ok: true, events };
      }
      return result;
    }
    const seenActors = visibleActors();
    if (
      command.type === "rest" &&
      seenActors.some((other) => areHostile(content, actor, other, state.core))
    ) {
      return { ok: false, reason: "command.restThreat" };
    }
    const seen = new Set(seenActors.map(({ id }) => id));
    const first =
      command.type === "travel" ? changeLocation(actor, command) : performTurn(actor, command);
    if (!first.ok) {
      return first;
    }

    const events = first.events;
    advanceToPlayer(
      events,
      events.some(({ type }) => type === "actorRested"),
    );
    if (state.location.entities[state.core.playerId]) {
      for (const entity of visibleActors()) {
        if (
          !seen.has(entity.id) &&
          entity.position &&
          areHostile(content, actor, entity, state.core)
        ) {
          const event: GameEvent = {
            type: "threatSpotted",
            actor: actor.id,
            at: state.core.time,
            threat: combatant(entity, entity.position),
          };
          events.push(...react([event]));
        }
      }
    }
    return { ok: true, events };
  }

  function report(entry: DebugEntry): void {
    try {
      debug.report(entry);
    } catch {
      // Diagnostics must not turn a completed action into a failed call.
    }
  }

  function trace(channel: TraceChannel, build: () => DebugMessage): void {
    try {
      debug.trace?.(channel, build);
    } catch {
      // Diagnostics do not participate in the command outcome.
    }
  }

  function profile<T>(label: string, work: () => T): T {
    let finish: (() => void) | undefined;
    try {
      finish = profiler.start(label);
    } catch (error) {
      report({ type: "profilerFailed", error });
    }

    try {
      return work();
    } finally {
      try {
        finish?.();
      } catch (error) {
        report({ type: "profilerFailed", error });
      }
    }
  }

  refreshVision();
  if (fresh) {
    react([
      {
        type: "locationEntered",
        location: state.location.id,
        actor: state.core.playerId,
        at: state.core.time,
      },
    ]);
    advanceToPlayer();
  }

  return {
    state,
    locations: {
      get: locations.get,
      has: locations.has,
      isDirty: locations.isDirty,
      version: locations.version,
      ids: locations.ids,
    },
    snapshot() {
      return structuredClone({
        core: state.core,
        locations: locations.ids().map((id) => locations.get(id)!),
      });
    },
    markSaved(versions) {
      for (const [id, version] of Object.entries(versions)) {
        if (locations.version(id) === version) {
          locations.clearDirty(id);
        }
      }
    },
    isVisible,
    visionDistance: (point) => vision?.distanceAt(point) ?? 0,
    actorAt: (point) => spatial.actorAt(point),
    execute(command, observeBlast) {
      if (executing) {
        return { ok: false, reason: "command.inProgress" };
      }
      executing = true;
      present =
        observeBlast &&
        ((location, ring) => {
          try {
            observeBlast(structuredClone(location), ring && structuredClone(ring));
          } catch (error) {
            report({ type: "listenerFailed", error });
          }
        });
      try {
        const result = profile("game.execute", () => playRound(command));
        if (!result.ok) {
          report({ type: "commandRejected", command, reason: result.reason });
          return result;
        }
        if (isDevCommand(command)) {
          state.core.meta.cheats = true;
        }
        locations.markDirty(state.location.id);
        if (state.core.world) {
          state.location.lastSimulatedAt = state.core.time;
        }

        for (const listener of [...listeners]) {
          try {
            listener(result.events);
          } catch (error) {
            report({ type: "listenerFailed", error });
          }
        }
        return result;
      } finally {
        present = undefined;
        executing = false;
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
