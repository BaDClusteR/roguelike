import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { GameEvent } from "../sim/events/event";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import type { TemplateId } from "../sim/core/ids";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import type { ContentRegistry } from "../sim/templates";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const content: ContentRegistry = depotContent;
const actor = 1;
const text = createTranslator("ru", ruMessages, ruLexicon);

/** The beast sits behind a corner: it can be heard, but not seen. */
function den(creature: TemplateId, hidden = true) {
  const row = hidden ? "@....#......" : "@...........";
  const start = asciiStart([row, hidden ? ".....#..b..." : "........b...", "............"], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    b: { tile: 0, creature },
    ".": { tile: 0 },
    "#": { tile: 1 },
  });
  const template = content.creatures[creature]!;
  Object.assign(start.location.entities[2]!, {
    faction: template.faction,
    health: { hp: template.maxHp },
    brain: { profileId: template.brain, memory: {} },
  });
  const hero = start.location.entities[actor]!;
  hero.faction = content.creatures["creature.courier"]!.faction!;
  hero.inventory = {
    items: [
      { id: 80, templateId: "item.pistol", count: 1, loaded: 6 },
      { id: 81, templateId: "item.flare", count: 2 },
    ],
  };
  hero.equipment = { hand: 80 };
  if (hidden) {
    start.location.lighting = "dark";
  }
  return (seed: string) => createGame({ content, start: structuredClone(start), seed });
}

function shoot(game: Game): GameEvent[] {
  const result = game.execute({ type: "fire", actor, target: { x: 2, y: 2 } });
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return [...result.events];
}
const voices = (events: readonly GameEvent[]) =>
  events.flatMap((event) => (event.type === "creatureCried" ? [event] : []));

it("answers a shot with a roar in the dark, once, and the hero does not know whose it is", () => {
  const create = den("creature.mutant");
  const recording = recordGame(create("roar"));
  const { game } = recording;
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  const [voice] = voices(shoot(game));
  expect(voice).toMatchObject({ actor: 2, cry: "roar", known: false });
  expect(voice?.marker).toEqual({ x: 8, y: 1 });
  // The sign stands where the beast is now, not a cell nearer to the hero.
  const beast = game.state.location.entities[2]!.position!;
  const rows = term.toText().split("\n");
  const y = rows.findIndex((row) => row.includes("@"));
  const cell = { x: rows[y]!.indexOf("@") + beast.x, y: y + beast.y };
  expect(term.cellAt(cell.x, cell.y)).toMatchObject({ ch: "?", fg: "alarmLight" });
  expect(game.state.core.log.at(-1)).toMatchObject({ key: "log.cry.roar" });
  expect(game.state.location.entities[2]?.brain?.memory.noise?.reaction).toBe("investigate");
  expect(voices(shoot(game))).toEqual([]);
  expect(replayScenario(create, recording.replay()).hash).toEqual(stateHash(game.state));
});

it("names the beast once the hero has met it", () => {
  const game = den("creature.mutant")("met");
  const snapshot = game.snapshot();
  snapshot.core.flags = { "met.creature.mutant": true };
  const known = loadGame(snapshot, content);
  expect(voices(shoot(known))[0]).toMatchObject({ cry: "roar", known: true });
  expect(known.state.core.log.at(-1)?.key).toBe("log.cry.roar.known");
});

it.each([
  ["creature.cat", "growl", "investigate"],
  ["creature.rat", "squeal", "flee"],
] as const)("lets %s %s at a shot and %s", (creature, cry, reaction) => {
  const game = den(creature)("beasts");
  expect(voices(shoot(game))[0]).toMatchObject({ cry });
  expect(game.state.location.entities[2]?.brain?.memory.noise?.reaction).toBe(reaction);
});

it("makes a cat hiss at a flare", () => {
  const game = den("creature.cat", false)("flare");
  const result = game.execute({ type: "throw", actor, item: 81, target: { x: 6, y: 1 } });
  expect(result.ok).toBe(true);
  expect(voices(result.ok ? result.events : [])[0]).toMatchObject({ cry: "hiss" });
});
