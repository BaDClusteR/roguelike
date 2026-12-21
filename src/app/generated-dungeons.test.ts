import { expect, it, vi } from "vitest";
import { depot, depotContent } from "../content/depot";
import { generatedDungeons, generationThemes } from "../content/dungeons";
import { overworld } from "../content/overworld";
import { depotWorld } from "../content/world";
import { createConsoleCommands } from "../dev/console-commands";
import { createTranslator } from "../i18n";
import { ruDevMessages } from "../locale/ru/dev";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { resolveBump } from "../sim/commands/resolve-bump";
import { chebyshevDistance, DIRECTIONS, step } from "../sim/core/geometry";
import { cellIndex, cellPoint } from "../sim/core/grid";
import { createRngState, Rng } from "../sim/core/rng";
import { createGame, loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { doorAt, tileAt } from "../sim/rules/terrain";
import { findPath } from "../sim/rules/pathfinding";
import { powered } from "../sim/world/facility";
import { SAVE_VERSION } from "../sim/save/types";
import { decodeSave, encodeSave } from "../sim/save/codec";
import v26 from "../sim/save/examples/v26.json?raw";
import v27 from "../sim/save/examples/v27.json?raw";
import type { ContentRegistry } from "../sim/templates";
import { pdaSitePrefix } from "../sim/world/pda";
import { decodeBadge, staffBadges } from "../sim/world/staff-badges";
import { shiftCallout } from "../sim/world/incident";
import { generateDungeon } from "../sim/world/generators/dungeon";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import type { GenerationTheme } from "../sim/world/generators/dungeon";
import { cardinalCells, reachableCells } from "../sim/world/generators/sections";
import { buildStart } from "../sim/world/build-location";
import { scriptText, staffInitials, staffLabel } from "../ui/script-text";
import { BADGE_SIZE, badgeCard } from "../ui/screens/badge-screen";
import { createInventoryScreen } from "../ui/screens/inventory-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createWorldScreen } from "../ui/screens/world-screen";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createDepotGame } from "./new-game";
import { upgradeDepotSave } from "./upgrade-depot-save";

const text = createTranslator("ru", { ...ruMessages, ...ruDevMessages }, ruLexicon);
const content: ContentRegistry = depotContent;
const themes: Readonly<Record<string, GenerationTheme>> = generationThemes;
const simulationContent: ContentRegistry = {
  ...content,
  generationThemes: {
    ...themes,
    researchWithInterconnectedFloors: generationThemes.researchWithDistantGuard,
    researchWithInterconnectedBreach: {
      ...generationThemes.researchWithRoomMazesBreach,
      containmentAftermath: undefined,
      laboratoryLayout: undefined,
    },
    researchWithContainmentOrigin: generationThemes.researchWithDistantGuard,
  },
};
const factory = (seed: string) => createDepotGame(seed, { allowDevCommands: true });
const hero = { actor: 1 } as const;

const simulationDungeons = generatedDungeons.map((definition) => ({
  ...definition,
  exits: definition.exits.filter(({ destination }) => destination !== "location.depot"),
}));

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(JSON.stringify({ command, reason: result.reason }));
  }
  return result.events;
}

