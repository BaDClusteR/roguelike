import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { chatTags } from "../content/chatter";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Game } from "../sim/game";
import { HERO_IN_CHAT, linesNow } from "../sim/dialog/chatter";
import { validateDialogs } from "../sim/dialog/validate";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { createChatter, readingTime, type Chatter } from "../ui/chatter";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";
import { recordGame } from "../dev/replay";
import { createDepotGame } from "./new-game";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);

/** Real time in a box: timers run when the test says so. */
function clock() {
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  return {
    schedule(ms: number, run: () => void) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => {
        timers = timers.filter((other) => other !== timer);
      };
    },
    pass(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) {
          break;
        }
        timers = timers.filter((timer) => timer !== next);
        now = next.at;
        next.run();
      }
      now = end;
    },
  };
}

function village(x: number, y: number): Game {
  const game = createDepotGame("chatter", { allowDevCommands: true });
  game.execute({ type: "dev.goto", actor, location: "location.settlement" });
  expect(game.execute({ type: "dev.teleport", actor, to: { x, y } }).ok).toBe(true);
  return game;
}

/** Waits next to the lamp until the single talk starts there. */
function listen(game: Game, chatter: Chatter, time: ReturnType<typeof clock>): void {
  for (let turn = 0; turn < 80 && chatter.chat !== "lamp.laundry"; turn += 1) {
    game.execute({ type: "wait", actor });
    chatter.turn([], false);
    if (chatter.chat !== "lamp.laundry") {
      time.pass(60_000);
    }
  }
  expect(chatter.chat).toBe("lamp.laundry");
}

const byTag = (game: Game, tag: string) =>
  Object.values(game.state.location.entities).find((entity) => entity.tag === tag)!;

it("offers the lines whose conditions hold", () => {
  const game = village(7, 13);
  const keeper = byTag(game, chatTags.stoveKeeper);
  const words = () =>
    linesNow(depotContent, "dialog.chatter.villagers", {
      state: game.state,
      subject: game.state.location.entities[actor],
      speaker: keeper,
    }).map(({ textKey }) => text.t(textKey));
  const without = words();
  expect(without.join()).toContain("Дверь без пропуска");
  expect(without.join()).not.toContain("машинка для пропусков");
  expect(without.join()).not.toContain("Такими руками");
  game.execute({ type: "dev.give", actor, templateId: "item.badgeCopier", count: 1 });
  game.execute({ type: "dev.setStat", actor, attribute: "strength", value: 9 });
  const now = words().join();
  expect(now).toContain("машинка для пропусков");
  expect(now).not.toContain("Дверь без пропуска");
  expect(now).toContain("Такими руками");
});

it("starts a talk by the lamp on some turn, reads it to the end and never repeats a single one", () => {
  const game = village(21, 15);
  const time = clock();
  const chatter = createChatter({ game, content: depotContent, text, schedule: time.schedule });
  const heard: string[] = [];
  listen(game, chatter, time);
  expect(chatter.chat).toBe("lamp.laundry");
  const started = game.state.core.time;
  while (chatter.chat) {
    const { said } = chatter;
    if (said && heard.at(-1) !== said.words) {
      heard.push(said.words);
    }
    time.pass(100);
  }
  expect(heard).toEqual([
    "Третий день сохнет.",
    "И как?",
    "Стало мокрее.",
    "Повесь под лампу.",
    "Под лампой уже ты сохнешь.",
  ]);
  // The talk goes on by itself: the world stood still.
  expect(game.state.core.time).toBe(started);
  expect(game.state.core.flags?.["chat.lamp.laundry"]).toBe(true);
  for (let turn = 0; turn < 60; turn += 1) {
    game.execute({ type: "wait", actor });
    chatter.turn([], false);
    expect(chatter.chat).not.toBe("lamp.laundry");
  }
  expect(decodeSave(encodeSave("chat", game.snapshot()), depotContent).ok).toBe(true);
});

