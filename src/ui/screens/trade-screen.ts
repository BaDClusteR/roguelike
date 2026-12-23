import type { Translator } from "../../i18n";
import { fittedTemplate } from "../../sim/rules/fittings";
import { itemPictureRows } from "../item-picture";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import {
  merchantPrices,
  merchantTemplate,
  offeredItems,
  prepareTrade,
} from "../../sim/rules/trade";
import { localBadge } from "../../sim/rules/badge";
import { MenuList } from "../widgets/menu-list";
import { heapAt } from "../../sim/rules/items";
import type { ItemId, ItemInstance } from "../../sim/state/items";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import type { Baskets } from "../../sim/trade/types";
import type { ColorId, Terminal } from "../terminal";
import { bloodTones } from "../theme";
import { carriedLoad } from "../../sim/rules/carrying";
import { corpseAt } from "../../sim/rules/corpses";
import { badgeOwner, badgeLabel, lockerOwner } from "../script-text";
import { compareWithWorn, itemMeasures } from "../item-comparison";
import { itemGroups, itemSorter } from "../item-groups";
import { conditionOf, paintOf, rustedPicture, rustOf, rustWords } from "../rusted-picture";
import type { ItemGroup } from "../item-groups";
import type { Rect } from "../widgets/box";
import { centered, contains, highlightRow, titledFrame } from "../widgets/box";
import { createMarquee } from "../widgets/marquee";
import type { MarqueeAnimation } from "../widgets/marquee";
import { drawPicture, pictureSize } from "../widgets/picture";
import { drawScrollbar } from "../widgets/scrollbar";
import { engrave, print, printRight, wrapText } from "../widgets/text";
import { drawSearchCase, insideOf, printOnRim } from "./search-cases";
import type { SearchCase } from "./search-cases";
import { BADGE_SIZE, badgeCard, badgeCopying, createBadgeScreen, drawBadge } from "./badge-screen";
import type { BadgeCopying } from "./badge-screen";
import type { Screen, ScreenStack } from "./screen-stack";

type Side = keyof Baskets;

/** The lists stop growing here, longer lines are harder to follow. */
const MAX_WIDTH = 124;
const DETAIL = { full: 6, short: 3, picture: 24 } as const;
/** The bar of a long list, in the colors its arrows have on every case. */
const BAR = { thumb: "dim", track: "faint" } as const;

/**
 * Two cases side by side, the chosen thing under them and the keys at the very bottom. A badge is
 * shown as it is, so while there are any, the room for it stays and the lists do not jump.
 */
function layOut(term: Terminal, badges: boolean) {
  const airy = term.rows >= 30;
  const width = Math.min(MAX_WIDTH, term.cols - 2);
  const x = Math.floor((term.cols - width) / 2);
  const title = airy ? 1 : 0;
  const keys = term.rows - (airy ? 2 : 1);
  const height =
    badges && term.rows >= 24 && width >= BADGE_SIZE.width + 34
      ? BADGE_SIZE.height
      : term.rows >= 22
        ? DETAIL.full
        : DETAIL.short;
  const detail = { x: x + 1, y: keys - height - (airy ? 1 : 0), width: width - 2, height };
  const gap = width >= 100 ? 2 : 1;
  const half = Math.floor((width - gap) / 2);
  const y = title + (airy ? 2 : 1);
  const lane = { y, width: half, height: detail.y - y - 1 };
  return { title, keys, detail, buy: { ...lane, x }, sell: { ...lane, x: x + width - half } };
}