it("reconstructs the containment breach from the same seed as the playable aftermath", () => {
  const seed = "beta";
  const preview = prepareDungeonPreviews(simulationContent, simulationDungeons, "lab", seed, true);
  const floor = preview.floor(1)!;
  const { timeline } = floor;
  expect(timeline).toBeDefined();
  const frames = timeline!.frames;
  const initial = frames[0]!;
  expect(initial.phase).toBe("shift");
  const staff = initial.actors.filter(({ side }) => side === "staff");
  expect(staff.length).toBeGreaterThanOrEqual(30);
  expect(staff.length).toBeLessThanOrEqual(50);
  expect(staff.some((actor) => actor.staff)).toBe(true);
  const roomAt = (cell: number) => floor.facility!.rooms[floor.facility!.byCell[cell]! - 1];
  expect(new Set(staff.map(({ cell }) => roomAt(cell)?.zone))).toEqual(
    new Set(["living", "work", "technical"]),
  );
  const guards = initial.actors.filter(({ side }) => side === "guard");
  expect(guards).toHaveLength(10);
  expect(guards.filter(({ cell }) => roomAt(cell)?.role === "guard")).toHaveLength(5);
  expect(
    guards.filter(({ cell }) => floor.graph.sections[floor.graph.byCell[cell]!]?.kind !== "room"),
  ).toHaveLength(5);
  expect(initial.actors.map(({ side }) => side)).not.toContain("intruder");
  const alarm = frames.find(({ phase }) => phase === "alarm")!;
  expect(alarm.actors.map(({ side }) => side)).toContain("intruder");
  expect(alarm.spawnedIntruders).toBe(5);
  expect(timeline!.breaches).toHaveLength(3);
  expect(alarm.openDoors).toContain(timeline!.breaches[0]);
  expect(alarm.activeFronts).toEqual([0]);
  expect(timeline!.exits).toHaveLength(2);
  expect(alarm.visuals.some(({ visual }) => visual.kind === "blast")).toBe(true);
  const shots = frames.flatMap(({ visuals }) =>
    visuals.flatMap(({ visual }) => (visual.kind === "shot" ? [visual.shot] : [])),
  );
  expect(shots.map(({ shooter }) => shooter.templateId)).toContain("creature.containmentShooter");
  expect(shots.map(({ shooter }) => shooter.templateId)).toContain("creature.containmentGuard");
  const end = frames.at(-1)!;
  expect(end.phase).toBe("aftermath");
  expect(end.activeFronts).toEqual([0, 1, 2]);
  expect(end.evacuatedAt.every((count) => count > 0)).toBe(true);
  expect(new Set(staff.map(({ front }) => front)).size).toBe(3);
  expect(new Set(guards.map(({ front }) => front)).size).toBe(3);
  expect(end.spawnedIntruders).toBeGreaterThanOrEqual(30);
  expect(end.spawnedIntruders).toBeLessThanOrEqual(40);
  expect(end.wave).toBe(end.waves);
  const arrivals = frames.filter(
    ({ spawnedIntruders }, index) => spawnedIntruders > (frames[index - 1]?.spawnedIntruders ?? 0),
  );
  expect(arrivals.map(({ wave }) => wave)).toEqual(
    Array.from({ length: end.waves }, (_, index) => index + 1),
  );
  expect(arrivals.at(-1)!.turn - arrivals[0]!.turn).toBeGreaterThan(30);
  expect(
    frames.every(({ actors }) => new Set(actors.map(({ cell }) => cell)).size === actors.length),
  ).toBe(true);
  expect(end.evacuated + end.fallen).toBe(staff.length + guards.length);
  expect(end.evacuated).toBeGreaterThan(0);
  expect(end.fallen).toBeGreaterThan(0);
  expect(end.actors.every(({ side }) => side === "intruder" || side === "scavenger")).toBe(true);
  expect(preview.floor(2)?.timeline).toBeUndefined();

  const game = createGame({
    content: simulationContent,
    seed,
    start: buildStart(depot),
    world: depotWorld.map(
      (definition) => simulationDungeons.find(({ id }) => id === definition.id) ?? definition,
    ),
    allowDevCommands: true,
  });
  run(game, { ...hero, type: "dev.goto", location: floor.definition.id });
  const { location } = game.state;
  expect(location.tiles).toEqual(floor.tiles);
  expect(location.blood).toEqual(floor.blood);
  expect(location.soot).toEqual(floor.soot);
  expect(Object.values(location.corpses ?? {})).toEqual(floor.corpses);
  const shooters = Object.values(floor.entities).filter(
    ({ templateId }) => templateId === "creature.containmentShooter",
  );
  expect(shooters.length).toBeGreaterThan(0);
  for (const shooter of shooters) {
    const { x, y } = shooter.position!;
    const actual = Object.values(location.entities).find(
      (entity) =>
        entity.templateId === shooter.templateId &&
        entity.position?.x === x &&
        entity.position?.y === y,
    )!;
    const gear = (actor: typeof actual) =>
      // The rust has come over the years in between.
      actor.inventory?.items.map(({ id, age: _age, ...item }) => ({
        ...item,
        inHand: id === actor.equipment?.hand,
      }));
    expect(gear(actual)).toEqual(gear(shooter));
  }
  const report = Object.values(location.entities).find(
    ({ item }) => item?.readable?.template === "containmentAlarm",
  )!;
  expect(report.item?.readable?.params?.room).toBeDefined();
  const portable = encodeSave("containment", game.snapshot());
  const decoded = decodeSave(portable, content);
  if (!decoded.ok) {
    throw new Error(decoded.reason);
  }
  expect(encodeSave(decoded.value.name, decoded.value.snapshot)).toBe(portable);
  expect(loadGame(decoded.value.snapshot, content).state.location.corpses).toEqual(
    location.corpses,
  );
});

it("uses historical doors during the incident and restores the locks and power of the playable floor", () => {
  const seed = "beta";
  const floor = prepareDungeonPreviews(
    simulationContent,
    generatedDungeons,
    "lab",
    seed,
    true,
  ).floor(1)!;
  const name = floor.definition.source.theme;
  const oldThemes = simulationContent.generationThemes!;
  const withoutIncident = {
    ...simulationContent,
    generationThemes: { ...oldThemes, [name]: { ...oldThemes[name]!, containment: undefined } },
  };
  const before = prepareDungeonPreviews(withoutIncident, generatedDungeons, "lab", seed).floor(1)!;
  const checked = Object.entries(before.doors).filter(
    ([, door]) =>
      door.locked || door.powered || door.gate || door.tag || door.codeLock || door.access,
  );
  const historical = new Set(floor.timeline!.frames.flatMap(({ openDoors }) => openDoors));
  expect(checked.some(([cell, door]) => !door.open && historical.has(Number(cell)))).toBe(true);
  for (const [cell, door] of checked) {
    expect(floor.doors[Number(cell)]).toEqual(door);
    expect(floor.tiles[Number(cell)]).toBe(door.open ? door.openTile : door.closedTile);
  }
  const controlled = new Set(checked.map(([cell]) => Number(cell)));
  const ordinary = [...historical].filter(
    (cell) => !controlled.has(cell) && !before.doors[cell]?.open,
  );
  expect(ordinary.some((cell) => floor.doors[cell]?.open)).toBe(true);
  expect(ordinary.some((cell) => floor.doors[cell]?.open === false)).toBe(true);
  expect(
    Object.values(floor.entities).every(
      ({ actor, position }) =>
        !actor || floor.doors[cellIndex(position!, floor.definition.source.width)]?.open !== false,
    ),
  ).toBe(true);
});

it.each(["alpha", "beta", "gamma", "delta"])(
  "leaves evidence of combat across multiple sectors on %s",
  (seed) => {
    const floor = prepareDungeonPreviews(
      simulationContent,
      generatedDungeons,
      "lab",
      seed,
      true,
    ).floor(1)!;
    const { width } = floor.definition.source;
    const fronts = floor.timeline!.breaches.map((cell) => cellPoint(cell, width));
    expect(fronts).toHaveLength(3);
    for (const [index, site] of fronts.entries()) {
      for (const other of fronts.slice(index + 1)) {
        expect(chebyshevDistance(site, other)).toBeGreaterThanOrEqual(14);
      }
    }
    const losses = fronts.map(() => 0);
    for (const { position } of floor.corpses ?? []) {
      const nearest = fronts.reduce(
        (best, site, index) =>
          chebyshevDistance(position, site) < chebyshevDistance(position, fronts[best]!)
            ? index
            : best,
        0,
      );
      losses[nearest]! += 1;
    }
    expect(losses.filter((count) => count >= 2).length).toBeGreaterThanOrEqual(2);
  },
);

