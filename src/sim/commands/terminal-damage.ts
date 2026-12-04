import type { GameEvent } from "../events/event";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { terminalAt } from "../terminal/terminal";

export function damageTerminal(
  { core, location }: GameView,
  content: ContentRegistry,
  source: number,
  target: Entity,
  amount: number,
): GameEvent | undefined {
  const terminal = terminalAt(content, target);
  if (!terminal?.durability || !target.position || amount <= 0) {
    return;
  }
  const remaining = (target.health?.hp ?? terminal.durability) - amount;
  if (remaining > 0) {
    target.health = { hp: remaining };
    return;
  }
  delete location.entities[target.id];
  const interaction = core.interaction;
  if (
    (interaction?.kind === "terminal" || interaction?.kind === "hack") &&
    interaction.entityId === target.id
  ) {
    delete core.interaction;
  }
  return {
    type: "terminalDestroyed",
    actor: source,
    at: core.time,
    position: target.position,
    nameKey: terminal.nameKey,
  };
}