export function createTradeScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  execute: (command: Command) => ReturnType<Game["execute"]>,
  animateName?: MarqueeAnimation,
): Screen {
  const baskets = { sell: new Map<ItemId, number>(), buy: new Map<ItemId, number>() };
  const cursor = { sell: 0, buy: 0 };
  const offset = { sell: 0, buy: 0 };
  /** Lists moved by their bar: the chosen thing may be out of sight there. */
  const loose = { sell: false, buy: false };
  let bars: Partial<Record<Side, ReturnType<typeof drawScrollbar>>> = {};
  /** The badge itself lies under the lists, so there is nothing more to look at. */
  let badgeShown = false;
  let copying: { readonly item: ItemId; readonly job: BadgeCopying } | undefined;
  let side: Side = "buy";
  let inspectingBox = false;
  let panels: Record<Side, Rect> | undefined;
  let commit: Rect | undefined;
  let close: Rect | undefined;
  let status: string | undefined;
  const marquee = createMarquee(
    () => stack.requestRender(),
    () => stack.isTop(screen),
    animateName,
  );

  const groupOf = itemSorter(content);

  function data() {
    const { core, location } = game.state;
    const interaction =
      core.interaction?.kind === "readable" ? core.interaction.from : core.interaction;
    const transfer = interaction?.kind === "transfer" ? interaction : undefined;
    const target = transfer && location.entities[transfer.npcId];
    const at = transfer?.pile ? (transfer.at ?? target?.position) : undefined;
    const pile = transfer && at ? heapAt(location, at, transfer.npcId) : undefined;
    const merchant =
      interaction?.kind === "trade"
        ? location.entities[interaction.merchantId]
        : transfer?.pile
          ? pile
          : target;
    const player = location.entities[core.playerId];
    const shop = merchant && merchantTemplate(content, merchant);
    if (merchant && player && (transfer || shop)) {
      const items = {
        sell: offeredItems(content, player, transfer ? undefined : shop, "sell"),
        buy: offeredItems(content, merchant, transfer ? undefined : shop, "buy"),
      };
      const box = !!target?.object && target.object === content.traces?.materials.badgeBox;
      if (box) {
        items.sell = items.sell.filter((item) => localBadge(game.state, content, item));
      }
      const rows = { sell: [] as (number | ItemGroup)[], buy: [] as (number | ItemGroup)[] };
      const starts = { sell: [] as number[], buy: [] as number[] };
      for (const lane of ["sell", "buy"] as const) {
        const owner = lane === "sell" ? player : merchant;
        const equipped = new Set(
          Object.values("equipment" in owner ? (owner.equipment ?? {}) : {}),
        );
        const ordered = items[lane];
        const type = (item: (typeof ordered)[number]): ItemGroup =>
          equipped.has(item.id) ? "equipped" : groupOf(content.items?.[item.templateId]);
        const grouped = itemGroups.flatMap((group) => {
          const list = ordered.filter((item) => type(item) === group);
          return list.length ? [{ group, list }] : [];
        });
        items[lane] = grouped.flatMap(({ list }) => list);
        let index = 0;
        rows[lane] = grouped.flatMap(({ group, list }) => {
          starts[lane].push(index);
          return [group, ...list.map(() => index++)];
        });
      }
      return {
        core,
        player,
        merchant,
        target,
        box,
        items,
        rows,
        starts,
        exchange: !!transfer,
        pile,
      };
    }
  }

  const nameOf = (item: ItemInstance) => {
    const owner = badgeOwner(content, game.state, text, item);
    return owner
      ? text.t("ui.bundle.label", { name: owner.name })
      : text.t(content.items?.[item.templateId]?.nameKey ?? item.templateId);
  };

  /** What the other side keeps its things in. */
  function caseOf({ exchange, merchant, pile, target }: Trade): SearchCase {
    const seed = merchant.id;
    if (!exchange) {
      return { kind: "counter", seed };
    }
    if (pile) {
      return { kind: "floor", seed };
    }
    if (!merchant.container) {
      return { kind: "matePack", seed };
    }
    const materials = content.traces?.materials;
    const object = target?.object;
    if (object && (object === materials?.corpse || object === materials?.remains)) {
      const corpse = target.position && corpseAt(game.state.location, target.position)?.corpse;
      // Staff have lain underground since the old days, whatever is left of them is dry.
      if (!corpse || corpse.skeleton || object === materials?.remains) {
        return { kind: "cloth", trace: "dust", seed };
      }
      const blood = creatureTemplate(content, corpse.templateId)?.blood;
      return { kind: "cloth", trace: blood && bloodTones[blood.color]?.bg, seed };
    }
    const metal = object === materials?.safe ? "safe" : "locker";
    const steel = [materials?.safe, materials?.locker, materials?.badgeBox].includes(object);
    return { kind: object && steel ? metal : "crate", seed };
  }

  /** Where the words about the chosen thing begin, to the right of its picture. */
  const wordsAt = ({ x, height }: Rect, badge: boolean, item?: ItemInstance) =>
    height < DETAIL.full
      ? x
      : x + (badge && height >= BADGE_SIZE.height ? BADGE_SIZE.width : pictureRoom(item)) + 3;

  /** A gun with a long part on takes more room than the other pictures. */
  const pictureRoom = (item?: ItemInstance) =>
    Math.max(DETAIL.picture, pictureSize((item && itemPictureRows(content, item)) ?? []).width);

  /** The thing under the cursor: its picture, what it is and a couple of lines about it. */
  function drawDetail(term: Terminal, area: Rect, item: ItemInstance, trade: Trade): void {
    const template = content.items?.[item.templateId];
    if (!template) {
      return;
    }
    const full = area.height >= DETAIL.full;
    const shown = area.height >= BADGE_SIZE.height && badgeCard(game, content, text, item);
    badgeShown = !!shown;
    const x = wordsAt(area, badgeShown, item);
    const width = area.x + area.width - x;
    const art = full && !shown && term.supportsHalfBlocks && itemPictureRows(content, item);
    if (shown) {
      drawBadge(term, area.x, area.y, shown);
    } else if (art) {
      const size = pictureSize(art);
      const rusted = rustedPicture(
        { rows: art, tones: content.pictures!.tones },
        String(item.id),
        rustOf(item.age),
        paintOf(template),
      );
      drawPicture(
        term,
        area.x + Math.floor((pictureRoom(item) - size.width) / 2),
        area.y + Math.floor((area.height - size.height) / 2),
        rusted.rows,
        rusted.tones,
      );
    }
    const badge = badgeLabel(text, content, game.state, item);
    const job = badge ? copyingOf(item) : undefined;
    const look = badge
      ? job?.state === "fresh"
        ? text.t("ui.copier.take")
        : !shown && text.t("ui.badge.view")
      : legible(item, trade)
        ? text.t("ui.readable.read")
        : undefined;
    const inspect = look ? `X — ${look}` : "";
    const count = item.count > 1 ? ` ×${item.count}` : "";
    const name = nameOf(item) + count;
    const free = width - (inspect ? inspect.length + 2 : 0);
    print(term, x, area.y, name, "hero", undefined, free);
    const kindX = x + [...name].length + 2;
    const kind = text.t(`ui.inventory.kind.${template.kind}`);
    print(term, kindX, area.y, kind, "dim", undefined, x + free - kindX);
    printRight(term, x + width - 1, area.y, inspect, "action");
    if (!full) {
      return;
    }
    const measures = itemMeasures(content, text, fittedTemplate(content, template, item));
    const facts = (["damage", "hit", "protection", "weight"] as const).flatMap((id) => {
      const measured = measures[id];
      const label = id === "weight" ? "ui.trade.weight" : `ui.inventory.${id}`;
      return measured ? [{ id, label: text.t(label), value: measured.shown }] : [];
    });
    const comparison = compareWithWorn(content, text, trade.player, item);
    let at = x;
    const put = (words: string, tone: ColorId) => {
      print(term, at, area.y + 1, words, tone, undefined, Math.max(0, x + width - at));
      at += [...words].length;
    };
    for (const { id, label, value } of facts) {
      put(`${label} `, "dim");
      put(value, "text");
      const mark = comparison?.mark(id);
      if (mark && mark.sign !== "=") {
        put(` ${mark.sign}`, mark.tone);
      }
      at += 3;
    }
    const condition = conditionOf(text, template, item);
    if (comparison) {
      const { slot, name } = comparison;
      const against = text.t("ui.inventory.compared", { slot, name });
      print(term, x, area.y + 2, against, "dim", undefined, width);
      const values = facts.flatMap(({ id }) => comparison.mark(id)?.other ?? []);
      const after = x + [...against].length + 2;
      print(term, after, area.y + 2, values.join(" · "), "dim", undefined, x + width - after);
    }
    const note = job?.note();
    if (shown) {
      if (note) {
        print(term, x, area.y + 3, note.text, note.tone, undefined, width);
      }
      return;
    }
    let start = comparison ? 3 : 2;
    let room = (trade.exchange ? 5 : 4) - start;
    if (condition && room > 1) {
      print(term, x, area.y + start, condition.text, condition.tone, undefined, width);
      start += 1;
      room -= 1;
    }
    const rust = rustWords(text, template, item);
    const lines = [
      ...(note ? [note.text] : []),
      ...(rust ? wrapText(rust, width) : []),
      ...wrapText(badge ?? text.t(template.descriptionKey), width),
    ];
    if (lines.length > room) {
      lines[room - 1] = `${lines[room - 1]!.slice(0, width - 1).replace(/[\s.,;:]+$/u, "")}…`;
    }
    lines.slice(0, room).forEach((line, row) => print(term, x, area.y + start + row, line, "dim"));
  }

  /** A paper or a PDA can be read here: what the merchant keeps is not shown before it is bought. */
  function legible(
    item: Pick<ItemInstance, "readable">,
    { exchange }: { readonly exchange: boolean },
  ): boolean {
    return (
      !!item.readable &&
      !!content.traces?.documents[item.readable.template] &&
      (exchange || side === "sell")
    );
  }

  type Trade = NonNullable<ReturnType<typeof data>>;
  const lines = (side: Side) => [...baskets[side]].map(([item, count]) => ({ item, count }));

  function select(side: Side, index: number, trade: Trade, height: number): void {
    const count = trade.items[side].length;
    cursor[side] = Math.max(0, Math.min(count - 1, index));
    const rows = trade.rows[side];
    const row = rows.indexOf(cursor[side]);
    // The name of a group stays above its first thing.
    const top = height > 1 && typeof rows[row - 1] === "string" ? row - 1 : row;
    loose[side] = false;
    scrollTo(side, Math.min(top, Math.max(offset[side], row - height + 1)), trade, height);
  }

  function scrollTo(side: Side, row: number, trade: Trade, height: number): void {
    offset[side] = Math.max(0, Math.min(trade.rows[side].length - height, row));
  }

  function copyingOf(item: ItemInstance): BadgeCopying {
    if (copying?.item !== item.id) {
      copying = { item: item.id, job: badgeCopying(game, content, text, item, execute) };
    }
    return copying.job;
  }

  const boxMenu = new MenuList(() => {
    const trade = data();
    if (!trade?.box) {
      return [];
    }
    const { items, player, merchant } = trade;
    function batch(lane: Side, label: string) {
      const entries = items[lane].map(({ id, count }) => ({ item: id, count }));
      return {
        label: text.t(label, { count: entries.length }),
        disabled: entries.length === 0,
        activate() {
          const result = execute({
            type: "transferItems",
            actor: player.id,
            target: merchant.id,
            buy: lane === "buy" ? entries : [],
            sell: lane === "sell" ? entries : [],
          });
          status = result.ok
            ? "ui.party.transferred"
            : result.reason === "command.tooHeavy"
              ? "ui.box.heavy"
              : result.reason;
          if (result.ok) {
            boxMenu.selected = 2;
          }
        },
      };
    }
    return [
      batch("sell", "ui.box.deposit"),
      batch("buy", "ui.box.collect"),
      {
        label: text.t("ui.box.inspect"),
        activate() {
          inspectingBox = true;
          status = undefined;
          side = trade.items.buy.length ? "buy" : "sell";
        },
      },
    ];
  });
  const screen: Screen = {
    nativePanRepeat: true,
    onExit: marquee.stop,
    onAction(action) {
      const trade = data();
      if (!trade) {
        return;
      }
      if (trade.box && !inspectingBox && action.type !== "cancel") {
        boxMenu.onAction(action);
        return;
      }
      if (
        action.type === "cancel" ||
        (action.type === "pointer" &&
          action.kind === "click" &&
          close &&
          contains(close, action.cell))
      ) {
        if (trade.box && inspectingBox) {
          inspectingBox = false;
          status = undefined;
          close = undefined;
          marquee.stop();
          return;
        }
        execute({ type: "endInteraction", actor: trade.player.id });
        return;
      }
      if (
        (!trade.exchange && (action.type === "commitTrade" || action.type === "aimShot")) ||
        (action.type === "pointer" &&
          action.kind === "click" &&
          commit &&
          contains(commit, action.cell))
      ) {
        const result = execute({
          ...(trade.exchange
            ? { type: "transferItems" as const, target: trade.merchant.id }
            : { type: "tradeCommit" as const }),
          actor: trade.player.id,
          buy: lines("buy"),
          sell: lines("sell"),
        });
        status = result.ok
          ? trade.exchange
            ? "ui.party.transferred"
            : "ui.trade.complete"
          : result.reason;
        if (result.ok) {
          baskets.buy.clear();
          baskets.sell.clear();
        }
        return;
      }
      if (action.type === "aimShot") {
        const item = trade.items[side][cursor[side]];
        if (item && badgeLabel(text, content, game.state, item)) {
          copyingOf(item).copy();
        }
        return;
      }
      if (action.type === "inspect") {
        const item = trade.items[side][cursor[side]];
        const card = item && badgeCard(game, content, text, item);
        if (card) {
          const job = copyingOf(item);
          if (job.state === "fresh") {
            job.copy();
            status = undefined;
            return;
          }
          if (badgeShown) {
            return;
          }
          stack.push(createBadgeScreen(stack, card, text, job));
        } else if (item && legible(item, trade)) {
          const result = execute({ type: "read", actor: trade.player.id, target: item.id });
          status = result.ok ? undefined : result.reason;
        }
        return;
      }
      let change = 0;
      if (action.type === "move" || action.type === "panCamera") {
        if (
          action.type === "move" &&
          (action.direction === "east" || action.direction === "west")
        ) {
          side = action.direction === "west" ? "buy" : "sell";
        } else if (action.direction === "north" || action.direction === "south") {
          const delta = action.direction === "north" ? -1 : 1;
          const count = trade.items[side].length;
          if (count) {
            let index = (cursor[side] + delta + count) % count;
            if (action.type === "panCamera") {
              const starts = trade.starts[side];
              const following = starts.findIndex((start) => start > cursor[side]);
              const group = (following < 0 ? starts.length : following) - 1;
              const next = (group + delta + starts.length) % starts.length;
              index = delta === 1 ? starts[next]! : (starts[next + 1] ?? count) - 1;
            }
            select(side, index, trade, panels?.[side].height ?? 1);
          }
        }
      } else if (action.type === "pointer" && action.kind !== "leave" && panels) {
        for (const lane of ["sell", "buy"] as const) {
          const delta =
            action.kind === "click"
              ? bars[lane]?.(action.cell)
              : action.kind === "move" && action.dragFrom
                ? bars[lane]?.(action.cell, action.dragFrom)
                : undefined;
          if (delta !== undefined) {
            loose[lane] = true;
            scrollTo(lane, offset[lane] + delta, trade, panels[lane].height);
            return;
          }
        }
        const target = (["sell", "buy"] as const).find((lane) =>
          contains(panels![lane], action.cell),
        );
        if (target) {
          side = target;
          const panel = panels[side];
          const index =
            action.kind === "wheel"
              ? cursor[side] + action.delta
              : trade.rows[side][offset[side] + action.cell.y - panel.y];
          if (typeof index === "number") {
            select(side, index, trade, panel.height);
            change = action.kind === "click" ? 1 : 0;
          }
        }
      } else if (action.type === "confirm") {
        change = 1;
      } else if (action.type === "dropItem") {
        change = -1;
      } else if (action.type === "scrollText") {
        change = action.delta * -5;
      }
      const item = trade.items[side][cursor[side]];
      if (trade.exchange) {
        if (
          item &&
          (action.type === "confirm" ||
            (action.type === "pointer" &&
              action.kind === "click" &&
              action.doubleClick &&
              change === 1))
        ) {
          const line = { item: item.id, count: item.count };
          const result = execute({
            type: "transferItems",
            actor: trade.player.id,
            target: trade.merchant.id,
            buy: side === "buy" ? [line] : [],
            sell: side === "sell" ? [line] : [],
          });
          status = result.ok ? "ui.party.transferred" : result.reason;
        }
        return;
      }
      if (item && (change !== 0 || action.type === "selectNumber")) {
        const count =
          action.type === "selectNumber"
            ? action.number
            : (baskets[side].get(item.id) ?? 0) + change;
        if (count > 0) {
          baskets[side].set(item.id, Math.min(count, item.count));
        } else {
          baskets[side].delete(item.id);
        }
        status = undefined;
      }
    },
    render(term: Terminal) {
      const trade = data();
      if (!trade || term.cols < 32 || term.rows < 12) {
        close = commit = panels = undefined;
        bars = {};
        return;
      }
      const { core, player, merchant, items, exchange } = trade;
      if (trade.box && !inspectingBox) {
        const panel = centered(term, Math.min(58, term.cols), 14);
        const { x, y, width } = panel;
        titledFrame(term, panel, text.t("ui.box.name"));
        print(term, x + 3, y + 2, text.t("ui.box.hint"), "dim", undefined, width - 6);
        if (boxMenu.selected === 0 && !items.sell.length) {
          boxMenu.selected = items.buy.length ? 1 : 2;
        }
        if (boxMenu.selected === 1 && !items.buy.length) {
          boxMenu.selected = 2;
        }
        boxMenu.render(term, x + 3, y + 4, width - 6, 2);
        if (status) {
          print(
            term,
            x + 3,
            y + 10,
            text.t(status),
            status === "ui.party.transferred" ? "ok" : "warn",
            undefined,
            width - 6,
          );
        }
        print(term, x + 3, y + 12, text.t("ui.box.keys"), "dim", undefined, width - 6);
        return;
      }
      if (items[side].length === 0) {
        marquee.stop();
      }
      const badge = (item: ItemInstance) => !!badgeLabel(text, content, game.state, item);
      const layout = layOut(term, [...items.buy, ...items.sell].some(badge));
      const { detail, keys } = layout;
      const left = layout.buy.x;
      const right = layout.sell.x + layout.sell.width;
      const all = right - left;
      const object = trade.target?.object;
      const title =
        (object ? content.objects?.[object]?.nameKey : undefined) ??
        creatureTemplate(
          content,
          trade.target?.templateId ?? ("templateId" in merchant ? merchant.templateId : undefined),
        )?.nameKey ??
        "creature.unknown.name";
      const locker = lockerOwner(content, game.state, text, trade.target);
      const heading = trade.pile
        ? text.t("ui.pile.title")
        : locker
          ? text.t("ui.locker.personal", { name: locker.name })
          : text.t(
              merchant.container
                ? "ui.readable.container"
                : exchange
                  ? "ui.party.transferTitle"
                  : "ui.trade.title",
              { name: title },
            );
      print(term, left + 1, layout.title, heading.toUpperCase(), "hero", undefined, all - 2);
      const looks = { buy: caseOf(trade), sell: { kind: "pack", seed: 17 } as const };
      const lists = { buy: layout.buy, sell: layout.sell };
      for (const lane of ["sell", "buy"] as const) {
        const visible = items[lane];
        const label = text.t(
          exchange
            ? lane === "buy"
              ? merchant.container
                ? "ui.loot.items"
                : "ui.party.items"
              : "ui.trade.sell"
            : `ui.trade.${lane}`,
        );
        const inside = drawSearchCase(term, layout[lane], looks[lane], label, side === lane);
        const heads = (exchange ? 0 : 1) + (inside.height > 16 ? 1 : 0);
        const panel = { ...inside, y: inside.y + heads, height: inside.height - heads };
        lists[lane] = panel;
        if (loose[lane]) {
          cursor[lane] = Math.max(0, Math.min(visible.length - 1, cursor[lane]));
          scrollTo(lane, offset[lane], trade, panel.height);
        } else {
          select(lane, cursor[lane], trade, panel.height);
        }
        // The last column is for the bar of a list that goes on.
        const priceRight = panel.x + panel.width - 3;
        const priceWidth = Math.max(
          4,
          ...visible.map(
            (item) => String(merchantPrices(content, core, merchant, item)?.[lane] ?? "").length,
          ),
        );
        const countRight = exchange ? priceRight : priceRight - priceWidth - 2;
        const countWidth = Math.max(3, ...visible.map(({ count }) => String(count).length * 2 + 1));
        const ending = (end: number, y: number, words: string, color: ColorId) =>
          engrave(term, end + 1 - [...words].length, y, words, color);
        if (!exchange) {
          ending(priceRight, panel.y - 1, text.t("ui.trade.price"), "dim");
          ending(countRight, panel.y - 1, text.t("ui.trade.count"), "dim");
        }
        if (!visible.length) {
          engrave(term, panel.x + 2, panel.y, text.t("ui.trade.none"), "dim", panel.width - 2);
        }
        trade.rows[lane].slice(offset[lane], offset[lane] + panel.height).forEach((index, row) => {
          const y = panel.y + row;
          if (typeof index !== "number") {
            engrave(term, panel.x + 2, y, text.t(`ui.inventory.group.${index}`), "dim");
            return;
          }
          const item = visible[index]!;
          const price = merchantPrices(content, core, merchant, item)?.[lane];
          const selected = lane === side && index === cursor[lane];
          const quantity = baskets[lane].get(item.id);
          const count = exchange
            ? item.count > 1
              ? `×${item.count}`
              : ""
            : quantity
              ? `${quantity}/${item.count}`
              : String(item.count);
          if (selected) {
            highlightRow(term, panel.x, y, panel.width);
          }
          const nameWidth = Math.max(0, countRight - countWidth - panel.x - 2);
          const name = marquee.read(nameOf(item), nameWidth, selected);
          engrave(term, panel.x + 2, y, name, quantity ? "item" : "text", nameWidth);
          ending(countRight, y, count, quantity ? "item" : "dim");
          if (!exchange) {
            ending(priceRight, y, String(price), quantity ? "item" : "dim");
          }
        });
        bars[lane] = drawScrollbar(
          term,
          { x: panel.x + panel.width - 1, y: panel.y },
          panel.height,
          trade.rows[lane].length,
          offset[lane],
          BAR.thumb,
          BAR.track,
        );
      }
      panels = lists;

      const preview = prepareTrade(
        content,
        core,
        player,
        merchant,
        {
          buy: lines("buy"),
          sell: lines("sell"),
        },
        exchange,
      );
      const { cost, income, playerMoney, merchantMoney } = preview.summary;
      const net = cost - income;
      const rim = (lane: Side, money: number, owner?: typeof player) => {
        const words = exchange ? [] : [text.t("ui.trade.balance", { count: money })];
        if (owner) {
          const { weight, capacity } = carriedLoad(content, owner);
          const load = { weight: weight / 1000, capacity: capacity / 1000 };
          words.push(`${text.t("ui.world.load")} ${text.t("ui.world.loadValue", load)}`);
        }
        const area = layout[lane];
        printOnRim(term, area, insideOf(looks[lane], area), words.join("   "));
      };
      rim("sell", playerMoney, player);
      rim("buy", merchantMoney, exchange && !merchant.container ? trade.target : undefined);

      const selected = items[side][cursor[side]];
      badgeShown = false;
      if (selected) {
        drawDetail(term, detail, selected, trade);
      }
      const bottom = detail.y + detail.height;
      const wordsX = wordsAt(detail, !!selected && badge(selected), selected);
      const wordsWidth = detail.x + detail.width - wordsX;
      if (!exchange) {
        const total = text.t("ui.trade.total", { cost, income });
        const due = text.t(
          net > 0 ? "ui.trade.pay" : net < 0 ? "ui.trade.receive" : "ui.trade.even",
          { amount: Math.abs(net) },
        );
        print(term, wordsX, bottom - 2, total, "dim", undefined, wordsWidth);
        const dueX = wordsX + [...total].length + 3;
        print(term, dueX, bottom - 2, due, net ? "item" : "text", undefined, right - dueX);
      }
      const reason =
        status ??
        (!preview.ok && preview.reason !== "command.tradeEmpty" ? preview.reason : undefined);
      if (reason) {
        const fine =
          preview.ok || reason === "ui.trade.complete" || reason === "ui.party.transferred";
        const color = fine ? "text" : "warn";
        print(term, wordsX, bottom - 1, text.t(reason), color, undefined, wordsWidth);
      }
      const action = text.t(exchange ? "ui.party.transferCommit" : "ui.trade.commit");
      const exit = text.t(trade.box ? "ui.box.back" : "ui.trade.close");
      const button = { x: left + 1, y: keys, width: [...action].length, height: 1 };
      commit = exchange ? undefined : button;
      const exitWidth = [...exit].length;
      close = { x: right - 1 - exitWidth, y: keys, width: exitWidth, height: 1 };
      print(term, button.x, keys, action, exchange || preview.ok ? "text" : "dim");
      print(term, close.x, keys, exit, "text");
      print(
        term,
        button.x + button.width + 2,
        keys,
        exchange ? "" : text.t("ui.trade.quantity"),
        "dim",
        undefined,
        close.x - button.x - button.width - 4,
      );
    },
  };
  return screen;
}