it("starts a technical crew behind sealed doors on a cut-off floor sector", () => {
  const preview = prepareDungeonPreviews(
    simulationContent,
    generatedDungeons,
    "lab",
    "incident-bench-13",
    true,
  );
  const floor = preview.floor(1)!;
  const initial = floor.timeline!.frames[0]!;
  const staff = initial.actors.filter(({ side }) => side === "staff");
  const technical = staff.filter(
    ({ cell }) => floor.facility!.rooms[floor.facility!.byCell[cell]! - 1]?.zone === "technical",
  );
  expect(technical).toHaveLength(Math.floor(staff.length / 10));
});

it.each(["alpha", "beta", "gamma", "delta"])(
  "generates the traces of panic throughout the first floor on %s",
  (seed) => {
    const preview = prepareDungeonPreviews(content, generatedDungeons, "lab", seed, true);
    const floor = preview.floor(1)!;
    expect(floor.timeline).toBeUndefined();
    const { width, height } = floor.definition.source;
    const bodies = floor.corpses ?? [];
    const entities = Object.values(floor.entities);
    const technicians = entities.filter(
      ({ container, staff }) => container && staff?.id.startsWith("shift-1-lab-"),
    );
    const lost = (group: string) =>
      floor.plan!.traces!.staff.filter(
        ({ id, fate }) => id.startsWith(`shift-1-${group}-`) && fate !== "left",
      ).length;
    expect(lost("lab")).toBeGreaterThanOrEqual(24);
    expect(lost("lab")).toBeLessThanOrEqual(40);
    expect(lost("guard")).toBeGreaterThanOrEqual(5);
    expect(lost("guard")).toBeLessThanOrEqual(10);
    const sections = bodies.map(({ position }) => floor.graph.byCell[cellIndex(position, width)]!);
    const rooms = new Set(sections.filter((id) => floor.graph.sections[id]?.kind === "room"));
    expect(rooms.size).toBeGreaterThanOrEqual(12);
    const quarters = new Set(
      bodies.map(
        ({ position }) => Number(position.x >= width / 2) + 2 * Number(position.y >= height / 2),
      ),
    );
    expect(quarters.size).toBe(4);
    const working = technicians.filter(({ position }) => {
      const id = floor.graph.byCell[cellIndex(position!, width)]!;
      const zone = floor.facility?.rooms[id]?.zone;
      return floor.graph.sections[id]?.kind === "room" && (zone === "living" || zone === "work");
    });
    expect(working.length / technicians.length).toBeGreaterThan(0.55);
    expect(bodies.every(({ position }) => floor.blood?.[cellIndex(position, width)])).toBe(true);
    const blastMarks = floor.facility?.traces?.events.filter(
      ({ kind, cell }) =>
        kind === "breach" &&
        cell !== undefined &&
        cardinalCells(floor.definition.source, cell).some((neighbor) => floor.soot?.[neighbor]),
    );
    expect(blastMarks?.length).toBeGreaterThanOrEqual(3);
    const survivors = Object.values(floor.entities).filter(
      ({ actor, staff, templateId }) =>
        actor &&
        !staff?.id.startsWith("shift-") &&
        (templateId === "creature.mutant" || templateId === "creature.containmentShooter"),
    );
    expect(survivors).toHaveLength(10);
    const territories = new Set(
      survivors.map(({ position }) => floor.graph.byCell[cellIndex(position!, width)]),
    );
    expect(territories.size).toBeGreaterThanOrEqual(8);
  },
);

it("sometimes leaves a dropped pistol at the recorded place of its loss", () => {
  const found = ["alpha", "beta", "gamma", "delta"].some((seed) => {
    const floor = prepareDungeonPreviews(content, generatedDungeons, "lab", seed).floor(1)!;
    const { width } = floor.definition.source;
    const losses = new Set(
      floor.facility?.traces?.routes?.flatMap(({ staff, events }) =>
        staff.includes("-guard-")
          ? events.filter(({ kind }) => kind === "loss").map(({ cell }) => cell)
          : [],
      ),
    );
    return Object.values(floor.entities).some(({ item, position }) => {
      if (item?.templateId !== "item.pistol" || !position) {
        return false;
      }
      const cell = cellIndex(position, width);
      return losses.has(cell);
    });
  });
  expect(found).toBe(true);
});

it("generates the same panic aftermath in the game and persists it through a save", () => {
  const floor = prepareDungeonPreviews(content, generatedDungeons, "lab", "beta").floor(1)!;
  const game = factory("beta");
  run(game, { ...hero, type: "dev.goto", location: floor.definition.id });
  const { location } = game.state;
  expect(Object.values(location.corpses ?? {})).toEqual(floor.corpses);
  expect(location.blood).toEqual(floor.blood);
  expect(location.soot).toEqual(floor.soot);
  expect(location.doors).toEqual(floor.doors);
  const encoded = encodeSave("aftermath", game.snapshot());
  const saved = decodeSave(encoded, content);
  expect(saved.ok).toBe(true);
  if (saved.ok) {
    expect(encodeSave(saved.value.name, saved.value.snapshot)).toBe(encoded);
  }
});

it("fits every staff name, patronymic, job and work room on a badge", () => {
  const data = content.traces!;
  const labels = Object.values(content.roomRoles!).map((role) => text.t(role.nameKey));
  for (const facility of content.facilities!) {
    for (const job of facility.traces?.staff ?? []) {
      labels.push(text.t(job.title));
    }
  }
  for (const names of [data.names, data.shiftNames!]) {
    names.forEach(({ first, last }, gender) => {
      labels.push(...last.map((key) => text.t(key).toUpperCase()));
      for (const name of first) {
        for (const middle of data.incident!.patronymics[gender]!) {
          labels.push(
            text.t("incident.address", {
              first: { kind: "nounKey", key: name },
              patronymic: text.t(middle),
            }),
          );
        }
      }
    });
  }
  expect(labels.filter((label) => label.length > BADGE_SIZE.width - 13)).toEqual([]);
});

