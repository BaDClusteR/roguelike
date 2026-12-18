import { expect, it } from "vitest";
import { depotContent as content } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import type { Command } from "../sim/commands/command";
import { pdaSitePrefix } from "../sim/world/pda";
import { incidentMinute, shiftCallout } from "../sim/world/incident";
import { cellIndex } from "../sim/core/grid";
import { MAIN_CIRCUIT } from "../sim/world/facility";
import { loadGame } from "../sim/game";
import type { Game } from "../sim/game";
import { decodeSave, encodeSave } from "../sim/save/codec";
import { facilityTemplate, powered } from "../sim/world/facility";
import { prepareDungeonPreviews } from "../sim/world/generators/preview";
import { dispatchSender, scriptText } from "../ui/script-text";
import { MemoryTerminal } from "../ui/memory-terminal";
import { createReadableScreen } from "../ui/screens/readable-screen";
import { createWorldScreen } from "../ui/screens/world-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import { createDepotGame } from "./new-game";

const text = createTranslator("ru", ruMessages, ruLexicon);

function minuteOf({ day, hour, minute }: { day: number; hour: number; minute: number }): number {
  return (day * 24 + hour) * 60 + minute;
}

function run(game: Game, command: Command) {
  const result = game.execute(command);
  if (!result.ok) {
    throw new Error(JSON.stringify({ command, reason: result.reason }));
  }
  return result.events;
}

it("opens the laboratory from the depot and presents the floor log as a single system letter", () => {
  const game = createDepotGame("alpha", { allowDevCommands: true });
  const stairs = Object.values(game.state.location.exits ?? {}).find(
    ({ destination }) => destination === "location.research.1",
  )!;
  run(game, { type: "dev.teleport", actor: 1, to: stairs.position });
  run(game, { type: "travel", actor: 1 });
  const { location } = game.state;
  expect(location.id).toBe("location.research.1");
  expect(location.entities[1]?.position).toEqual(stairs.arrival);
  const journal = Object.values(location.entities).find(
    ({ terminal }) => terminal === "terminal.incidentJournal",
  )!;
  run(game, { type: "dev.teleport", actor: 1, to: journal.position! });
  run(game, { type: "interact", actor: 1, target: journal.id });
  const term = new MemoryTerminal(100, 28);
  const stack = new ScreenStack(term, (draw) => draw());
  stack.push(createWorldScreen(stack, game, content, text));
  expect(term.toText()).toContain("Системный журнал");
  expect(term.toText()).toContain("ОТ: Система");
  expect(term.toText()).toMatch(/\d\d:\d\d +Объявлена тревога/u);
  expect(term.toText()).toMatch(/\d\d:\d\d +Вторжение на этаж/u);
  run(game, { type: "endInteraction", actor: 1 });
  run(game, { type: "dev.teleport", actor: 1, to: stairs.arrival });
  run(game, { type: "travel", actor: 1 });
  expect(game.state.location.id).toBe("location.depot");
});

