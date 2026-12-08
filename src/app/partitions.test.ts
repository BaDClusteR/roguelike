import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { parseReplay, recordGame } from "../dev/replay";
import { createTranslator } from "../i18n";
import { ruMessages } from "../locale/ru/messages";
import { createGame, loadGame } from "../sim/game";
import { tileAt } from "../sim/rules/terrain";
import { decodeSave, encodeSave } from "../sim/save/codec";
import type { ItemTemplateId } from "../sim/state/items";
import { replayScenario } from "../sim/testing/replay";
import { asciiStart, stateHash } from "../sim/testing/scenario";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";

const actor = 1;
const partition = { x: 1, y: 0 };
const solid = { x: 3, y: 0 };
const strike = { type: "attack", actor, target: partition } as const;

function fixture(seed: string, weapon?: ItemTemplateId, loaded?: number) {
  const start = asciiStart(["@w.#."], {
    "@": { tile: 0, creature: "creature.courier", player: true },
    w: { tile: 4 },
    ".": { tile: 0 },
    "#": { tile: 1 },
  });
  if (weapon) {
    const player = start.location.entities[actor]!;
    player.inventory = { items: [{ id: 8, templateId: weapon, count: 1, loaded }] };
    player.equipment = { hand: 8 };
  }
  return createGame({ content: depotContent, start, seed });
}

it.each([undefined, "item.knife"] as const)(
  "rejects an attack with %s without spending time",
  (weapon) => {
    const game = fixture("unsupported", weapon);
    const before = game.snapshot();
    expect(game.execute(strike)).toMatchObject({ ok: false, reason: "command.partitionWeapon" });
    expect(game.snapshot()).toEqual(before);
  },
);

it("breaks a partition with the directional melee action and preserves partial damage in saves and replays", () => {
  const create = (seed: string) => fixture(seed, "item.pipe");
  const recording = recordGame(create("pipe"));
  const game = recording.game;
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  const text = createTranslator("ru", ruMessages);
  stack.push(createWorldScreen(stack, game, depotContent, text));
  const hit = () => {
    stack.handle({ type: "aimAttack" });
    stack.handle({ type: "move", direction: "east" });
  };

  hit();
  expect(term.toText()).toContain("Перегородка треснула.");
  expect(game.state.location.terrainDamage?.[partition.x]).toBeGreaterThan(0);
  const decoded = decodeSave(encodeSave("partition", game.snapshot()), depotContent);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  const resumed = loadGame(decoded.value.snapshot, depotContent);
  for (
    let attempts = 0;
    attempts < 6 && tileAt(depotContent, game.state.location, partition)?.destructible?.partition;
    attempts += 1
  ) {
    hit();
    expect(resumed.execute(strike).ok).toBe(true);
  }
  expect(term.toText()).toContain("Перегородка проломилась.");
  expect(game.state.location.terrainDamage?.[partition.x]).toBeUndefined();
  expect(tileAt(depotContent, game.state.location, partition)?.passable).toBe(true);
  expect(resumed.snapshot()).toEqual(game.snapshot());
  const replay = parseReplay(JSON.stringify(recording.replay()));
  expect(replay).toEqual(recording.replay());
  expect(replayScenario(create, replay!).hash).toEqual(stateHash(game.state));
});

it.each([
  "item.pistol",
  "item.revolver",
  "item.machinePistol",
  "item.shotgun",
  "item.sawnOff",
] as const)("breaches a thin partition with %s and stops at the solid wall behind it", (weapon) => {
  const game = fixture("shoot-through", weapon, 2);
  const fire = { type: "fire", actor, target: solid } as const;
  const first = game.execute(fire);
  expect(first).toMatchObject({
    ok: true,
    events: expect.arrayContaining([
      expect.objectContaining({
        type: "shotFired",
        impact: { kind: "terrain", position: partition },
      }),
      expect.objectContaining({ type: "terrainDestroyed", position: partition }),
    ]),
  });
  expect(tileAt(depotContent, game.state.location, partition)?.passable).toBe(true);
  expect(tileAt(depotContent, game.state.location, solid)?.id).toBe("tile.wall");
  expect(game.state.location.terrainDamage?.[solid.x]).toBeUndefined();
});
