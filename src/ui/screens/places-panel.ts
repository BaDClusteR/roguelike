import type { Translator } from "../../i18n";
import type { Point } from "../../sim/core/geometry";
import { distanceSquared } from "../../sim/core/geometry";
import type { Game } from "../../sim/game";
import type { ContentRegistry } from "../../sim/templates";
import type { SiteId, SiteKind } from "../../sim/world/overworld";
import { siteAt } from "../../sim/world/overworld";
import { drawRust } from "../hardware";
import type { InputAction } from "../input/input";
import type { CellPosition, ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, wrapText } from "../widgets/text";
import { glassColor } from "./hud-frame";
import type { TravelWay } from "./walk-route";
import { quickestWay } from "./walk-route";

export const siteGlyph: Readonly<Record<SiteKind, string>> = {
  settlement: "⌂",
  ruins: "□",
  wastes: "⊙",
  cave: "∩",
  laboratory: "¤",
};

const PANEL = { least: 32, most: 40, share: 0.3 };
/** The map keeps at least so many columns; a narrower window goes without the list. */
const MAP_COLUMNS = 30;
const PLACES = { least: 3, most: 10 };
/** The heading over the list and what is told of the chosen place under it. */
const TOLD_ROWS = 9;
const ROOMY = 22;

/** The columns of the panel at the right edge of the region's map, with its rail; 0 for none. */
export function placesWidth(cols: number): number {
  const width = Math.max(PANEL.least, Math.min(PANEL.most, Math.floor(cols * PANEL.share)));
  return cols - width - 1 >= MAP_COLUMNS ? width + 1 : 0;
}

/** Which way to look for the place: a word for one of the eight sides. */
function sideOf(from: Point, to: Point): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const vertical = Math.abs(dy) * 2 > Math.abs(dx) ? (dy < 0 ? "north" : "south") : "";
  const horizontal = Math.abs(dx) * 2 > Math.abs(dy) ? (dx < 0 ? "west" : "east") : "";
  return vertical + horizontal;
}

export interface PlacesPanel {
  readonly focused: () => boolean;
  /** The place the route is drawn to. */
  readonly goal: () => Point | undefined;
  /** The place the map has to show: only while it is being picked in the list. */
  readonly shown: () => Point | undefined;
  readonly way: () => TravelWay | undefined;
  /** The mouse over the map points at a place as well as the mouse over the list does. */
  readonly point: (at: Point | undefined) => void;
  readonly reset: () => void;
  readonly onAction: (action: InputAction) => boolean;
  readonly draw: (term: Terminal, area: Rect) => void;
}

