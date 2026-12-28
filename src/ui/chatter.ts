import type { Translator } from "../i18n";
import { hashString } from "../sim/core/hash";
import type { EntityId } from "../sim/core/ids";
import type { GameEvent } from "../sim/events/event";
import type { Game } from "../sim/game";
import {
  HERO_IN_CHAT,
  atEase,
  chatCast,
  chatMember,
  chatReady,
  linesNow,
} from "../sim/dialog/chatter";
import type { DialogLine, DialogSpeech } from "../sim/dialog/types";
import { walkieCall } from "../sim/rules/walkie";
import type { ContentRegistry } from "../sim/templates";
import { speechParts } from "./screens/dialog-lines";
import { scriptText } from "./script-text";
import type { ColorId, Terminal } from "./terminal";
import { contains } from "./widgets/box";
import type { Rect } from "./widgets/box";
import type { ColoredPart } from "./widgets/text";
import { wrapTextParts } from "./widgets/text";

/** Enough to read a line twice without hurry. */
export const readingTime = (line: string): number => Math.max(2_200, 1_300 + [...line].length * 75);

const PAUSE_MS = 450;
/** The same endless talk does not start again right after it is over. */
const REST_MS = 60_000;
/** From one call of a walkie-talkie to the next one. */
const CALL_MS = 9_000;
/**
 * Quiet before the first talk by the fire and after each one. Luck is tried every turn after it,
 * that is every second for a hero who sits. After a few talks in one sitting the quiet grows
 * twice with each next one: an hour by the fire must not tell every story there is.
 */
const QUIET_MS = { least: 5_000, most: 7_000, talks: 3, longest: 120_000 } as const;
/** Away from the fire turns go by the hero's steps: after bad luck people wait a little. */
const IDLE_MS = { least: 5_000, most: 10_000 } as const;
/** The quiet is counted in such steps, so that it can stop and go on. */
const QUIET_STEP_MS = 250;

export interface Said {
  readonly speaker: EntityId;
  readonly words: string;
}

export interface Chatter {
  /** What hangs over somebody's head now. */
  readonly said: Said | undefined;
  readonly chat: string | undefined;
  /** A turn has passed: a talk may start or be broken off. */
  turn(events: readonly GameEvent[], seated: boolean): void;
  /** While another screen is open, nobody speaks: the line starts again after it is closed. */
  hold(held: boolean): void;
  /** A quiet moment of the hero: a talk goes on to its end, but no new one starts meanwhile. */
  hush(hushed: boolean): void;
  /** The hero has left the fire: a talk they had a part in breaks off, other people go on. */
  rise(): void;
  stop(): void;
}

interface ChatterOptions {
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
  /** Without it the words stay until the next turn, and the talks do not start. */
  readonly schedule?: ((ms: number, run: () => void) => () => void) | undefined;
}

