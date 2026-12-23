import v30 from "../sim/save/examples/v30.json?raw";
import { expect, it } from "vitest";
import { depotContent } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { depotWorld } from "../content/world";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { cellIndex, cellPoint, neighbors } from "../sim/core/grid";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { prepareFacilityPlan, prepareLocation } from "../sim/world/generate-location";
import { reachableCells } from "../sim/world/generators/sections";
import { assignWorldTraces } from "../sim/world/traces";
import { shiftCallout } from "../sim/world/incident";
import { validateTraces } from "../sim/world/validate-traces";
import { MemoryTerminal } from "../ui/memory-terminal";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { scriptText } from "../ui/script-text";
import { createDepotGame } from "./new-game";
import type { ContentRegistry } from "../sim/templates";
import type { TraceDocument } from "../sim/world/traces";
import { recordGame } from "../dev/replay";
import { replayScenario } from "../sim/testing/replay";
import { stateHash } from "../sim/testing/scenario";

const content: ContentRegistry = depotContent;
const text = createTranslator("ru", ruMessages, ruLexicon);
const actor = 1;
const make = (seed: string) => createDepotGame(seed, { allowDevCommands: true });
const levels = generatedDungeons.filter(
  (floor) => floor.id.startsWith("location.research") || floor.id === "location.ship",
);
const templates = content.facilities!.filter(({ traces }) => traces);

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(`${JSON.stringify(command)}: ${result.reason}`);
  }
  return result.events;
}

function goto(game: Game, location: string) {
  run(game, { type: "dev.goto", actor, location });
  run(game, { type: "dev.setInvulnerable", actor, enabled: true });
}

function mount(game: Game) {
  const term = new MemoryTerminal(84, 25);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text, { dev: true }));
  return { term, stack };
}

it.each([0, 100, 200])(
  "puts people, stories and reachable puzzle clues on five floors for 100 seeds starting at %i",
  { tags: "slow", timeout: 180_000 },
  verifyStorySeeds,
);

