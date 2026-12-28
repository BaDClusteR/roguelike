import type { Translator } from "../../i18n";
import { fittedTemplate, fittingOf, fittingRefusal, fittingsOn } from "../../sim/rules/fittings";
import { itemPictureRows } from "../item-picture";
import type {
  DeviceCommand,
  InventoryCommand,
  ThrowCommand,
  UseItemCommand,
  ReadCommand,
} from "../../sim/commands/command";
import type { CommandResult, Game } from "../../sim/game";
import { isBadgeCopier, resolveBadgeCopy } from "../../sim/rules/badge";
import { blastDamage } from "../../sim/rules/blast";
import { weaponNoise } from "../../sim/rules/noise";
import {
  reloadTicks,
  effectiveStats,
  minimumWeaponStrength,
  weaponCost,
} from "../../sim/rules/combat";
import { actionCost, TICKS_PER_SECOND } from "../../sim/core/time";
import { ammoAvailable, itemsOnFloor, itemSlot, itemWeight } from "../../sim/rules/items";
import type { EquipSlot, ItemId, ItemInstance, ItemTemplateId } from "../../sim/state/items";
import { EQUIP_SLOTS } from "../../sim/state/items";
import type { InputAction } from "../input/input";
import type { ContentRegistry, ItemTemplate } from "../../sim/templates";
import type { CellPosition, ColorId, Terminal } from "../terminal";
import { carriedLoad } from "../../sim/rules/carrying";
import { HalfCells, smoothNoise } from "../half-cells";
import { drawBar, loadColor } from "../widgets/bar";
import type { Rect } from "../widgets/box";
import { centered, contains, fill, frame, highlightRow, titledFrame } from "../widgets/box";
import type { MarqueeAnimation } from "../widgets/marquee";
import { createMarquee } from "../widgets/marquee";
import { SelectionList } from "../widgets/selection-list";
import { field, print, printRight, shortcut, wrapText } from "../widgets/text";
import { drawPicture, pictureSize, shrinkPicture } from "../widgets/picture";
import { drawScrollbar } from "../widgets/scrollbar";
import { BADGE_SIZE, badgeCard, badgeCopying, createBadgeScreen, drawBadge } from "./badge-screen";
import { createBadgeBundle } from "./badge-bundle";
import { createTesterScreen } from "./tester-screen";
import type { AnimateTerminalText } from "./terminal-screen";
import { badgeStaff, badgeLabel } from "../script-text";
import { compareWithWorn, diceText, itemMeasures } from "../item-comparison";
import type { ItemMeasure } from "../item-comparison";
import { itemGroups, itemSorter } from "../item-groups";
import {
  conditionOf,
  paintOf,
  rustedPicture,
  rustOf,
  rustWords,
  shortConditionOf,
  uselessWords,
} from "../rusted-picture";
import type { ItemGroup } from "../item-groups";
import { createHelpScreen } from "./help-screen";
import type { Memo } from "../memo";
import type { Screen, ScreenStack } from "./screen-stack";

interface ItemScreenOptions {
  readonly animateName?: MarqueeAnimation;
  readonly stack: ScreenStack;
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
  readonly ground?: boolean;
  readonly memo?: Memo;
  readonly aimThrow?: (item: ItemId) => void;
  readonly animate?: AnimateTerminalText | undefined;
  /** Takes a radio out and turns it on. */
  readonly openRadio?: (item: ItemId) => void;
  readonly openWalkie?: (item: ItemId) => void;
  readonly submit: (
    command: InventoryCommand | UseItemCommand | ReadCommand | DeviceCommand | ThrowCommand,
  ) => CommandResult;
}

const LIST_DIVIDER = 47;
/** A place on the hero in the column on the left: a well with its picture, the name under it. */
const WELL = { width: 19, height: 6, tallest: 8 } as const;
/** The column needs a tall window; on a small one worn things stay at the top of the list. */
const COLUMN_SIZE = { width: 112, height: WELL.height * EQUIP_SLOTS.length + 9 } as const;
// The box a wide card keeps free for the item picture in its top right corner.
const PICTURE = { width: 24, height: 6 } as const;
/** A card this wide is a dark plate in a steel rim; a tall one has the picture in a well on top. */
const PLATE = { width: 44, height: 31, well: 8 } as const;
/** How much of a list row the name takes, with what is told right after it. */
const NAME = { room: 28, worn: 19, single: 32 } as const;

interface ItemRow {
  readonly item: Readonly<ItemInstance>;
  readonly template: ItemTemplate;
  readonly slot: EquipSlot | undefined;
  readonly equipped: boolean;
  readonly number: number;
}

const playsRadio = ({ template }: ItemRow) => template.kind === "misc" && template.radio === true;
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const isWalkie = ({ template }: ItemRow) => template.kind === "misc" && !!template.frequency;

type Row = ItemRow | { readonly group: ItemGroup };
const inventoryTabs = ["items", "passes"] as const;