it(
  "uses one seeded chronology and leaves consistent route evidence across the complex",
  { tags: "slow" },
  () => {
    const outcomes = new Set<string>();
    const scenarios = new Set<string>();
    const branches = new Set<string>();
    for (const seed of ["alpha", "beta", "gamma", "delta"]) {
      const previews = prepareDungeonPreviews(content, generatedDungeons, "lab", seed);
      const first = previews.floor(1)!;
      const plan = first.plan!.traces!;
      const numbers = new Set<number>();
      const site = pdaSitePrefix(content, seed, first.definition.id, []);
      const serials = (floor: typeof first) =>
        Object.values(floor.entities).flatMap((entity) =>
          [
            entity.readable,
            entity.item?.readable,
            ...(entity.inventory?.items.map((item) => item.readable) ?? []),
          ]
            .filter((doc) => doc && content.traces.documents[doc.template]?.media === "device")
            .map((doc) => doc!.device!.inventoryNumber!),
        );
      const history = plan.incident!;
      scenarios.add(history.scenario);
      expect(content.calendar!.year - history.start.year).toBeGreaterThanOrEqual(1);
      expect(content.calendar!.year - history.start.year).toBeLessThanOrEqual(26);
      expect(history.events[0]).toMatchObject({
        phase: "intrusion",
        level: "location.research.3",
        minute: 0,
      });
      expect(incidentMinute(history, "location.research.1", "intrusion")).toBeGreaterThan(
        incidentMinute(history, "location.research.2", "intrusion"),
      );
      const offShift = new Set(history.pairs.filter(shiftCallout).map(({ first }) => first));
      expect(history.events.filter(({ phase }) => phase === "economy")).toHaveLength(
        previews.depths.length,
      );
      expect(history.events.filter(({ phase }) => phase === "mainPower")).toHaveLength(1);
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
        for (const number of serials(floor)) {
          expect(Math.floor(number / 10000)).toBe(site);
          expect(numbers.has(number)).toBe(false);
          numbers.add(number);
        }
        const routes = floor.facility!.traces!.routes!;
        const people = plan.staff.filter(
          (person) =>
            person.work.level === id && history.people[person.id] && !offShift.has(person.id),
        );
        expect(routes).toHaveLength(people.length);
        const entities = Object.values(floor.entities);
        const localHistory = history.events.filter(({ level }) => level === id);
        if (depth !== 3) {
          expect(incidentMinute(history, id, "alarm")).toBeLessThan(
            incidentMinute(history, id, "intrusion"),
          );
        } else {
          expect(
            floor.facility?.rooms.some(
              ({ role, zone }) => role === "cells" && zone === "containment",
            ),
          ).toBe(true);
          expect(
            floor.facility?.traces?.events.some(
              ({ kind, room }) =>
                kind === "breach" && floor.facility?.rooms[room]?.role === "cells",
            ),
          ).toBe(true);
        }
        const log = entities.find(({ terminal }) => terminal === "terminal.incidentJournal")!;
        expect(log.recordedMail?.filter(({ id }) => id.startsWith("incident.log."))).toHaveLength(
          localHistory.length,
        );
        expect(
          log.recordedMail
            ?.filter(({ id }) => id.startsWith("incident.log."))
            .map(({ textKey }) => textKey),
        ).toEqual(
          localHistory.map(({ phase, minute }) =>
            phase === "intrusion"
              ? `incident.phase.intrusion.${minute === 0 ? "breach" : "spread"}`
              : `incident.phase.${phase}`,
          ),
        );
        for (const { staff, recordedMail } of entities) {
          if (staff && recordedMail) {
            expect(recordedMail.every(({ recipient }) => recipient?.id === staff.id)).toBe(true);
          }
        }
        const nonEvacuees = routes.filter(({ outcome }) => outcome !== "escaped");
        expect(
          nonEvacuees.filter(({ intent }) => intent === "escape").length / nonEvacuees.length,
        ).toBeLessThan(0.25);
        const stained = new Set<number>();
        for (const corpse of floor.corpses ?? []) {
          if (corpse.templateId === "creature.mutant") {
            stained.add(cellIndex(corpse.position, source.width));
          }
        }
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
          for (const { kind, cell, minute } of route.events) {
            expect(minute).toBeLessThanOrEqual(route.at);
            if (kind === "wound") {
              stained.add(cell);
              expect(floor.blood?.[cell]).toBeDefined();
            } else if (kind === "loss") {
              expect(
                entities.some(
                  ({ item, position }) => item && cellIndex(position!, source.width) === cell,
                ),
              ).toBe(true);
            } else {
              branches.add(kind);
              const door = floor.doors?.[cell];
              const cut = localHistory.find(
                ({ phase, circuit }) => phase === "power" && circuit === door?.powered?.circuit,
              );
              expect(cut).toBeDefined();
              expect(minute).toBeGreaterThanOrEqual(cut!.minute);
              if (kind === "trapped") {
                expect(minute).toBe(cut!.minute);
                expect(door?.open).toBe(false);
                const mail = log.recordedMail?.find(
                  ({ id, sender }) =>
                    id.startsWith("incident.trapped.") && sender?.id === member.id,
                );
                if (mail) {
                  expect(minuteOf(mail.date) - minuteOf(history.start)).toBe(minute + 1);
                }
              }
            }
          }
        }
        expect(new Set(Object.keys(floor.blood ?? {}).map(Number))).toEqual(stained);
        for (const { level, circuit } of history.events) {
          if (level === id && circuit && circuit !== MAIN_CIRCUIT) {
            expect(floor.power?.[circuit]).toBe(false);
            expect(entities.some(({ controls }) => controls?.circuit === circuit)).toBe(true);
          }
        }
      }
      const again = prepareDungeonPreviews(content, generatedDungeons, "lab", seed).floor(1)!;
      expect(numbers.size).toBeGreaterThan(0);
      expect(serials(again)).toEqual(serials(first));
      expect(again.plan?.traces?.incident).toEqual(history);
      expect(again.facility?.traces?.routes).toEqual(first.facility?.traces?.routes);
    }
    expect(scenarios).toEqual(new Set(["breach", "service"]));
    expect(outcomes).toEqual(new Set(["escaped", "enRoute", "shelter", "defense", "turned"]));
    expect(branches).toEqual(new Set(["trapped", "reroute"]));
  },
);