/** The known places beside the map of the region: one list for the arrows and for the mouse. */
export function createPlacesPanel(
  game: Game,
  content: ContentRegistry,
  text: Translator,
): PlacesPanel {
  let focused = false;
  let chosen: SiteId | undefined;
  let hovered: { id: SiteId; inList: boolean } | undefined;
  let offset = 0;
  let visible = 1;
  let rows: Rect | undefined;
  let panel: Rect | undefined;
  let bar: ReturnType<typeof drawScrollbar>;
  let measured: { key: string; way: TravelWay | undefined } | undefined;

  const places = () => Object.values(game.state.core.world?.sites ?? {}).filter((s) => s.known);
  const hero = () => game.state.location.entities[game.state.core.playerId]?.position;
  const current = () => {
    const id = hovered?.id ?? chosen;
    return id && places().find((place) => place.id === id);
  };

  function rowAt(cell: CellPosition) {
    return rows && contains(rows, cell) ? places()[offset + cell.y - rows.y] : undefined;
  }

  function scroll(delta: number): void {
    offset = Math.max(0, Math.min(offset + delta, places().length - visible));
  }

  function choose(index: number): void {
    const list = places();
    const at = Math.max(0, Math.min(index, list.length - 1));
    chosen = list[at]?.id;
    hovered = undefined;
    offset = Math.max(at - visible + 1, Math.min(offset, at));
  }

  function way(): TravelWay | undefined {
    const from = hero();
    const to = current()?.position;
    if (!from || !to) {
      return;
    }
    // Only the way to the place in question is looked for, and once per step of the hero.
    const key = `${game.state.core.time}:${from.x},${from.y}:${to.x},${to.y}`;
    if (measured?.key !== key) {
      measured = { key, way: quickestWay(game, content, from, to) };
    }
    return measured.way;
  }

  function tell(): { name: string; facts: string[]; note: string } | undefined {
    const place = current();
    const from = hero();
    if (!place || !from) {
      return;
    }
    const here = distanceSquared(from, place.position) === 0;
    const minutes = way()?.minutes;
    const time = here
      ? text.t("ui.region.arrived")
      : minutes === undefined
        ? text.t("ui.region.noWay")
        : minutes < 60
          ? text.t("ui.region.underHour")
          : text.t("ui.region.hours", { hours: Math.round(minutes / 60) });
    const kind = `ui.region.site.${place.kind}`;
    return {
      name: nameOf(place),
      facts: [
        here
          ? text.t("ui.region.kind", { kind })
          : text.t("ui.region.kindAndSide", {
              kind,
              side: `ui.region.side.${sideOf(from, place.position)}`,
            }),
        time,
      ],
      note: text.has(`${place.id}.about`) ? text.t(`${place.id}.about`) : "",
    };
  }

  function nameOf(place: ReturnType<typeof places>[number]): string {
    const short = `${place.id}.name`;
    return text.t(
      text.has(short)
        ? short
        : (game.state.core.world?.locations[place.location]?.nameKey ?? `${place.location}.name`),
    );
  }

  return {
    focused: () => focused,
    goal: () => current()?.position,
    shown: () => (focused || hovered?.inList ? current()?.position : undefined),
    way,
    point(at) {
      const place = at && siteAt(game.state.core.world, at);
      if (place?.known) {
        hovered = { id: place.id, inList: false };
      } else if (hovered && !hovered.inList) {
        hovered = undefined;
      }
    },
    reset() {
      focused = false;
      chosen = hovered = measured = undefined;
      offset = 0;
      rows = panel = bar = undefined;
    },
    onAction(action) {
      if (action.type === "pointer") {
        if (action.kind === "leave") {
          hovered = undefined;
          return false;
        }
        if (action.kind === "wheel") {
          if (!panel || !action.cell || !contains(panel, action.cell)) {
            return false;
          }
          scroll(action.delta);
          hovered = undefined;
          return true;
        }
        const place = rowAt(action.cell);
        hovered = place && { id: place.id, inList: true };
        if (action.kind !== "click" || !panel || !contains(panel, action.cell)) {
          return false;
        }
        const step = bar?.(action.cell);
        if (step !== undefined) {
          scroll(step);
        } else if (place) {
          // A second click takes the route off the map.
          chosen = chosen === place.id ? undefined : place.id;
          if (!chosen) {
            hovered = undefined;
          }
        }
        return true;
      }
      if (action.type === "switchPanel") {
        focused = !focused && places().length > 0;
        if (focused) {
          choose(
            Math.max(
              0,
              places().findIndex(({ id }) => id === (hovered?.id ?? chosen)),
            ),
          );
        }
        return true;
      }
      if (!focused) {
        return false;
      }
      if (action.type === "move") {
        const delta = action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0;
        choose(places().findIndex(({ id }) => id === chosen) + delta);
        return true;
      }
      if (action.type === "confirm" || action.type === "cancel") {
        focused = false;
        // Enter leaves the route on the map to walk by, Esc takes it off.
        if (action.type === "cancel") {
          chosen = undefined;
        }
        return true;
      }
      if (action.type !== "shift") {
        focused = false;
      }
      return false;
    },
    draw(term, area) {
      panel = area;
      const list = places();
      const inner = { x: area.x + 3, width: area.width - 5 };
      const roomy = area.height >= ROOMY;
      const room = area.height - TOLD_ROWS - (roomy ? 3 : 0);
      visible = Math.min(
        Math.max(1, list.length),
        Math.max(PLACES.least, Math.min(PLACES.most, room)),
      );
      scroll(0);
      fill(term, area, glassColor);
      const rail = { x: area.x, y: area.y, width: 1, height: area.height };
      fill(term, rail, "hudBody");
      drawRust(term, rail, "hud.rail.places", 0.1);
      print(
        term,
        inner.x,
        area.y,
        text.t("ui.region.sites").toUpperCase(),
        focused ? "hero" : "dim",
        glassColor,
        inner.width,
      );
      rows = { x: area.x + 1, y: area.y + 2, width: area.width - 2, height: visible };
      const place = current();
      if (!list.length) {
        wrapText(text.t("ui.region.noSites"), inner.width).forEach((line, row) => {
          print(term, inner.x, area.y + 2 + row, line, "dim", glassColor);
        });
      }
      for (const [row, site] of list.slice(offset, offset + visible).entries()) {
        const y = rows.y + row;
        const picked = site.id === place?.id;
        const ground = picked ? "selection" : glassColor;
        if (picked) {
          fill(term, { ...rows, y, height: 1 }, ground);
          print(term, area.x + 1, y, "›", focused ? "hero" : "dim", ground);
        }
        print(term, inner.x, y, siteGlyph[site.kind], picked ? "item" : "dim", ground);
        const width = inner.width - 2;
        print(term, inner.x + 2, y, nameOf(site), picked ? "hero" : "text", ground, width);
      }
      bar = drawScrollbar(
        term,
        { x: area.x + area.width - 1, y: rows.y },
        visible,
        list.length,
        offset,
        "text",
        "dim",
        glassColor,
      );
      const told = tell();
      if (!told) {
        return;
      }
      const said = (line: string, tone: ColorId) => ({ line, tone });
      const lines = [
        ...wrapText(told.name.toUpperCase(), inner.width).map((line) => said(line, "hero")),
        ...told.facts.map((line, index) => said(line, index ? "item" : "dim")),
        ...(roomy ? [said("", "dim")] : []),
        ...wrapText(told.note, inner.width).map((line) => said(line, "text")),
      ];
      const top = rows.y + visible + (roomy ? 2 : 1);
      lines.slice(0, Math.max(0, area.y + area.height - top)).forEach(({ line, tone }, row) => {
        print(term, inner.x, top + row, line, tone, glassColor, inner.width);
      });
    },
  };
}
