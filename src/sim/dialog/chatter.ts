import { chebyshevDistance } from "../core/geometry";
import type { Rng } from "../core/rng";
import { activityOf } from "../rules/activity";
import { evaluateCondition } from "../script/conditions";
import type { ConditionContext } from "../script/conditions";
import type { Condition } from "../script/types";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import type { DialogId, DialogSpeech, DialogStep } from "./types";

/** A talk between people that goes on by itself; the hero only overhears it. */
export interface ChatTemplate {
  readonly dialog: DialogId;
  /** The names in the text and the tags of the people behind them. */
  readonly cast: Readonly<Record<string, string>>;
  /** The tag of the speaker by the message key of the line. */
  readonly speakers: Readonly<Record<string, string>>;
  /** How likely it is to start on a turn, in percent. */
  readonly chance: number;
  /** Once it has been heard to the end, it never comes back. */
  readonly once?: true;
  /** Only for a hero who sits by the fire with them. */
  readonly seated?: true;
  readonly if?: Condition;
}

/** People farther apart than this do not talk. */
const EARSHOT = 4;

/** The tag that stands for the Courier in a talk: the hero answers when asked. */
export const HERO_IN_CHAT = "hero";

/** The one behind a tag of a talk: a person of the place, or the Courier. */
export function chatMember(
  state: DeepReadonly<GameView>,
  tag: string,
): DeepReadonly<Entity> | undefined {
  const { core, location } = state;
  return tag === HERO_IN_CHAT
    ? location.entities[core.playerId]
    : Object.values(location.entities).find((entity) => entity.tag === tag);
}

export const chatFlag = (id: string): string => `chat.${id}`;

/** Everything that could be said now: the lines whose conditions hold. */
export function linesNow(
  content: ContentRegistry,
  dialog: DialogId,
  context: Omit<ConditionContext, "content">,
): DialogSpeech[] {
  const template = content.dialogs?.[dialog];
  const full = { ...context, content };
  const read = (steps: readonly DialogStep[]): DialogSpeech[] =>
    steps.flatMap((step) => {
      switch (step.type) {
        case "line":
          return [step];
        case "if":
          return read((evaluateCondition(step.if, full) ? step.then : step.else) ?? []);
        case "random":
          return read(step.of);
        case "choice":
        case "do":
        case "goto":
        case "wait":
          return [];
      }
    });
  return template ? read(template.nodes[template.start] ?? []) : [];
}

export function barksOf(
  content: ContentRegistry,
  npc: DeepReadonly<Entity> | undefined,
): DialogId | undefined {
  return npc && creatureTemplate(content, npc.templateId)?.barks;
}

/** One line of a group, not the one that was said the last time. */
export function pickBark(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  npc: DeepReadonly<Entity>,
  subject: DeepReadonly<Entity>,
  rng: Rng,
): DialogSpeech | undefined {
  const group = barksOf(content, npc);
  const lines = group ? linesNow(content, group, { state, subject, speaker: npc }) : [];
  const fresh = lines.filter(({ id }) => id !== npc.lastBark);
  const choice = fresh.length ? fresh : lines;
  return choice.length ? rng.pick(choice) : undefined;
}

/** Nothing keeps the person from talking. */
export function atEase(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  npc: DeepReadonly<Entity>,
): boolean {
  const memory = npc.brain?.memory;
  return (
    !!npc.position &&
    !!npc.actor &&
    (npc.health?.hp ?? 0) > 0 &&
    memory?.targetId === undefined &&
    !memory?.lastSeenAt &&
    !memory?.noise &&
    !memory?.attackedBy &&
    !npc.combat?.morale &&
    (npc.combat?.fleeUntil ?? 0) <= state.core.time &&
    activityOf(content, npc, state.core.time, state.location) !== "sleep"
  );
}

/** The people of a talk by their tags, if all of them are here, close to each other and calm. */
export function chatCast(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  chat: ChatTemplate,
): ReadonlyMap<string, DeepReadonly<Entity>> | undefined {
  const people = new Map<string, DeepReadonly<Entity>>();
  for (const tag of Object.values(chat.cast)) {
    const person = chatMember(state, tag);
    if (!person || !atEase(content, state, person)) {
      return;
    }
    people.set(tag, person);
  }
  const places = [...people.values()].map(({ position }) => position!);
  return places.every((a) => places.every((b) => chebyshevDistance(a, b) <= EARSHOT))
    ? people
    : undefined;
}

/** Whether a talk could start now, apart from luck. */
export function chatReady(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  id: string,
  seated: boolean,
): boolean {
  const chat = content.chats?.[id];
  const { core, location } = state;
  return (
    !!chat &&
    (!chat.seated || seated) &&
    !(chat.once && core.flags?.[chatFlag(id)]) &&
    !!chatCast(content, state, chat) &&
    (!chat.if ||
      evaluateCondition(chat.if, {
        content,
        state,
        subject: location.entities[core.playerId],
      }))
  );
}