it("searches the matching locker and remains of a named lab worker", () => {
  const game = factory("beta");
  run(game, { ...hero, type: "dev.goto", location: "location.research.1" });
  const { location } = game.state;
  const assignment = game.state.core.world!.facilities!.research!.traces!;
  const site = content.facilities!.find((f) => f.id === "research")!;
  const issued = staffBadges(assignment, content, "beta", site);
  const prefix = pdaSitePrefix(content, "beta", location.id, []);
  for (const person of assignment.staff) {
    const badge = issued.get(person.id)!;
    expect(decodeBadge(badge.barcode)).toEqual({
      site: prefix,
      employee: badge.number,
      level: site.levels.findIndex((f) => f.id === person.work.level) + 1,
      room: person.work.room,
      job: Number(person.job),
    });
  }
  expect(issued.size).toBe(assignment.staff.length);
  const badges = [...issued.values()];
  expect(new Set(badges.map((entry) => entry.number)).size).toBe(issued.size);
  expect(new Set(badges.map((entry) => entry.barcode)).size).toBe(issued.size);
  expect(
    badges.every(
      (entry) => entry.number > 0 && entry.number < 1000 && /^[01]{68}$/.test(entry.barcode),
    ),
  ).toBe(true);
  expect(staffBadges(structuredClone(assignment), content, "beta", site)).toEqual(issued);
  const absent = new Set(assignment.incident?.pairs.filter(shiftCallout).map(({ first }) => first));
  const roster = assignment.staff.filter(
    ({ id, work }) => id.startsWith("shift-") && work.level === location.id,
  );
  const objects = Object.values(location.entities);
  expect(roster.some(({ fate }) => fate === "left")).toBe(true);
  for (const person of roster) {
    expect(
      objects.filter(
        ({ object, staff, position }) =>
          object === "object.staffLocker" &&
          staff?.id === person.id &&
          location.facility!.byCell[position!.y * location.width + position!.x]! - 1 ===
            person.cabin.room,
      ),
    ).toHaveLength(1);
    const remains = objects.filter(
      ({ object, staff, templateId }) =>
        object === "object.staffRemains" && staff?.id === person.id && templateId,
    );
    expect(remains).toHaveLength(person.fate === "died" && !absent.has(person.id) ? 1 : 0);
  }
  const body = objects.find(
    (entity) => entity.object === "object.staffRemains" && entity.templateId && entity.staff,
  )!;
  const label = staffLabel(text, content, game.state, body.staff!)!;
  const person = roster.find(({ id }) => id === body.staff?.id)!;
  expect(label).toContain(text.t(person.surname));
  expect(label).toContain(
    text.t(content.facilities![0]!.traces!.staff![Number(person.job)]!.title),
  );
  const locker = objects.find(
    ({ object, staff }) => object === "object.staffLocker" && staff?.id === person.id,
  )!;
  const target = locker.position!;
  const direction = DIRECTIONS.find((direction) => {
    const stand = step(target, direction);
    return tileAt(content, location, stand)?.passable && game.actorAt(stand) === undefined;
  })!;
  const stand = step(target, direction);
  const toward = DIRECTIONS.find((direction) => {
    const next = step(stand, direction);
    return next.x === target.x && next.y === target.y;
  })!;
  run(game, { ...hero, type: "dev.teleport", to: stand });
  const search = resolveBump(game.state, content, game.actorAt, hero.actor, toward);
  expect(search).toEqual({ ...hero, type: "interact", target: locker.id });
  const term = new MemoryTerminal(80, 25);
  const stack = new ScreenStack(term, (render) => render());
  stack.push(createWorldScreen(stack, game, content, text));
  const name = staffInitials(content, text, assignment, person);
  stack.handle({ type: "inspect" });
  stack.handle({ type: "move", direction: toward });
  expect(term.toText()).toContain("ЛИЧНЫЙ ШКАФЧИК");
  expect(term.toText()).toContain(name);
  expect(term.toText()).not.toContain("Не заперт");
  stack.handle({ type: "inspect" });
  stack.handle({ type: "move", direction: toward });
  expect(game.state.core.interaction).toEqual({ kind: "transfer", npcId: locker.id });
  expect(term.toText().split("\n")[0]).toContain(`ЛИЧНЫЙ ШКАФЧИК · ${name.toUpperCase()}`);
  run(game, { ...hero, type: "endInteraction" });
  run(game, { ...hero, type: "dev.teleport", to: body.position! });
  const lookup = new ScreenStack(term, (draw) => draw());
  lookup.push(createWorldScreen(lookup, game, content, text));
  const heroColumn = () =>
    term
      .toText()
      .split("\n")
      .find((line) => line.includes("@"))!
      .indexOf("@");
  const originalX = heroColumn();
  lookup.handle({ type: "inspect" });
  const info = () => term.toText().split("\n")[term.rows - 4]!;
  expect(term.toText()).toContain("ОСТАНКИ");
  expect(info()).toMatch(/^\s*$/u);
  expect(info()).not.toContain(text.t(person.surname));
  expect(term.toText()).toContain(text.t(person.surname).toUpperCase());
  expect(heroColumn()).toBe(originalX);
  const row = term
    .toText()
    .split("\n")
    .findIndex((line) => line.includes("@"));
  const cell = { x: originalX, y: row };
  const frame = term.toText();
  for (let i = 0; i < 3; i += 1) {
    lookup.handle({ type: "pointer", kind: "move", cell });
    expect(term.toText()).toBe(frame);
  }
  lookup.handle({ type: "cancel" });
  expect(heroColumn()).toBe(originalX);
  expect(term.toText()).not.toContain("ДОПУСК 1");
  run(game, { ...hero, type: "interact", target: body.id });
  expect(game.state.core.interaction).toEqual({ kind: "transfer", npcId: body.id });
  expect(body.inventory?.items).toContainEqual(
    expect.objectContaining({ templateId: "item.staffBadge", staff: locker.staff }),
  );
  const badge = body.inventory!.items.find(({ templateId }) => templateId === "item.staffBadge")!;
  run(game, {
    ...hero,
    type: "transferItems",
    target: body.id,
    buy: [{ item: badge.id, count: 1 }],
    sell: [],
  });
  run(game, { ...hero, type: "endInteraction" });
  lookup.handle({ type: "inspect" });
  expect(term.toText()).not.toContain("ДОПУСК 1");
  lookup.handle({ type: "cancel" });
  const wrongBadge = game.snapshot();
  const altered = wrongBadge.locations.find(({ id }) => id === location.id)!.entities[body.id]!;
  const different = roster.find((other) => other.id !== person.id)!;
  altered.inventory!.items.push({
    ...badge,
    id: wrongBadge.core.nextId++,
    staff: { ...badge.staff!, id: different.id },
  });
  const wrongGame = loadGame(wrongBadge, content);
  const check = new ScreenStack(term, (draw) => draw());
  check.push(createWorldScreen(check, wrongGame, content, text));
  check.handle({ type: "inspect" });
  expect(term.toText()).not.toContain("таб. №");
  expect(info()).not.toContain(text.t(person.surname));
  run(game, { ...hero, type: "dev.teleport", to: stand });
  run(game, { ...hero, type: "drop", item: badge.id, count: 1 });
  const badgeText = "таб. №";
  const badgeStack = new ScreenStack(term, (render) => render());
  badgeStack.push(createWorldScreen(badgeStack, game, content, text));
  badgeStack.handle({ type: "inspect" });
  expect(term.toText()).toContain(badgeText);
  expect(term.toText()).toContain("ДОПУСК 1");
  badgeStack.handle({ type: "inspect" });
  badgeStack.handle({ type: "interact" });
  // The remains lie beside the badge: Space looks at the badge underfoot.
  if (term.toText().includes("Пробел — здесь")) {
    badgeStack.handle({ type: "wait" });
  }
  expect(game.state.core.interaction).toBeUndefined();
  expect(term.cellAt(0, 0)?.layers).toContainEqual({ color: "restDark", opacity: 0.65 });
  expect(term.toText()).toContain("ДОПУСК 1");
  expect(term.toText()).toContain(text.t(person.surname).toUpperCase());
  expect(term.toText()).toContain(
    text.t(person.name) + " " + text.t(assignment.incident!.people[person.id]!.patronymic!),
  );
  const room = location.facility!.rooms[person.work.room]!;
  expect(term.toText()).toContain(text.t(content.roomRoles![room.role]!.nameKey));
  const startY = Math.floor((term.rows - BADGE_SIZE.height) / 2);
  const startX = Math.floor((term.cols - BADGE_SIZE.width) / 2);
  expect(
    term
      .toText()
      .split("\n")
      .slice(startY, startY + BADGE_SIZE.height)
      .map((line) => line.slice(startX, startX + BADGE_SIZE.width))
      .join("\n"),
  ).toMatchInlineSnapshot(`
    "┌────────────────────────────────────┐
    │                           ДОПУСК 1 │
    │ ▀▀▀▀▀▀▀▀ ГРИГОРЯН                  │
    │ ▀▀▀▀▀▀▀▀ Лариса Петровна           │
    │ ▀▀▀▀▀▀▀▀ охрана уровня 1           │
    │ ▀▀▀▀▀▀▀▀ таб. № 0890               │
    │ ▀▀▀▀▀▀▀▀ Кабинет                   │
    │  █▌▐▌▌▐▌█▌██▐  ▐   █▐▐  ▌▐█▐▌▌█ ▐▌ │
    └────────────────────────────────────┘"
  `);
  expect(term.toText()).toMatch(/таб\. № 0\d{3}/);
  badgeStack.handle({ type: "cancel" });
  expect(term.toText()).not.toContain("ДОПУСК 1");
});

