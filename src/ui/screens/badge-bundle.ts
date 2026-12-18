import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import type { ItemInstance } from "../../sim/state/items";
import type { ContentRegistry } from "../../sim/templates";
import { badgeOwner } from "../script-text";
import { centered, contains, highlightRow, titledFrame, type Rect } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import type { Terminal } from "../terminal";
import { print, printRight, shortcut, wrapText } from "../widgets/text";
import {
  badgeCard,
  copyCard,
  BADGE_SIZE,
  createBadgeScreen,
  drawBadge,
  type BadgeCard,
  type BadgeCopying,
} from "./badge-screen";
import type { Screen, ScreenStack } from "./screen-stack";

interface Group {
  label: string;
  count: number;
  expanded: boolean;
  children: Row[];
}
interface Pass {
  label: string;
  job: string;
  item?: Readonly<ItemInstance>;
  card: BadgeCard;
  copying?: BadgeCopying;
}
type Row = Group | Pass;
type Source =
  | {
      items: readonly Readonly<ItemInstance>[];
      drop: (item: number) => boolean;
      aimThrow?: ((item: number) => void) | undefined;
      copying: (item: Readonly<ItemInstance>) => BadgeCopying;
      /** Draws the tabs of the inventory over the frame. */
      tabs: (term: Terminal, panel: Rect) => void;
      /** The last pass is gone. */
      emptied: () => void;
    }
  | { device: Readonly<ItemInstance>; copy: () => void; status: string };