function verifyStorySeeds(from: number): void {
  for (let seed = from; seed < from + 100; seed += 1) {
    const worldSeed = `traces-${seed}`;
    const world = assignWorldTraces(content, worldSeed, depotWorld)!;
    const foundScenes = new Set<string>();
    const foundStories = new Set<string>();
    for (const template of templates) {
      const plan = prepareFacilityPlan(content, template, worldSeed, depotWorld, world);
      if (!plan.traces || !plan.traces.staff.length) {
        throw new Error(`Missing staff in ${template.id} for ${worldSeed}`);
      }
      const names = new Set(plan.traces.staff.map(({ name, surname }) => `${name} ${surname}`));
      expect(names.size).toBe(plan.traces.staff.length);
      const patternText = new Set<string>();
      for (const { id } of template.levels) {
        const definition = levels.find((floor) => floor.id === id)!;
        const { location } = prepareLocation(
          definition,
          content,
          worldSeed,
          0,
          1000,
          undefined,
          plan,
        );
        const { facility } = location;
        const actual = facility?.traces;
        if (!facility || !actual) {
          throw new Error(`Missing traces in ${id}.`);
        }
        const people = Object.values(location.entities);
        const beds = people.filter(({ object }) => object === content.traces?.materials.bed);
        const inTown = new Set(
          plan.traces.incident?.pairs.filter(shiftCallout).map(({ first }) => first),
        );
        for (const member of plan.traces.staff) {
          if (member.cabin.level === id) {
            const room = facility.rooms[member.cabin.room]!;
            const shiftMember = template.traces?.staff?.[Number(member.job)]?.count === 0;
            const personal =
              room.role === "lockerRoom" || shiftMember
                ? people.filter(
                    ({ object, staff }) => object === content.traces?.materials.locker && staff,
                  )
                : beds;
            const available = personal.filter(({ position }) =>
              room.cells.includes(cellIndex(position!, location.width)),
            );
            const residents = plan.traces.staff.filter(
              ({ cabin }) => cabin.level === id && cabin.room === room.id,
            );
            expect(
              available.length,
              `${worldSeed}/${id}/${room.id}/${room.role} ${JSON.stringify(actual.events)}`,
            ).toBeGreaterThanOrEqual(residents.length);
            if (shiftMember) {
              expect(
                available.filter(({ staff }) => staff?.id === member.id),
                `${worldSeed}/${id}/${member.id}`,
              ).toHaveLength(1);
            }
          }
          if (member.work.level === id) {
            const workplace = facility.rooms[member.work.room]!;
            const job = template.traces?.staff?.[Number(member.job)];
            expect(job?.workRoles).toContain(workplace.role);
            const witnesses = people.filter(
              ({ staff, actor, object }) =>
                staff?.id === member.id && (actor || object === content.traces?.materials.remains),
            );
            expect(witnesses.length).toBe(member.fate === "left" || inTown.has(member.id) ? 0 : 1);
          }
        }
        for (const scene of actual.scenes) {
          if (foundScenes.has(scene.id) || world.scenes[scene.id]?.levels[0] !== id) {
            throw new Error(`Duplicate or misplaced scene ${scene.id}`);
          }
          foundScenes.add(scene.id);
        }
        for (const fragment of actual.fragments) {
          const key = `${fragment.story}.${fragment.id}`;
          if (foundStories.has(key)) {
            throw new Error(`Duplicate story fragment ${key}`);
          }
          foundStories.add(key);
        }
        const fixtures = new Set(
          people
            .filter(
              ({ terminal, object }) =>
                terminal || (object && content.objects?.[object]?.pushStrength !== undefined),
            )
            .map(({ position }) => cellIndex(position!, location.width)),
        );
        const reachable = reachableCells(location, definition.entry, (cell) => {
          const door = location.doors?.[cell];
          return (
            !fixtures.has(cell) &&
            (door
              ? !door.locked && !door.powered
              : !!content.tiles[location.tiles[cell]!]?.passable)
          );
        });
        for (const { id, text, dependency } of actual.patterns) {
          if (
            patternText.has(text) ||
            (dependency && (!reachable.has(dependency.clue) || !reachable.has(dependency.holder)))
          ) {
            throw new Error(`Unreachable or repeated pattern ${id} in ${location.id}`);
          }
          patternText.add(text);
        }
        for (const exit of definition.exits) {
          expect(reachable.has(cellIndex(exit.position, location.width))).toBe(true);
        }
        for (const event of actual.events.filter(({ kind }) => kind === "barricade")) {
          expect(facility.rooms[event.room]?.doors).toEqual([event.cell]);
          expect(content.tiles[location.tiles[event.cell!]!]?.destructible).toBeDefined();
        }
      }
    }
    expect(foundScenes.size).toBe(Object.keys(content.traces!.scenes).length);
    expect(foundStories.size).toBe(
      Object.values(content.traces!.stories).reduce(
        (count, { fragments }) => count + fragments.length,
        0,
      ),
    );
  }
}

