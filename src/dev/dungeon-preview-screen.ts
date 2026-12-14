import type { Translator } from "../i18n";
import { bresenhamLine, step } from "../sim/core/geometry";
import type { Point } from "../sim/core/geometry";
import { cellPoint } from "../sim/core/grid";
import type { Game } from "../sim/game";
import type { ContentRegistry } from "../sim/templates";
import type { DungeonPreviewFloor } from "../sim/world/generators/preview";
import type { InputAction } from "../ui/input/input";
import type { Screen, ScreenStack } from "../ui/screens/screen-stack";
import type { ColorId, PointerCell, Terminal } from "../ui/terminal";
import type { Rect } from "../ui/widgets/box";
import { contains, titledFrame } from "../ui/widgets/box";
import { drawScrollbar } from "../ui/widgets/scrollbar";
import { print, wrapText } from "../ui/widgets/text";
import type { InspectionLine } from "./dungeon-inspection-card";
import { inspectionCard } from "./dungeon-inspection-card";
import type { MapEndpoint } from "./dungeon-inspection";
import {
  dungeonLinks,
  inspectFloor,
  linkEndpoints,
  routeColor,
  sameEndpoint,
} from "./dungeon-inspection";
import { dungeonProjection } from "./dungeon-projection";
import type { InspectionFeedback } from "./dungeon-preview-actions";
import { createContainmentReplayScreen } from "./containment-replay-screen";
import type { IncidentPlaybackClock } from "./containment-replay-screen";
import { createDungeonPreviewActions } from "./dungeon-preview-actions";

const layers = ["entities", "zones", "reachable", "route"] as const;
const zoneColors = ["tech", "psi", "warmLight", "regionRoad", "text", "metal"] as const;