export function createChatter({ game, content, text, schedule }: ChatterOptions): Chatter {
  let said: Said | undefined;
  let chat:
    { readonly id: string; readonly lines: readonly DialogSpeech[]; at: number } | undefined;
  let location = game.state.location.id;
  let cancel: (() => void) | undefined;
  let next: (() => void) | undefined;
  let wait = 0;
  let held = false;
  let called: string | undefined;
  let quiet: (() => void) | undefined;
  /** Running while people keep quiet after a talk or after luck said no. */
  let breather: { left: number; cancel?: (() => void) | undefined } | undefined;
  let hushed = false;
  const tired = new Map<string, () => void>();

  /** Whether the hero sits now, and how many talks this sitting has heard. */
  let sitting: { talks: number } | undefined;

  /** A few seconds of quiet; the dice belong to the screen, as everything overheard. */
  function breathe(range: { readonly least: number; readonly most: number } = QUIET_MS): void {
    breather?.cancel?.();
    const { core } = game.state;
    const spread = range.most - range.least + 1;
    const over = sitting ? Math.max(0, sitting.talks - QUIET_MS.talks) : 0;
    const ms = Math.min(
      QUIET_MS.longest,
      (range.least + (hashString(`${core.rng.join(":")}/${core.time}/quiet`) % spread)) * 2 ** over,
    );
    breather = schedule && { left: ms };
    countQuiet();
  }

  function countQuiet(): void {
    const current = breather;
    if (!current || hushed) {
      return;
    }
    const step = Math.min(QUIET_STEP_MS, current.left);
    current.cancel = schedule?.(step, () => {
      current.left -= step;
      if (current.left > 0) {
        countQuiet();
      } else {
        breather = undefined;
      }
    });
  }

  function later(ms: number, run: () => void): void {
    cancel?.();
    wait = ms;
    next = run;
    cancel = held ? undefined : schedule?.(ms, fire);
  }

  function fire(): void {
    const run = next;
    cancel = next = undefined;
    run?.();
  }

  function speak(speaker: EntityId, line: DialogLine, then: () => void): void {
    said = { speaker, words: scriptText(text, content, game.state, line) };
    later(readingTime(said.words), then);
  }

  function silence(): void {
    cancel?.();
    cancel = next = chat = said = undefined;
  }

  /** The people of the talk, unless something has happened to one of them. */
  function cast(id: string) {
    const template = content.chats?.[id];
    if (!template || location !== game.state.location.id) {
      return;
    }
    // Once started, the talk goes on even if they have drifted a little apart.
    const people = new Map(
      Object.values(template.cast).flatMap((tag) => {
        const person = chatMember(game.state, tag);
        return person ? [[tag, person] as const] : [];
      }),
    );
    return Object.values(template.cast).every((tag) => {
      const person = people.get(tag);
      return person && atEase(content, game.state, person);
    })
      ? people
      : undefined;
  }

  function proceed(): void {
    const current = chat;
    const template = current && content.chats?.[current.id];
    const people = current && cast(current.id);
    if (!current || !template || !people) {
      silence();
      return;
    }
    const line = current.lines[current.at];
    if (!line) {
      const { id } = current;
      silence();
      breathe();
      game.execute({ type: "finishChat", actor: game.state.core.playerId, chat: id });
      const forget = schedule?.(REST_MS, () => tired.delete(id));
      if (forget) {
        tired.set(id, forget);
      }
      return;
    }
    current.at += 1;
    const speaker = people.get(template.speakers[line.textKey] ?? "");
    if (!speaker) {
      silence();
      return;
    }
    speak(speaker.id, line, () => {
      said = undefined;
      later(PAUSE_MS, proceed);
    });
  }

  /** A walkie-talkie on the floor calls until somebody picks it up. */
  function callFromFloor(): boolean {
    const { core, location } = game.state;
    for (const { id, item, position } of Object.values(location.entities)) {
      if (!item || !position || quiet || !game.isVisible(position)) {
        continue;
      }
      const group = walkieCall(content, game.state, item)?.barks;
      const lines = group
        ? linesNow(content, group, { state: game.state, subject: location.entities[core.playerId] })
        : [];
      const fresh = lines.filter(({ id }) => id !== called);
      const line = fresh[hashString(`${core.rng.join(":")}/${core.time}`) % fresh.length];
      if (line) {
        called = line.id;
        speak(id, line, silence);
        quiet = schedule?.(CALL_MS, () => {
          quiet = undefined;
        });
        return true;
      }
    }
    return false;
  }

  function begin(seated: boolean): void {
    const { state } = game;
    if (callFromFloor() || breather) {
      return;
    }
    const { core } = state;
    const ready = Object.entries(content.chats ?? {}).filter(([id, template]) => {
      if (tired.has(id) || !chatReady(content, state, id, seated)) {
        return false;
      }
      // Nobody speaks to an empty square: the hero has to see all of them.
      const people = chatCast(content, state, template);
      return (
        !!people &&
        [...people.values()].every(({ position }) => position && game.isVisible(position))
      );
    });
    // The dice belong to the screen, not to the world: what is overheard changes nothing in it.
    const lucky = ready.filter(
      ([id, { chance }]) => hashString(`${core.rng.join(":")}/${core.time}/${id}`) % 100 < chance,
    );
    // One talk at a time, any of those luck allowed.
    const start =
      lucky[hashString(`${core.rng.join(":")}/${core.time}/pick`) % (lucky.length || 1)];
    if (!start) {
      // By the fire luck is tried again in a second; elsewhere people wait a little.
      if (!sitting) {
        breathe(IDLE_MS);
      }
      return;
    }
    const [id, template] = start;
    if (sitting) {
      sitting.talks += 1;
    }
    const subject = state.location.entities[core.playerId];
    const lines = linesNow(content, template.dialog, { state, subject });
    chat = { id, lines, at: 0 };
    proceed();
  }

  return {
    get said() {
      return said;
    },
    get chat() {
      return chat?.id;
    },
    turn(events, seated) {
      if (location !== game.state.location.id) {
        silence();
        location = game.state.location.id;
      }
      // The hero has just sat down: first a few seconds of quiet.
      if (seated && !sitting) {
        sitting = { talks: 0 };
        breathe();
      } else if (!seated && sitting) {
        sitting = undefined;
      }
      const bark = events.find((event) => event.type === "barkSpoken");
      if (bark) {
        // Whoever is spoken to leaves the talk, and it ends for the others too.
        silence();
        speak(bark.actor, bark.line, silence);
        return;
      }
      if (chat && !cast(chat.id)) {
        silence();
      } else if (said && !chat && (!schedule || !speakerIsCalm(said.speaker))) {
        silence();
      }
      if (schedule && !hushed && !chat && !said && !game.state.core.interaction) {
        begin(seated);
      }
    },
    hold(value) {
      if (value === held) {
        return;
      }
      held = value;
      if (held) {
        cancel?.();
        cancel = undefined;
      } else if (next) {
        cancel = schedule?.(wait, fire);
      }
    },
    hush(value) {
      if (value === hushed) {
        return;
      }
      hushed = value;
      if (hushed) {
        breather?.cancel?.();
      } else {
        countQuiet();
      }
    },
    rise() {
      sitting = undefined;
      const template = chat && content.chats?.[chat.id];
      if (template && Object.values(template.cast).includes(HERO_IN_CHAT)) {
        silence();
        breathe(IDLE_MS);
      }
    },
    stop() {
      silence();
      quiet?.();
      quiet = undefined;
      breather?.cancel?.();
      breather = sitting = undefined;
      for (const forget of tired.values()) {
        forget();
      }
      tired.clear();
    },
  };

  function speakerIsCalm(id: EntityId): boolean {
    const person = game.state.location.entities[id];
    return !!person && (!!person.item || atEase(content, game.state, person));
  }
}