it("never names an unsigned room in a letter, reply or quotation", () => {
  const game = createDepotGame("beta", { allowDevCommands: true });
  const letters: string[] = [];
  for (const level of [1, 2, 3, 4]) {
    run(game, { type: "dev.goto", actor: 1, location: "location.research." + level });
    for (const entity of Object.values(game.state.location.entities)) {
      const items = entity.item ? [entity.item] : (entity.inventory?.items ?? []);
      const messages = [
        ...(entity.recordedMail ?? []),
        ...items.flatMap((item) => item.readable?.dispatches ?? []),
      ];
      for (const message of messages) {
        for (const line of message.quote ? [message, message.quote] : [message]) {
          letters.push(scriptText(text, content, game.state, line));
        }
      }
    }
  }
  expect(letters.filter((line) => line.includes("Пустое помещение"))).toEqual([]);
  expect(letters.some((line) => line.includes("«"))).toBe(true);
  expect(letters.join("\n")).not.toContain("{room}");
});

it("reads dispatches and quoted terminal replies and preserves the opened PDA and chronology in a save", () => {
  const game = createDepotGame("beta", { allowDevCommands: true });
  run(game, { type: "dev.goto", actor: 1, location: "location.research.1" });
  const state = game.state;
  const entities = () => Object.values(game.state.location.entities);
  let terminal = entities().find(({ recordedMail }) => recordedMail?.some(({ quote }) => quote));
  for (const level of [2, 3, 4]) {
    if (terminal) {
      break;
    }
    run(game, { type: "dev.goto", actor: 1, location: `location.research.${level}` });
    terminal = entities().find(({ recordedMail }) => recordedMail?.some(({ quote }) => quote));
  }
  if (!terminal) {
    throw new Error("The complex has no quoted reply.");
  }
  const devices = entities();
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

  const pdaOnGround = devices.find(({ item }) => item?.readable?.template === "incidentPda");
  const body = devices.find(
    ({ container, inventory }) =>
      container && inventory?.items.some(({ readable }) => readable?.template === "incidentPda"),
  );
  const pda =
    pdaOnGround?.item ??
    body?.inventory?.items.find(({ readable }) => readable?.template === "incidentPda");
  if (!pda) {
    throw new Error("The floor has no readable PDA.");
  }
  run(game, { type: "dev.teleport", actor: 1, to: (pdaOnGround ?? body)!.position! });
  if (!pdaOnGround) {
    run(game, { type: "interact", actor: 1, target: body!.id });
    run(game, {
      type: "transferItems",
      actor: 1,
      target: body!.id,
      buy: [{ item: pda.id, count: 1 }],
      sell: [],
    });
    run(game, { type: "endInteraction", actor: 1 });
  }
  run(game, { type: "read", actor: 1, target: pda.id });
  const view = new MemoryTerminal(92, 28);
  createReadableScreen(game, content, text, (command) => game.execute(command)).render(view);
  view.flush();
  expect(view.toText()).toContain("ПРИВАТНЫЙ ЧАТ");
  expect(view.toText()).toMatch(/КПК · [А-ЯЁа-яё-]+ [А-ЯЁ]\.[А-ЯЁ]\./u);
  expect(view.toText()).toContain("ДАННЫЕ ПОВРЕЖДЕНЫ");
  expect(view.toText()).toContain("нет сети");
  expect(pda.readable?.device?.owner).toEqual(pda.staff);
  expect(view.toText()).toContain(`инв. ${pda.readable!.device!.inventoryNumber}`);
  const charge = pda.readable!.device!.charge;
  expect(charge).toBeGreaterThanOrEqual(1);
  expect(charge).toBeLessThanOrEqual(20);
  expect(view.toText()).toContain(`заряд ${charge}%`);
  expect(view.toText()).toMatch(/\d\d:\d\d/u);
  expect(view.toText()).not.toMatch(/trace\.|incident\.|\{[^}]+\}/u);

  const saved = encodeSave("Incident documents", game.snapshot());
  const decoded = decodeSave(saved, content);
  expect(decoded.ok).toBe(true);
  if (decoded.ok) {
    const restored = loadGame(decoded.value.snapshot, content);
    expect(restored.snapshot()).toEqual(game.snapshot());
    run(restored, { type: "endInteraction", actor: 1 });
    run(restored, { type: "read", actor: 1, target: pda.id });
    const reopened = new MemoryTerminal(92, 28);
    createReadableScreen(restored, content, text, (command) => restored.execute(command)).render(
      reopened,
    );
    reopened.flush();
    expect(reopened.toText()).toEqual(view.toText());
  }
  expect(decodeSave(saved.replace('"phase":"alarm"', '"phase":"impossible"'), content).ok).toBe(
    false,
  );
});

