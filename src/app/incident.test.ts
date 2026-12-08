import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { cellIndex } from "../sim/core/grid";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { facilityTemplate, powered } from "../sim/world/facility";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { dispatchSender, scriptText } from "../ui/script-text";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createReadableScreen } from "../ui/screens/readable-screen";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(JSON.stringify({ command, reason: result.reason }));
  }
  return result.events;
}

it("uses one seeded chronology and leaves consistent route evidence across the complex", () => {
  const outcomes = new Set<string>();
  const scenarios = new Set<string>();
  for (const seed of ["alpha", "beta", "gamma", "delta"]) {
    const previews = prepareDungeonPreviews(content, generatedDungeons, "lab", seed);
    const first = previews.floor(1)!;
    const plan = first.plan!.traces!;
    const history = plan.incident!;
    scenarios.add(history.scenario);
    expect(content.calendar!.year - history.start.year).toBeGreaterThanOrEqual(1);
    expect(content.calendar!.year - history.start.year).toBeLessThanOrEqual(3);
    expect(history.events.map(({ phase }) => phase)).toEqual([
      "intrusion",
      "alarm",
      "defense",
      "power",
      "power",
      "evacuation",
      "signal",
    ]);
    expect(history.events.map(({ minute }) => minute)).toEqual(
      [...history.events].sort((a, b) => a.minute - b.minute).map(({ minute }) => minute),
    );
    const participants = history.pairs.flatMap(({ first, second }) => [first, second]);
    expect(new Set(participants).size).toBe(participants.length);
    expect(participants.length).toBeLessThan(Object.keys(history.people).length);
    const jobs = facilityTemplate(content, first.definition.id)!.traces!.staff!;
    for (const { first, second, relation } of history.pairs) {
      const a = plan.staff.find(({ id }) => id === first)!;
      const b = plan.staff.find(({ id }) => id === second)!;
      expect(a.work.level).toBe(b.work.level);
      if (relation === "supervision") {
        expect(jobs[Number(a.job)]!.rank).toBeGreaterThan(jobs[Number(b.job)]!.rank!);
        expect(a.id.split("-")[2]).toBe(b.id.split("-")[2]);
      }
    }
    for (const depth of previews.depths) {
      const floor = previews.floor(depth)!;
      const { id, source } = floor.definition;
      const routes = floor.facility!.traces!.routes!;
      const people = plan.staff.filter(
        (person) => person.work.level === id && history.people[person.id],
      );
      expect(routes).toHaveLength(people.length);
      const entities = Object.values(floor.entities);
      const stained = new Set<number>();
      for (const route of routes) {
        const member = people.find(({ id }) => id === route.staff)!;
        outcomes.add(route.outcome);
        const witness = entities.find(
          ({ actor, object, staff }) =>
            (actor || object === content.traces.materials.remains) && staff?.id === route.staff,
        );
        if (route.outcome === "escaped") {
          expect(member.fate).toBe("left");
          expect(witness).toBeUndefined();
        } else {
          stained.add(route.end);
          expect(cellIndex(witness!.position!, source.width)).toBe(route.end);
          expect(witness!.inventory?.items.some(({ staff }) => staff?.id === route.staff)).toBe(
            true,
          );
          expect(!!witness!.actor).toBe(route.outcome === "turned");
        }
        for (const { kind, cell } of route.events) {
          if (kind === "wound") {
            stained.add(cell);
            expect(floor.blood?.[cell]).toBeDefined();
          } else {
            expect(
              entities.some(
                ({ item, position }) => item && cellIndex(position!, source.width) === cell,
              ),
            ).toBe(true);
          }
        }
      }
      expect(new Set(Object.keys(floor.blood ?? {}).map(Number))).toEqual(stained);
      for (const { level, circuit } of history.events) {
        if (level === id && circuit) {
          expect(floor.power?.[circuit]).toBe(false);
          expect(entities.some(({ controls }) => controls?.circuit === circuit)).toBe(true);
        }
      }
      const log = entities.find(({ item }) => item?.readable?.template === "incidentLog");
      expect(log?.item?.readable?.dispatches).toHaveLength(history.events.length);
    }
    const again = prepareDungeonPreviews(content, generatedDungeons, "lab", seed).floor(1)!;
    expect(again.plan?.traces?.incident).toEqual(history);
    expect(again.facility?.traces?.routes).toEqual(first.facility?.traces?.routes);
  }
  expect(scenarios).toEqual(new Set(["breach", "service"]));
  expect(outcomes).toEqual(new Set(["escaped", "enRoute", "shelter", "defense", "turned"]));
});

it("reads dispatches and quoted terminal replies and preserves the opened PDA and chronology in a save", () => {
  const game = createDepotGame("beta", { allowDevCommands: true });
  run(game, { type: "dev.goto", actor: 1, location: "location.research.1" });
  const state = game.state;
  const devices = Object.values(state.location.entities);
  const terminal = devices.find(({ recordedMail }) => recordedMail?.some(({ quote }) => quote))!;
  const reply = terminal.recordedMail!.find(({ quote }) => quote)!;
  expect(dispatchSender(text, content, state, reply)).not.toMatch(/incident\.|trace\./u);
  expect(scriptText(text, content, state, reply.quote!)).not.toMatch(
    /incident\.|trace\.|\{[^}]+\}/u,
  );
  if (!powered(state.location, terminal.powered, state.core.world)) {
    const control = devices.find(
      ({ controls }) => controls?.circuit === terminal.powered?.circuit,
    )!;
    run(game, { type: "dev.teleport", actor: 1, to: control.position! });
    run(game, { type: "interact", actor: 1, target: control.id });
  }
  run(game, { type: "dev.teleport", actor: 1, to: terminal.position! });
  run(game, { type: "interact", actor: 1, target: terminal.id });
  const read = run(game, { type: "terminalReadMail", actor: 1, mail: reply.id });
  expect(read).toContainEqual(
    expect.objectContaining({ type: "terminalMailRead", mail: reply.id }),
  );
  run(game, { type: "endInteraction", actor: 1 });

  const pda = devices.find(({ item }) => item?.readable?.template === "incidentPda")!;
  run(game, { type: "dev.teleport", actor: 1, to: pda.position! });
  run(game, { type: "read", actor: 1, target: pda.id });
  const view = new MemoryTerminal(92, 26);
  createReadableScreen(game, content, text, (command) => game.execute(command)).render(view);
  view.flush();
  expect(view.toText().toLocaleLowerCase("ru")).toContain("переписка смены");
  expect(view.toText()).toMatch(/\d\d:\d\d/u);
  expect(view.toText()).not.toMatch(/trace\.|incident\.|\{[^}]+\}/u);

  const saved = encodeSave("Incident documents", game.snapshot());
  const decoded = decodeSave(saved, content);
  expect(decoded.ok).toBe(true);
  if (decoded.ok) {
    expect(loadGame(decoded.value.snapshot, content).snapshot()).toEqual(game.snapshot());
  }
  expect(decodeSave(saved.replace('"phase":"alarm"', '"phase":"impossible"'), content).ok).toBe(
    false,
  );
});