it("keeps the maintenance roster and a former employee's badge through travel, death and saves", () => {
  const seed = "beta";
  const game = factory(seed);
  const preview = prepareDungeonPreviews(content, generatedDungeons, "lab", seed);
  const shapes = new Set<string>();
  for (const depth of preview.depths) {
    const { definition } = preview.floor(depth)!;
    const { width, height } = definition.source;
    for (const size of [width, height]) {
      expect(size).toBeGreaterThanOrEqual(100);
      expect(size).toBeLessThanOrEqual(120);
    }
    shapes.add(`${width}x${height}`);
    expect(game.state.core.world!.locations[definition.id]).toMatchObject({
      source: definition.source,
    });
  }
  expect(shapes.size).toBeGreaterThan(1);

  const floor = preview.floor(4)!;
  run(game, { ...hero, type: "dev.goto", location: floor.definition.id });
  const { location } = game.state;
  const map = location.facility!;
  expect(new Set(map.rooms.map(({ zone }) => zone))).toEqual(
    new Set(["living", "work", "technical"]),
  );
  const area = (role: string) =>
    map.rooms.reduce((sum, room) => sum + (room.zone === role ? room.cells.length : 0), 0);
  const roster = game.state.core.world!.facilities!.research!.traces!.staff;
  const researchers = roster.filter(({ id }) => id.startsWith("shift-4-lab-"));
  const service = roster.filter(({ id }) => id.startsWith("shift-4-support-"));
  expect(service.length).toBe(
    Math.round((researchers.length * area("technical") * 0.8) / area("work")),
  );
  expect(service.length).toBeGreaterThan(0);
  for (const { id, cabin, work } of service) {
    expect(map.rooms[cabin.room]).toMatchObject({ zone: "technical", role: "serviceLockerRoom" });
    expect(map.rooms[work.room]?.zone).toBe("technical");
    expect(Object.values(location.entities)).toContainEqual(
      expect.objectContaining({
        object: "object.staffLocker",
        staff: { facility: "research", id },
      }),
    );
  }

  const mutant = Object.values(location.entities).find(
    ({ actor, staff }) =>
      actor && staff && roster.some(({ id, fate }) => id === staff.id && fate === "wanders"),
  )!;
  const badge = mutant.inventory!.items.find(({ templateId }) => templateId === "item.staffBadge")!;
  expect(badge.staff).toEqual(mutant.staff);
  const saved = decodeSave(encodeSave("maintenance", game.snapshot()), content);
  expect(saved.ok).toBe(true);
  if (saved.ok) {
    const loaded = loadGame(saved.value.snapshot, content, { allowDevCommands: true });
    expect(loaded.snapshot()).toEqual(game.snapshot());
    const original = badgeCard(game, content, text, badge)!;
    expect(badgeCard(loaded, content, text, badge)).toEqual(original);
    run(loaded, { ...hero, type: "dev.goto", location: "location.research.1" });
    expect(badgeCard(loaded, content, text, badge)).toEqual(original);
  }
  run(game, { ...hero, type: "dev.setHealth", target: mutant.id, hp: 0 });
  const dropped = game.state.location.entities[badge.id]!;
  expect(dropped.item).toEqual(badge);
  run(game, { ...hero, type: "dev.teleport", to: dropped.position! });
  run(game, { ...hero, type: "pickUp", item: badge.id });

  const term = new MemoryTerminal(110, 26);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(
    createInventoryScreen({
      stack,
      game,
      content,
      text,
      submit: (command) => game.execute(command),
    }),
  );
  expect(term.toText()).toContain("ПРОПУСКА · 1");
  const previewText = term.toText();
  expect(previewText).toContain("ДОПУСК 4");
  const barcode = previewText.match(/│ ([▐▌█ ]{34}) │/)?.[1];
  expect(barcode).toMatch(/[▐▌█]/);
  stack.handle({ type: "confirm" });
  expect(game.state.core.interaction).toBeUndefined();
  expect(term.cellAt(0, 0)?.layers).toHaveLength(1);
  expect(term.toText()).toContain(barcode);
  stack.handle({ type: "cancel" });
  expect(term.toText()).toBe(previewText);
  term.resize(80, 25);
  stack.handle({ type: "confirm" });
  expect(term.toText()).toContain("ДОПУСК 4");
  expect(term.toText()).toContain(barcode);
});

