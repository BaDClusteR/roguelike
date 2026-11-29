import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import { resolveBump } from "../../sim/commands/resolve-bump";
import type { Point } from "../../sim/core/geometry";
import { distanceSquared, step } from "../../sim/core/geometry";
import { cellIndex, isInBounds } from "../../sim/core/grid";
import type { EntityId } from "../../sim/core/ids";
import type { GameEvent } from "../../sim/events/event";
import type { LogEntry } from "../../sim/events/log";
import { appendLog } from "../../sim/events/log";
import type { Game } from "../../sim/game";
import { carryingCapacity } from "../../sim/rules/combat";
import { heldGun, inventoryWeight, itemsOnFloor, slotItem } from "../../sim/rules/items";
import { areHostile } from "../../sim/rules/relations";
import { tileAt } from "../../sim/rules/terrain";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import type { ColorId, Terminal } from "../terminal";
import { isColorId } from "../theme";
import { drawBar, healthColor } from "../widgets/bar";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { drawLogEntry } from "../widgets/log-entry";
import { print, printRight, shortcut } from "../widgets/text";
import { followCamera } from "./camera";
import { createAimScreen } from "./aim-screen";
import { createDeathScreen } from "./death-screen";
import { createHelpScreen } from "./help-screen";
import { createInventoryScreen } from "./inventory-screen";
import { createLogScreen } from "./log-screen";
import type { Screen, ScreenStack } from "./screen-stack";

const LOG_ROWS = 3;
const STATUS_ROWS = 2;
const VISION_EDGE_DIM = 0.3;

type Shot = Extract<GameEvent, { type: "shotFired" }>;
type AnimateShot = (paint: (progress: number | undefined) => void) => void;

export interface WorldScreen extends Screen {
  actorUnderPointer(): EntityId | undefined;
  isAwaitingNotice(): boolean;
}

function glyphColor(color: string | undefined, fallback: ColorId): ColorId {
  return isColorId(color) ? color : fallback;
}

