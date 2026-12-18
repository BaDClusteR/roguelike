import { expect, it } from "vitest";
import type { ContentRegistry } from "../templates";
import type { GameEvent } from "./event";
import { logKind } from "./log-kind";

const content = {
  effects: {
    "effect.haste": { kind: "buff" },
    "effect.poison": { kind: "debuff" },
  },
} as unknown as ContentRegistry;
const HERO = 1;
const kind = (event: object) =>
  logKind({ at: 0, actor: HERO, ...event } as GameEvent, HERO, content);
const beast = { actor: 2, target: { id: HERO } };
const hero = { target: { id: 2 } };

it("tells the blows of the hero from the blows at the hero", () => {
  expect(kind({ type: "damageTaken", ...beast })).toBe("hurt");
  expect(kind({ type: "damageTaken", ...hero })).toBe("hit");
  expect(kind({ type: "damageTaken", actor: 2, target: { id: 3 } })).toBeUndefined();
  expect(kind({ type: "attackMissed", ...beast })).toBe("dodge");
  expect(kind({ type: "attackMissed", ...hero })).toBe("miss");
  expect(kind({ type: "attackMissed", actor: 2, target: { id: 3 } })).toBeUndefined();
});

it("marks good and bad effects, finds, quests, voices and psi", () => {
  expect(kind({ type: "effectApplied", effectId: "effect.haste" })).toBe("good");
  expect(kind({ type: "effectApplied", effectId: "effect.poison" })).toBe("alert");
  expect(kind({ type: "effectApplied", actor: 2, effectId: "effect.haste" })).toBeUndefined();
  expect(kind({ type: "actorHealed" })).toBe("good");
  expect(kind({ type: "itemPickedUp" })).toBe("find");
  expect(kind({ type: "questEntryAdded" })).toBe("quest");
  expect(kind({ type: "partySpeech" })).toBe("word");
  expect(kind({ type: "psiUsed" })).toBe("psi");
  expect(kind({ type: "keypadAlarm" })).toBe("alert");
  expect(kind({ type: "doorOpened" })).toBeUndefined();
});
