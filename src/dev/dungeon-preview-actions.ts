import type { Translator } from "../i18n";
import type { Command } from "../sim/commands/command";
import { chebyshevDistance } from "../sim/core/geometry";
import type { Point } from "../sim/core/geometry";
import { cellPoint, neighbors } from "../sim/core/grid";
import type { Game } from "../sim/game";
import { corpseAt } from "../sim/rules/corpses";
import { tileAt } from "../sim/rules/terrain";
import type { ContentRegistry } from "../sim/templates";
import { createDialogScreen } from "../ui/screens/dialog-screen";
import { createHackScreen } from "../ui/screens/hack-screen";
import { createInventoryScreen } from "../ui/screens/inventory-screen";
import { showBadgeLock } from "../ui/screens/badge-lock-screen";
import { createKeypadScreen } from "../ui/screens/keypad-screen";
import { createReadableScreen } from "../ui/screens/readable-screen";
import type { Screen, ScreenStack } from "../ui/screens/screen-stack";
import { createTerminalScreen } from "../ui/screens/terminal-screen";
import type { AnimateTerminalText } from "../ui/screens/terminal-screen";
import { createTradeScreen } from "../ui/screens/trade-screen";
import { createWorldScreen } from "../ui/screens/world-screen";
import type { InspectedFloor } from "./dungeon-inspection";

export interface InspectionFeedback {
  readonly label: string;
  readonly error: boolean;
}

export function createDungeonPreviewActions(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  update: (feedback?: InspectionFeedback) => void,
  animate?: AnimateTerminalText,
) {
  const actor = game.state.core.playerId;
  let overlay:
    { kind: NonNullable<typeof game.state.core.interaction>["kind"]; screen: Screen } | undefined;

  function syncOverlay(): void {
    const kind = game.state.core.interaction?.kind;
    if (overlay?.kind === kind || (overlay && !stack.isTop(overlay.screen))) {
      return;
    }
    if (!kind) {
      overlay = undefined;
      stack.pop();
      return;
    }
    let screen: Screen;
    switch (kind) {
      case "readable":
        screen = createReadableScreen(game, content, text, submit);
        break;
      case "terminal":
        screen = createTerminalScreen(
          game,
          content,
          text,
          submit,
          animate,
          undefined,
          createWorldScreen(stack, game, content, text, { dev: true }).surveillanceDisplay,
        );
        break;
      case "keypad":
        screen = createKeypadScreen(game, content, text, submit);
        break;
      case "hack":
        screen = createHackScreen(game, content, text, submit);
        break;
      case "dialog":
        screen = createDialogScreen(game, content, text, submit);
        break;
      case "trade":
      case "transfer":
        screen = createTradeScreen(stack, game, content, text, submit);
        break;
    }
    const replace = overlay !== undefined;
    overlay = { kind, screen };
    if (replace) {
      stack.replace(screen);
    } else {
      stack.push(screen);
    }
  }

  function submit(command: Command) {
    const before = game.state.core.log.at(-1);
    const result = game.execute(command);
    if (!result.ok) {
      update({ label: text.t(result.messageKey ?? result.reason), error: true });
      return result;
    }
    if (command.type === "cameraTurn" && game.state.core.interaction?.kind === "terminal") {
      return result;
    }
    const after = game.state.core.log.at(-1);
    if (after && after !== before) {
      update({ label: text.t(after.key, after.params), error: false });
    } else {
      update();
    }
    syncOverlay();
    return result;
  }

  function approach(point: Point, exact: boolean, onTarget: boolean): boolean {
    const from = game.state.location.entities[actor]?.position;
    if (from) {
      const range = chebyshevDistance(from, point);
      if (exact ? range === 0 : range === 1 || (onTarget && range === 0)) {
        return true;
      }
    }
    const { location } = game.state;
    const adjacent = neighbors(location, point).sort(
      (a, b) =>
        Math.abs(a.x - point.x) +
        Math.abs(a.y - point.y) -
        (Math.abs(b.x - point.x) + Math.abs(b.y - point.y)),
    );
    const cells = exact ? [point] : onTarget ? [point, ...adjacent] : adjacent;
    return cells.some(
      (to) =>
        tileAt(content, location, to)?.passable &&
        !Object.values(location.entities).some(
          ({ terminal, position }) => terminal && position?.x === to.x && position.y === to.y,
        ) &&
        game.execute({ type: "dev.teleport", actor, to }).ok,
    );
  }

  function visit(floor: InspectedFloor): boolean {
    if (game.state.location.id === floor.definition.id) {
      return true;
    }
    const result = game.execute({ type: "dev.goto", actor, location: floor.definition.id });
    if (!result.ok) {
      update({ label: text.t(result.reason), error: true });
    }
    return result.ok;
  }

  return {
    interact(
      floor: InspectedFloor,
      cell: number,
      exitFloor: number | undefined,
      arrive: (floor: number) => void,
    ): void {
      const point = cellPoint(cell, floor.width);
      const door = floor.doors[cell];
      const entity = floor.entitiesByCell.get(cell);
      const exit = floor.exitsByCell.get(cell);
      const pickup = entity?.item && !entity.item.readable;
      const usable =
        entity && (entity.object || entity.terminal || entity.readable || entity.item?.readable);
      let command: Command;
      if (door) {
        command = {
          type: door.open
            ? "closeDoor"
            : door.locked && (door.codeLock || door.interaction)
              ? "interact"
              : "openDoor",
          actor,
          target: point,
        };
      } else if (exit && exitFloor !== undefined) {
        command = { type: "travel", actor };
      } else if (pickup) {
        command = { type: "pickUp", actor, item: entity.id };
      } else if (usable) {
        command = { type: "interact", actor, target: entity.id };
      } else if (floor.cells[cell]?.label === "dev.inspect.corpse") {
        if (!visit(floor)) {
          return;
        }
        const remains = corpseAt(game.state.location, point);
        if (!remains) {
          return;
        }
        command = { type: "interact", actor, target: remains.id };
      } else {
        update({
          label: text.t(exit ? "dev.inspect.externalExit" : "command.noInteraction"),
          error: true,
        });
        return;
      }
      if (!visit(floor)) {
        return;
      }
      if (!approach(point, !!pickup || command.type === "travel", !door && !entity?.terminal)) {
        update({ label: text.t("command.outOfReach"), error: true });
        return;
      }
      if (
        command.type === "openDoor" &&
        showBadgeLock(stack, game, content, text, point, submit, animate)
      ) {
        return;
      }
      if (submit(command).ok && command.type === "travel" && exitFloor !== undefined) {
        arrive(exitFloor);
      }
    },
    inventory(floor: InspectedFloor): void {
      if (visit(floor)) {
        stack.push(createInventoryScreen({ stack, game, content, text, submit, dev: true }));
      }
    },
  };
}