it("breaks off when somebody is spoken to, and an unfinished talk comes back", () => {
  const game = village(21, 15);
  const time = clock();
  const chatter = createChatter({ game, content: depotContent, text, schedule: time.schedule });
  listen(game, chatter, time);
  const result = game.execute({
    type: "talk",
    actor,
    target: byTag(game, chatTags.lamplighter).id,
  });
  expect(result.ok).toBe(true);
  chatter.turn(result.ok ? result.events : [], false);
  expect(chatter.chat).toBeUndefined();
  expect(chatter.said?.speaker).toBe(byTag(game, chatTags.lamplighter).id);
  expect(game.state.core.flags?.["chat.lamp.laundry"]).toBeUndefined();
  time.pass(readingTime(chatter.said!.words));
  expect(chatter.said).toBeUndefined();
  listen(game, chatter, time);
});

it("goes on when the hero walks away and waits while another screen is open", () => {
  const game = village(21, 15);
  const time = clock();
  const chatter = createChatter({ game, content: depotContent, text, schedule: time.schedule });
  listen(game, chatter, time);
  const first = chatter.said!.words;
  chatter.hold(true);
  time.pass(30_000);
  expect(chatter.said?.words).toBe(first);
  chatter.hold(false);
  game.execute({ type: "dev.teleport", actor, to: { x: 4, y: 4 } });
  chatter.turn([], false);
  time.pass(readingTime(first) + 1_000);
  expect(chatter.chat).toBe("lamp.laundry");
  expect(chatter.said?.words).not.toBe(first);
});

it("sits by the fire second by second, hears the talk there and gets up", () => {
  const game = village(7, 13);
  const time = clock();
  const term = new MemoryTerminal(100, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, depotContent, text, { scheduleTalk: time.schedule }));
  stack.handle({ type: "move", direction: "north" });
  expect(game.state.location.entities[actor]!.position).toEqual({ x: 7, y: 12 });
  stack.handle({ type: "move", direction: "north" });
  stack.requestRender();
  expect(term.toText()).toContain("Вы сидите у костра");
  // The radio is offered only to a Courier who has one.
  expect(term.toText()).not.toContain("Shift+H — радио");
  game.execute({ type: "dev.give", actor, templateId: "item.radio", count: 1 });
  stack.requestRender();
  expect(term.toText()).toContain("Shift+H — радио");
  stack.handle({ type: "takeRadio" });
  expect(term.toText()).toContain("ПИТАНИЕ");
  stack.handle({ type: "cancel" });
  stack.requestRender();
  expect(term.toText()).toContain("Вы сидите у костра");
  const before = game.state.core.time;
  time.pass(3_000);
  expect(game.state.core.time).toBeGreaterThan(before);
  stack.handle({ type: "move", direction: "south" });
  expect(game.state.location.entities[actor]!.position).toEqual({ x: 7, y: 12 });
  time.pass(120_000);
  const { flags } = game.state.core;
  expect(flags?.["chat.fire.courier"] ?? flags?.["chat.fire.winter"]).toBe(true);
  stack.handle({ type: "cancel" });
  stack.requestRender();
  expect(term.toText()).not.toContain("Вы сидите у костра");
  const after = game.state.core.time;
  time.pass(5_000);
  expect(game.state.core.time).toBe(after);
});

it("rejects a group of lines that does anything but speak", () => {
  const broken = {
    ...depotContent,
    dialogs: { ...depotContent.dialogs, "dialog.tradeGuard": depotContent.dialogs["dialog.medic"] },
  };
  expect(() => validateDialogs(broken)).toThrow("only words and conditions");
});

it("hears a walkie-talkie that lies on the floor", () => {
  const game = createDepotGame("chatter", { allowDevCommands: true });
  game.execute({ type: "dev.teleport", actor, to: { x: 15, y: 8 } });
  const time = clock();
  const chatter = createChatter({ game, content: depotContent, text, schedule: time.schedule });
  game.execute({ type: "wait", actor });
  chatter.turn([], false);
  const walkie = Object.values(game.state.location.entities).find(
    ({ item }) => item?.templateId === "item.walkie",
  )!;
  expect(chatter.said?.speaker).toBe(walkie.id);
  const first = chatter.said!.words;
  time.pass(12_000);
  expect(chatter.said).toBeUndefined();
  chatter.turn([], false);
  expect(chatter.said?.words).not.toBe(first);
});

