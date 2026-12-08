import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Game } from "../../sim/game";
import {
  merchantPrices,
  merchantTemplate,
  offeredItems,
  prepareTrade,
} from "../../sim/rules/trade";
import type { ItemId } from "../../sim/state/items";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import type { Baskets } from "../../sim/trade/types";
import type { Terminal } from "../terminal";
import { badgeLabel } from "../script-text";
import type { Rect } from "../widgets/box";
import { contains, highlightRow, titledFrame } from "../widgets/box";
import { createMarquee } from "../widgets/marquee";
import type { MarqueeAnimation } from "../widgets/marquee";
import { print, printRight } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

type Side = keyof Baskets;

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
  let side: Side = "buy";
  let panels: Record<Side, Rect> | undefined;
  let commit: Rect | undefined;
  let close: Rect | undefined;
  let status: string | undefined;
  const marquee = createMarquee(
    () => stack.requestRender(),
    () => stack.isTop(screen),
    animateName,
  );

  function data() {
    const { core, location } = game.state;
    const transfer = core.interaction?.kind === "transfer" ? core.interaction : undefined;
    const merchant =
      core.interaction?.kind === "trade"
        ? location.entities[core.interaction.merchantId]
        : transfer && location.entities[transfer.npcId];
    const player = location.entities[core.playerId];
    const shop = merchant && merchantTemplate(content, merchant);
    if (merchant && player && (transfer || shop)) {
      const items = {
        sell: offeredItems(content, player, transfer ? undefined : shop, "sell"),
        buy: offeredItems(content, merchant, transfer ? undefined : shop, "buy"),
      };
      return { core, player, merchant, items, exchange: !!transfer };
    }
  }

  const lines = (side: Side) => [...baskets[side]].map(([item, count]) => ({ item, count }));

  function select(side: Side, index: number, count: number, height: number): void {
    cursor[side] = Math.max(0, Math.min(count - 1, index));
    offset[side] = Math.min(cursor[side], Math.max(0, offset[side], cursor[side] - height + 1));
  }

  const screen: Screen = {
    onExit: marquee.stop,
    onAction(action) {
      const trade = data();
      if (!trade) {
        return;
      }
      if (
        action.type === "cancel" ||
        (action.type === "pointer" &&
          action.kind === "click" &&
          close &&
          contains(close, action.cell))
      ) {
        execute({ type: "endInteraction", actor: trade.player.id });
        return;
      }
      if (
        action.type === "commitTrade" ||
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
      let change = 0;
      if (action.type === "move") {
        if (action.direction === "east" || action.direction === "west") {
          side = action.direction === "west" ? "buy" : "sell";
        } else if (action.direction === "north" || action.direction === "south") {
          const delta = action.direction === "north" ? -1 : 1;
          select(side, cursor[side] + delta, trade.items[side].length, panels?.[side].height ?? 1);
        }
      } else if (action.type === "pointer" && action.kind !== "leave" && panels) {
        const target = (["sell", "buy"] as const).find((lane) =>
          contains(panels![lane], action.cell),
        );
        if (target) {
          side = target;
          const panel = panels[side];
          const index =
            action.kind === "wheel"
              ? cursor[side] + action.delta
              : offset[side] + action.cell.y - panel.y;
          if (action.kind === "wheel" || index < trade.items[side].length) {
            select(side, index, trade.items[side].length, panel.height);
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
        return;
      }
      const { core, player, merchant, items, exchange } = trade;
      if (items[side].length === 0) {
        marquee.stop();
      }
      const middle = Math.floor(term.cols / 2);
      const footer = term.rows - 2;
      const gutter = 3;
      const title =
        (merchant.object ? content.objects?.[merchant.object]?.nameKey : undefined) ??
        creatureTemplate(content, merchant.templateId)?.nameKey ??
        "creature.unknown.name";
      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t(
          merchant.container
            ? "ui.readable.container"
            : exchange
              ? "ui.party.transferTitle"
              : "ui.trade.title",
          { name: title },
        ),
      );
      panels = {
        buy: { x: gutter, y: 4, width: middle - gutter - 1, height: footer - 8 },
        sell: { x: middle + 1, y: 4, width: term.cols - middle - gutter - 1, height: footer - 8 },
      };
      for (const lane of ["sell", "buy"] as const) {
        const panel = panels[lane];
        const visible = items[lane];
        select(lane, cursor[lane], visible.length, panel.height);
        print(
          term,
          panel.x,
          2,
          text.t(exchange && lane === "buy" ? "ui.party.items" : `ui.trade.${lane}`),
          side === lane ? "text" : "dim",
          undefined,
          panel.width,
        );
        const priceRight = panel.x + panel.width - 1;
        const priceWidth = Math.max(
          4,
          ...visible.map(
            (item) =>
              String(merchantPrices(content, core, merchant, item.templateId)?.[lane] ?? "").length,
          ),
        );
        const countRight = exchange ? priceRight : priceRight - priceWidth - 2;
        const countWidth = Math.max(3, ...visible.map(({ count }) => String(count).length * 2 + 1));
        if (!exchange) {
          printRight(term, priceRight, panel.y - 1, text.t("ui.trade.price"), "dim");
        }
        printRight(term, countRight, panel.y - 1, text.t("ui.trade.count"), "dim");
        if (!visible.length) {
          print(
            term,
            panel.x + 2,
            panel.y,
            text.t("ui.trade.none"),
            "dim",
            undefined,
            panel.width - 2,
          );
        }
        visible.slice(offset[lane], offset[lane] + panel.height).forEach((item, row) => {
          const price = merchantPrices(content, core, merchant, item.templateId)?.[lane];
          const name = content.items?.[item.templateId]?.nameKey ?? item.templateId;
          const selected = lane === side && offset[lane] + row === cursor[lane];
          const quantity = baskets[lane].get(item.id);
          const y = panel.y + row;
          const count = quantity ? `${quantity}/${item.count}` : String(item.count);
          if (selected) {
            highlightRow(term, panel.x, y, panel.width);
          }
          const bg = selected ? "selection" : undefined;
          const nameWidth = Math.max(0, countRight - countWidth - panel.x - 2);
          print(
            term,
            panel.x + 2,
            y,
            marquee.read(text.t(name), nameWidth, selected),
            quantity ? "item" : "text",
            bg,
            nameWidth,
          );
          printRight(term, countRight, y, count, quantity ? "item" : "dim", bg);
          if (!exchange) {
            printRight(term, priceRight, y, String(price), quantity ? "item" : "dim", bg);
          }
        });
      }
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
      const selected = items[side][cursor[side]];
      const identity = selected && badgeLabel(text, content, game.state, selected);
      if (identity) {
        print(term, gutter, footer - 5, identity, "text", undefined, term.cols - 2 * gutter);
      }
      if (!exchange) {
        print(
          term,
          panels.sell.x,
          footer - 4,
          text.t("ui.trade.balance", { count: playerMoney }),
          "dim",
          undefined,
          panels.sell.width,
        );
        print(
          term,
          panels.buy.x,
          footer - 4,
          text.t("ui.trade.balance", { count: merchantMoney }),
          "dim",
          undefined,
          panels.buy.width,
        );
        print(
          term,
          gutter,
          footer - 3,
          text.t("ui.trade.total", { cost, income }),
          "text",
          undefined,
          term.cols - 2 * gutter,
        );
        print(
          term,
          gutter,
          footer - 2,
          text.t(net > 0 ? "ui.trade.pay" : net < 0 ? "ui.trade.receive" : "ui.trade.even", {
            amount: Math.abs(net),
          }),
          "text",
        );
      }
      const reason =
        status ??
        (!preview.ok && preview.reason !== "command.tradeEmpty" ? preview.reason : undefined);
      if (reason) {
        print(
          term,
          gutter,
          footer - 1,
          text.t(reason),
          preview.ok || reason === "ui.trade.complete" || reason === "ui.party.transferred"
            ? "text"
            : "warn",
          undefined,
          term.cols - 2 * gutter,
        );
      }
      const action = text.t(exchange ? "ui.party.transferCommit" : "ui.trade.commit");
      const exit = text.t("ui.trade.close");
      commit = { x: gutter, y: footer, width: [...action].length, height: 1 };
      close = {
        x: term.cols - gutter - [...exit].length,
        y: footer,
        width: [...exit].length,
        height: 1,
      };
      print(term, commit.x, footer, action, preview.ok ? "text" : "dim");
      print(term, close.x, footer, exit, "text");
      const instructions = text.t("ui.trade.quantity");
      print(
        term,
        commit.x + commit.width + 2,
        footer,
        instructions,
        "dim",
        undefined,
        close.x - commit.x - commit.width - 4,
      );
    },
  };
  return screen;
}
