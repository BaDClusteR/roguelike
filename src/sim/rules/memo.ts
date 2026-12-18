import type { Point } from "../core/geometry";
import type { EntityId } from "../core/ids";
import type { GameEvent } from "../events/event";
import type { DeepReadonly } from "../state/readonly";
import type { GameView } from "../state/state";
import type { ContentRegistry } from "../templates";

type PlainFields<Event> = {
  readonly [
    Name in keyof Event as Name extends "type" | "actor" | "at"
      ? never
      : Event[Name] extends string | number | boolean | undefined
        ? Name
        : never
  ]?: Event[Name];
};

/** What has to happen in the game for a topic to open. Any of the listed openings is enough. */
export type MemoOpening = GameEvent extends infer Event
  ? Event extends GameEvent
    ? {
        readonly on: Event["type"];
        /** Only when the Courier is the one it happens to. */
        readonly hero?: true;
        /** The event must have exactly these values. */
        readonly where?: PlainFields<Event>;
        /** The kind of the item in the event. */
        readonly itemKind?: "melee" | "ranged" | "armor" | "misc";
        /** Only while the Courier is in a place without daylight. */
        readonly inTheDark?: true;
      }
    : never
  : never;

/** A topic of the help. The words and pictures are the business of the interface. */
export interface MemoRule {
  readonly id: string;
  /** Topics without openings are there from the beginning. */
  readonly opens?: readonly MemoOpening[];
}

/** The topics that are no longer closed or new. Those open from the start appear once read. */
export type MemoRecord = Record<string, "opened" | "read">;

function isPoint(value: unknown): value is Point {
  return typeof value === "object" && value !== null && "x" in value && "y" in value;
}

/** A fight behind a wall teaches nothing: the Courier has to take part in it or to see it. */
function isWitnessed(event: GameEvent, hero: EntityId, sees: (point: Point) => boolean): boolean {
  if (event.actor === hero) {
    return true;
  }
  const places = Object.values({ ...event }).flatMap((value: unknown) => {
    const place =
      typeof value === "object" && value !== null && "position" in value ? value.position : value;
    return isPoint(place) ? [place] : [];
  });
  return places.length === 0 || places.some(sees);
}

function fits(
  rule: MemoOpening,
  event: GameEvent,
  { core, location }: DeepReadonly<GameView>,
  content: ContentRegistry,
): boolean {
  if (rule.on !== event.type || (rule.hero && event.actor !== core.playerId)) {
    return false;
  }
  if (rule.inTheDark && location.lighting !== "dark") {
    return false;
  }
  const fields: Readonly<Record<string, unknown>> = { ...event };
  if (Object.entries(rule.where ?? {}).some(([name, value]) => fields[name] !== value)) {
    return false;
  }
  return (
    !rule.itemKind ||
    (typeof fields["item"] === "string" &&
      Object.entries(content.items ?? {}).some(
        ([id, template]) => id === fields["item"] && template?.kind === rule.itemKind,
      ))
  );
}

/** Opens the topics that the event is about. */
export function openMemoTopics(
  state: GameView,
  event: GameEvent,
  content: ContentRegistry,
  sees: (point: Point) => boolean,
): GameEvent[] {
  const { core } = state;
  const fresh = (content.memo ?? []).filter(
    ({ id, opens }) => !core.memo?.[id] && opens?.some((rule) => fits(rule, event, state, content)),
  );
  if (!fresh.length || !isWitnessed(event, core.playerId, sees)) {
    return [];
  }
  return fresh.map(({ id }) => {
    (core.memo ??= {})[id] = "opened";
    return { type: "memoOpened", actor: core.playerId, at: event.at, topic: id };
  });
}

export function markMemoRead({ core }: GameView, content: ContentRegistry, topic: string): void {
  const rule = content.memo?.find(({ id }) => id === topic);
  if (rule && (!rule.opens || core.memo?.[topic])) {
    (core.memo ??= {})[topic] = "read";
  }
}
