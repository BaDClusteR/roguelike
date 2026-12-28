import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { createGame } from "../sim/game";
import type { ItemInstance } from "../sim/state/items";
import { asciiStart } from "../sim/testing/scenario";

const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);

/** Walks onto a cell with the given things and returns what the log says about them. */
function seen(items: readonly Omit<ItemInstance, "id">[], corpse?: "creature.bandit"): string {
  const start = asciiStart(["@."], {
    "@": { tile: 0, player: true, creature: "creature.courier" },
    ".": { tile: 0 },
  });
  if (corpse) {
    start.location.corpses = { 30: { position: { x: 1, y: 0 }, templateId: corpse } };
  }
  items.forEach((item, index) => {
    const id = 40 + index;
    start.location.entities[id] = { id, position: { x: 1, y: 0 }, item: { ...item, id } };
  });
  const game = createGame({ start, content: depotContent, seed: "seen" });
  expect(game.execute({ type: "move", actor, direction: "east" }).ok).toBe(true);
  const entry = game.state.core.log.at(-1)!;
  return text.t(entry.key, entry.params);
}

it("counts heaps of one kind together and names a few kinds in one line", () => {
  expect(seen([{ templateId: "item.stimulant", count: 1 }])).toBe("Вы видите: стимулятор.");
  expect(
    seen([
      { templateId: "item.ammo", count: 20 },
      { templateId: "item.ammo", count: 4 },
    ]),
  ).toBe("Вы видите: 24 патрона.");
  expect(
    seen([
      { templateId: "item.shell", count: 3 },
      { templateId: "item.medkit", count: 2 },
      { templateId: "item.pistol", count: 1 },
    ]),
  ).toBe("Вы видите: пистолет, две аптечки и три дробовых патрона.");
  expect(
    seen([
      { templateId: "item.shell", count: 1 },
      { templateId: "item.medkit", count: 1 },
      { templateId: "item.pistol", count: 1 },
      { templateId: "item.bandage", count: 1 },
    ]),
  ).toBe("Вы видите кучу вещей.");
});

it("says how rusty a single weapon or charge is", () => {
  expect(seen([{ templateId: "item.pistol", count: 1, age: 30 }])).toBe(
    "Вы видите: слегка ржавый пистолет.",
  );
  expect(seen([{ templateId: "item.fragGrenade", count: 1, age: 60 }])).toBe(
    "Вы видите: ржавую осколочную гранату.",
  );
  expect(seen([{ templateId: "item.mine", count: 1, age: 95 }])).toBe(
    "Вы видите: насквозь проржавевшую противопехотную мину.",
  );
});

it("names the remains and the things beside them in one sentence", () => {
  const knife = { templateId: "item.knife", count: 1 } as const;
  expect(seen([knife], "creature.bandit")).toBe("Вы видите: останки бандита и нож.");
  expect(seen([knife, { templateId: "item.medkit", count: 2 }], "creature.bandit")).toBe(
    "Вы видите: останки бандита, две аптечки и нож.",
  );
  const heap = ["item.knife", "item.medkit", "item.bandage", "item.shell"] as const;
  expect(
    seen(
      heap.map((templateId) => ({ templateId, count: 1 })),
      "creature.bandit",
    ),
  ).toBe("Вы видите: останки бандита и кучу вещей.");
});