it("records a whole story in any discovery order and preserves the read screen in a save", () => {
  const recording = recordGame(make("field-notes"));
  const game = recording.game;
  const storyId = "outage";
  const story = content.traces!.stories[storyId]!;
  const world = game.state.core.world!.traces!;
  const { levels } = world.stories[storyId]!;
  const ids: string[] = [];
  for (const index of [2, 0, 1, 0]) {
    goto(game, levels[index]!);
    const target = Object.values(game.state.location.entities).find(
      ({ item }) =>
        item?.readable?.fragment?.story === storyId &&
        item.readable.fragment.id === story.fragments[index]?.id,
    );
    expect(target?.position).toBeDefined();
    run(game, { type: "dev.teleport", actor, to: target!.position! });
    const events = run(game, { type: "read", actor, target: target!.id });
    if (events.some(({ type }) => type === "storyFragmentFound")) {
      ids.push(story.fragments[index]!.id);
    }
    const opened = game.state.core.interaction;
    expect(opened?.kind).toBe("readable");
    if (opened?.kind === "readable") {
      const page = content.traces!.documents[opened.document.template]!.pages[0]!;
      const reading = scriptText(text, content, game.state, {
        textKey: page,
        params: opened.document.params,
      });
      expect(reading).not.toMatch(/\{|—/u);
    }
    if (index === 2 || index === 1) {
      const { term } = mount(game);
      expect(term.toText()).toMatchSnapshot(index === 2 ? "paper" : "PDA");
    }
    const decoded = decodeSave(encodeSave("read open", game.snapshot()), content);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(loadGame(decoded.value.snapshot, content).snapshot()).toEqual(game.snapshot());
    }
    run(game, { type: "endInteraction", actor });
  }
  expect(ids).toEqual(["c", "a", "b"]);
  expect(game.state.core.flags?.["story.outage.complete"]).toBe(true);
  expect(game.state.location.entities[1]?.progression?.xp).toBe(25);
  const { stack, term } = mount(game);
  stack.handle({ type: "openJournal" });
  stack.handle({ type: "switchPanel" });
  stack.handle({ type: "switchPanel" });
  expect(term.toText()).toContain("НАХОДКИ");
  stack.handle({ type: "confirm" });
  expect(term.toText()).toMatchSnapshot("findings");
  expect(replayScenario(make, recording.replay()).hash).toBe(stateHash(game.state));
});

it("reads a generated passcode and uses the same value at the barrier", () => {
  const game = make("code-holder");
  let dependency;
  for (const level of levels) {
    goto(game, level.id);
    dependency = game.state.location.facility?.traces?.patterns.find(
      ({ dependency }) => dependency?.method === "code",
    )?.dependency;
    if (dependency) {
      break;
    }
  }
  expect(dependency?.codeKey).toBeDefined();
  const { location } = game.state;
  const { barrier, holder, codeKey, code } = dependency!;
  const lead = Object.values(location.entities).find(
    ({ position }) => position && cellIndex(position, location.width) === holder,
  );
  const document: TraceDocument | undefined =
    lead?.item?.readable ?? lead?.inventory?.items.find(({ readable }) => readable)?.readable;
  expect(document).toBeDefined();
  const page = content.traces!.documents[document!.template]!.pages[0]!;
  expect(
    scriptText(text, content, game.state, { textKey: page, params: document!.params }),
  ).toContain(code);
  expect(game.state.core.flags?.[codeKey!]).toBe(code);
  const position = cellPoint(barrier, location.width);
  const stand = [
    { x: position.x - 1, y: position.y },
    { x: position.x + 1, y: position.y },
    { x: position.x, y: position.y - 1 },
    { x: position.x, y: position.y + 1 },
  ].find(
    (point) =>
      content.tiles[location.tiles[cellIndex(point, location.width)]!]?.passable &&
      !game.actorAt(point),
  )!;
  run(game, { type: "dev.teleport", actor, to: stand });
  run(game, { type: "interact", actor, target: position });
  for (const digit of code!) {
    run(game, { type: "keypadPress", actor, digit: Number(digit) });
  }
  run(game, { type: "keypadSubmit", actor });
  expect(game.state.location.doors?.[barrier]?.open).toBe(true);
});

it("rejects missing document parameters, scenes that cannot fit and patterns without texts", () => {
  const lookup = (key: string) => (ruMessages as Readonly<Record<string, unknown>>)[key];
  const source = (key: string) => {
    const value = lookup(key);
    return typeof value === "string" ? value : undefined;
  };
  expect(() => validateTraces(content, source)).not.toThrow();
  expect(() =>
    validateTraces(content, (key) => (key === "trace.placard" ? "{missing}" : source(key))),
  ).toThrow(/no source/u);
  const data = content.traces!;
  expect(() =>
    validateTraces({
      ...content,
      traces: {
        ...data,
        scenes: {
          ...data.scenes,
          nowhere: { once: "world", document: "sceneDesk", targets: [{ facility: "nowhere" }] },
        },
      },
    }),
  ).toThrow(/no available room/u);
  expect(() =>
    validateTraces({
      ...content,
      traces: {
        ...data,
        patterns: {
          ...data.patterns,
          empty: { ...data.patterns.cache!, texts: [] },
        },
      },
    }),
  ).toThrow(/empty slot/u);
});