it("repeats in a replay the single talk that was heard and the words of the passers-by", () => {
  const recording = recordGame(createDepotGame("chatter", { allowDevCommands: true }));
  const { game } = recording;
  game.execute({ type: "dev.goto", actor, location: "location.settlement" });
  game.execute({ type: "dev.teleport", actor, to: { x: 21, y: 15 } });
  const time = clock();
  const chatter = createChatter({ game, content: depotContent, text, schedule: time.schedule });
  listen(game, chatter, time);
  while (chatter.chat) {
    time.pass(1000);
  }
  game.execute({ type: "dev.teleport", actor, to: { x: 7, y: 13 } });
  const keeper = byTag(game, chatTags.stoveKeeper);
  expect(game.execute({ type: "talk", actor, target: keeper.id }).ok).toBe(true);
  expect(byTag(game, chatTags.stoveKeeper).lastBark).toBeDefined();
  const factory = () => createDepotGame("chatter", { allowDevCommands: true });
  expect(replayScenario(factory, recording.replay()).hash).toBe(stateHash(game.state));
});

it("lets the fire ask the Courier about dreams, one talk at a time, with quiet between that grows", () => {
  const game = village(7, 12);
  const time = clock();
  const chatter = createChatter({ game, content: depotContent, text, schedule: time.schedule });
  const heard: { speaker: number; words: string }[] = [];
  const talks: { id: string; from: number; to?: number }[] = [];
  let now = 0;
  const enough = () =>
    !!game.state.core.flags?.["chat.fire.dreams"] && talks.filter(({ to }) => to).length >= 6;
  for (let step = 0; step < 4 * 60 * 30 && !enough(); step += 1) {
    if (step % 4 === 0) {
      game.execute({ type: "wait", actor });
      chatter.turn([], true);
    }
    const said = chatter.said;
    if (said && heard.at(-1)?.words !== said.words) {
      heard.push(said);
    }
    const last = talks.at(-1);
    if (chatter.chat && (!last || last.to !== undefined)) {
      talks.push({ id: chatter.chat, from: now });
    } else if (!chatter.chat && last && last.to === undefined) {
      last.to = now;
    }
    time.pass(250);
    now += 250;
  }
  expect(game.state.core.flags?.["chat.fire.dreams"]).toBe(true);
  expect(heard).toContainEqual({
    speaker: actor,
    words: "[смотрит в огонь] Мне снятся сны о жизни, которой у меня никогда не было.",
  });
  expect(talks.filter(({ to }) => to !== undefined).length).toBeGreaterThanOrEqual(6);
  // A few seconds of quiet after sitting down, then the talks follow one another, never two at
  // once, with five seconds of quiet at least; from the fourth one on the quiet doubles each time.
  expect(talks[0]!.from).toBeGreaterThanOrEqual(5_000);
  for (const [index, talk] of talks.entries()) {
    const before = talks[index - 1];
    if (before?.to !== undefined) {
      expect(talk.from - before.to).toBeGreaterThanOrEqual(5_000 * 2 ** Math.max(0, index - 3));
    }
  }
});

it("breaks off a talk with the Courier when they leave the fire, but not a talk of the others", () => {
  const withHero = (id: string) =>
    Object.values(depotContent.chats[id as keyof typeof depotContent.chats]?.cast ?? {}).includes(
      HERO_IN_CHAT,
    );
  const seen = new Set<boolean>();
  for (let attempt = 0; attempt < 12 && seen.size < 2; attempt += 1) {
    const game = village(7, 12);
    const time = clock();
    const chatter = createChatter({ game, content: depotContent, text, schedule: time.schedule });
    const wanted = !seen.has(true);
    for (let second = 0; second < 1800; second += 1) {
      game.execute({ type: "wait", actor });
      chatter.turn([], true);
      if (chatter.chat && chatter.said && withHero(chatter.chat) === wanted) {
        break;
      }
      time.pass(1_000);
    }
    const talk = chatter.chat;
    if (!talk || withHero(talk) !== wanted) {
      continue;
    }
    seen.add(wanted);
    chatter.rise();
    expect(chatter.chat).toBe(wanted ? undefined : talk);
    expect(!!chatter.said).toBe(!wanted);
    // An unfinished talk is not counted as heard.
    expect(game.state.core.flags?.[talk]).toBeUndefined();
    game.execute({ type: "wait", actor });
    chatter.turn([], false);
    expect(chatter.chat).toBe(wanted ? undefined : talk);
  }
  expect(seen.size).toBe(2);
});