it("leaves later raiders' complete threads with their bodies or their changed owners", () => {
  let found = 0;
  for (const seed of Array.from({ length: 20 }, (_, index) => `raiders-${index}`)) {
    const previews = prepareDungeonPreviews(content, generatedDungeons, "lab", seed);
    for (const depth of previews.depths) {
      const floor = previews.floor(depth)!;
      const history = floor.plan?.traces?.incident;
      if (!history) {
        continue;
      }
      for (const entity of Object.values(floor.entities)) {
        expect(entity.item?.readable?.template).not.toBe("raiderPda");
        for (const { readable } of entity.inventory?.items ?? []) {
          if (readable?.template !== "raiderPda") {
            continue;
          }
          found += 1;
          expect(entity.container || entity.actor).toBeTruthy();
          expect(readable.device!.charge).toBeGreaterThanOrEqual(5);
          expect(readable.device!.charge).toBeLessThanOrEqual(95);
          expect(readable.dispatches).toHaveLength(5);
          expect(
            readable.dispatches?.some(({ senderKey }) => senderKey === readable.device?.owner),
          ).toBe(true);
          if (entity.container) {
            const body = floor.corpses?.find(
              ({ position }) =>
                position.x === entity.position?.x && position.y === entity.position.y,
            );
            const visit = readable.dispatches![0]!.date;
            const today = content.calendar;
            const age =
              today.year -
              visit.year -
              Number(
                today.month < visit.month || (today.month === visit.month && today.day < visit.day),
              );
            expect(body).toBeDefined();
            expect(!!body?.skeleton).toBe(age >= 5);
          }
          for (const dispatch of readable.dispatches!) {
            expect(dispatch.date.year - history.start.year).toBeGreaterThanOrEqual(5);
            expect(text.t(dispatch.senderKey)).not.toContain("incident.");
            expect(text.t(dispatch.textKey)).not.toContain("incident.");
          }
        }
      }
    }
    if (found) {
      break;
    }
  }
  expect(found).toBeGreaterThan(0);
});
