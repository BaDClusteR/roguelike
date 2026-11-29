import type { GameView } from "../state/state";
import type { GameEvent } from "./event";
import type { EventContext } from "./log";
import { logEvent } from "./log";

type Reactor = (state: GameView, event: GameEvent, context: EventContext) => void;

const reactors: readonly Reactor[] = [logEvent];

export function runReactors(state: GameView, event: GameEvent, context: EventContext): void {
  for (const react of reactors) {
    react(state, event, context);
  }
}
