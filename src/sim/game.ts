import { decide, observeEnemies } from "./ai/decide";
import { combatant } from "./commands/actor-death";
import type { Command, RejectedCommand, TurnCommand } from "./commands/command";
import { isDevCommand } from "./commands/command";
import { executeDev } from "./commands/dev-turn";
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
import { chebyshevDistance, distanceSquared } from "./core/geometry";
import { cellIndex, cellPoint, isInBounds } from "./core/grid";
import type { EntityId } from "./core/ids";
import type { RngState } from "./core/rng";
import { Rng } from "./core/rng";
import { nextActor } from "./core/time";
import type { GameEvent } from "./events/event";
import { runReactors } from "./events/reactors";
import { fieldOfView } from "./rules/field-of-view";
import { lineOfFire } from "./rules/line-of-fire";
import { areHostile } from "./rules/relations";
import { hasLineOfSight, tileAt } from "./rules/terrain";
import type { GameStart } from "./state/create-state";
import { createState } from "./state/create-state";
import type { DeepReadonly } from "./state/readonly";
import { SpatialIndex } from "./state/spatial-index";
import type { Actor, GameView } from "./state/state";
import type { ContentRegistry } from "./templates";
import { creatureTemplate } from "./templates";

export type CommandResult =
  { readonly ok: true; readonly events: readonly GameEvent[] } | RejectedCommand;

type Listener = (events: readonly GameEvent[]) => void;

export interface Game {
  readonly state: DeepReadonly<GameView>;
  actorAt(point: Point): EntityId | undefined;
  isVisible(point: Point): boolean;
  execute(command: Command): CommandResult;
  subscribe(listener: Listener): () => void;
}

export interface CreateGameOptions {
  readonly content: ContentRegistry;
  readonly seed: string;
  readonly start: GameStart;
  readonly profiler?: Profiler;
  readonly debug?: DebugSink;
  readonly allowDevCommands?: boolean;
}

export function createGame({
  content,
  seed,
  start,
  profiler = noopProfiler,
  debug = noopDebugSink,
  allowDevCommands = false,
}: CreateGameOptions): Game {
  const state = createState(content, seed, start);
  const spatial = new SpatialIndex(state.location);
  const listeners = new Set<Listener>();
  let executing = false;
  let visible: Uint8Array = new Uint8Array(state.location.tiles.length);
  let visionOrigin: Point | undefined;
  let visionRadiusSquared = 0;
  const eventContext = { content, isVisible };

  function sharesPlayerLineOfSight(point: Point): boolean {
    return (
      isInBounds(state.location, point) && visible[cellIndex(point, state.location.width)] === 1
    );
  }

  function isVisible(point: Point): boolean {
    return (
      visionOrigin !== undefined &&
      distanceSquared(visionOrigin, point) <= visionRadiusSquared &&
      sharesPlayerLineOfSight(point)
    );
  }

  function refreshVision(): void {
    const { location, core } = state;
    const player = location.entities[core.playerId];
    const origin = player?.position;
    visionOrigin = origin;
    if (!origin) {
      visible.fill(0);
      return;
    }
    const radius = creatureTemplate(content, player.templateId)?.sightRadius ?? 0;
    visionRadiusSquared = radius * radius;
    visible = profile("game.fieldOfView", () =>
      fieldOfView(location, origin, radius, (index) => {
        const tile = location.tiles[index];
        return tile === undefined || content.tiles[tile]?.transparent !== true;
      }),
    );
    for (let i = 0; i < visible.length; i += 1) {
      if (
        visible[i] === 1 &&
        distanceSquared(origin, cellPoint(i, location.width)) <= visionRadiusSquared
      ) {
        location.explored[i] = 1;
      }
    }
  }

  function react(events: readonly GameEvent[]): void {
    for (const event of events) {
      if (event.type === "actorMoved" && event.actor === state.core.playerId) {
        refreshVision();
      }
      runReactors(state, event, eventContext);
    }
  }

  function performTurn(actor: Actor, command: TurnCommand, plan?: NpcTurnPlan) {
    const result = executeTurn(state, content, spatial, actor, command, plan, trace);
    if (result.ok) {
      react(result.events);
    }
    return result;
  }

  function planNpc(actor: Actor): { command: TurnCommand; plan: NpcTurnPlan } {
    const { location, core } = state;
    const from = actor.position;
    const radius = creatureTemplate(content, actor.templateId)?.sightRadius ?? 0;
    const observation = observeEnemies(content, state, actor, (target) => {
      if (!from || chebyshevDistance(from, target.position) > radius) {
        return false;
      }
      return target.id === core.playerId
        ? sharesPlayerLineOfSight(from)
        : hasLineOfSight(
            from,
            target.position,
            (point) => !tileAt(content, location, point)?.transparent,
          );
    });
    const rng: RngState = [...core.rng];
    const command = decide({
      grid: location,
      content,
      actor,
      observation,
      rng: new Rng(rng),
      trace,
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
          tileAt(content, location, point)?.passable === true &&
          (occupant === undefined || occupant === actor.id)
        );
      },
    });
    return { command, plan: { rng, memory: observation.memory } };
  }

  function nextTurn() {
    const actor = nextActor(state.location.entities);
    if (!actor) {
      throw new Error("Expected an actor in the turn queue.");
    }
    state.core.time = actor.actor.nextActAt;
    return actor;
  }

  function advanceToPlayer(events?: GameEvent[]): void {
    let actor = nextTurn();
    while (actor.id !== state.core.playerId) {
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
      if (!state.location.entities[state.core.playerId]) {
        return;
      }
      actor = nextTurn();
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
    if (!state.location.entities[state.core.playerId]) {
      return { ok: false, reason: "command.playerDead" };
    }
    const actor = nextActor(state.location.entities);
    if (!actor || actor.id !== command.actor) {
      return { ok: false, reason: "command.notYourTurn" };
    }
    if (isDevCommand(command)) {
      const result = executeDev(state, content, spatial, actor, command);
      if (result.ok) {
        react(result.events);
        if (command.type === "dev.advanceTime") {
          advanceToPlayer(result.events);
        }
      }
      return result;
    }
    const seen = new Set(visibleActors().map(({ id }) => id));
    const first = performTurn(actor, command);
    if (!first.ok) {
      return first;
    }

    const events = first.events;
    advanceToPlayer(events);
    if (state.location.entities[state.core.playerId]) {
      for (const entity of visibleActors()) {
        if (!seen.has(entity.id) && entity.position && areHostile(content, actor, entity)) {
          const event: GameEvent = {
            type: "threatSpotted",
            actor: actor.id,
            at: state.core.time,
            threat: combatant(entity, entity.position),
          };
          events.push(event);
          runReactors(state, event, eventContext);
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
  runReactors(
    state,
    {
      type: "locationEntered",
      location: state.location.id,
      actor: state.core.playerId,
      at: state.core.time,
    },
    eventContext,
  );
  advanceToPlayer();

  return {
    state,
    isVisible,
    actorAt: (point) => spatial.actorAt(point),
    execute(command) {
      if (executing) {
        return { ok: false, reason: "command.inProgress" };
      }
      executing = true;
      try {
        const result = profile("game.execute", () => playRound(command));
        if (!result.ok) {
          report({ type: "commandRejected", command, reason: result.reason });
          return result;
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
        executing = false;
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
