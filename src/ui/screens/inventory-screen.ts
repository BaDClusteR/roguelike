import type { Translator } from "../../i18n";
import type { InventoryCommand, UseItemCommand, ReadCommand } from "../../sim/commands/command";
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
import type { EquipSlot, ItemId, ItemInstance } from "../../sim/state/items";
import type { ContentRegistry, ItemTemplate } from "../../sim/templates";
import type { CellPosition, ColorId, Terminal } from "../terminal";
import { carriedLoad } from "../../sim/rules/carrying";
import { drawBar, loadColor } from "../widgets/bar";
import type { Rect } from "../widgets/box";
import { centered, contains, highlightRow, titledFrame } from "../widgets/box";
import type { MarqueeAnimation } from "../widgets/marquee";
import { createMarquee } from "../widgets/marquee";
import { SelectionList } from "../widgets/selection-list";
import { field, print, printRight, shortcut, wrapText } from "../widgets/text";
import { drawPicture, pictureSize } from "../widgets/picture";
import { drawScrollbar } from "../widgets/scrollbar";
import { BADGE_SIZE, badgeCard, badgeCopying, createBadgeScreen, drawBadge } from "./badge-screen";
import { createBadgeBundle } from "./badge-bundle";
import { badgeStaff, badgeLabel } from "../script-text";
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
  readonly dev?: boolean;
  readonly memo?: Memo;
  readonly aimThrow?: (item: ItemId) => void;
  readonly submit: (command: InventoryCommand | UseItemCommand | ReadCommand) => CommandResult;
}

const LIST_DIVIDER = 47;
// The box a wide card keeps free for the item picture in its top right corner.
const PICTURE = { width: 24, height: 6 } as const;
const groups = ["equipped", "melee", "armor", "misc"] as const;
type ItemGroup = (typeof groups)[number];

interface ItemRow {
  readonly item: Readonly<ItemInstance>;
  readonly template: ItemTemplate;
  readonly slot: EquipSlot | undefined;
  readonly equipped: boolean;
  readonly number: number;
}

type Row = ItemRow | { readonly group: ItemGroup };
const inventoryTabs = ["items", "passes"] as const;