it.each(generatedDungeons)(
  "generates a coherent $id for 300 seeds",
  { tags: "slow", timeout: 180_000 },
  (definition) => {
    const { source, entry, exits, id } = definition;
    const { width, height, depth } = source;
    const theme = themes[source.theme]!;
    const hashes = new Set<string>();
    for (let seed = 0; seed < 300; seed += 1) {
      const make = () => generateDungeon(definition, theme, new Rng(createRngState(String(seed))));
      const { tiles, doors, entities, graph, locks, danger } = make();
      const fail = (message: string) => {
        throw new Error(`${id}, seed ${seed}: ${message}`);
      };
      const floor = (cell: number) => depotContent.tiles[tiles[cell]!]?.passable;
      const traversable = (cell: number) =>
        floor(cell) || doors[cell] !== undefined || tiles[cell] === theme.cache?.wall;
      const reachable = reachableCells(source, entry, traversable);
      if (
        tiles.length !== width * height ||
        !tiles.every((_, cell) => traversable(cell) === reachable.has(cell))
      ) {
        fail("disconnected terrain");
      }
      if (exits.some(({ position }) => !floor(cellIndex(position, width)))) {
        fail("exit in a wall");
      }
      const repeated = make();
      if (
        tiles.join(",") !== repeated.tiles.join(",") ||
        JSON.stringify(entities) !== JSON.stringify(repeated.entities) ||
        JSON.stringify(doors) !== JSON.stringify(repeated.doors)
      ) {
        fail("seed did not reproduce the layout");
      }
      hashes.add(tiles.join(","));
      const blockers = new Set(
        Object.values(entities)
          .filter(
            ({ terminal, object }) => terminal !== undefined || (object && object === theme.barrel),
          )
          .map(({ position }) => cellIndex(position!, width)),
      );
      const triggerPath = reachableCells(
        source,
        entry,
        (cell) =>
          (floor(cell) || !!doors[cell]) && doors[cell]?.locked !== true && !blockers.has(cell),
      );
      if (
        source.kind === "facility" &&
        (locks.length !== 2 ||
          exits.some(({ position }) => !triggerPath.has(cellIndex(position, width))))
      ) {
        fail("locked route or missing control");
      }
      for (const { door, control } of locks) {
        if (
          !doors[door]?.locked ||
          !cardinalCells(source, control).some((cell) => triggerPath.has(cell))
        ) {
          fail("inaccessible lock control");
        }
      }
      for (const door of Object.keys(doors).map(Number)) {
        const ends = cardinalCells(source, door).filter(traversable);
        if (
          ends.length !== 2 ||
          !graph.openings.some(
            ({ position, door: portal }) => portal && cellIndex(position, width) === door,
          )
        ) {
          fail("door without two connected sides");
        }
      }

      let area = 0;
      const assigned = new Set<number>();
      const adjacency = graph.sections.map(() => new Set<number>());
      for (const { a, b, position } of graph.openings) {
        const cell = cellIndex(position, width);
        if (
          a === b ||
          !reachable.has(cell) ||
          !cardinalCells(source, cell).some((next) => [a, b].includes(graph.byCell[next]!))
        ) {
          fail("invalid graph opening");
        }
        adjacency[a]!.add(b);
        adjacency[b]!.add(a);
      }
      const distances = new Map([[graph.byCell[cellIndex(entry, width)]!, 0]]);
      for (const [section, distance] of distances) {
        for (const neighbor of adjacency[section]!) {
          if (!distances.has(neighbor)) {
            distances.set(neighbor, distance + 1);
          }
        }
      }
      for (const section of graph.sections) {
        area += section.area;
        if (
          section.area !== section.cells.length ||
          section.distance !== distances.get(section.id)
        ) {
          fail("invalid graph section");
        }
        for (const point of section.cells) {
          const cell = cellIndex(point, width);
          if (assigned.has(cell) || graph.byCell[cell] !== section.id || !reachable.has(cell)) {
            fail("cell belongs to the wrong section");
          }
          assigned.add(cell);
        }
      }
      if (area !== reachable.size) {
        fail("missing graph cells");
      }

      let rounds = 0;
      let actualDanger = 0;
      const sites = new Set([
        cellIndex(entry, width),
        ...exits.map(({ position }) => cellIndex(position, width)),
      ]);
      for (const { position, templateId, item } of Object.values(entities)) {
        const cell = cellIndex(position!, width);
        if (!floor(cell) || sites.has(cell)) {
          fail("entity in a wall, exit or occupied cell");
        }
        sites.add(cell);
        if (templateId) {
          const spawn = [...theme.creatures, theme.boss].find(
            (candidate) => candidate?.id === templateId,
          );
          actualDanger += spawn?.cost ?? Infinity;
          if (
            content.creatures[templateId]?.startingItems?.some(
              (item) =>
                ["item.ammo", "item.shell", "item.rocket"].includes(item.templateId) ||
                ("loaded" in item && Number(item.loaded) > 0),
            )
          ) {
            fail("extra ammo in enemy inventory");
          }
        }
        if (item && theme.loot.some(({ id, ammo }) => id === item.templateId && ammo)) {
          rounds += item.count;
        }
      }
      if (
        rounds > theme.ammo ||
        actualDanger !== danger ||
        danger > theme.danger.base + (depth - 1) * theme.danger.perFloor
      ) {
        fail("spawn budget exceeded");
      }
    }
    expect(hashes.size).toBe(300);
  },
);

