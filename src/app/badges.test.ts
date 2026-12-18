import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { loadGame } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import fixture from "../sim/save/examples/v42.json?raw";
import { badgeCard, badgePosition, BADGE_SIZE, drawBadge } from "../ui/screens/badge-screen";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const text = createTranslator("ru", ruMessages, ruLexicon);

function load(save: string) {
  const decoded = decodeSave(save, content);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  return loadGame(decoded.value.snapshot, content);
}

it("keeps the burn on a badge through saves and protects the name and barcode of an access badge", () => {
  const game = load(fixture);
  const badge = game.state.location.entities[1]!.inventory!.items[0]!;
  const card = badgeCard(game, content, text, badge)!;
  expect(card.wear.burns.length).toBeGreaterThan(0);
  const next = load(encodeSave("burn", game.snapshot()));
  expect(
    badgeCard(next, content, text, next.state.location.entities[1]!.inventory!.items[0]!),
  ).toEqual(card);
  const legacy = load(
    fixture.replace('"saveVersion": 42', '"saveVersion": 41').replace(/,\s*"charred": true/u, ""),
  );
  const clean = badgeCard(
    legacy,
    content,
    text,
    legacy.state.location.entities[1]!.inventory!.items[0]!,
  )!;
  expect(clean.wear.burns).toEqual([]);
  expect(clean.badge).toEqual(card.badge);
  expect(decodeSave(fixture.replace('"charred": true', '"charred": 2'), content).ok).toBe(false);
  const key = badgeCard(game, content, text, { ...badge, access: "test.access" })!;
  const term = new MemoryTerminal(BADGE_SIZE.width, BADGE_SIZE.height);
  drawBadge(term, 0, 0, key);
  term.flush();
  expect(term.toText()).toContain(key.surname);
  expect(term.toText()).toContain(key.name);
  const code = term.toText().split("\n")[7]!.slice(2, -2);
  expect([...code].map((ch) => " ▐▌█".indexOf(ch).toString(2).padStart(2, "0")).join("")).toBe(
    key.badge.barcode,
  );
});

it("leaves the screen behind a badge untouched where the card has burnt away", () => {
  const game = load(fixture);
  const badge = game.state.location.entities[1]!.inventory!.items[0]!;
  const burnt = badgeCard(game, content, text, badge)!;
  const { width, height } = BADGE_SIZE;
  const stains = Array.from({ length: width * height }, (_, i) => ({
    x: i % width,
    y: Math.floor(i / width),
    opacity: 0.2,
  }));
  const card = { ...burnt, wear: { ...burnt.wear, stains } };
  const term = new MemoryTerminal(width, height);
  const floor = { ch: ".", fg: "floor", bg: "background" };
  for (const { x, y } of stains) {
    term.put(x, y, ".", "floor");
  }
  drawBadge(term, 0, 0, card);
  term.flush();
  const gone = card.wear.burns.filter(({ depth }) => depth > 0);
  expect(gone.length).toBeGreaterThan(10);
  for (const { x, y } of stains) {
    const hole = gone.some((burn) => burn.x === x && burn.y === y);
    if (hole) {
      expect(term.cellAt(x, y)).toEqual(floor);
    } else {
      expect(term.cellAt(x, y)?.bg).not.toBe("background");
    }
  }
});

it("keeps a clear cell around the target at every position in the minimum viewport", () => {
  for (let x = 2; x < 78; x++) {
    for (let y = 5; y < 19; y++) {
      const pos = badgePosition(80, 19, { x, y }, { x: x + 1, y })!;
      expect(
        pos.x >= 1 &&
          pos.y >= 1 &&
          pos.x + BADGE_SIZE.width < 80 &&
          pos.y + BADGE_SIZE.height <= 19,
      ).toBe(true);
      expect(
        x < pos.x - 1 ||
          x >= pos.x + BADGE_SIZE.width + 1 ||
          y < pos.y - 1 ||
          y >= pos.y + BADGE_SIZE.height + 1,
      ).toBe(true);
    }
  }
});

it("waits for a stationary mouse but opens immediately from the keyboard and never spends a turn", () => {
  const game = load(fixture);
  const badge = game.state.location.entities[1]!.inventory!.items[0]!;
  expect(game.execute({ type: "drop", actor: 1, item: badge.id, count: 1 }).ok).toBe(true);
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  let fire: (() => void) | undefined;
  stack.push(
    createWorldScreen(stack, game, content, text, {
      scheduleBadge(ms, show) {
        expect(ms).toBe(180);
        fire = show;
        return () => {
          fire = undefined;
        };
      },
    }),
  );
  const rows = term.toText().split("\n");
  const y = rows.findIndex((line) => line.includes("@"));
  const x = rows[y]!.indexOf("@");
  const before = game.snapshot();
  const hover = () => stack.handle({ type: "pointer", kind: "move", cell: { x, y } });
  hover();
  expect(fire).toBeDefined();
  expect(term.toText()).not.toContain("ДОПУСК");
  stack.handle({ type: "pointer", kind: "leave" });
  expect(fire).toBeUndefined();
  hover();
  fire!();
  expect(term.toText()).toContain("ДОПУСК");
  expect(term.cellAt(x, y)?.ch).toBe("@");
  stack.handle({ type: "pointer", kind: "leave" });
  stack.handle({ type: "inspect" });
  expect(term.toText()).toContain("ДОПУСК");
  stack.handle({ type: "cancel" });
  expect(term.toText()).not.toContain("ДОПУСК");
  expect(game.snapshot()).toEqual(before);
});