export function createInventoryScreen({
  stack,
  animateName,
  game,
  content,
  text,
  ground = false,
  memo,
  aimThrow,
  animate,
  openRadio,
  openWalkie,
  submit,
}: ItemScreenOptions): Screen {
  const actor = game.state.core.playerId;
  const hero = () => game.state.location.entities[actor];
  const list = new SelectionList([]);
  const groupOf = itemSorter(content);
  let area: Rect = { x: 0, y: 0, width: 0, height: 1 };
  /** Whether worn things stand in a column of their own, and the list starts past them. */
  let column = false;
  let bagStart = 0;
  let bagScroll = 0;
  let wells: { readonly rect: Rect; readonly index: number }[] = [];
  let selection: ItemId | undefined;
  let tester: Screen | undefined;
  // The passes have a page of their own, which is there while at least one is carried.
  let passes: Screen | undefined;
  let tabAreas: { area: Rect; tab: (typeof inventoryTabs)[number] }[] = [];
  let count: number | undefined;
  /** The part on the selected gun that Tab has put the cursor on. */
  let fittingCursor: number | undefined;
  /** A part looking for a gun to sit on, and the gun under the cursor. */
  let fitChoice: { readonly part: ItemId; index: number } | undefined;
  let message = "";
  let descriptionItem: ItemId | undefined;
  let descriptionArea: Rect | undefined;
  let descriptionOffset = 0;
  let descriptionMax = 0;
  let scrollClick: ReturnType<typeof drawScrollbar>;

  function scrollDescription(lines: number): void {
    descriptionOffset = Math.max(0, Math.min(descriptionMax, descriptionOffset + lines));
  }
  const marquee = createMarquee(
    () => stack.requestRender(),
    () => stack.isTop(screen),
    animateName,
  );

  function rows(): Row[] {
    const player = hero();
    const items = ground
      ? player?.position
        ? itemsOnFloor(game.state.location, player.position)
        : []
      : (player?.inventory?.items ?? []);
    const entries = items.flatMap((item): ItemRow[] => {
      const template = content.items?.[item.templateId];
      if (!template) {
        return [];
      }
      const slot = itemSlot(template);
      const equipped = slot !== undefined && !ground && player?.equipment?.[slot] === item.id;
      return [{ item, template, slot, equipped, number: 0 }];
    });
    if (ground) {
      return entries.map((entry, index) => ({ ...entry, number: index + 1 }));
    }
    const sections: Partial<Record<ItemGroup, ItemRow[]>> = {};
    for (const entry of entries) {
      if (badgeStaff(content, game.state, entry.item)) {
        continue;
      }
      (sections[entry.equipped ? "equipped" : groupOf(entry.template)] ??= []).push(entry);
    }
    let number = 0;
    return itemGroups.flatMap((group): Row[] => {
      const section = sections[group];
      // Worn things in their own column have no number in the list.
      const numbered = (row: ItemRow) => ({
        ...row,
        number: column && group === "equipped" ? 0 : ++number,
      });
      return section ? [{ group }, ...section.map(numbered)] : [];
    });
  }

  function refreshList() {
    const current = rows();
    const previous = current.findIndex((row) => !("group" in row) && row.item.id === selection);
    list.replace(
      current.map((row) => ({ label: "", disabled: "group" in row })),
      previous < 0 ? list.selected : previous,
      area.height,
    );
    selection = selectedRow(current)?.item.id;
    return current;
  }

  function selectedRow(current: readonly Row[]): ItemRow | undefined {
    const row = current[list.selected];
    return row && !("group" in row) ? row : undefined;
  }

  function execute(command: InventoryCommand | UseItemCommand | ReadCommand | ThrowCommand): void {
    const result = submit(command);
    count = undefined;
    message = result.ok ? "" : text.t(result.reason);
  }

  /** Every gun in the bag or in the hands, with the reason a part does not go on it. */
  function gunsFor(part: ItemTemplateId) {
    return (hero()?.inventory?.items ?? [])
      .filter((item) => content.items?.[item.templateId]?.kind === "ranged")
      .map((gun) => ({ gun, refusal: fittingRefusal(content, gun, part) }));
  }

  function chooseGun(action: InputAction): void {
    const choice = fitChoice;
    const part = choice && hero()?.inventory?.items.find(({ id }) => id === choice.part);
    const guns = part ? gunsFor(part.templateId) : [];
    if (!choice || !part || !guns.length || action.type === "cancel") {
      fitChoice = undefined;
      return;
    }
    if (action.type === "move" && (action.direction === "north" || action.direction === "south")) {
      const delta = action.direction === "north" ? -1 : 1;
      // The guns the part does not go on are passed over.
      do {
        choice.index = (choice.index + delta + guns.length) % guns.length;
      } while (guns[choice.index]!.refusal && guns.some(({ refusal }) => !refusal));
      return;
    }
    const chosen =
      action.type === "confirm"
        ? guns[choice.index]
        : action.type === "selectNumber"
          ? guns[action.number - 1]
          : undefined;
    if (chosen && !chosen.refusal) {
      fitChoice = undefined;
      execute({ type: "fit", actor, item: part.id, weapon: chosen.gun.id });
      // The gun with the part on it is what one wants to look at next.
      if (!message) {
        selection = chosen.gun.id;
      }
    }
  }

  function walkFittings(action: InputAction, gun: Readonly<ItemInstance>): void {
    const parts = gun.fittings ?? [];
    if (!parts.length || action.type === "cancel" || action.type === "switchPanel") {
      fittingCursor = undefined;
      return;
    }
    const at = Math.min(fittingCursor ?? 0, parts.length - 1);
    if (action.type === "move" && (action.direction === "north" || action.direction === "south")) {
      fittingCursor = (at + (action.direction === "north" ? -1 : 1) + parts.length) % parts.length;
    } else if (action.type === "confirm") {
      execute({ type: "unfit", actor, weapon: gun.id, part: parts[at]! });
      const left = hero()?.inventory?.items.find(({ id }) => id === gun.id)?.fittings?.length ?? 0;
      fittingCursor = left ? Math.min(at, left - 1) : undefined;
    }
  }

  function openTester(id: ItemId) {
    tester = createTesterScreen(game, content, text, {
      device: id,
      submit,
      animate,
      close() {
        tester?.onExit?.();
        tester = undefined;
      },
    });
  }

  function carriedPasses() {
    return ground
      ? []
      : (hero()?.inventory?.items ?? []).filter((item) => badgeStaff(content, game.state, item));
  }

  function openPasses() {
    marquee.stop();
    passes = createBadgeBundle(
      stack,
      game,
      content,
      text,
      {
        items: carriedPasses(),
        drop: (item) => submit({ type: "drop", actor, item }).ok,
        aimThrow,
        copying: (item) => badgeCopying(game, content, text, item, submit),
        tabs: drawTabs,
        emptied() {
          passes = undefined;
        },
      },
      () => stack.pop(),
    );
  }

  const tabAt = (cell: CellPosition) => tabAreas.find(({ area }) => contains(area, cell))?.tab;

  function drawTabs(term: Terminal, panel: Rect): void {
    tabAreas = [];
    const { length } = carriedPasses();
    if (!length) {
      return;
    }
    let x = panel.x + 2;
    for (const tab of inventoryTabs) {
      const label = ` ${text.t(`ui.inventory.tab.${tab}`, { count: length })} `;
      const here = (tab === "passes") === !!passes;
      const width = [...label].length;
      print(term, x, panel.y, label, here ? "background" : "text", here ? "text" : undefined);
      tabAreas.push({ area: { x, y: panel.y, width, height: 1 }, tab });
      x += width;
      term.put(x, panel.y, "─", "faint");
      x += 1;
    }
  }

  /** The lines of the bag: in a tall window every group of things stands apart. */
  function bagLines(current: readonly Row[]): { row?: Row; index: number }[] {
    return current
      .slice(bagStart)
      .flatMap((row, offset) => [
        ...("group" in row && offset ? [{ index: -1 }] : []),
        { row, index: bagStart + offset },
      ]);
  }

  /** The rows of the list that are shown, with their places in the whole list. */
  function shownRows(current: readonly Row[]): { row?: Row; index: number }[] {
    return column
      ? bagLines(current).slice(bagScroll, bagScroll + area.height)
      : current
          .slice(list.firstVisible, list.firstVisible + area.height)
          .map((row, offset) => ({ row, index: list.firstVisible + offset }));
  }

  /** The place in the whole list of what is under the mouse: a well or a line of the list. */
  function rowAt(cell: CellPosition): number | undefined {
    const well = wells.find(({ rect }) => contains(rect, cell));
    if (well) {
      return well.index;
    }
    if (!contains(area, cell)) {
      return;
    }
    const line = shownRows(rows())[cell.y - area.y];
    return line?.row && line.index;
  }

  /** In the column layout the list keeps the chosen line in sight by itself. */
  function followSelection(current: readonly Row[]): void {
    if (!column) {
      return;
    }
    bagStart = current.findIndex((row, index) => index > 0 && "group" in row);
    if (!current.length || !("group" in current[0]!) || current[0].group !== "equipped") {
      bagStart = 0;
    } else if (bagStart < 0) {
      bagStart = current.length;
    }
    const lines = bagLines(current);
    const at = lines.findIndex(({ index }) => index === list.selected);
    const { length } = lines;
    if (at >= 0) {
      // The name of the part goes along with its first line.
      const top =
        current[list.selected - 1] && "group" in current[list.selected - 1]! ? at - 1 : at;
      bagScroll = Math.min(bagScroll, Math.max(0, top));
      bagScroll = Math.max(bagScroll, at - area.height + 1);
    }
    bagScroll = Math.max(0, Math.min(bagScroll, Math.max(0, length - area.height)));
  }

  /** What is told of the parts on a gun: in full and, where that does not fit, by their number. */
  function fittingWords(gun: Readonly<ItemInstance>): string[] {
    const on = fittingsOn(content, gun);
    const count = text.t("ui.inventory.fittingsCount", { count: on.length });
    return on.length === 1
      ? [text.t(`${on[0]!.templateId}.with`), count]
      : on.length
        ? [count]
        : [];
  }

  function drawList(term: Terminal, panel: Rect, current: readonly Row[]): void {
    const { y } = panel;
    const x = area.x - 1;
    const nameX = x + (column ? 4 : 5);
    const end = area.x + area.width - 2;
    if (!column) {
      print(term, x + 2, y + 1, text.t("ui.inventory.numberHeading"), "dim");
      print(term, x + 5, y + 1, text.t("ui.inventory.nameHeading"), "dim");
      printRight(term, x + 38, y + 1, text.t("ui.inventory.countHeading"), "dim");
      printRight(term, x + 45, y + 1, text.t("ui.inventory.weightHeading"), "dim");
      print(term, x, y + 2, `├${"─".repeat(LIST_DIVIDER - 1)}┤`, "faint");
    }

    shownRows(current).forEach(({ row, index: place }, index) => {
      const line = area.y + index;
      if (!row) {
        return;
      }
      if ("group" in row) {
        const title = text.t(`ui.inventory.group.${row.group}`);
        print(
          term,
          x + 2,
          line,
          title,
          column ? "bagGroup" : "dim",
          column ? "bagInside" : undefined,
        );
        return;
      }
      const selected = place === list.selected;
      const bg = column
        ? selected
          ? "bagChosen"
          : "bagInside"
        : selected
          ? "selection"
          : "background";
      if (column && selected) {
        fill(term, { x: area.x, y: line, width: area.width, height: 1 }, bg);
        term.put(area.x, line, "›", "hero", bg);
      } else if (selected) {
        highlightRow(term, area.x, line, area.width);
      }
      if (!column) {
        print(term, x + 2, line, String(row.number).padStart(2, "0"), "dim", bg, 3);
      }
      // Rust is told right in the row, in the color of the card.
      const state = shortConditionOf(text, row.template, row.item);
      const room = row.equipped ? NAME.worn : NAME.room;
      const stateWidth = state ? [...state.text].length + 1 : 0;
      const nameWidth = Math.max(8, room - stateWidth);
      const name = text.t(row.template.nameKey);
      const free = (row.equipped || state ? nameWidth : NAME.single) - [...name].length - 1;
      const parts = fittingWords(row.item).find((words) => [...words].length <= free);
      print(
        term,
        nameX,
        line,
        marquee.read(name, nameWidth, selected),
        row.template.tone ?? (selected ? "hero" : "text"),
        bg,
        nameWidth,
      );
      if (parts) {
        print(term, nameX + 1 + [...name].length, line, parts, "fitted", bg);
      }
      if (state && nameWidth + stateWidth <= room) {
        printRight(term, nameX + room - 1, line, state.text, state.tone, bg);
      }
      if (row.equipped) {
        print(term, x + 25, line, text.t(`ui.inventory.equipped.${row.slot}`), "dim", bg);
      }
      const count = text.t("ui.inventory.number", { value: row.item.count });
      if (!column) {
        printRight(term, end - 7, line, count, "text", bg);
      } else if (row.item.count > 1) {
        printRight(term, end - 7, line, `×${count}`, "item", bg);
      }
      printRight(
        term,
        end,
        line,
        text.t("ui.inventory.number", { value: itemWeight(content, row.item) / 1000 }),
        column ? "dim" : "text",
        bg,
      );
    });
    const first = column ? bagScroll : list.firstVisible;
    const bg = column ? "bagInside" : undefined;
    if (first > 0) {
      term.put(end + 1, area.y, "↑", "dim", bg);
    }
    if (first + area.height < (column ? bagLines(current) : current).length) {
      term.put(end + 1, area.y + area.height - 1, "↓", "dim", bg);
    }
  }

  /** The canvas bag: a cloth rim with studs, a dark inside and a label sewn on top. */
  function drawBag(term: Terminal, { x, y, width, height }: Rect): void {
    fill(term, { x, y, width, height }, "bagInside");
    const cells = new HalfCells(term.cols, term.rows);
    for (let row = 0; row < height * 2; row += 1) {
      for (let col = 0; col < width; col += 1) {
        if (col >= 2 && col < width - 2 && row >= 3 && row < height * 2 - 3) {
          continue;
        }
        cells.dot(x + col, y * 2 + row, "bagCloth");
        const shade = smoothNoise(321, col / 9, row / 7) * 0.5 + ((row + col) % 2) * 0.07;
        cells.dot(x + col, y * 2 + row, "bagShade", shade);
        if (row === 1 && col % 3 === 0 && col > 1 && col < width - 2) {
          cells.dot(x + col, y * 2 + row, "bagStud");
        }
      }
    }
    cells.draw(term);
    const label = ` ${text.t("ui.inventory.bag")} `;
    const left = x + Math.floor((width - [...label].length) / 2);
    print(term, left, y, label, "bagInk", "bagLabel");
  }

  /** A place on the hero is a dark well in a steel rim. */
  function drawWellRim(term: Terminal, { x, y, width, height }: Rect, color: ColorId): void {
    fill(term, { x, y, width, height }, "cardWell");
    if (!term.supportsHalfBlocks) {
      frame(term, { x, y, width, height }, color);
      return;
    }
    for (let row = y; row < y + height; row += 1) {
      for (const at of [x, x + width - 1]) {
        term.put(at, row, " ", "text", color);
      }
    }
    for (let col = x + 1; col < x + width - 1; col += 1) {
      term.put(col, y, "▀", color, "cardWell");
      term.put(col, y + height - 1, "▄", color, "cardWell");
    }
  }

  /** Between the things worn and those in the bag, at the same height of the screen. */
  function crossOver(current: readonly Row[], toBag: boolean): void {
    const worn = (row: Row | undefined) => !!row && !("group" in row) && row.equipped;
    if (worn(current[list.selected]) !== toBag) {
      return;
    }
    const lines = shownRows(current);
    const well = wells.find(({ index }) => index === list.selected)?.rect;
    const line = area.y + lines.findIndex(({ index }) => index === list.selected);
    const away = (top: number, bottom: number, at: number) =>
      Math.max(0, top - at, at - bottom + 1);
    const places = !column
      ? current.flatMap((row, index) =>
          !("group" in row) && row.equipped !== toBag ? [{ index, far: 0 }] : [],
        )
      : toBag
        ? lines.flatMap(({ row, index }, at) =>
            row && !("group" in row) && well
              ? [{ index, far: away(well.y, well.y + well.height, area.y + at) }]
              : [],
          )
        : wells.map(({ rect, index }) => ({
            index,
            far: away(rect.y, rect.y + rect.height, line),
          }));
    // Of several places that fit equally the upper one is taken.
    const nearest = places.reduce<(typeof places)[number] | undefined>(
      (best, place) => (best && best.far <= place.far ? best : place),
      undefined,
    );
    if (nearest) {
      list.select(nearest.index, area.height);
      selection = selectedRow(current)?.item.id;
    }
  }

  /** The places on the hero, one under another, each with the picture of what is there. */
  function drawWells(term: Terminal, panel: Rect, current: readonly Row[]): void {
    wells = [];
    // The wells share the height of the column, with some air if there is room.
    const height = Math.min(WELL.tallest, Math.floor((panel.height - 5) / EQUIP_SLOTS.length));
    EQUIP_SLOTS.forEach((slot, place) => {
      const rect = {
        x: panel.x + 1,
        y: panel.y + 1 + place * height,
        width: WELL.width,
        height,
      };
      const index = current.findIndex(
        (row) => !("group" in row) && row.equipped && row.slot === slot,
      );
      const row = current[index];
      const worn = row && !("group" in row) ? row : undefined;
      const here = worn !== undefined && index === list.selected;
      drawWellRim(term, rect, here ? "warn" : "cardRim");
      const title = ` ${text.t(`ui.inventory.place.${slot}`)} `;
      print(
        term,
        rect.x + 1,
        rect.y,
        title,
        here ? "background" : "dim",
        here ? "warn" : "cardWell",
      );
      if (!worn) {
        const empty = text.t("ui.inventory.emptyPlace");
        print(
          term,
          rect.x + Math.floor((rect.width - [...empty].length) / 2),
          rect.y + Math.floor(rect.height / 2),
          empty,
          "faint",
          "cardWell",
        );
        return;
      }
      wells.push({ rect, index });
      if (worn.item.count > 1) {
        printRight(
          term,
          rect.x + rect.width - 2,
          rect.y + 1,
          `×${worn.item.count}`,
          "item",
          "cardWell",
        );
      }
      const art = term.supportsHalfBlocks ? itemPictureRows(content, worn.item) : undefined;
      if (art) {
        const template = fittedTemplate(content, worn.template, worn.item);
        const rusted = rustedPicture(
          { rows: shrinkPicture(art), tones: content.pictures!.tones },
          String(worn.item.id),
          rustOf(worn.item.age),
          paintOf(template),
        );
        const size = pictureSize(rusted.rows);
        const room = rect.height - 3;
        drawPicture(
          term,
          rect.x + 1 + Math.max(0, Math.floor((rect.width - 2 - size.width) / 2)),
          rect.y + 1 + Math.max(0, Math.floor((room - size.height) / 2)),
          rusted.rows,
          rusted.tones,
          "cardWell",
        );
      }
      print(
        term,
        rect.x + 1,
        rect.y + rect.height - 2,
        marquee.read(text.t(worn.template.nameKey), rect.width - 2, here),
        worn.template.tone ?? (here ? "hero" : "text"),
        "cardWell",
        rect.width - 2,
      );
    });
  }

  function drawCard(term: Terminal, panel: Rect, selected: ItemRow): void {
    // A gun is described as it shoots, with its parts on.
    const template = fittedTemplate(content, selected.template, selected.item);
    const whole = {
      x: area.x + LIST_DIVIDER,
      y: panel.y + 1,
      width: panel.x + panel.width - area.x - LIST_DIVIDER - 1,
      height: panel.height - 5,
    };
    const plate = whole.width >= PLATE.width;
    const topped = plate && whole.height >= PLATE.height;
    const bg: ColorId = plate ? "cardBody" : "background";
    const x = whole.x + (plate ? 3 : 1);
    const width = whole.width - (plate ? 6 : 2);
    const bottom = whole.y + whole.height - 1;
    const art = term.supportsHalfBlocks ? itemPictureRows(content, selected.item) : undefined;
    const rusted =
      art &&
      rustedPicture(
        { rows: art, tones: content.pictures!.tones },
        String(selected.item.id),
        rustOf(selected.item.age),
        paintOf(template),
      );
    // On a small card a long gun is shown at half its size.
    const picture =
      rusted && pictureSize(rusted.rows).width > width ? shrinkPicture(rusted.rows) : rusted?.rows;
    const tones = rusted?.tones;
    const size = picture && pictureSize(picture);
    if (plate) {
      drawPlate(term, whole);
    }
    if (topped) {
      const well = { x, y: whole.y + 1, width, height: PLATE.well };
      fill(term, well, "cardWell");
      if (picture && tones && size) {
        drawPicture(
          term,
          x + Math.floor((width - size.width) / 2),
          well.y + Math.floor((well.height - size.height) / 2),
          picture,
          tones,
          "cardWell",
        );
      }
    }
    const y = topped ? whole.y + PLATE.well + 1 : plate ? whole.y : panel.y;
    // A wide card shows the picture next to the properties; a narrow one below the description.
    const beside = !topped && size !== undefined && width >= 2 * PICTURE.width + 12;
    const pictureWidth = Math.max(PICTURE.width, size?.width ?? 0);
    const rowWidth = (row: number) =>
      beside && row <= y + PICTURE.height ? width - pictureWidth - 2 : width;
    if (beside && picture && tones) {
      const well = plate ? "cardWell" : bg;
      fill(
        term,
        { x: x + width - pictureWidth, y: y + 1, width: pictureWidth, height: PICTURE.height },
        well,
      );
      drawPicture(
        term,
        x + width - pictureWidth + Math.floor((pictureWidth - size.width) / 2),
        y + 1 + Math.ceil((PICTURE.height - size.height) / 2),
        picture,
        tones,
        well,
      );
    }
    print(
      term,
      x,
      y + 1,
      text.t(template.nameKey).toUpperCase(),
      template.tone ?? "hero",
      bg,
      rowWidth(y + 1),
    );
    const kind = text.t(`ui.inventory.kind.${fittingOf(template) ? "fitting" : template.kind}`);
    print(term, x, y + 2, kind, "dim", bg);
    // How worn the thing is stands next to what it is, if there is room for both.
    const worn = conditionOf(text, template, selected.item);
    const condition = worn && {
      ...worn,
      text: plate ? worn.text.charAt(0).toLowerCase() + worn.text.slice(1) : worn.text,
    };
    const conditionX = x + [...kind].length + 3;
    const conditionBeside =
      plate && !!condition && conditionX + [...condition.text].length <= x + rowWidth(y + 2);
    if (condition && conditionBeside) {
      print(term, conditionX - 3, y + 2, " · ", "dim", bg);
      print(term, conditionX, y + 2, condition.text, condition.tone, bg);
    }
    let line = y + 3;
    const parts = fittingsOn(content, selected.item);
    if (parts.length) {
      const names = parts.map(({ templateId }) => text.t(`${templateId}.name.short`)).join(", ");
      const words = text.t("ui.inventory.fittingsLine", { names });
      for (const row of wrapText(words, rowWidth(line))) {
        print(term, x, line, row, "fitted", bg);
        line += 1;
      }
    }
    print(term, x, line, plate ? "" : "─".repeat(rowWidth(line)), "faint", bg);
    line += 1;
    const valueX = x + 17;
    const measures = itemMeasures(content, text, template);
    const bare = itemMeasures(content, text, selected.template);
    // On a small card the parts under the cursor need the room of what they do not change.
    const brief = fittingCursor !== undefined && parts.length > 0 && !topped;
    const comparison = compareWithWorn(content, text, hero(), selected.item);
    const property = (name: string, value: string, tone?: ColorId, measure?: ItemMeasure) => {
      if (brief && !measure) {
        return;
      }
      const changed = measure && measures[measure]?.shown !== bare[measure]?.shown;
      field(term, x, line, valueX, text.t(name), value, tone ?? (changed ? "fitted" : "text"), bg);
      const mark = measure && comparison?.mark(measure);
      if (mark) {
        const at = valueX + [...value].length + 2;
        const room = x + rowWidth(line) - at;
        print(term, at, line, mark.sign, mark.tone, bg, room);
        if (mark.sign !== "=") {
          print(term, at + 2, line, mark.other, "dim", bg, Math.max(0, room - 2));
        }
      }
      line += 1;
    };
    if (template.throwable?.effect.kind === "blast" && template.explosion) {
      const { radius, damage, edgePercent } = template.explosion;
      property(
        "ui.inventory.damage",
        text.t("ui.character.range", {
          min: blastDamage(damage, radius, radius, edgePercent),
          max: damage,
        }),
      );
      property("ui.inventory.blast", text.t("ui.inventory.number", { value: radius }));
      property(
        "ui.inventory.fuse",
        text.t("ui.inventory.fuseSeconds", {
          seconds: template.throwable.effect.duration / TICKS_PER_SECOND,
        }),
      );
    }
    if (template.kind === "melee" || template.kind === "ranged") {
      const actor = hero();
      const explosion =
        template.kind === "ranged" ? content.items?.[template.weapon.ammo]?.explosion : undefined;
      const loudness = explosion
        ? content.noise?.loudness.blast
        : weaponNoise(content, template.weapon);
      if (loudness !== undefined) {
        const label = loudness >= 38 ? "deafening" : loudness >= 16 ? "loud" : "quiet";
        property("ui.inventory.noise", text.t(`ui.inventory.noise.${label}`), undefined, "noise");
      }
      if (explosion) {
        const { damage, radius, edgePercent } = explosion;
        const min = blastDamage(damage, radius, radius, edgePercent);
        property(
          "ui.inventory.damage",
          text.t("ui.character.range", { min, max: damage }),
          undefined,
          "damage",
        );
        property(
          "ui.inventory.blast",
          text.t("ui.inventory.number", { value: radius }),
          undefined,
          "blast",
        );
      } else {
        const hit = template.weapon.hitBonus ?? 0;
        property("ui.inventory.damage", diceText(text, template.weapon), undefined, "damage");
        property(
          "ui.inventory.hit",
          text.t("ui.inventory.hitValue", { sign: hit > 0 ? "+" : "", value: hit }),
          undefined,
          "hit",
        );
      }
      if (template.kind === "ranged") {
        const { range, ammo, capacity } = template.weapon;
        const label = content.items?.[ammo]?.nameKey;
        property(
          "ui.inventory.range",
          text.t("ui.inventory.number", { value: range }),
          undefined,
          "range",
        );
        if (label) {
          property("ui.inventory.ammo", text.t(label));
        }
        property(
          "ui.inventory.magazine",
          text.t("ui.inventory.loadedReserve", {
            loaded: selected.item.loaded ?? 0,
            capacity,
            reserve: actor ? ammoAvailable(actor, ammo) : 0,
          }),
          undefined,
          "magazine",
        );
        if ((template.weapon.burst ?? 1) > 1) {
          property(
            "ui.inventory.fireMode",
            text.t("ui.weapon.burstSize", { count: template.weapon.burst ?? 1 }),
          );
        }
      }
      if (actor) {
        const speed = effectiveStats(content, actor).speed;
        const time = (action: "attack" | "aim") => {
          const ticks = actionCost(
            action,
            speed,
            weaponCost(content, actor, template.weapon, action),
          );
          const label = text.t(
            `ui.inventory.speed.${ticks < 90 ? "fast" : ticks <= 110 ? "normal" : "slow"}`,
          );
          property(
            `ui.inventory.time.${action}`,
            plate
              ? text.t("ui.inventory.speedSeconds", { label, seconds: ticks / TICKS_PER_SECOND })
              : text.t("ui.weapon.reloadTime", { seconds: ticks / TICKS_PER_SECOND }),
          );
        };
        time("attack");
        time("aim");
        if (template.kind === "ranged") {
          const { weapon } = template;
          const mode = weapon.reloadMode ?? "magazine";
          const first = reloadTicks(content, actor, weapon) / TICKS_PER_SECOND;
          const second = reloadTicks(content, actor, weapon, true) / TICKS_PER_SECOND;
          property("ui.inventory.time.reload", text.t(`ui.weapon.reload.${mode}`));
          property(
            "ui.inventory.reloadTime",
            mode === "staged"
              ? text.t("ui.weapon.reloadSplitTime", { first, second })
              : text.t("ui.weapon.reloadTime", { seconds: first }),
          );
        }
        const strength = minimumWeaponStrength(content, actor, template.weapon);
        if (strength) {
          const have = effectiveStats(content, actor).strength;
          const enough = have >= strength;
          property(
            "ui.inventory.strength",
            enough ? String(strength) : `${strength} ${text.t("look.need.lack", { have })}`,
            enough ? "ok" : "hostile",
          );
        }
      }
    } else if (template.kind === "armor") {
      property(
        "ui.inventory.protection",
        text.t("ui.inventory.number", { value: template.protection }),
        undefined,
        "protection",
      );
    }
    if (condition && !conditionBeside) {
      property("ui.inventory.condition", condition.text, condition.tone);
    }
    // Weight is not weighed against: moving a thing to the belt changes nothing carried.
    const partsWeight = parts.reduce(
      (sum, { templateId }) => sum + (content.items?.[templateId]?.weight ?? 0),
      0,
    );
    property(
      "ui.inventory.unitWeight",
      text.t("ui.inventory.kilograms", { value: (template.weight + partsWeight) / 1000 }),
      partsWeight ? "fitted" : undefined,
    );
    if (comparison) {
      const { slot, name } = comparison;
      const against = text.t("ui.inventory.compared", { slot, name });
      // On a tall card it stands apart from what is told of the thing itself.
      line += Number(topped);
      print(term, x, line, against, "dim", bg, rowWidth(line));
      line += 1;
    }
    if (!plate) {
      print(term, x, line, "─".repeat(rowWidth(line)), "faint");
      line += 1;
    }
    if (fittingCursor !== undefined && parts.length) {
      drawFittings(term, { x, y: line + 1, width, height: bottom - line - 1 }, parts, bg);
      return;
    }
    if (descriptionItem !== selected.item.id) {
      descriptionItem = selected.item.id;
      descriptionOffset = 0;
    }
    const height = Math.max(0, bottom - line - 1);
    if (width >= BADGE_SIZE.width && height >= BADGE_SIZE.height) {
      const badge = badgeCard(game, content, text, selected.item);
      if (badge) {
        drawBadge(term, x + Math.floor((width - BADGE_SIZE.width) / 2), line + 1, badge);
        return;
      }
    }
    const identity = badgeLabel(text, content, game.state, selected.item);
    const paragraphs: { text: string; tone: ColorId }[] = [];
    const say = (words: string, tone: ColorId = "text") =>
      paragraphs.push(...wrapText(words, width - 1).map((row) => ({ text: row, tone })));
    const useless = uselessWords(text, template, selected.item);
    if (useless) {
      say(useless, "danger");
      paragraphs.push({ text: "", tone: "text" });
    }
    say(identity ?? text.t(template.descriptionKey));
    const rust = rustWords(text, template, selected.item);
    if (rust) {
      paragraphs.push({ text: "", tone: "text" });
      say(rust);
    }
    // What the parts do is told in grey words, never in numbers.
    const part = fittingOf(template);
    for (const fitting of part ? [part] : parts.map(({ fitting }) => fitting)) {
      paragraphs.push({ text: "", tone: "text" });
      say(text.t(fitting.effectKey), "dim");
    }
    if (part) {
      const keys = part.fits.flatMap((id) => content.items?.[id]?.nameKey ?? []);
      paragraphs.push({ text: "", tone: "text" });
      say(text.t("ui.inventory.fitsOn", { guns: { kind: "nounList", keys } }), "dim");
    }
    if (isBadgeCopier(content, selected.item)) {
      const copies = selected.item.badgeCopies?.filter((copy) =>
        resolveBadgeCopy(game.state, content, copy),
      );
      paragraphs.unshift(
        { text: text.t("ui.copier.total", { count: copies?.length ?? 0 }), tone: "text" },
        { text: "", tone: "text" },
      );
    }
    descriptionArea = { x, y: line + 1, width, height };
    descriptionMax = Math.max(0, paragraphs.length - height);
    scrollDescription(0);
    paragraphs
      .slice(descriptionOffset, descriptionOffset + height)
      .forEach((paragraph, index) =>
        print(term, x, line + 1 + index, paragraph.text, paragraph.tone, bg),
      );
    if (
      picture &&
      tones &&
      size &&
      !beside &&
      !topped &&
      paragraphs.length + size.height < height
    ) {
      drawPicture(
        term,
        x + Math.floor((width - size.width) / 2),
        line + 1 + height - size.height,
        picture,
        tones,
        bg,
      );
    }
    scrollClick = drawScrollbar(
      term,
      { x: x + width - 1, y: line + 1 },
      height,
      paragraphs.length,
      descriptionOffset,
      "text",
      "faint",
      bg,
    );
  }

  /** The plate of the card in its steel rim, lighter on top. */
  function drawPlate(term: Terminal, { x, y, width, height }: Rect): void {
    fill(term, { x, y, width, height }, "cardBody");
    for (let row = y; row < y + height; row += 1) {
      term.put(x + 1, row, " ", "text", "cardRim");
      term.put(x + width - 2, row, " ", "text", "cardRim");
      // The plate stands a little away from the lines of the form.
      term.put(x, row, " ", "text", "background");
      term.put(x + width - 1, row, " ", "text", "background");
    }
    if (!term.supportsHalfBlocks) {
      return;
    }
    for (let col = x + 1; col < x + width - 1; col += 1) {
      const side = col === x + 1 || col === x + width - 2;
      term.put(col, y, "▀", "cardLight", side ? "cardRim" : "cardBody");
      term.put(col, y + height - 1, "▄", "cardRim", side ? "cardRim" : "cardBody");
    }
  }

  /** The parts on the gun one can walk through, and what the chosen one does. */
  function drawFittings(
    term: Terminal,
    { x, y, width, height }: Rect,
    parts: ReturnType<typeof fittingsOn>,
    bg: ColorId,
  ): void {
    print(term, x, y, text.t("ui.inventory.fittings"), "dim", bg);
    parts.forEach(({ templateId }, index) => {
      const row = y + 1 + index;
      const here = index === fittingCursor;
      const name = `${here ? "›" : " "} ${capital(text.t(`${templateId}.name.short`))}`;
      if (here) {
        const hint = text.t("ui.inventory.unfitHere");
        fill(term, { x, y: row, width, height: 1 }, "selection");
        if ([...name].length + [...hint].length < width) {
          printRight(term, x + width - 1, row, hint, "dim", "selection");
        }
      }
      print(term, x, row, name, here ? "hero" : "text", here ? "selection" : bg);
    });
    const chosen = parts[fittingCursor ?? 0];
    if (chosen) {
      wrapText(text.t(chosen.fitting.effectKey), width)
        .slice(0, Math.max(0, height - parts.length - 2))
        .forEach((row, index) => print(term, x, y + parts.length + 2 + index, row, "dim", bg));
    }
  }

  function drawControls(
    term: Terminal,
    panel: Rect,
    selected: ItemRow | undefined,
    multiple: boolean,
  ): void {
    const { x, y, height } = panel;
    const player = hero();
    if (player) {
      const { weight, capacity, level } = carriedLoad(content, player);
      print(term, x + 2, y + height - 3, text.t("ui.world.load"), "dim");
      drawBar(term, x + 7, y + height - 3, 20, weight, capacity, loadColor(level));
      print(
        term,
        x + 28,
        y + height - 3,
        text.t("ui.world.loadValue", { weight: weight / 1000, capacity: capacity / 1000 }),
        level ? loadColor(level) : "text",
      );
    }
    if (selected && !ground && aimThrow && count === undefined) {
      const label = text.t("ui.inventory.throwShortcut");
      const width = [...`Shift+G — ${label}`].length;
      shortcut(term, x + panel.width - width - 2, y + height - 3, "Shift+G", label);
    }
    const controls: [string, string][] = [];
    const row = y + height - 2;
    let next = x + 2;
    if (selected && count !== undefined) {
      const label = text.t("ui.inventory.chooseCount", { count, total: selected.item.count });
      print(term, next, row, label, "text");
      next += [...label].length + 3;
      controls.push(["← →", "ui.inventory.quantity"], ["Enter", "ui.inventory.drop"]);
    } else if (fitChoice) {
      const part = player?.inventory?.items.find(({ id }) => id === fitChoice?.part);
      const guns = part ? gunsFor(part.templateId).length : 0;
      controls.push(["↑ ↓", "ui.inventory.navigate"], ["Enter", "ui.inventory.fitHere"]);
      if (guns > 1) {
        controls.push([`1–${Math.min(9, guns)}`, "ui.inventory.fitNumber"]);
      }
    } else if (selected && fittingCursor !== undefined) {
      controls.push(
        ["↑ ↓", "ui.inventory.fitting"],
        ["Enter", "ui.inventory.unfit"],
        ["Tab", "ui.inventory.backToItems"],
      );
    } else if (selected) {
      if (multiple) {
        const across = column && !ground && wells.length > 0 && bagStart < rows().length;
        controls.push([across ? "↑ ↓ ← →" : "↑ ↓", "ui.inventory.navigate"]);
      }
      // Enter only hangs a charge on the belt: it is thrown from there.
      if (!ground && selected.slot === "belt") {
        controls.push(["Enter", selected.equipped ? "ui.inventory.unbelt" : "ui.inventory.belt"]);
      } else if (!ground && fittingOf(selected.template)) {
        controls.push(["Enter", "ui.inventory.fitOn"]);
      } else if (ground || selected.slot) {
        const key = ground
          ? "ui.pickup.controls"
          : selected.equipped
            ? "ui.inventory.unequip"
            : "ui.inventory.equip";
        controls.push(["Enter", key]);
      } else if (
        !ground &&
        (isBadgeCopier(content, selected.item) || playsRadio(selected) || isWalkie(selected))
      ) {
        controls.push(["Enter", "ui.copier.open"]);
      } else if (selected.item.readable) {
        controls.push(["Enter", "ui.readable.read"]);
      } else if (selected.template.throwable && aimThrow) {
        controls.push(["Enter", "ui.inventory.throw"]);
      } else if (selected.template.kind === "misc" && selected.template.use) {
        controls.push(["Enter", "ui.inventory.use"]);
      }
      if (!ground) {
        if (selected.template.kind === "ranged" && selected.item.loaded) {
          controls.push(["U", "ui.inventory.unload"]);
        }
        controls.push(["D", "ui.inventory.drop"]);
        if (selected.item.count > 1) {
          controls.push(["S", "ui.inventory.split"]);
        }
      }
    }
    if (!ground && selected?.item.fittings?.length && fittingCursor === undefined && !fitChoice) {
      controls.push(["Tab", "ui.inventory.fittingsKey"]);
    } else if (count === undefined && tabAreas.length && fittingCursor === undefined) {
      controls.push(["Tab", "ui.inventory.passes"]);
    }
    const badge = ground && selected && badgeCard(game, content, text, selected.item);
    if (badge) {
      const copying = selected && badgeCopying(game, content, text, selected.item, submit);
      controls.push(["X", copying?.state === "fresh" ? "ui.copier.take" : "ui.badge.view"]);
    } else if (ground && selected?.item.readable) {
      controls.push(["X", "ui.readable.read"]);
    }
    controls.push([
      "Esc",
      count !== undefined
        ? "ui.inventory.cancelCount"
        : fitChoice || fittingCursor !== undefined
          ? "ui.inventory.cancelFit"
          : "ui.close",
    ]);
    // What does not fit the line is left out rather than cut in half; Esc is always known.
    const end = x + panel.width - 2;
    for (const [key, label] of controls) {
      const words = text.t(label);
      if (next + [...`${key} — ${words}`].length > end) {
        continue;
      }
      next = shortcut(term, next, row, key, words) + 3;
    }
  }

  const screen: Screen = {
    nativePanRepeat: true,
    acceptsTab: true,
    onExit() {
      marquee.stop();
      tester?.onExit?.();
    },
    onAction(action) {
      if (tester) {
        tester.onAction(action);
        return;
      }
      if (action.type === "openHelp") {
        stack.push(createHelpScreen(stack, text, { memo }));
        return;
      }
      if (fitChoice) {
        chooseGun(action);
        return;
      }
      const gun = !ground && !passes ? selectedRow(refreshList())?.item : undefined;
      if (fittingCursor !== undefined && gun) {
        walkFittings(action, gun);
        return;
      }
      fittingCursor = undefined;
      if (action.type === "switchPanel" && gun?.fittings?.length) {
        fittingCursor = 0;
        return;
      }
      const clicked =
        action.type === "pointer" && action.kind === "click" ? tabAt(action.cell) : undefined;
      if (clicked || action.type === "switchPanel") {
        if (clicked ? clicked === "items" : passes) {
          passes = undefined;
        } else if (!passes && count === undefined && carriedPasses().length) {
          openPasses();
        }
        return;
      }
      if (passes) {
        passes.onAction(action);
        return;
      }
      if (action.type === "cancel" || (!ground && action.type === "openInventory")) {
        if (count !== undefined) {
          count = undefined;
        } else {
          stack.pop();
        }
        return;
      }
      const current = refreshList();
      const pointed =
        action.type === "pointer" && action.kind !== "leave" ? rowAt(action.cell) : undefined;
      if (action.type === "pointer" && action.kind === "click" && action.doubleClick) {
        const row = pointed === undefined ? undefined : current[pointed];
        if (pointed === undefined || !row || "group" in row) {
          if (pointed !== undefined || contains(area, action.cell)) {
            return;
          }
        } else {
          if (count !== undefined && pointed !== list.selected) {
            return;
          }
          list.select(pointed, area.height);
          selection = selectedRow(current)?.item.id;
          action = { type: "confirm" };
        }
      }
      const selected = selectedRow(current);
      if (count !== undefined && selected) {
        if (action.type === "move") {
          const delta = action.direction === "east" ? 1 : action.direction === "west" ? -1 : 0;
          count = Math.max(1, Math.min(selected.item.count - 1, count + delta));
        } else if (action.type === "confirm") {
          execute({ type: "drop", actor, item: selected.item.id, count });
        }
        return;
      }

      if (action.type === "pointer" && action.kind === "move" && action.dragFrom) {
        scrollDescription(scrollClick?.(action.cell, action.dragFrom) ?? 0);
      } else if (action.type === "scrollText" && descriptionArea) {
        scrollDescription(action.delta * descriptionArea.height);
      } else if (
        action.type === "pointer" &&
        action.kind !== "leave" &&
        descriptionArea &&
        contains(descriptionArea, action.cell)
      ) {
        if (action.kind === "wheel") {
          scrollDescription(action.delta);
        } else if (action.kind === "click") {
          scrollDescription(scrollClick?.(action.cell) ?? 0);
        }
      } else if (action.type === "move" || action.type === "panCamera") {
        if (action.direction === "north" || action.direction === "south") {
          const delta = action.direction === "north" ? -1 : 1;
          if (action.type === "panCamera") {
            const starts = ground
              ? [0]
              : current.flatMap((row, index) => ("group" in row ? [index + 1] : []));
            if (starts.length) {
              const following = starts.findIndex((start) => start > list.selected);
              const group = (following < 0 ? starts.length : following) - 1;
              const next = (group + delta + starts.length) % starts.length;
              const index =
                delta === 1 ? starts[next]! : (starts[next + 1] ?? current.length + 1) - 2;
              list.select(index, area.height);
            }
          } else {
            list.move(delta, area.height, true);
          }
          selection = selectedRow(current)?.item.id;
        } else if (!ground && (action.direction === "west" || action.direction === "east")) {
          crossOver(current, action.direction === "east");
        }
      } else if (
        action.type === "pointer" &&
        action.kind !== "leave" &&
        (contains(area, action.cell) || pointed !== undefined)
      ) {
        if ((action.kind === "click" || action.kind === "move") && pointed !== undefined) {
          const row = current[pointed];
          if (row && !("group" in row)) {
            list.select(pointed, area.height);
          }
        } else if (action.kind === "wheel") {
          list.move(action.delta, area.height);
        }
        selection = selectedRow(current)?.item.id;
      } else if (selected) {
        const { item, slot, equipped } = selected;
        const badge = badgeCard(game, content, text, item);
        if (action.type === "inspect" && badge) {
          const copying = badgeCopying(game, content, text, item, submit);
          if (copying.state === "fresh") {
            copying.copy();
            message = copying.note()?.text ?? "";
            return;
          }
          stack.push(createBadgeScreen(stack, badge, text, copying));
        } else if (action.type === "inspect" && item.readable) {
          execute({ type: "read", actor, target: item.id });
        } else if (action.type === "useBelt" && !ground && slot === "belt") {
          execute(
            equipped
              ? { type: "unequip", actor, slot }
              : { type: "equip", actor, item: item.id, slot },
          );
        } else if (action.type === "confirm") {
          if (ground) {
            execute({ type: "pickUp", actor, item: item.id });
          } else if (fittingOf(selected.template)) {
            const index = gunsFor(item.templateId).findIndex(({ refusal }) => !refusal);
            if (index >= 0) {
              fitChoice = { part: item.id, index };
              message = "";
            } else {
              message = text.t("ui.inventory.noGunFor");
            }
          } else if (slot && equipped) {
            execute({ type: "unequip", actor, slot });
          } else if (slot) {
            execute({ type: "equip", actor, item: item.id, slot });
          } else if (isBadgeCopier(content, item)) {
            marquee.stop();
            openTester(item.id);
          } else if (isWalkie(selected)) {
            openWalkie?.(item.id);
          } else if (playsRadio(selected)) {
            openRadio?.(item.id);
          } else if (item.readable) {
            execute({ type: "read", actor, target: item.id });
          } else if (selected.template.throwable && aimThrow) {
            aimThrow(item.id);
          } else if (selected.template.kind === "misc" && selected.template.use) {
            execute({ type: "use", actor, item: item.id });
          }
        } else if (action.type === "throwItem" && !ground && aimThrow) {
          aimThrow(item.id);
        } else if (action.type === "dropItem" && !ground) {
          execute({ type: "drop", actor, item: item.id });
        } else if (action.type === "unload" && !ground && selected.template.kind === "ranged") {
          execute({ type: "unload", actor, item: item.id });
        } else if (action.type === "splitStack" && !ground && item.count > 1) {
          count = 1;
          message = "";
        }
      }
    },
    render(term) {
      const shown = tester ?? passes;
      if (shown) {
        shown.render(term);
        return;
      }
      descriptionArea = undefined;
      scrollClick = undefined;
      if (term.cols < 80 || term.rows < 15) {
        return;
      }
      const panel = centered(term, Math.min(120, term.cols), Math.min(40, term.rows));
      const { x, y, width, height } = panel;
      column = !ground && width >= COLUMN_SIZE.width && height >= COLUMN_SIZE.height;
      // Worn things stand in a column on the left; the list and the card move to the right.
      const shift = column ? WELL.width + 2 : 0;
      const seam = x + shift + LIST_DIVIDER;
      if (column) {
        // No form is drawn round real things: the places on the hero, the bag and the card.
        fill(term, panel, "background");
        print(term, x + 2, y, text.t("ui.inventory.title").toUpperCase(), "hero");
        drawBag(term, { x: x + shift, y: y + 1, width: LIST_DIVIDER, height: height - 5 });
      } else {
        titledFrame(
          term,
          panel,
          text.t(ground ? "ui.pickup.title" : "ui.inventory.title"),
          ground ? "" : text.t("ui.inventory.form"),
        );
        term.put(seam, y, "┬", "faint");
        for (let row = 1; row < height - 4; row += 1) {
          term.put(seam, y + row, "│", "faint");
        }
        const rule = [...`├${"─".repeat(width - 2)}┤`];
        rule[LIST_DIVIDER] = "┴";
        print(term, x, y + height - 4, rule.join(""), "faint");
      }
      drawTabs(term, panel);
      area = column
        ? { x: x + shift + 2, y: y + 3, width: LIST_DIVIDER - 4, height: height - 9 }
        : { x: x + 1, y: y + 3, width: LIST_DIVIDER - 1, height: height - 7 };
      const current = refreshList();
      followSelection(current);
      const selected = selectedRow(current);
      wells = [];
      if (column) {
        drawWells(term, panel, current);
      }
      drawList(term, panel, current);
      if (selected) {
        drawCard(term, panel, selected);
      } else {
        marquee.stop();
        print(term, x + 2, y + 4, text.t(ground ? "ui.pickup.empty" : "ui.inventory.empty"), "dim");
      }
      if (message) {
        const room = panel.x + width - seam - 2;
        const plate = room >= PLATE.width;
        const place = { x: seam + (plate ? 4 : 2), y: y + height - (plate ? 6 : 5) };
        print(
          term,
          place.x,
          place.y,
          message.padEnd(plate ? room - 6 : 0),
          "text",
          plate ? "cardBody" : undefined,
          room - (plate ? 6 : 2),
        );
      }
      drawControls(term, panel, selected, current.filter((row) => !("group" in row)).length > 1);
      drawFitChoice(term);
    },
  };

  /** «Куда поставить глушитель?»: the guns a part goes on, over the list. */
  function drawFitChoice(term: Terminal): void {
    const choice = fitChoice;
    const part = choice && hero()?.inventory?.items.find(({ id }) => id === choice.part);
    const template = part && content.items?.[part.templateId];
    const guns = part ? gunsFor(part.templateId) : [];
    if (!choice || !part || !template || !guns.length) {
      return;
    }
    // With a few guns the rows stand apart; many are shown around the chosen one.
    const step = guns.length * 2 + 3 <= area.height - 2 ? 2 : 1;
    const shown = Math.min(guns.length, Math.floor((area.height - 5) / step) + 1);
    const first = Math.max(0, Math.min(guns.length - shown, choice.index - shown + 1));
    const box = { x: area.x + 1, y: area.y + 1, width: 54, height: (shown - 1) * step + 5 };
    fill(term, box, "panel");
    frame(term, box, "dim", "panel");
    print(
      term,
      box.x + 2,
      box.y,
      ` ${text.t("ui.inventory.fitWhere", { part: { kind: "nounKey", key: template.nameKey } })} `,
      "text",
      "panel",
      box.width - 4,
    );
    guns.slice(first, first + shown).forEach(({ gun, refusal }, offset) => {
      const index = first + offset;
      const row = box.y + 2 + offset * step;
      const selected = index === choice.index;
      if (selected) {
        highlightRow(term, box.x + 1, row, box.width - 2);
      }
      const bg = selected ? "selection" : "panel";
      const name = content.items?.[gun.templateId]?.nameKey;
      print(term, box.x + 2, row, String(index + 1), refusal ? "faint" : "dim", bg);
      const tone = refusal ? "faint" : selected ? "hero" : "text";
      print(term, box.x + 5, row, name ? text.t(name) : "", tone, bg, 15);
      const slot = fittingOf(template)?.slot;
      const note = !refusal
        ? (fittingWords(gun)[0] ?? text.t("ui.inventory.bare"))
        : text.t(`ui.inventory.misfit.${refusal === "command.slotTaken" ? "taken" : slot}`);
      const held = hero()?.equipment?.hand === gun.id;
      const where = held && !refusal ? `${text.t("ui.inventory.equipped.hand")}, ${note}` : note;
      print(term, box.x + 21, row, where, refusal ? "faint" : "dim", bg, box.width - 22);
    });
  }
  // With nothing else in the bag the passes are what it was opened for.
  if (!rows().length && carriedPasses().length) {
    openPasses();
  }
  return screen;
}
