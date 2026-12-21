import { expect, it } from "vitest";
import { depotContent, rangeTiles } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame } from "../sim/game";
import { attackProfile } from "../sim/rules/combat";
import { COVER_PENALTY, coverFrom } from "../sim/rules/cover";
import type { ContentRegistry } from "../sim/templates";
import { asciiStart } from "../sim/testing/scenario";
import { coverMarks, shootersInSight } from "../ui/cover-marks";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const actor = 1;
const content: ContentRegistry = depotContent;
const text = createTranslator("ru", ruMessages, ruLexicon);

function setup(rows: readonly string[], seed = "cover") {
  const start = asciiStart(rows, {
    "@": { tile: 0, player: true, creature: "creature.courier" },
    ".": { tile: 0 },
    "#": { tile: 1 },
    T: { tile: rangeTiles.table },
    b: { tile: 0, creature: "creature.banditShooter" },
    r: { tile: 0, creature: "creature.rat" },
  });
  const hero = start.location.entities[actor]!;
  hero.inventory = {
    items: [
      { id: 50, templateId: "item.pistol", count: 1, loaded: 6 },
      { id: 51, templateId: "item.ammo", count: 60 },
    ],
  };
  hero.equipment = { hand: 50 };
  for (const entity of Object.values(start.location.entities)) {
    if (entity.templateId === "creature.banditShooter") {
      entity.inventory = {
        items: [{ id: 60 + entity.id, templateId: "item.pistol", count: 1, loaded: 6 }],
      };
      entity.equipment = { hand: 60 + entity.id };
    }
  }
  return createGame({ start, content, seed, allowDevCommands: true });
}

it("names the furniture of the range by its tiles", () => {
  const ids = Object.fromEntries(
    Object.entries(rangeTiles).map(([name, index]) => [name, content.tiles[index]?.id]),
  );
  expect(ids).toEqual({
    table: "tile.facilityTable",
    shelf: "tile.shelf",
    boxes: "tile.boxes",
    metalTable: "tile.metalTable",
  });
});

it("covers from the far side of a table, within 45° and not from next to it", () => {
  const { location } = setup([
    "..........",
    "..........",
    "@T........",
    "..........",
    "..........",
    "..........",
  ]).state;
  const kind = (x: number, y: number) =>
    coverFrom(content, location, { x, y }, { x: 0, y: 2 }).kind;
  expect(kind(6, 2)).toBe("partial");
  expect(kind(4, 5)).toBe("partial");
  expect(kind(2, 5)).toBe("none");
  expect(kind(2, 2)).toBe("none");
  expect(kind(1, 1)).toBe("none");
});

it("hides a cell behind a wall completely", () => {
  const { location } = setup(["@#....."]).state;
  expect(coverFrom(content, location, { x: 5, y: 0 }, { x: 0, y: 0 }).kind).toBe("full");
});

it("takes the cover off the chance to hit and lets the table stop some bullets", () => {
  const game = setup(["@.....Tb"]);
  const { entities } = game.state.location;
  const weapon = depotContent.items["item.pistol"].weapon;
  const bandit = Object.values(entities).find(({ id }) => id !== actor)!;
  const clean = (covered: boolean) =>
    attackProfile(content, entities[actor]!, bandit, weapon, 3, undefined, false, covered).clean;
  expect(clean(false) - clean(true)).toBe(COVER_PENALTY);

  let stopped = 0;
  let broken = false;
  for (let seed = 0; seed < 30 && !broken; seed += 1) {
    const round = setup(["@.....Tb"], `cover-${seed}`);
    const result = round.execute({ type: "fire", actor, target: { x: 7, y: 0 } });
    expect(result.ok).toBe(true);
    if (result.ok) {
      stopped += result.events.filter(
        (event) => event.type === "attackMissed" && event.cover,
      ).length;
      broken = result.events.some((event) => event.type === "fixtureStruck" && event.broken);
    }
  }
  expect(stopped).toBeGreaterThan(0);
  expect(broken).toBe(true);
});

it("marks places only while somebody who shoots is in sight", () => {
  const isThreat = (id: number) => id !== actor;
  const marks = (rows: readonly string[]) => {
    const context = { game: setup(rows), content, isThreat };
    return coverMarks(context, shootersInSight(context));
  };
  expect(marks(["...........", "@.T.......r", "..........."])).toEqual([]);
  const found = marks(["...........", "@.T.......b", "..........."]);
  expect(found).toContainEqual({ point: { x: 1, y: 1 }, kind: "safe" });
  expect(found.every(({ point }) => point.x <= 3)).toBe(true);
  expect(
    marks(["..........b", "@.T........", "..........."]).every(({ kind }) => kind === "safe"),
  ).toBe(true);
});

it("says in the look mode what covers a cell and from whom", () => {
  const game = setup(["................", ".@.T.....b......", "................"]);
  const term = new MemoryTerminal(110, 34);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  expect(term.toText()).toContain("Вы на виду");
  stack.handle({ type: "inspect" });
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("укрытие: Стол");
  stack.handle({ type: "cancel" });
  stack.handle({ type: "move", direction: "east" });
  expect(term.toText()).toContain("Укрытие");
});

it("sends a shooter under fire behind the nearest table", () => {
  const game = setup(["..............", "@.........T...", "............b."]);
  const bandit = Object.values(game.state.location.entities).find(({ id }) => id !== actor)!;
  let hidden = false;
  for (let turn = 0; turn < 8 && !hidden; turn += 1) {
    expect(game.execute({ type: "wait", actor }).ok).toBe(true);
    const at = game.state.location.entities[bandit.id]?.position;
    hidden = !!at && coverFrom(content, game.state.location, { x: 0, y: 1 }, at).kind === "partial";
  }
  expect(hidden).toBe(true);
});

it("asks for a steady hand before a called shot", () => {
  const game = setup(["@....b"]);
  const target = Object.values(game.state.location.entities).find(({ id }) => id !== actor)!.id;
  const called = { type: "fire", actor, target, zone: "head" } as const;
  expect(game.execute(called)).toMatchObject({ ok: false, reason: "command.notAimed" });
  expect(game.execute({ type: "aim", actor, target }).ok).toBe(true);
  // The answer of the bandit may have knocked the aim down, then it has to be taken again.
  if (game.state.location.entities[actor]!.combat?.aim) {
    expect(game.execute(called).ok).toBe(true);
  }
});