it("reads portable v30 saves with an open document and rejects a forged document template", () => {
  expect(decodeSave(v30, content)).toMatchObject({
    ok: true,
    value: {
      snapshot: {
        core: { readDocuments: { "test.paper": true }, interaction: { kind: "readable" } },
      },
    },
  });
  expect(decodeSave(v30.replace("sceneDesk", "nonexistent"), content).ok).toBe(false);
});

it("opens a staff container, moves a named access card, and unlocks its own door", () => {
  const game = make("key-finder-0");
  for (const level of levels) {
    goto(game, level.id);
    const { location } = game.state;
    const dep = location.facility?.traces?.patterns.find(
      ({ dependency }) => dependency?.method === "key",
    )?.dependency;
    if (!dep) {
      continue;
    }
    const holder = Object.values(location.entities).find(
      ({ position, container, inventory }) =>
        container &&
        position &&
        cellIndex(position, location.width) === dep.holder &&
        inventory?.items.some(({ access }) => access === dep.id),
    );
    if (!holder?.position || !holder.inventory) {
      continue;
    }
    const card = holder.inventory.items.find(({ access }) => access === dep.id)!;
    run(game, { type: "dev.teleport", actor, to: holder.position });
    run(game, { type: "interact", actor, target: holder.id });
    expect(decodeSave(encodeSave("search", game.snapshot()), content).ok).toBe(true);
    run(game, {
      type: "transferItems",
      actor,
      target: holder.id,
      buy: [{ item: card.id, count: 1 }],
      sell: [],
    });
    run(game, { type: "endInteraction", actor });
    expect(
      game.state.location.entities[holder.id]?.inventory?.items.some(({ id }) => id === card.id),
    ).toBe(false);
    const destination = cellPoint(dep.barrier, location.width);
    const stand = [
      { x: destination.x - 1, y: destination.y },
      { x: destination.x + 1, y: destination.y },
      { x: destination.x, y: destination.y - 1 },
      { x: destination.x, y: destination.y + 1 },
    ].find(
      (point) =>
        content.tiles[location.tiles[cellIndex(point, location.width)]!]?.passable &&
        !game.actorAt(point),
    )!;
    run(game, { type: "dev.teleport", actor, to: stand });
    run(game, { type: "openDoor", actor, target: destination });
    expect(game.state.location.doors?.[dep.barrier]?.open).toBe(true);
    return;
  }
  throw new Error("No reachable card container in the fixed seed.");
});

it("keeps unique assignments stable when visiting the same floors in reverse order", () => {
  const games = [make("scene-order"), make("scene-order")];
  for (const [index, game] of games.entries()) {
    const ids = levels.map(({ id }) => id);
    for (const id of index ? ids.reverse() : ids) {
      goto(game, id);
    }
  }
  const read = (game: Game) =>
    game
      .snapshot()
      .locations.filter(({ facility }) => !!facility)
      .map(({ id, facility }) => [id, facility?.traces] as const)
      .sort(([a], [b]) => a.localeCompare(b));
  expect(read(games[0]!)).toEqual(read(games[1]!));
  expect(games[0]!.state.core.world?.traces).toEqual(games[1]!.state.core.world?.traces);
});