export function createDungeonPreviewScreen(
  stack: ScreenStack,
  content: ContentRegistry,
  text: Translator,
  seed: string,
  generated: readonly DungeonPreviewFloor[],
  firstFloor: number,
  game: Game,
  clock: IncidentPlaybackClock,
): Screen {
  const inspect = () =>
    new Map(
      generated.map((raw) => {
        const floor = inspectFloor(content, raw, game);
        return [floor.depth, floor];
      }),
    );
  let floors = inspect();
  const links = dungeonLinks(content, [...floors.values()], seed);
  let floor = floors.get(firstFloor)!;
  let fit = true;
  let layer = 0;
  let center = floor.definition.entry;
  let selected: MapEndpoint | undefined;
  let scroll = 0;
  let maxScroll = 0;
  let projection: ReturnType<typeof dungeonProjection> | undefined;
  let selectedLinks: typeof links = [];
  let viewport: Rect | undefined;
  let card: Rect | undefined;
  let historyButton: Rect | undefined;
  let floorTabs: { rect: Rect; floor: number }[] = [];
  const cardTargets = new Map<number, MapEndpoint>();
  let cardScrollbar: ReturnType<typeof drawScrollbar>;
  let pointer: PointerCell | undefined;
  let drag: { from: Point; last: Point } | undefined;
  let feedback: InspectionFeedback | undefined;
  const animate = clock.animate;
  const actions = createDungeonPreviewActions(
    stack,
    game,
    content,
    text,
    (message) => {
      if (message) {
        feedback = message;
        scroll = 0;
      }
      const depth = floor.depth;
      floors = inspect();
      floor = floors.get(depth)!;
    },
    animate &&
      ((duration, paint) =>
        animate(duration, (progress) => {
          paint(progress);
          stack.requestRender();
        })),
  );

  function select(point: MapEndpoint | undefined, follow = false): void {
    selected = point;
    feedback = undefined;
    selectedLinks = point
      ? links.filter((link) =>
          linkEndpoints(link).some((endpoint) => sameEndpoint(point, endpoint)),
        )
      : [];
    scroll = 0;
    if (point && follow) {
      floor = floors.get(point.floor)!;
      center = cellPoint(point.cell, floor.width);
    }
  }

  function changeFloor(depth: number): void {
    const next = floors.get(depth);
    if (next && next !== floor) {
      floor = next;
      center = next.definition.entry;
      select(undefined);
    }
  }

  function showHistory(): void {
    const raw = generated.find(({ definition }) => definition.id === floor.definition.id);
    if (raw?.timeline) {
      stack.push(
        createContainmentReplayScreen(stack, content, text, game, raw, raw.timeline, clock),
      );
    }
  }

  function interact(point: MapEndpoint): void {
    const exit = floor.exitsByCell.get(point.cell);
    const destination =
      exit && [...floors.values()].find(({ definition }) => definition.id === exit.destination);
    actions.interact(floor, point.cell, destination?.depth, changeFloor);
  }

  function endpointColors(): ReadonlyMap<number, ColorId> {
    const colors = new Map<number, ColorId>();
    for (const { target, holder, clue } of selectedLinks) {
      if (target.floor === floor.depth) {
        colors.set(target.cell, "warn");
      }
      if (holder.floor === floor.depth) {
        colors.set(holder.cell, "tech");
      }
      if (clue?.floor === floor.depth) {
        colors.set(clue.cell, "item");
      }
    }
    if (selected?.floor === floor.depth) {
      colors.set(selected.cell, "hero");
    }
    return colors;
  }

  function cellInPixel(
    view: ReturnType<typeof dungeonProjection>,
    point: Point,
    marked: ReadonlyMap<number, ColorId>,
  ): number {
    const { left, right, top, bottom } = view.bounds(point);
    let cell = floor.at({ x: left, y: top });
    let best = -1;
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const candidate = floor.at({ x, y });
        const cost = layers[layer] === "route" ? floor.route?.distance[candidate] : undefined;
        const priority =
          selected?.cell === candidate
            ? 12
            : cost === 0
              ? 11
              : cost !== undefined
                ? cost === -1
                  ? 0
                  : floor.cells[candidate]!.priority + 3
                : marked.has(candidate)
                  ? 11
                  : floor.cells[candidate]!.priority;
        if (priority > best) {
          best = priority;
          cell = candidate;
        }
      }
    }
    return cell;
  }

  function drawMap(term: Terminal, view: ReturnType<typeof dungeonProjection>): void {
    const { area, density, pixels } = view;
    const marked = endpointColors();
    const route = new Set<number>();
    const heat = layers[layer] === "route" ? floor.route : undefined;
    for (const { clue, holder, target } of heat ? [] : selectedLinks) {
      const chain = clue ? [clue, holder, target] : [holder, target];
      for (let i = 1; i < chain.length; i += 1) {
        const from = chain[i - 1]!;
        const to = chain[i]!;
        if (from.floor === floor.depth && to.floor === floor.depth) {
          const project = (cell: number) => view.toPixel(cellPoint(cell, floor.width));
          for (const { x, y } of bresenhamLine(project(from.cell), project(to.cell))) {
            if (x >= 0 && x < pixels.width && y >= 0 && y < pixels.height) {
              route.add(y * pixels.width + x);
            }
          }
        }
      }
    }
    const zones = new Map(
      floor.zones.map(({ id }, index) => [id, zoneColors[index % zoneColors.length]!]),
    );
    const lookup = (x: number, y: number) => {
      const cell = cellInPixel(view, { x, y }, marked);
      const info = floor.cells[cell]!;
      const id = (floor.facility?.byCell[cell] ?? 0) - 1;
      const room = floor.facility?.rooms[id];
      const layerColor =
        layers[layer] === "zones" && room
          ? zones.get(room.zone)
          : layers[layer] === "reachable" && info.priority < 5
            ? floor.reachable.has(cell)
              ? "ok"
              : info.priority > 0
                ? "dim"
                : undefined
            : undefined;
      const linked = route.has(y * pixels.width + x);
      const { source } = floor.definition;
      const ground =
        floor.tiles[cell] === source.bedrock ||
        (source.kind === "maze" && floor.tiles[cell] === source.wall);
      const terrainColor =
        fit && info.priority === 0 ? (ground ? "background" : "faint") : info.color;
      if (heat) {
        const cost = heat.distance[cell]!;
        const selectedCell = selected?.cell === cell;
        return {
          ch: info.ch,
          color:
            fit && selectedCell
              ? ("hero" as const)
              : cost === -1 && ground
                ? ("background" as const)
                : routeColor(cost, heat.maximum),
          bg: selectedCell ? ("selection" as const) : cost === 0 ? ("techDim" as const) : undefined,
        };
      }
      const color = info.actor
        ? info.color
        : (marked.get(cell) ?? (linked ? "psi" : layerColor) ?? terrainColor);
      const chosen = selected?.cell === cell;
      return {
        color,
        ch: info.ch,
        bg: chosen
          ? ("selection" as const)
          : linked
            ? ("psiDim" as const)
            : layerColor
              ? undefined
              : info.background,
      };
    };
    for (let row = 0; row < area.height; row += 1) {
      for (let x = 0; x < pixels.width; x += 1) {
        const y = row * density;
        const top = lookup(x, y);
        if (!fit) {
          term.put(area.x + x, area.y + row, top.ch, top.color, top.bg);
          continue;
        }
        const bottom = density === 2 && y + 1 < pixels.height ? lookup(x, y + 1) : undefined;
        term.put(area.x + x, area.y + row, density === 2 ? "▀" : "█", top.color, bottom?.color);
      }
    }
  }

  function drawCard(term: Terminal, rect: Rect): void {
    titledFrame(term, rect, text.t("dev.inspect.card"));
    cardTargets.clear();
    const lines = inspectionCard(
      text,
      content,
      floors,
      floor,
      selected,
      selectedLinks,
      feedback,
      layers[layer] === "route",
    );
    const width = rect.width - 4;
    const rows = lines.flatMap((line): InspectionLine[] =>
      wrapText(line.text, width).map((value) => ({ ...line, text: value })),
    );
    const visible = rect.height - 2;
    maxScroll = Math.max(0, rows.length - visible);
    scroll = Math.min(scroll, maxScroll);
    rows.slice(scroll, scroll + visible).forEach(({ text: value, color, jump }, index) => {
      const y = rect.y + 1 + index;
      const active = jump && pointer?.y === y && contains(rect, pointer);
      print(
        term,
        rect.x + 2,
        y,
        value,
        active ? "text" : color,
        active ? "selection" : undefined,
        width,
      );
      if (jump) {
        cardTargets.set(y, jump);
      }
    });
    cardScrollbar = drawScrollbar(
      term,
      { x: rect.x + rect.width - 1, y: rect.y + 1 },
      visible,
      rows.length,
      scroll,
      "tech",
      "faint",
      "background",
    );
  }

  function toggleFit(target: Point | undefined): void {
    fit = !fit;
    if (!fit && target) {
      center = target;
    }
  }

  function scrollCard(delta: number): void {
    scroll = Math.max(0, Math.min(maxScroll, scroll + delta));
  }

  function pointerAction(action: Extract<InputAction, { type: "pointer" }>): void {
    pointer = action.kind === "leave" ? undefined : action.cell;
    if (action.kind === "leave") {
      drag = undefined;
      return;
    }
    const { cell } = action;
    if (action.kind === "move") {
      const scrollBy = action.dragFrom && cardScrollbar?.(cell, action.dragFrom);
      if (scrollBy !== undefined) {
        scrollCard(scrollBy);
      } else if (action.dragFrom && !fit && viewport && contains(viewport, action.dragFrom)) {
        const from = action.dragFrom;
        const last =
          !action.dragStart && drag?.from.x === from.x && drag.from.y === from.y ? drag.last : from;
        const current = projection?.center ?? center;
        center = { x: current.x + last.x - cell.x, y: current.y + last.y - cell.y };
        drag = { from, last: cell };
      } else {
        drag = undefined;
      }
      return;
    }
    drag = undefined;
    const pixel = projection?.toPixelUnder(cell);
    const point =
      pixel && projection ? floor.on(cellInPixel(projection, pixel, endpointColors())) : undefined;
    if (action.kind === "wheel") {
      if (card && contains(card, cell)) {
        scrollCard(action.delta * 3);
      } else if (viewport && contains(viewport, cell) && fit === action.delta < 0) {
        toggleFit(point && cellPoint(point.cell, floor.width));
      }
      return;
    }
    const tab = floorTabs.find(({ rect }) => contains(rect, cell));
    if (tab) {
      changeFloor(tab.floor);
    } else if (historyButton && contains(historyButton, cell)) {
      showHistory();
    } else if (card && contains(card, cell)) {
      const scrollBy = cardScrollbar?.(cell);
      if (scrollBy !== undefined) {
        scrollCard(scrollBy);
      } else if (cell.x >= card.x + 2 && cell.x < card.x + card.width - 2) {
        const target = cardTargets.get(cell.y);
        if (target) {
          select(target, true);
        }
      }
    } else if (point) {
      select(point);
      if (action.doubleClick) {
        interact(point);
      }
    }
  }

  const screen: Screen = {
    acceptsTab: true,
    onAction(action) {
      if (action.type === "cancel") {
        stack.pop();
      } else if (action.type === "selectNumber") {
        changeFloor(action.number);
      } else if (action.type === "switchPanel") {
        layer = (layer + 1) % layers.length;
        scroll = 0;
      } else if (action.type === "move" || action.type === "panCamera") {
        if (fit) {
          toggleFit(selected ? cellPoint(selected.cell, floor.width) : floor.definition.entry);
        }
        center = step(center, action.direction);
      } else if (action.type === "confirm") {
        toggleFit(selected ? cellPoint(selected.cell, floor.width) : center);
      } else if (action.type === "interact") {
        const point = selected ?? (projection && floor.on(floor.at(projection.center)));
        if (point) {
          select(point);
          interact(point);
        }
      } else if (action.type === "openInventory") {
        actions.inventory(floor);
      } else if (action.type === "reload") {
        showHistory();
      } else if (action.type === "wait" && projection) {
        select(floor.on(floor.at(projection.center)));
      } else if (action.type === "scrollText") {
        scrollCard(action.delta * 4);
      } else if (action.type === "pointer") {
        pointerAction(action);
      }
    },
    render(term) {
      if (term.cols < 48 || term.rows < 14) {
        viewport = card = projection = undefined;
        historyButton = undefined;
        floorTabs = [];
        return;
      }
      const cardWidth = Math.min(39, Math.floor(term.cols * 0.35));
      card = { x: term.cols - cardWidth - 1, y: 2, width: cardWidth, height: term.rows - 5 };
      viewport = { x: 2, y: 3, width: card.x - 3, height: term.rows - 6 };
      projection = dungeonProjection(viewport, floor, fit, center, !!term.supportsHalfBlocks);
      if (!fit) {
        center = projection.center;
      }
      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t("dev.inspect.title"),
      );
      print(term, 2, 1, text.t("dev.inspect.seed", { seed }), "dim", undefined, card.x - 3);
      floorTabs = [...floors.keys()].map((depth, index) => {
        const label = ` ${depth} `;
        const x = card!.x + 1 + 4 * index;
        print(
          term,
          x,
          1,
          label,
          depth === floor.depth ? "hero" : "dim",
          depth === floor.depth ? "selection" : undefined,
        );
        return { floor: depth, rect: { x, y: 1, width: label.length, height: 1 } };
      });
      const mode = text.t(fit ? "dev.inspect.fit" : "dev.inspect.detail");
      const layerName = text.t(`dev.inspect.layer.${layers[layer]!}`);
      const heading = `${mode} · ${layerName}`;
      print(term, 2, 2, heading, "hero", undefined, viewport.width);
      historyButton = undefined;
      if (
        generated.some(
          ({ definition, timeline }) => definition.id === floor.definition.id && timeline,
        )
      ) {
        const label = text.t("dev.incident.open");
        if (heading.length + label.length + 3 <= viewport.width) {
          historyButton = { x: 2 + heading.length + 3, y: 2, width: label.length, height: 1 };
        } else {
          historyButton = { x: 2, y: term.rows - 3, width: label.length, height: 1 };
        }
      }
      drawMap(term, projection);
      drawCard(term, card);
      const mapHelpOffset = historyButton?.y === term.rows - 3 ? historyButton.width + 3 : 0;
      print(
        term,
        2 + mapHelpOffset,
        term.rows - 3,
        text.t("dev.inspect.controls.map"),
        "dim",
        undefined,
        term.cols - 4 - mapHelpOffset,
      );
      if (historyButton) {
        print(
          term,
          historyButton.x,
          historyButton.y,
          text.t("dev.incident.open"),
          "tech",
          "background",
        );
      }
      print(
        term,
        2,
        term.rows - 2,
        text.t("dev.inspect.controls.screen"),
        "dim",
        undefined,
        term.cols - 4,
      );
    },
  };
  return screen;
}