export function createBadgeBundle(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  source: Source,
  close: () => void,
): Screen {
  const { location, core } = game.state;
  const sites: Group[] = [];
  const byLevel = new Map<string, Pass[]>();
  const tester = "device" in source;
  const totalKey = tester ? "ui.copier.total" : "ui.bundle.total";
  if (tester) {
    for (const copy of source.device.badgeCopies ?? []) {
      const card = copyCard(game, content, text, copy);
      if (card) {
        const level = byLevel.get(card.level) ?? [];
        level.push({ label: card.name, job: card.title, card });
        byLevel.set(card.level, level);
      }
    }
  } else {
    for (const item of source.items) {
      const owner = badgeOwner(content, game.state, text, item);
      const card = badgeCard(game, content, text, item);
      if (!owner || !card) {
        continue;
      }
      const level = byLevel.get(owner.level) ?? [];
      const copying = source.copying(item);
      level.push({ label: owner.name, job: owner.job, item, card, copying });
      byLevel.set(owner.level, level);
    }
  }
  for (const site of content.facilities ?? []) {
    const local = location.facility?.id === site.id;
    const group: Group = {
      label: text.t(
        site.nameKey ?? core.world?.locations[site.levels[0]!.id]?.nameKey ?? "ui.bundle.title",
      ),
      count: 0,
      expanded: local,
      children: [],
    };
    site.levels.forEach(({ id }, index) => {
      const passes = byLevel.get(id);
      if (!passes) {
        return;
      }
      passes.sort(
        (a, b) => a.label.localeCompare(b.label, "ru") || a.card.badge.number - b.card.badge.number,
      );
      const current = local && id === location.id;
      const floor = {
        label: text.t("ui.bundle.level", { level: index + 1 }),
        count: passes.length,
        expanded: current,
        children: passes,
      };
      group.count += passes.length;
      if (current) {
        group.children.unshift(floor);
      } else {
        group.children.push(floor);
      }
    });
    if (group.count) {
      if (local) {
        sites.unshift(group);
      } else {
        sites.push(group);
      }
    }
  }

  function flatten() {
    const result: { row: Row; depth: number }[] = [];
    function add(row: Row, depth: number) {
      result.push({ row, depth });
      if ("children" in row && row.expanded) {
        for (const child of row.children) {
          add(child, depth + 1);
        }
      }
    }
    for (const site of sites) {
      add(site, 0);
    }
    return result;
  }
  const total = () => sites.reduce((sum, site) => sum + site.count, 0);
  let rows = flatten();
  let index = Math.max(
    0,
    rows.findIndex(({ row }) => "card" in row),
  );
  let first = 0;
  let area: Rect;
  let scroll: ReturnType<typeof drawScrollbar>;
  let button: Rect | undefined;
  function select(next: number) {
    index = Math.max(0, Math.min(rows.length - 1, next));
    first = Math.max(0, index - area.height + 1, Math.min(first, index, rows.length - area.height));
  }
  function remove(pass: Pass) {
    for (const site of sites) {
      const floor = site.children.find(
        (r): r is Group => "children" in r && r.children.includes(pass),
      );
      if (floor) {
        floor.children.splice(floor.children.indexOf(pass), 1);
        if (--floor.count === 0) {
          site.children.splice(site.children.indexOf(floor), 1);
        }
        if (--site.count === 0) {
          sites.splice(sites.indexOf(site), 1);
        }
        break;
      }
    }
    if (!tester && total() === 0) {
      source.emptied();
      return;
    }
    rows = flatten();
    select(index);
  }
  return {
    onAction(action) {
      if (action.type === "cancel" || action.type === "openInventory") {
        close();
        return;
      }
      if (
        tester &&
        (action.type === "aimShot" ||
          (button &&
            action.type === "pointer" &&
            action.kind === "click" &&
            contains(button, action.cell)))
      ) {
        source.copy();
        return;
      }
      if (!rows.length) {
        return;
      }
      if (
        action.type === "move" &&
        (action.direction === "north" || action.direction === "south")
      ) {
        select((index + (action.direction === "north" ? -1 : 1) + rows.length) % rows.length);
        return;
      }
      if (action.type === "pointer" && action.kind !== "leave") {
        if (action.kind === "wheel") {
          select(index + action.delta);
          return;
        }
        const drag = action.kind === "move" ? action.dragFrom : undefined;
        if (drag || action.kind === "click") {
          const delta = scroll?.(action.cell, drag);
          if (delta !== undefined) {
            const next = Math.min(
              Math.max(0, rows.length - area.height),
              Math.max(0, first + delta),
            );
            select(index + next - first);
            first = next;
            return;
          }
        }
        if (drag || !contains(area, action.cell)) {
          return;
        }
        const next = first + action.cell.y - area.y;
        if (next >= rows.length) {
          return;
        }
        select(next);
        if (action.kind !== "click" || ("card" in rows[index]!.row && !action.doubleClick)) {
          return;
        }
        action = { type: "confirm" };
      }
      const current = rows[index]?.row;
      if (!current) {
        return;
      }
      if ("children" in current) {
        if (action.type === "confirm") {
          current.expanded = !current.expanded;
          rows = flatten();
          select(index);
        }
      } else if (action.type === "confirm") {
        stack.push(createBadgeScreen(stack, current.card, text, current.copying));
      } else if (action.type === "aimShot") {
        current.copying?.copy();
      } else if (!tester && current.item) {
        if (action.type === "dropItem" && source.drop(current.item.id)) {
          remove(current);
        } else if (action.type === "throwItem" && source.aimThrow) {
          source.aimThrow(current.item.id);
        }
      }
    },
    render(term) {
      const panel = centered(term, Math.min(120, term.cols), Math.min(40, term.rows));
      const { x, y, width, height } = panel;
      const split = x + Math.min(Math.floor(width / 2), width - BADGE_SIZE.width - 4);
      area = { x: x + 1, y: y + 2, width: split - x - 2, height: height - 6 };
      select(index);
      const current = rows[index]?.row;
      titledFrame(
        term,
        panel,
        tester ? text.t("ui.copier.title") : "",
        text.t(totalKey, { count: total() }),
      );
      if (!tester) {
        source.tabs(term, panel);
      }
      for (let i = 1; i < height - 3; i++) {
        term.put(split, y + i, "│", "faint");
      }
      if (tester) {
        const label = text.t("ui.copier.copy");
        button = { x: x + 2, y: y + height - 2, width: label.length, height: 1 };
        print(term, button.x, button.y, label, "background", "badgeLock");
        print(term, x + 2, y + height - 3, source.status, "item", undefined, width - 4);
        if (!rows.length) {
          print(term, area.x + 2, area.y, text.t("ui.copier.empty"), "dim");
        }
      }
      rows.slice(first, first + area.height).forEach(({ row, depth }, i) => {
        const line = area.y + i;
        const active = first + i === index;
        const bg = active ? "selection" : "background";
        if (active) {
          highlightRow(term, area.x, line, area.width);
        }
        const left = area.x + 2 + depth * 2;
        if ("children" in row) {
          print(
            term,
            left,
            line,
            (row.expanded ? "▼ " : "▶ ") + row.label,
            active ? "hero" : "item",
            bg,
            split - left - 6,
          );
          printRight(term, split - 3, line, String(row.count), "text", bg);
        } else {
          print(term, left, line, row.label, active ? "hero" : "text", bg, 16);
          const copied = row.copying?.state;
          const room = split - left - (copied ? 20 : 18);
          if (copied === "recorded") {
            term.put(split - 3, line, "✓", "ok", bg);
          }
          print(
            term,
            left + 16,
            line,
            row.job.length > room ? row.job.slice(0, room - 1) + "…" : row.job,
            "dim",
            bg,
            room,
          );
        }
      });
      scroll = drawScrollbar(
        term,
        { x: split - 1, y: area.y },
        area.height,
        rows.length,
        first,
        "item",
        "faint",
        "background",
      );
      const right = split + 2;
      const space = x + width - right - 2;
      const card = current && "card" in current ? current.card : undefined;
      if (card && space >= BADGE_SIZE.width && area.height >= BADGE_SIZE.height) {
        drawBadge(
          term,
          right + Math.floor((space - BADGE_SIZE.width) / 2),
          area.y + Math.floor((area.height - BADGE_SIZE.height) / 2),
          card,
        );
      } else {
        const lines = card
          ? "wear" in card
            ? [card.surname, card.name, card.title, card.number, card.workplace, card.clearance]
            : [card.name, card.title, card.number, card.clearance]
          : current && "children" in current
            ? [current.label, text.t(totalKey, { count: current.count })]
            : [text.t("ui.copier.hint")];
        lines
          .flatMap((line) => wrapText(line, space))
          .forEach((line, i) =>
            print(term, right, area.y + i, line, i ? "text" : "hero", undefined, space),
          );
      }
      const row = y + height - 2;
      if (tester) {
        const left = button ? button.x + button.width + 2 : x + 2;
        print(term, left, row, text.t("ui.copier.keys"), "text", undefined, width - 4);
        return;
      }
      const copying = current && "card" in current ? current.copying : undefined;
      const note = copying?.note();
      if (note) {
        print(term, x + 2, row - 1, note.text, note.tone, undefined, width - 4);
      }
      const keys: [string, string][] = card
        ? [
            ["Enter", "ui.badge.view"],
            ...(copying?.state === "fresh" ? [["F", "ui.copier.take"] as [string, string]] : []),
            ["D", "ui.inventory.drop"],
          ]
        : [["Enter", "ui.bundle.fold"]];
      let next = x + 2;
      for (const [key, label] of [...keys, ["Tab", "ui.bundle.items"], ["Esc", "ui.close"]]) {
        next = shortcut(term, next, row, key!, text.t(label!)) + 3;
      }
    },
  };
}
