import type { GameEvent } from "../events/event";
import { isBadgeCopier } from "../rules/badge";
import { CLEAR_RECEPTION, FAINT_RECEPTION, radioReception } from "../rules/radio";
import type { Actor, GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { DeviceCommand, RejectedCommand } from "./command";

/** Set once the tester of passes has been switched on for the first time. A story may set it too. */
export const testerStartedFlag = "tester.started";

/** Switching things on and turning their knobs takes no time of the world. */
export function executeDevice(
  state: GameView,
  content: ContentRegistry,
  actor: Actor,
  command: DeviceCommand,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const { core } = state;
  const item = actor.inventory?.items.find(({ id }) => id === command.item);
  if (!item) {
    return { ok: false, reason: "command.noItem" };
  }
  switch (command.type) {
    case "startTester": {
      if (!isBadgeCopier(content, item)) {
        return { ok: false, reason: "command.noItem" };
      }
      (core.flags ??= {})[testerStartedFlag] = true;
      return { ok: true, events: [] };
    }
    case "tuneRadio": {
      const template = content.items?.[item.templateId];
      const band = content.radio?.bands.find(({ id }) => id === command.band);
      if (template?.kind !== "misc" || !template.radio || !band) {
        return { ok: false, reason: "command.noItem" };
      }
      const { step } = command;
      if (!Number.isSafeInteger(step) || step < 0 || step > band.steps) {
        return { ok: false, reason: "command.invalidCount" };
      }
      const radio = (core.radio ??= { band: band.id, step, heard: [] });
      radio.band = band.id;
      radio.step = step;
      const caught = radioReception(state, content, band.id, step);
      const found = caught && caught.clarity > FAINT_RECEPTION ? caught.station.id : undefined;
      if (found && !(radio.caught ??= [...radio.heard]).includes(found)) {
        radio.caught.push(found);
      }
      const heard = caught && caught.clarity >= CLEAR_RECEPTION ? caught.station.id : undefined;
      if (!heard || radio.heard.includes(heard)) {
        return { ok: true, events: [] };
      }
      radio.heard.push(heard);
      return {
        ok: true,
        events: [{ type: "stationHeard", actor: actor.id, at: core.time, station: heard }],
      };
    }
  }
}
