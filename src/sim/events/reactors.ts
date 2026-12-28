import type { Trace } from "../core/diagnostics";
import { scriptEvents } from "../script/triggers";
import type { SpatialIndex } from "../state/spatial-index";
import type { GameView } from "../state/state";
import type { GameEvent } from "./event";
import type { EventContext } from "./log";
import { logEvent } from "./log";
import { openMemoTopics } from "../rules/memo";
import { merchantEvents } from "../trade/stock";
import { meetGroups, reputationEvents } from "./reputation";
import { progressionEvents } from "./progression";
import { recordStatistics } from "./statistics";

interface ReactorContext extends EventContext {
  readonly reputationHandled?: (event: GameEvent) => boolean;
  readonly script?: {
    spatial: () => SpatialIndex;
    trace?: Trace;
    beforeDerived?: (event: GameEvent) => void;
  };
}

type Reactor = (
  state: GameView,
  event: GameEvent,
  context: ReactorContext,
  permit: () => boolean,
) => GameEvent[] | void;

const reactors: readonly Reactor[] = [
  ({ core }, event) => recordStatistics(core, event),
  logEvent,
  progressionEvents,
  (state, event, context) => meetGroups(state, event, context),
  (state, event, context) =>
    !context.reputationHandled?.(event) ? reputationEvents(state, event, context) : [],
  merchantEvents,
  (state, event, { content, isVisible, quiet }) =>
    quiet ? [] : openMemoTopics(state, event, content, isVisible),
  (state, event, { content, script }, permit) => {
    if (script) {
      return scriptEvents(
        state,
        event,
        { content, spatial: script.spatial(), trace: script.trace },
        permit,
      );
    }
  },
];

const MAX_REACTION_DEPTH = 16;
const MAX_TRIGGER_ACTIVATIONS = 64;

export function runReactors(
  state: GameView,
  event: GameEvent,
  context: ReactorContext,
): GameEvent[] {
  const events: GameEvent[] = [];
  let remaining = MAX_TRIGGER_ACTIVATIONS;
  let limited = false;

  function visit(source: GameEvent, depth: number): void {
    const permit = () => {
      if (limited) {
        return false;
      }
      if (depth < MAX_REACTION_DEPTH && remaining > 0) {
        remaining -= 1;
        return true;
      }
      limited = true;
      const error = {
        type: "scriptError",
        actor: source.actor,
        at: source.at,
        reason: "limit",
        detail: source.type,
      } as const;
      events.push(error);
      logEvent(state, error, context);
      return false;
    };
    for (const react of reactors) {
      for (const derived of react(state, source, context, permit) ?? []) {
        events.push(derived);
        context.script?.beforeDerived?.(derived);
        visit(derived, depth + 1);
      }
    }
  }

  visit(event, 0);
  return events;
}