it("connects the emergency exit to a separate atlas tile after the main circuit is restored", () => {
  const seed = "emergency-departure";
  const game = make(seed);
  const world = game.state.core.world!;
  const withExit = Object.entries(world.traces?.endings ?? {}).find(
    ([, variant]) => variant === "exit",
  );
  expect(withExit, seed).toBeDefined();
  const facility = templates.find(({ id }) => id === withExit?.[0])!;
  goto(game, facility.levels.at(-1)!.id);
  const departure = game.state.location.facility?.traces?.departure;
  expect(departure).toBeDefined();
  const exit = game.state.location.exits?.[departure!];
  expect(exit).toMatchObject({ destination: world.overworld, powered: { circuit: "main" } });
  const control = Object.values(game.state.location.entities).find(
    ({ controls }) => controls?.circuit === "main",
  );
  expect(control?.position).toBeDefined();
  run(game, { type: "dev.teleport", actor, to: exit!.position });
  expect(game.execute({ type: "travel", actor })).toEqual({
    ok: false,
    reason: "command.noMainPower",
  });
  run(game, { type: "dev.teleport", actor, to: control!.position! });
  run(game, { type: "interact", actor, target: control!.id });
  run(game, { type: "dev.teleport", actor, to: exit!.position });
  run(game, { type: "travel", actor });
  expect(game.state.location.id).toBe(world.overworld);
  expect(game.state.location.entities[actor]?.position).toEqual(exit!.arrival);
  expect(exit!.arrival).not.toEqual(
    Object.values(world.sites ?? {}).find(({ location }) => location === facility.levels[0]?.id)
      ?.position,
  );
});

it("shows the badge on remains and on a former employee during inspection", () => {
  const game = make("gamma");
  const missing = new Set(["remains", "former"]);
  for (const level of levels) {
    goto(game, level.id);
    run(game, { type: "dev.fullbright", actor, enabled: true });
    const { location } = game.state;
    for (const entity of Object.values(location.entities)) {
      const { position, staff } = entity;
      if (!position || !staff) {
        continue;
      }
      const kind =
        entity.object === content.traces?.materials.remains && !entity.templateId
          ? "remains"
          : entity.actor
            ? "former"
            : undefined;
      if (!kind || !missing.has(kind)) {
        continue;
      }
      const stand = neighbors(location, position).find(
        (point) =>
          content.tiles[location.tiles[cellIndex(point, location.width)]!]?.passable &&
          !game.actorAt(point),
      );
      if (!stand) {
        continue;
      }
      run(game, { type: "dev.teleport", actor, to: stand });
      const { term, stack } = mount(game);
      term.resize(114, 25);
      const rows = term.toText().split("\n");
      const row = rows.findIndex((line) => line.includes("@"));
      expect(row).toBeGreaterThanOrEqual(0);
      stack.handle({
        type: "pointer",
        kind: "move",
        cell: {
          x: rows[row]!.indexOf("@") + position.x - stand.x,
          y: row + position.y - stand.y,
        },
      });
      const hint = term.toText().split("\n")[term.rows - 4];
      const member = game.state.core.world?.facilities?.[staff.facility]?.traces?.staff.find(
        ({ id }) => id === staff.id,
      );
      expect(member).toBeDefined();
      if (kind === "remains") {
        expect(hint).not.toContain(text.t(member!.surname));
        expect(term.toText()).toContain(text.t(member!.surname).toUpperCase());
        expect(term.toText()).toContain("таб. №");
        const frame = term.toText();
        stack.requestRender();
        expect(term.toText()).toBe(frame);
        stack.handle({ type: "pointer", kind: "leave" });
        expect(term.toText()).not.toContain("таб. №");
        expect(term.toText().split("\n")[row]!.indexOf("@")).toBe(rows[row]!.indexOf("@"));
      } else {
        expect(term.toText()).toContain(text.t(member!.surname).toUpperCase());
        expect(term.toText()).toContain("УГРОЗА");
        expect(term.toText()).toContain("таб. №");
      }
      expect(hint).toMatch(/^\s*$/u);
      missing.delete(kind);
    }
    if (!missing.size) {
      break;
    }
  }
  expect(missing.size).toBe(0);
});