export function createWorldScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  animateShot?: AnimateShot,
): WorldScreen {
  const messages: LogEntry[] = [...game.state.core.log];
  const pendingNotices: LogEntry[] = [];
  let lastRead = messages.at(-1);
  let pointer: Point | undefined;
  let camera: Point | undefined;
  let viewport: Rect | undefined;
  let viewOrigin: Point | undefined;
  let aimFocus: Point | undefined;
  let shotVersion = 0;
  let tracer: { readonly shots: readonly Shot[]; readonly progress: number } | undefined;
  let aiming = false;
  let suppressRepeat = false;
  let currentTurn = game.state.core.time;
  let previousTurn = Infinity;

  function logColor(time: number): ColorId {
    if (time >= currentTurn) {
      return "text";
    }
    return time >= previousTurn ? "dim" : "faint";
  }

  function syncLog(): void {
    const log = game.state.core.log;
    const first = lastRead ? log.indexOf(lastRead) + 1 : 0;
    for (const entry of log.slice(first)) {
      appendLog(messages, entry);
      if (entry.priority === "important") {
        pendingNotices.push(entry);
      }
    }
    lastRead = log.at(-1);
  }

  function isThreat(id: number): boolean {
    const { location, core } = game.state;
    const hero = location.entities[core.playerId];
    const entity = location.entities[id];
    return !!hero && !!entity && areHostile(content, entity, hero);
  }

  function reject(reason: string): void {
    appendLog(messages, { key: reason, at: game.state.core.time, params: {} });
  }

  function submit(command: Command, overlay?: "ground" | "inventory" | "aim") {
    const startTime = game.state.core.time;
    const result = game.execute(command);
    syncLog();
    if (!result.ok) {
      reject(result.reason);
    } else {
      if (startTime > currentTurn) {
        previousTurn = currentTurn;
        currentTurn = startTime;
      }
      const died = result.events.some((event) => event.type === "playerDied");
      if (overlay && (overlay !== "inventory" || pendingNotices.length > 0 || died)) {
        stack.pop();
      }
      if (died) {
        pendingNotices.length = 0;
        stack.replace(createDeathScreen(stack, text, messages));
      } else {
        const shots = result.events.filter((event) => event.type === "shotFired");
        if (shots.length > 0 && animateShot) {
          const version = ++shotVersion;
          animateShot((progress) => {
            if (version === shotVersion) {
              tracer = progress === undefined ? undefined : { shots, progress };
              stack.requestRender();
            }
          });
        }
      }
    }
    return result;
  }

  function showAim(): void {
    const hero = game.state.location.entities[game.state.core.playerId];
    if (!hero || !heldGun(content, hero)) {
      reject("command.noRangedWeapon");
      return;
    }
    pointer = undefined;
    aiming = false;
    stack.push(
      createAimScreen({
        stack,
        game,
        content,
        text,
        view: () => (viewport && viewOrigin ? { area: viewport, origin: viewOrigin } : undefined),
        setFocus: (point) => {
          aimFocus = point;
        },
        submit: (command) => submit(command, "aim"),
      }),
    );
  }

  function showItems(ground: boolean): void {
    pointer = undefined;
    aiming = false;
    stack.push(
      createInventoryScreen({
        stack,
        game,
        content,
        text,
        ground,
        submit: (command) => submit(command, ground ? "ground" : "inventory"),
      }),
    );
  }

  function drawMap(term: Terminal, area: Rect, origin: Point): void {
    const { location, core } = game.state;
    const hero = location.entities[core.playerId];
    const radius = creatureTemplate(content, hero?.templateId)?.sightRadius ?? 0;
    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        const point = { x: origin.x + x, y: origin.y + y };
        if (
          !isInBounds(location, point) ||
          location.explored[cellIndex(point, location.width)] !== 1
        ) {
          continue;
        }
        const glyph = tileAt(content, location, point)?.glyph;
        if (glyph) {
          const visible = game.isVisible(point);
          const shade =
            visible && radius > 0 && hero?.position
              ? 1 - (VISION_EDGE_DIM * distanceSquared(hero.position, point)) / (radius * radius)
              : 1;
          term.put(
            area.x + x,
            area.y + y,
            glyph.ch,
            visible ? glyphColor(glyph.fg, "floor") : "memory",
            undefined,
            shade,
          );
        }
      }
    }

    const entities = Object.values(location.entities);
    const topItems = new Map<number, number>();
    for (const { item, position } of entities) {
      if (!item || !position || !game.isVisible(position)) {
        continue;
      }
      const index = cellIndex(position, location.width);
      if ((topItems.get(index) ?? 0) >= item.id) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      const template = content.items?.[item.templateId];
      if (template && contains(area, cell)) {
        term.put(
          cell.x,
          cell.y,
          template.glyph.ch,
          template.tone ?? glyphColor(template.glyph.fg, "item"),
        );
        topItems.set(index, item.id);
      }
    }

    for (const { id, position, templateId } of entities) {
      if (!position || !templateId || !game.isVisible(position)) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      const glyph = content.creatures[templateId]?.glyph;
      if (glyph && contains(area, cell)) {
        const role =
          id === core.playerId
            ? "hero"
            : glyphColor(glyph.fg, isThreat(id) ? "hostile" : "neutral");
        term.put(cell.x, cell.y, glyph.ch, role);
      }
    }
  }

  function drawStatus(term: Terminal, y: number): void {
    const { location, core } = game.state;
    const hero = location.entities[core.playerId];
    fill(term, { x: 0, y, width: term.cols, height: STATUS_ROWS }, "panel");
    const template = creatureTemplate(content, hero?.templateId);
    if (hero?.health && template?.maxHp) {
      const { hp } = hero.health;
      print(term, 1, y, text.t("ui.world.health"), "dim", "panel");
      drawBar(term, 5, y, 10, hp, template.maxHp, healthColor(hp, template.maxHp), "panel");
      print(
        term,
        16,
        y,
        text.t("ui.world.healthValue", { health: hp, maximum: template.maxHp }),
        "text",
        "panel",
        11,
      );
    }
    if (hero) {
      const item = slotItem(hero, "hand");
      const held = item && content.items?.[item.templateId];
      const name = text.t(held?.nameKey ?? "ui.world.emptyHand");
      const magazine =
        held?.kind === "ranged"
          ? text.t("ui.world.magazine", {
              loaded: item?.loaded ?? 0,
              capacity: held.weapon.capacity,
            })
          : "";
      const label = text.t("ui.world.held");
      const load = text.t("ui.world.load");
      const loadValue = text.t("ui.world.loadValue", {
        weight: inventoryWeight(content, hero) / 1000,
        capacity: carryingCapacity(content, hero) / 1000,
      });
      const loadX = term.cols - [...`${load} ${loadValue}`].length - 1;
      const heldX = 28 + [...label].length + 1;
      print(term, 28, y, label, "dim", "panel");
      print(
        term,
        heldX,
        y,
        magazine ? `${name} ${magazine}` : name,
        held?.tone ?? "text",
        "panel",
        loadX - heldX - 2,
      );
      print(term, loadX, y, load, "dim", "panel");
      printRight(term, term.cols - 2, y, loadValue, "text", "panel");
    }
    const help = text.t("ui.help.caption");
    const helpX = term.cols - [...`F1 — ${help}`].length - 1;
    print(term, 1, y + 1, text.t(`${location.id}.name`), "text", "panel", helpX - 2);
    shortcut(term, helpX, y + 1, "F1", help, "panel");
  }

  function pointedCell(area: Rect, origin: Point): Point | undefined {
    if (!pointer || !contains(area, pointer)) {
      return;
    }
    return { x: origin.x + pointer.x - area.x, y: origin.y + pointer.y - area.y };
  }

  function hoverMessage(area: Rect, origin: Point): string | undefined {
    const point = pointedCell(area, origin);
    const { location } = game.state;
    if (
      !point ||
      !isInBounds(location, point) ||
      location.explored[cellIndex(point, location.width)] !== 1
    ) {
      return;
    }
    if (game.isVisible(point)) {
      const id = game.actorAt(point);
      const entity = id === undefined ? undefined : location.entities[id];
      const top = itemsOnFloor(location, point)[0];
      const name =
        creatureTemplate(content, entity?.templateId)?.nameKey ??
        (top && content.items?.[top.templateId]?.nameKey) ??
        tileAt(content, location, point)?.nameKey;
      if (name) {
        return text.t(
          id !== undefined && isThreat(id) ? "ui.world.hoverHostile" : "ui.world.hover",
          { name },
        );
      }
    }
    const name = tileAt(content, location, point)?.nameKey;
    return name && text.t("ui.world.hoverExplored", { name });
  }

  return {
    isAwaitingNotice() {
      return pendingNotices.length > 0;
    },
    actorUnderPointer() {
      const point = viewport && viewOrigin && pointedCell(viewport, viewOrigin);
      return point && game.actorAt(point);
    },
    onExit() {
      pointer = undefined;
      viewport = undefined;
      shotVersion += 1;
      tracer = undefined;
    },
    onEnter() {
      if (!game.state.location.entities[game.state.core.playerId]) {
        syncLog();
        stack.replace(createDeathScreen(stack, text, messages));
      }
    },
    onAction(action) {
      if (pendingNotices.length > 0) {
        if (action.type === "wait" && !action.repeat) {
          pendingNotices.shift();
          suppressRepeat = true;
        }
        return;
      }
      if (suppressRepeat && (action.type === "move" || action.type === "wait")) {
        if (action.repeat) {
          return;
        }
        suppressRepeat = false;
      }
      if (action.type === "cancel") {
        if (aiming) {
          aiming = false;
        } else {
          stack.pop();
        }
      } else if (action.type === "aimAttack") {
        aiming = true;
      } else if (action.type === "aimShot") {
        showAim();
      } else if (action.type === "reload") {
        aiming = false;
        submit({ type: "reload", actor: game.state.core.playerId });
      } else if (action.type === "openLog") {
        syncLog();
        pointer = undefined;
        aiming = false;
        stack.push(createLogScreen(stack, text, messages, logColor));
      } else if (action.type === "openHelp") {
        pointer = undefined;
        aiming = false;
        stack.push(createHelpScreen(stack, text));
      } else if (action.type === "openInventory") {
        showItems(false);
      } else if (action.type === "pickUp") {
        aiming = false;
        const {
          core: { playerId: actor },
          location,
        } = game.state;
        const position = location.entities[actor]?.position;
        const floor = position ? itemsOnFloor(location, position) : [];
        if (floor.length > 1) {
          showItems(true);
        } else if (floor[0]) {
          submit({ type: "pickUp", actor, item: floor[0].id });
        } else {
          reject("ui.pickup.empty");
        }
      } else if (action.type === "pointer") {
        pointer = action.kind === "leave" ? undefined : action.cell;
      } else if (action.type === "move" || action.type === "wait") {
        const actor = game.state.core.playerId;
        const manual = aiming;
        aiming = false;
        let command: Command;
        if (action.type === "wait") {
          command = { type: "wait", actor };
        } else if (manual) {
          const position = game.state.location.entities[actor]?.position;
          const target = position ? game.actorAt(step(position, action.direction)) : undefined;
          if (target === undefined) {
            reject("command.noTarget");
            return;
          }
          command = { type: "attack", actor, target };
        } else {
          command = resolveBump(game.state, content, game.actorAt, actor, action.direction);
        }
        submit(command);
      }
    },
    render(term) {
      const statusY = term.rows - STATUS_ROWS;
      const area = { x: 0, y: LOG_ROWS, width: term.cols, height: statusY - LOG_ROWS };
      if (area.width < 4 || area.height < 1) {
        viewport = undefined;
        return;
      }
      viewport = area;

      syncLog();
      fill(term, { x: 0, y: 0, width: term.cols, height: LOG_ROWS }, "panel");

      const { location, core } = game.state;
      const hero = location.entities[core.playerId];
      if (hero?.position) {
        camera = followCamera(camera, location, area, hero.position);
      }
      const origin = aimFocus
        ? followCamera(camera, location, area, aimFocus)
        : (camera ?? { x: 0, y: 0 });
      viewOrigin = origin;
      drawMap(term, area, origin);
      if (tracer) {
        for (const shot of tracer.shots) {
          const index = Math.min(
            shot.trajectory.length - 1,
            Math.floor(shot.trajectory.length * tracer.progress),
          );
          for (const point of shot.trajectory.slice(Math.max(0, index - 1), index + 1)) {
            const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
            if (game.isVisible(point) && contains(area, cell)) {
              term.put(cell.x, cell.y, "∙", "warn");
            }
          }
        }
      }

      const notice = pendingNotices[0];
      if (notice) {
        drawLogEntry(term, 1, 0, term.cols - 2, text, notice, "text", "panel");
        shortcut(term, 1, 1, text.t("ui.keys.space"), text.t("ui.notice.continue"), "panel");
      } else {
        const hint = aiming ? text.t("ui.world.aimAttack") : hoverMessage(area, origin);
        messages.slice(-(hint ? LOG_ROWS - 1 : LOG_ROWS)).forEach((entry, row) => {
          drawLogEntry(term, 1, row, term.cols - 2, text, entry, logColor(entry.at), "panel");
        });
        if (hint) {
          print(term, 1, LOG_ROWS - 1, hint, aiming ? "text" : "dim", "panel", term.cols - 2);
        }
      }

      drawStatus(term, statusY);
    },
  };
}