export function createInventoryScreen({
  stack,
  animateName,
  game,
  content,
  text,
  ground = false,
  dev = false,
  memo,
  aimThrow,
  submit,
}: ItemScreenOptions): Screen {
  const actor = game.state.core.playerId;
  const hero = () => game.state.location.entities[actor];
  const list = new SelectionList([]);
  let area: Rect = { x: 0, y: 0, width: 0, height: 1 };
  let selection: ItemId | undefined;
  let tester: Screen | undefined;
  // The passes have a page of their own, which is there while at least one is carried.
  let passes: Screen | undefined;
  let tabAreas: { area: Rect; tab: (typeof inventoryTabs)[number] }[] = [];
  let count: number | undefined;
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
    const sections: Record<ItemGroup, ItemRow[]> = {
      equipped: [],
      melee: [],
      armor: [],
      misc: [],
    };
    for (const entry of entries) {
      if (badgeStaff(content, game.state, entry.item)) {
        continue;
      }
      const kind = entry.template.kind === "ranged" ? "melee" : entry.template.kind;
      sections[entry.equipped ? "equipped" : kind].push(entry);
    }
    let number = 0;
    return groups.flatMap((group): Row[] =>
      sections[group].length === 0
        ? []
        : [{ group }, ...sections[group].map((row) => ({ ...row, number: ++number }))],
    );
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

  function execute(command: InventoryCommand | UseItemCommand | ReadCommand): void {
    const result = submit(command);
    count = undefined;
    message = result.ok ? "" : text.t(result.reason);
  }

  function openTester(id: ItemId, status = "") {
    const device = game.state.location.entities[actor]?.inventory?.items.find(
      (entry) => entry.id === id,
    );
    if (!device) {
      tester = undefined;
      return;
    }
    tester = createBadgeBundle(
      stack,
      game,
      content,
      text,
      {
        device,
        status,
        copy() {
          const result = submit({ type: "copyBadges", actor, item: id });
          if (!result.ok) {
            openTester(id, text.t(result.reason));
            return;
          }
          const event = result.events.find((entry) => entry.type === "badgesCopied");
          openTester(
            id,
            event
              ? text.t("log.badgesCopied", { added: event.added, unreadable: event.unreadable })
              : "",
          );
        },
      },
      () => {
        tester = undefined;
      },
    );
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

  function drawList(term: Terminal, panel: Rect, current: readonly Row[]): void {
    const { x, y } = panel;
    print(term, x + 2, y + 1, text.t("ui.inventory.numberHeading"), "dim");
    print(term, x + 5, y + 1, text.t("ui.inventory.nameHeading"), "dim");
    printRight(term, x + 38, y + 1, text.t("ui.inventory.countHeading"), "dim");
    printRight(term, x + 45, y + 1, text.t("ui.inventory.weightHeading"), "dim");
    print(term, x, y + 2, `├${"─".repeat(LIST_DIVIDER - 1)}┤`, "faint");

    current.slice(list.firstVisible, list.firstVisible + area.height).forEach((row, index) => {
      const line = area.y + index;
      if ("group" in row) {
        print(term, x + 2, line, text.t(`ui.inventory.group.${row.group}`), "dim");
        return;
      }
      const selected = list.firstVisible + index === list.selected;
      const bg = selected ? "selection" : "background";
      if (selected) {
        highlightRow(term, area.x, line, area.width);
      }
      print(term, x + 2, line, String(row.number).padStart(2, "0"), "dim", bg, 3);
      print(
        term,
        x + 5,
        line,
        marquee.read(text.t(row.template.nameKey), row.equipped ? 20 : 28, selected),
        row.template.tone ?? (selected ? "hero" : "text"),
        bg,
        row.equipped ? 20 : 28,
      );
      if (row.equipped) {
        print(term, x + 25, line, text.t(`ui.inventory.equipped.${row.slot}`), "dim", bg);
      }
      printRight(
        term,
        x + 38,
        line,
        text.t("ui.inventory.number", { value: row.item.count }),
        "text",
        bg,
      );
      printRight(
        term,
        x + 45,
        line,
        text.t("ui.inventory.number", { value: itemWeight(content, row.item) / 1000 }),
        "text",
        bg,
      );
    });
    if (list.firstVisible > 0) {
      term.put(x + 46, area.y, "↑", "dim");
    }
    if (list.firstVisible + area.height < current.length) {
      term.put(x + 46, area.y + area.height - 1, "↓", "dim");
    }
  }

  function drawCard(term: Terminal, panel: Rect, selected: ItemRow): void {
    const { template } = selected;
    const x = panel.x + LIST_DIVIDER + 2;
    const y = panel.y;
    const width = panel.x + panel.width - x - 2;
    const tones = content.pictures?.tones;
    const picture = term.supportsHalfBlocks ? content.pictures?.items[template.id] : undefined;
    const size = picture && pictureSize(picture);
    // A wide card shows the picture next to the properties; a narrow one below the description.
    const beside = size !== undefined && width >= 2 * PICTURE.width + 12;
    const rowWidth = (row: number) =>
      beside && row <= y + PICTURE.height ? width - PICTURE.width - 2 : width;
    if (beside && picture && tones) {
      drawPicture(
        term,
        x + width - PICTURE.width + Math.floor((PICTURE.width - size.width) / 2),
        y + 1 + Math.ceil((PICTURE.height - size.height) / 2),
        picture,
        tones,
      );
    }
    print(
      term,
      x,
      y + 1,
      text.t(template.nameKey).toUpperCase(),
      template.tone ?? "hero",
      undefined,
      rowWidth(y + 1),
    );
    print(term, x, y + 2, text.t(`ui.inventory.kind.${template.kind}`), "dim");
    print(term, x, y + 3, "─".repeat(rowWidth(y + 3)), "faint");
    const valueX = x + 17;
    let line = y + 4;
    const property = (name: string, value: string, tone?: ColorId) => {
      field(term, x, line++, valueX, text.t(name), value, tone);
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
        property("ui.inventory.noise", text.t(`ui.inventory.noise.${label}`));
      }
      if (explosion) {
        const { damage, radius, edgePercent } = explosion;
        const min = blastDamage(damage, radius, radius, edgePercent);
        property("ui.inventory.damage", text.t("ui.character.range", { min, max: damage }));
        property("ui.inventory.blast", text.t("ui.inventory.number", { value: radius }));
      } else {
        const [count, sides] = template.weapon.dice;
        const hit = template.weapon.hitBonus ?? 0;
        property("ui.inventory.damage", text.t("ui.inventory.dice", { count, sides }));
        property(
          "ui.inventory.hit",
          text.t("ui.inventory.hitValue", { sign: hit > 0 ? "+" : "", value: hit }),
        );
      }
      if (template.kind === "ranged") {
        const { range, ammo, capacity } = template.weapon;
        const label = content.items?.[ammo]?.nameKey;
        property("ui.inventory.range", text.t("ui.inventory.number", { value: range }));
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
            dev ? text.t("ui.inventory.speedTicks", { label, ticks }) : label,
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
      );
    }
    property(
      "ui.inventory.unitWeight",
      text.t("ui.inventory.kilograms", { value: template.weight / 1000 }),
    );
    print(term, x, line, "─".repeat(rowWidth(line)), "faint");
    line += 1;
    if (descriptionItem !== selected.item.id) {
      descriptionItem = selected.item.id;
      descriptionOffset = 0;
    }
    const height = Math.max(0, panel.y + panel.height - 6 - line);
    if (width >= BADGE_SIZE.width && height >= BADGE_SIZE.height) {
      const badge = badgeCard(game, content, text, selected.item);
      if (badge) {
        drawBadge(term, x + Math.floor((width - BADGE_SIZE.width) / 2), line + 1, badge);
        return;
      }
    }
    const identity = badgeLabel(text, content, game.state, selected.item);
    const paragraphs = wrapText(identity ?? text.t(template.descriptionKey), width - 1);
    if (isBadgeCopier(content, selected.item)) {
      const copies = selected.item.badgeCopies?.filter((copy) =>
        resolveBadgeCopy(game.state, content, copy),
      );
      paragraphs.unshift(text.t("ui.copier.total", { count: copies?.length ?? 0 }), "");
    }
    descriptionArea = { x, y: line + 1, width, height };
    descriptionMax = Math.max(0, paragraphs.length - height);
    scrollDescription(0);
    paragraphs
      .slice(descriptionOffset, descriptionOffset + height)
      .forEach((paragraph, index) => print(term, x, line + 1 + index, paragraph, "text"));
    if (picture && tones && size && !beside && paragraphs.length + size.height < height) {
      drawPicture(
        term,
        x + Math.floor((width - size.width) / 2),
        line + 1 + height - size.height,
        picture,
        tones,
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
      "background",
    );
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
    if (selected && !ground && !selected.template.throwable && aimThrow && count === undefined) {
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
    } else if (selected) {
      if (multiple) {
        controls.push(["↑ ↓", "ui.inventory.navigate"]);
      }
      if (ground || selected.slot) {
        const key = ground
          ? "ui.pickup.controls"
          : selected.equipped
            ? "ui.inventory.unequip"
            : "ui.inventory.equip";
        controls.push(["Enter", key]);
      } else if (isBadgeCopier(content, selected.item)) {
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
    if (count === undefined && tabAreas.length) {
      controls.push(["Tab", "ui.inventory.passes"]);
    }
    const badge = ground && selected && badgeCard(game, content, text, selected.item);
    if (badge) {
      controls.push(["X", "ui.badge.view"]);
    } else if (ground && selected?.item.readable) {
      controls.push(["X", "ui.readable.read"]);
    }
    controls.push(["Esc", count === undefined ? "ui.close" : "ui.inventory.cancelCount"]);
    for (const [key, label] of controls) {
      next = shortcut(term, next, row, key, text.t(label)) + 3;
    }
  }

  const screen: Screen = {
    nativePanRepeat: true,
    acceptsTab: true,
    onExit: marquee.stop,
    onAction(action) {
      if (tester) {
        tester.onAction(action);
        return;
      }
      if (action.type === "openHelp") {
        stack.push(createHelpScreen(stack, text, { memo }));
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
      if (
        action.type === "pointer" &&
        action.kind === "click" &&
        action.doubleClick &&
        contains(area, action.cell)
      ) {
        const row = action.cell.y - area.y;
        if (
          (count !== undefined && list.firstVisible + row !== list.selected) ||
          !list.selectRow(row)
        ) {
          return;
        }
        selection = selectedRow(current)?.item.id;
        action = { type: "confirm" };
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
        }
      } else if (
        action.type === "pointer" &&
        action.kind !== "leave" &&
        contains(area, action.cell)
      ) {
        if (action.kind === "click" || action.kind === "move") {
          list.selectRow(action.cell.y - area.y);
        } else if (action.kind === "wheel") {
          list.move(action.delta, area.height);
        }
        selection = selectedRow(current)?.item.id;
      } else if (selected) {
        const { item, slot, equipped } = selected;
        const badge = badgeCard(game, content, text, item);
        if (action.type === "inspect" && badge) {
          const copying = badgeCopying(game, content, text, item, submit);
          stack.push(createBadgeScreen(stack, badge, text, copying));
        } else if (action.type === "inspect" && item.readable) {
          execute({ type: "read", actor, target: item.id });
        } else if (action.type === "confirm") {
          if (ground) {
            execute({ type: "pickUp", actor, item: item.id });
          } else if (slot && equipped) {
            execute({ type: "unequip", actor, slot });
          } else if (slot) {
            execute({ type: "equip", actor, item: item.id, slot });
          } else if (isBadgeCopier(content, item)) {
            marquee.stop();
            openTester(item.id);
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
      const seam = x + LIST_DIVIDER;
      titledFrame(
        term,
        panel,
        text.t(ground ? "ui.pickup.title" : "ui.inventory.title"),
        ground ? "" : text.t("ui.inventory.form"),
      );
      drawTabs(term, panel);
      term.put(seam, y, "┬", "faint");
      for (let row = 1; row < height - 4; row += 1) {
        term.put(seam, y + row, "│", "faint");
      }
      print(
        term,
        x,
        y + height - 4,
        `├${"─".repeat(LIST_DIVIDER - 1)}┴${"─".repeat(width - LIST_DIVIDER - 2)}┤`,
        "faint",
      );
      area = { x: x + 1, y: y + 3, width: LIST_DIVIDER - 1, height: height - 7 };
      const current = refreshList();
      const selected = selectedRow(current);
      drawList(term, panel, current);
      if (selected) {
        drawCard(term, panel, selected);
      } else {
        marquee.stop();
        print(term, x + 2, y + 4, text.t(ground ? "ui.pickup.empty" : "ui.inventory.empty"), "dim");
      }
      if (message) {
        print(term, seam + 2, y + height - 5, message, "text", undefined, width - LIST_DIVIDER - 4);
      }
      drawControls(term, panel, selected, current.filter((row) => !("group" in row)).length > 1);
    },
  };
  // With nothing else in the bag the passes are what it was opened for.
  if (!rows().length && carriedPasses().length) {
    openPasses();
  }
  return screen;
}