it("lets the night close in round the fire slowly, the keys come out in their places, and go as slowly", () => {
  const game = village(7, 13);
  const time = clock();
  const term = new MemoryTerminal(100, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  const runs: { length: number; paint: (progress: number | undefined) => void }[] = [];
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      scheduleTalk: time.schedule,
      animateSeat: (length, paint) => {
        runs.push({ length, paint });
        return () => undefined;
      },
    }),
  );
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "move", direction: "north" });
  const shade = (x: number, y: number) =>
    (term.cellAt(x, y)?.layers ?? [])
      .filter(({ color, backgroundOnly }) => color === "background" && !backgroundOnly)
      .reduce((most, { opacity }) => Math.max(most, opacity), 0);
  const caption = () => findText(term, "Вы сидите у костра");
  const esc = () => findText(term, "Esc");
  // A wall far up from the fire.
  const corner = findText(term, "═════");
  const sitting = runs.at(-1)!;
  sitting.paint(0);
  expect(shade(corner.x, corner.y)).toBe(0);
  expect(shade(caption().x, caption().y)).toBe(1);
  sitting.paint(1_000 / sitting.length);
  const halfway = shade(corner.x, corner.y);
  expect(halfway).toBeGreaterThan(0);
  expect(halfway).toBeLessThan(0.9);
  // The caption shows first, the keys later, and each of them stands where it will stay.
  sitting.paint(2_200 / sitting.length);
  expect(shade(caption().x, caption().y)).toBeLessThan(shade(esc().x, esc().y));
  const place = esc();
  sitting.paint(undefined);
  expect(esc()).toEqual(place);
  expect(shade(esc().x, esc().y)).toBe(0);
  expect(shade(corner.x, corner.y)).toBeCloseTo(0.9);
  // Getting up takes as long as sitting down.
  stack.handle({ type: "cancel" });
  const rising = runs.at(-1)!;
  expect(rising).not.toBe(sitting);
  expect(rising.length).toBe(2_000);
  rising.paint(0.5);
  expect(term.toText()).not.toContain("Вы сидите у костра");
  expect(shade(corner.x, corner.y)).toBeGreaterThan(0);
  rising.paint(undefined);
  expect(shade(corner.x, corner.y)).toBe(0);
});

/** The hero sits by the fire with a clock that runs when the test says so. */
function byTheFire(moving: boolean) {
  const game = village(7, 13);
  const time = clock();
  const term = new MemoryTerminal(100, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  let paint: ((ms: number | undefined) => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, depotContent, text, {
      scheduleTalk: time.schedule,
      ...(moving && {
        runClock: (next: (ms: number | undefined) => void) => {
          paint = next;
          return () => {
            paint = undefined;
          };
        },
      }),
    }),
  );
  stack.handle({ type: "move", direction: "north" });
  stack.handle({ type: "move", direction: "north" });
  stack.requestRender();
  const warmth = (x: number, y: number) =>
    (term.cellAt(x, y)?.layers ?? [])
      .filter(({ color }) => color === "handsGlow")
      .reduce((sum, { opacity }) => sum + opacity, 0);
  return {
    game,
    time,
    term,
    stack,
    warmth,
    paint: (ms?: number) => paint?.(ms),
    runs: () => !!paint,
  };
}

it("lets the Courier hold their hands out to the fire: words one by one and warmth to the edges", () => {
  const { game, term, stack, warmth, paint, runs } = byTheFire(true);
  expect(term.toText()).toContain("E — руки к огню");
  const before = game.state.core.time;
  stack.handle({ type: "interact" });
  paint(2_000);
  expect(term.toText()).toContain("Вы вытягиваете руки к огню.");
  const early = warmth(0, 0);
  paint(16_000);
  expect(term.toText()).toContain("где всё ещё безопасно.");
  expect(term.toText()).not.toContain("Вы вытягиваете");
  // The panels are warm as well, but a corner less than the middle, and nothing gets too bright.
  expect(warmth(0, 0)).toBeGreaterThan(early);
  const all = Array.from({ length: 34 }, (_, y) =>
    Array.from({ length: 100 }, (_, x) => warmth(x, y)),
  ).flat();
  expect(Math.max(...all)).toBeGreaterThan(warmth(0, 0));
  expect(Math.max(...all)).toBeLessThan(0.26);
  paint(24_000);
  expect(runs()).toBe(false);
  expect(warmth(0, 0)).toBe(0);
  expect(term.toText()).toContain("Вы сидите у костра");
  expect(game.state.core.time).toBe(before);
});