it("generates the biggest floor with room to spare in the turn budget", { tags: "slow" }, () => {
  const definition = generatedDungeons.find(({ id }) => id === "location.research.4")!;
  const theme = themes[definition.source.theme]!;
  generateDungeon(definition, theme, new Rng(createRngState("warmup")));
  const times = Array.from({ length: 10 }, (_, seed) => {
    const rng = new Rng(createRngState(String(seed)));
    const started = performance.now();
    generateDungeon(definition, theme, rng);
    return performance.now() - started;
  });
  expect(times.sort((a, b) => a - b)[5]).toBeLessThan(100);
});

it("travels from the atlas to every lab floor and replays the saved return trip", () => {
  const game = factory("research-travel");
  run(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  run(game, { ...hero, type: "dev.goto", location: overworld.id });
  const site = game.state.core.world!.sites!["site.research"]!;
  run(game, { ...hero, type: "dev.teleport", to: site.position });
  run(game, { ...hero, type: "travel" });
  const visitExit = (game: Game, kind: "down" | "up" | "overworld") => {
    const exit = Object.values(game.state.location.exits ?? {}).find((exit) => exit.kind === kind)!;
    run(game, { ...hero, type: "dev.killGroup", scope: "all" });
    const { location, core } = game.state;
    let here = location.entities[hero.actor]!.position!;
    const fixtures = new Set(
      Object.values(location.entities).flatMap(({ position, terminal, object }) =>
        position && (terminal || object === "object.explosiveBarrel")
          ? [cellIndex(position, location.width)]
          : [],
      ),
    );
    const route = findPath(
      location,
      here,
      exit.position,
      (point) => {
        const door = doorAt(location, point);
        return (
          !fixtures.has(cellIndex(point, location.width)) &&
          (door
            ? door.open || (!door.locked && powered(location, door.powered, core.world))
            : tileAt(depotContent, location, point)?.passable === true)
        );
      },
      location.tiles.length,
    );
    expect(route).toBeDefined();
    for (const direction of route!) {
      here = step(here, direction);
      if (doorAt(location, here)?.open === false) {
        run(game, { ...hero, type: "openDoor", target: here });
      }
      run(game, { ...hero, type: "move", direction });
      expect(game.state.location.entities[hero.actor]?.position).toEqual(here);
    }
    run(game, { ...hero, type: "travel" });
    expect(game.state.location.id).toBe(exit.destination);
    expect(game.state.location.entities[hero.actor]?.position).toEqual(exit.arrival);
  };
  for (let floor = 1; floor < 4; floor += 1) {
    expect(game.state.location.id).toBe(`location.research.${floor}`);
    visitExit(game, "down");
  }
  expect(game.state.location.id).toBe("location.research.4");
  expect(
    Object.values(game.state.location.entities).some(
      ({ templateId }) => templateId === "creature.heavyCyborg",
    ),
  ).toBe(true);
  const saved = decodeSave(encodeSave("lab four", game.snapshot()), depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const restored = loadGame(saved.value.snapshot, depotContent, { allowDevCommands: true });
  for (const current of [game, restored]) {
    for (let floor = 4; floor > 1; floor -= 1) {
      visitExit(current, "up");
    }
    visitExit(current, "overworld");
  }
  expect(restored.snapshot()).toEqual(game.snapshot());
});

it("unlocks a generated vault with the code from its mail and opens the other door with its lever", () => {
  const game = factory("generated-locks");
  run(game, { ...hero, type: "dev.setInvulnerable", enabled: true });
  run(game, { ...hero, type: "dev.goto", location: "location.ship" });
  const { location } = game.state;
  const objects = Object.values(location.entities);
  const by = (position: NonNullable<(typeof objects)[number]["position"]>) =>
    cardinalCells(location, cellIndex(position, location.width))
      .map((cell) => cellPoint(cell, location.width))
      .find(
        (point) =>
          tileAt(depotContent, location, point)?.passable && game.actorAt(point) === undefined,
      )!;
  const [keypadCell, keypad] = Object.entries(location.doors!).find(([, door]) => door.codeLock)!;
  const code = game.state.core.flags?.[keypad.codeLock!.codeKey];
  expect(code).toMatch(/^\d{4}$/u);
  const terminal = objects.find(
    ({ terminal }) =>
      terminal && content.terminals?.[terminal]?.mail.some(({ id }) => id === "access"),
  )!;
  run(game, { ...hero, type: "dev.teleport", to: by(terminal.position!) });
  run(game, { ...hero, type: "interact", target: terminal.position! });
  const mail = content.terminals?.[terminal.terminal!]?.mail.find(({ id }) => id === "access");
  if (!mail) {
    throw new Error("Missing vault access mail.");
  }
  expect(scriptText(text, depotContent, game.state, mail)).toContain(String(code));
  run(game, { ...hero, type: "endInteraction" });
  const keypadAt = cellPoint(Number(keypadCell), location.width);
  run(game, { ...hero, type: "dev.teleport", to: by(keypadAt) });
  run(game, { ...hero, type: "interact", target: keypadAt });
  for (const digit of String(code)) {
    run(game, { ...hero, type: "keypadPress", digit: Number(digit) });
  }
  run(game, { ...hero, type: "keypadSubmit" });
  expect(doorAt(game.state.location, keypadAt)?.open).toBe(true);
  run(game, { ...hero, type: "endInteraction" });
  const lever = objects.find(({ object }) => object === "object.facilityLever")!;
  const leverDoor = Object.entries(location.doors!).find(
    ([, door]) => door.tag === "facility.maintenance",
  )!;
  run(game, { ...hero, type: "dev.teleport", to: by(lever.position!) });
  run(game, { ...hero, type: "interact", target: lever.position! });
  expect(doorAt(game.state.location, cellPoint(Number(leverDoor[0]), location.width))?.open).toBe(
    true,
  );
});

it("adds the new sites to a version 26 atlas and retains explored terrain", () => {
  const game = factory("old-dungeons");
  run(game, { ...hero, type: "dev.goto", location: "location.lab.1" });
  run(game, { ...hero, type: "dev.goto", location: overworld.id });
  const snapshot = game.snapshot();
  const world = snapshot.core.world!;
  const ids = new Set(generatedDungeons.map(({ id }) => id));
  for (const id of ids) {
    delete world.locations[id];
  }
  for (const site of overworld.additionalSites) {
    delete world.sites?.[site.id];
  }
  const omitNewExits = <T extends { destination: string }>(list: readonly T[]) =>
    list.filter(({ destination }) => !ids.has(destination));
  const atlas = world.locations[overworld.id]!;
  world.locations[overworld.id] = { ...atlas, exits: omitNewExits(atlas.exits) };
  const depotDefinition = world.locations["location.depot"]!;
  world.locations[depotDefinition.id] = {
    ...depotDefinition,
    exits: omitNewExits(depotDefinition.exits),
  };
  const savedDepot = snapshot.locations.find(({ id }) => id === depotDefinition.id);
  if (savedDepot) {
    savedDepot.exits = Object.fromEntries(
      Object.entries(savedDepot.exits ?? {}).filter(([, { destination }]) => !ids.has(destination)),
    );
  }
  const map = snapshot.locations.find(({ id }) => id === overworld.id)!;
  map.exits = Object.fromEntries(
    Object.entries(map.exits ?? {}).filter(([, { destination }]) => !ids.has(destination)),
  );
  const previous = encodeSave("before the new dungeons", snapshot).replace(
    `"saveVersion":${SAVE_VERSION}`,
    '"saveVersion":26',
  );
  const saved = decodeSave(previous, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const original = saved.value.snapshot;
  const upgraded = upgradeDepotSave(original);
  expect(Object.keys(upgraded.core.world!.sites!)).toEqual(
    expect.arrayContaining(["site.sewer", "site.research", "site.ship"]),
  );
  expect(upgraded.core.world!.sites).toMatchObject(original.core.world!.sites!);
  for (const map of original.locations) {
    expect(upgraded.locations.find(({ id }) => id === map.id)).toMatchObject({
      tiles: map.tiles,
      explored: map.explored,
      entities: map.entities,
    });
  }
  expect(upgradeDepotSave(upgraded)).toBe(upgraded);
  expect(decodeSave(encodeSave("upgraded", upgraded), depotContent).ok).toBe(true);
});

it("prints the same seeded previews from the console without changing game state", async () => {
  const game = factory("dungeon-previews");
  const original = game.snapshot();
  const output = vi.fn();
  const console = createConsoleCommands({
    content: depotContent,
    text,
    activeGame: () => game,
    execute: run,
    output,
    clear: () => {},
    actorUnderPointer: () => undefined,
    setChannel: () => {},
    replaySave: () => {},
    replayLoad: async () => false,
  });
  for (const [command, name] of [
    ["gen sewer", "Коллектор"],
    ["gen lab 4", "Исследовательский комплекс"],
    ["gen ship", "Обломки корабля"],
  ] as const) {
    output.mockClear();
    await console.run(command);
    expect(output.mock.calls[0]?.[0]).toContain(name);
    const preview = [...output.mock.calls];
    output.mockClear();
    await console.run(command);
    expect(output.mock.calls).toEqual(preview);
  }
  await console.run("gen lab 5");
  expect(output).toHaveBeenLastCalledWith(expect.stringContaining("gen lab [depth]"));
  expect(game.snapshot()).toEqual(original);
});

it("reads both new generator source tags from a portable save", () => {
  const saved = decodeSave(v27, depotContent);
  if (!saved.ok) {
    throw new Error(saved.reason);
  }
  const world = saved.value.snapshot.core.world!;
  expect(world.locations["location.sewer"]?.source.kind).toBe("maze");
  expect(world.locations["location.ship"]?.source.kind).toBe("facility");
  expect(decodeSave(encodeSave(saved.value.name, saved.value.snapshot), depotContent)).toEqual(
    saved,
  );
  const malformed = v27.replace('"passageWidth": 1', '"passageWidth": 0');
  expect(decodeSave(malformed, depotContent)).toEqual({ ok: false, reason: "save.invalid" });
  const old = decodeSave(v26, depotContent);
  if (old.ok) {
    const updated = upgradeDepotSave(old.value.snapshot);
    expect(updated.core.world?.sites).toEqual(old.value.snapshot.core.world?.sites);
    expect(updated.locations[0]?.tiles).toEqual(old.value.snapshot.locations[0]?.tiles);
  }
});