const BUBBLE_WIDTH = 30;
/** How clear the bubble is over the hero or an enemy, beside them and one cell further. */
const SEE_THROUGH = [0.8, 0.5, 0.1];

function rowLetters(row: readonly ColoredPart[]): { ch: string; tone: ColorId }[] {
  return row.flatMap(({ text, tone }) => [...text].map((ch) => ({ ch, tone: tone ?? "text" })));
}

/** The words over the head of the speaker, or under the feet when there is no room above. */
export function drawSaid(
  term: Terminal,
  area: Rect,
  at: { readonly x: number; readonly y: number },
  words: string,
  below = false,
  seen: readonly { readonly x: number; readonly y: number }[] = [],
): void {
  if (!contains(area, at)) {
    return;
  }
  const parts = speechParts(words).map(({ text, action }): ColoredPart => ({
    text,
    ...(action && { tone: "dim" as const }),
  }));
  const length = [...parts.map(({ text }) => text).join("")].length;
  // A long line gets a wider bubble, so that it never grows into a tower.
  const width = Math.min(area.width - 4, length > 90 ? BUBBLE_WIDTH + 12 : BUBBLE_WIDTH);
  const rows = wrapTextParts(parts, width);
  const used = Math.max(
    ...rows.map((row) => row.reduce((total, { text }) => total + [...text].length, 0)),
  );
  const box = {
    x: Math.max(area.x, Math.min(area.x + area.width - used - 2, at.x - Math.floor(used / 2) - 1)),
    y: !below && at.y - rows.length >= area.y ? at.y - rows.length : at.y + 1,
    width: used + 2,
    height: rows.length,
  };
  if (box.y + box.height > area.y + area.height) {
    return;
  }
  // Over the hero, over enemies and around them the bubble thins out, so that it never hides where
  // they stand; a bubble that covers nobody stays solid all over.
  const covered = seen.filter((cell) => contains(box, cell));
  const clearness = (x: number, y: number) => {
    const distance = Math.min(
      3,
      ...covered.map((cell) => Math.max(Math.abs(x - cell.x), Math.abs(y - cell.y))),
    );
    return SEE_THROUGH[distance] ?? 0;
  };
  for (let y = box.y; y < box.y + box.height; y += 1) {
    const letters = rowLetters(rows[y - box.y] ?? []);
    for (let x = box.x; x < box.x + box.width; x += 1) {
      const letter = letters[x - box.x - 1];
      const clear = clearness(x, y);
      if (!clear) {
        term.put(x, y, letter?.ch ?? " ", letter?.tone ?? "text", "panel");
        continue;
      }
      term.tint({ x, y, width: 1, height: 1 }, [{ color: "panel", opacity: 1 - clear }]);
      if (letter && letter.ch !== " ") {
        term.overlayGlyph(x, y, letter.ch, letter.tone, 1 - clear);
      }
    }
  }
  term.tint({ x: at.x, y: at.y, width: 1, height: 1 }, [
    { color: "text", opacity: 0.22, backgroundOnly: true },
  ]);
}