it("lowers the hands softly on any key, and the hero stays seated", () => {
  const { term, stack, warmth, paint, runs } = byTheFire(true);
  stack.handle({ type: "interact" });
  paint(9_000);
  const full = warmth(50, 17);
  stack.handle({ type: "cancel" });
  expect(warmth(50, 17)).toBe(full);
  paint(11_000);
  expect(warmth(50, 17)).toBeLessThan(full);
  expect(warmth(50, 17)).toBeGreaterThan(0);
  expect(term.toText()).not.toContain("умиротворение");
  paint(13_100);
  expect(runs()).toBe(false);
  expect(term.toText()).toContain("Вы сидите у костра");
  stack.handle({ type: "cancel" });
  expect(term.toText()).not.toContain("Вы сидите у костра");
});

it("shows the same words as still pictures when motion is reduced", () => {
  const { game, time, term, stack, paint } = byTheFire(true);
  stack.handle({ type: "interact" });
  paint(undefined);
  const heard = new Set<string>();
  for (let step = 0; step < 30; step += 1) {
    time.pass(1_000);
    for (const words of ["Вы вытягиваете", "Ладоням", "умиротворение", "На миг"]) {
      if (term.toText().includes(words)) {
        heard.add(words);
      }
    }
  }
  expect([...heard]).toEqual(["Вы вытягиваете", "Ладоням", "умиротворение", "На миг"]);
  expect(term.toText()).not.toContain("На миг");
  expect(term.toText()).toContain("Вы сидите у костра");
  // Nobody spoke meanwhile, and now they may again.
  const talked = () =>
    Object.keys(game.state.core.flags ?? {}).some((flag) => flag.startsWith("chat."));
  expect(talked()).toBe(false);
  time.pass(240_000);
  expect(talked()).toBe(true);
});

it("starts no talk in a hushed moment, lets the current one end and stops the count of quiet", () => {
  const game = village(7, 12);
  const time = clock();
  const chatter = createChatter({ game, content: depotContent, text, schedule: time.schedule });
  const second = () => {
    game.execute({ type: "wait", actor });
    chatter.turn([], true);
    time.pass(1_000);
  };
  const wait = (done: () => boolean) => {
    let seconds = 0;
    while (!done() && seconds < 600) {
      second();
      seconds += 1;
    }
    expect(done()).toBe(true);
    return seconds;
  };
  // The quiet after sitting down does not run out while the hands are at the fire.
  second();
  chatter.hush(true);
  for (let count = 0; count < 120; count += 1) {
    second();
    expect(chatter.chat).toBeUndefined();
  }
  chatter.hush(false);
  // At least five seconds of quiet, and only one of them has passed before.
  expect(wait(() => !!chatter.chat)).toBeGreaterThanOrEqual(4);
  const talk = chatter.chat;
  const first = chatter.said?.words;
  chatter.hush(true);
  second();
  expect(chatter.chat).toBe(talk);
  wait(() => chatter.said?.words !== first && !!chatter.said);
  wait(() => !chatter.chat);
  for (let count = 0; count < 120; count += 1) {
    second();
    expect(chatter.chat).toBeUndefined();
  }
  chatter.hush(false);
  expect(wait(() => !!chatter.chat)).toBeGreaterThanOrEqual(5);
});

function findText(term: MemoryTerminal, label: string): { x: number; y: number } {
  for (const [y, line] of term.toText().split("\n").entries()) {
    const x = line.lastIndexOf(label);
    if (x >= 0) {
      return { x, y };
    }
  }
  throw new Error(`Missing terminal text ${label}.`);
}
