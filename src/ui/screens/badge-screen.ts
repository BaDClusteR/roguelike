import type { Translator } from "../../i18n";
import type { InventoryCommand } from "../../sim/commands/command";
import { badgeCopyState, importantBadge, resolveBadgeCopy } from "../../sim/rules/badge";
import type { CopyState } from "../../sim/rules/badge";
import type { CommandResult, Game } from "../../sim/game";
import type { BadgeCopy, ItemInstance } from "../../sim/state/items";
import type { ContentRegistry } from "../../sim/templates";
import { staffBadges } from "../../sim/world/staff-badges";
import { staffPatronymic } from "../../sim/world/traces";
import { badgeStaff, staffInitials } from "../script-text";
import { heads } from "../../content/looks/faces";
import { faceTones } from "../portraits";
import type { CellPosition, ColorId, Terminal } from "../terminal";
import { drawBarcode } from "../widgets/barcode";
import { centered, contains, fill, frame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { drawPicture } from "../widgets/picture";
import { engrave, print, printRight } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

import { drawOldPlastic } from "./copier";
import { BADGE_SIZE, badgeWear, drawBadgeWear, survivingBadge } from "./badge-wear";
export { BADGE_SIZE } from "./badge-wear";

// The closest unobstructed position is flush with an edge of the available
// space or one cell away from the inspected tile or the player.
export function badgePosition(
  cols: number,
  bottom: number,
  target: CellPosition,
  hero?: CellPosition,
  { width, height }: { readonly width: number; readonly height: number } = BADGE_SIZE,
) {
  const candidates = (limit: number, size: number, point: number, player?: number) => {
    const edges = (value: number) => [value - size - 1, value + 2];
    return [
      point - Math.floor(size / 2),
      ...edges(point),
      ...(player === undefined ? [] : edges(player)),
    ].map((value) => Math.max(1, Math.min(limit - size, value)));
  };
  const xs = candidates(cols - 1, width, target.x, hero?.x);
  const ys = candidates(bottom, height, target.y, hero?.y);
  let best: (CellPosition & { readonly coversHero: boolean }) | undefined;
  let cost = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const dx = Math.max(x - target.x, 0, target.x - x - width + 1);
      const dy = Math.max(y - target.y, 0, target.y - y - height + 1);
      if (dx < 2 && dy < 2) {
        continue;
      }
      const over = (margin: number) =>
        !!hero &&
        hero.x >= x - margin &&
        hero.x < x + width + margin &&
        hero.y >= y - margin &&
        hero.y < y + height + margin;
      const coversHero = over(0);
      const score =
        dx +
        2 * dy +
        Math.abs(y + height / 2 - target.y) * 0.2 +
        (x < target.x ? 0.5 : 0) +
        (over(1) ? 100 : 0) +
        (coversHero ? 100 : 0);
      if (score < cost) {
        cost = score;
        best = { x, y, coversHero };
      }
    }
  }
  return best;
}

export function badgeCard(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  item: Readonly<ItemInstance>,
) {
  const entry = badgeStaff(content, game.state, item);
  if (!entry) {
    return;
  }
  const { plan, person, job } = entry;
  const site = content.facilities!.find(({ id }) => id === item.staff!.facility)!;
  const badge = staffBadges(plan, content, game.state.core.meta.worldSeed, site).get(person.id)!;
  const level = site.levels.findIndex(({ id }) => id === person.work.level) + 1;
  const room = game.locations.get(person.work.level)?.facility?.rooms[person.work.room];
  const role = room && content.roomRoles?.[room.role];
  const middle = staffPatronymic(content, person, plan);
  const first = { kind: "nounKey" as const, key: person.name };
  return {
    badge,
    wear: badgeWear(
      badge.barcode,
      person.fate === "died" || person.fate === "wanders" || person.fate === "barricaded",
      !!item.charred,
      importantBadge(content, item),
    ),
    portrait: text.t("trace.name.gender", { first }) === "f" ? heads.long : heads.short,
    clearance: text.t("ui.badge.clearance", { level }),
    surname: text.t(person.surname).toUpperCase(),
    name: text.t("incident.address", { first, patronymic: middle ? text.t(middle) : "" }).trim(),
    title: text.t(job.title),
    number: text.t("ui.badge.number", { number: String(badge.number).padStart(4, "0") }),
    workplace: role ? text.t(role.nameKey) : "—",
  };
}

export function copyCard(game: Game, content: ContentRegistry, text: Translator, copy: BadgeCopy) {
  const entry = resolveBadgeCopy(game.state, content, copy);
  const site = content.facilities?.find(({ id }) => id === copy.facility);
  if (!entry || !site) {
    return;
  }
  const { person, plan, badge } = entry;
  const job = site.traces?.staff?.[Number(person.job)];
  const level = site.levels.findIndex(({ id }) => id === person.work.level) + 1;
  return {
    badge,
    level: person.work.level,
    name: staffInitials(content, text, plan, person),
    title: job ? text.t(job.title) : "",
    clearance: text.t("ui.badge.clearance", { level }),
    number: text.t("ui.badge.number", { number: String(badge.number).padStart(4, "0") }),
    heading: text.t("ui.copier.display"),
  };
}
type DigitalCard = NonNullable<ReturnType<typeof copyCard>>;
export type BadgeCard = NonNullable<ReturnType<typeof badgeCard>> | DigitalCard;

export const COPY_BARCODE_HEIGHT = 4;

/** A dummy card on a flat cable: it shows the code of a copy to the lamp of a lock. */
function drawTester(term: Terminal, x: number, y: number, card: DigitalCard) {
  drawOldPlastic(term, { x, y, ...BADGE_SIZE }, 5023);
  engrave(term, x + 2, y + 1, card.heading, "copierDark", 20);
  engrave(term, x + 36 - [...card.clearance].length, y + 1, card.clearance, "copierDark", 14);
  fill(term, { x: x + 2, y: y + 2, width: 34, height: 6 }, "plasmaBack");
  print(term, x + 3, y + 2, card.name.toUpperCase(), "plasmaHot", "plasmaBack", 20);
  printRight(term, x + 34, y + 2, card.number, "plasmaMid", "plasmaBack");
  print(term, x + 3, y + 3, card.title, "plasmaText", "plasmaBack", 32);
  for (let i = 0; i < COPY_BARCODE_HEIGHT; i++) {
    drawBarcode(term, x + 2, y + 7 - i, card.badge.barcode, "plasmaText", "plasmaBack");
  }
}

export function drawBadge(screen: Terminal, x: number, y: number, card: BadgeCard): void {
  if (!("wear" in card)) {
    drawTester(screen, x, y, card);
    return;
  }
  const term = survivingBadge(screen, x, y, card.wear);
  const rect = { x, y, ...BADGE_SIZE };
  const { width } = rect;
  fill(term, rect, "panel");
  frame(term, rect, "item", "panel");
  fill(term, { x: x + 1, y: y + 1, width: width - 2, height: 1 }, "dim");
  printRight(term, x + width - 3, y + 1, card.clearance, "background", "dim");
  const { badge } = card;
  drawPicture(term, x + 2, y + 2, card.portrait, {
    ".": "selection",
    ...faceTones(badge),
  });
  const lines = [card.surname, card.name, card.title, card.number, card.workplace];
  lines.forEach((line, i) => {
    print(
      term,
      x + 11,
      y + 2 + i,
      line,
      i === 0 ? "hero" : i < 3 ? "text" : "dim",
      "panel",
      width - 13,
    );
  });
  drawBarcode(term, x + 2, y + 7, badge.barcode, "dim", "panel");
  drawBadgeWear(screen, x, y, card.wear);
}

/** Copying one badge into the tester from wherever the badge is shown. */
export interface BadgeCopying {
  /** Nothing without a tester, or when the card has no code at all. */
  readonly state: CopyState | undefined;
  /** What to tell about the copy: that it is taken, or why it cannot be. */
  note(): { readonly text: string; readonly tone: ColorId } | undefined;
  copy(): void;
}

export function badgeCopying(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  item: Readonly<ItemInstance>,
  submit: (command: InventoryCommand) => CommandResult,
): BadgeCopying {
  let outcome: ReturnType<BadgeCopying["note"]>;
  const read = () => badgeCopyState(game.state, content, item);
  return {
    get state() {
      return read()?.state;
    },
    note() {
      const state = read()?.state;
      if (outcome || !state || state === "fresh") {
        return outcome;
      }
      return {
        text: text.t(`ui.copier.${state}`),
        tone: state === "recorded" ? "dim" : "warn",
      };
    },
    copy() {
      const current = read();
      if (current?.state !== "fresh") {
        return;
      }
      const result = submit({
        type: "copyBadges",
        actor: game.state.core.playerId,
        item: current.device,
        badge: item.id,
      });
      outcome = result.ok
        ? { text: text.t("ui.copier.taken"), tone: "ok" }
        : { text: text.t(result.reason), tone: "warn" };
    },
  };
}

export function createBadgeScreen(
  stack: ScreenStack,
  card: BadgeCard,
  text?: Translator,
  copying?: BadgeCopying,
): Screen {
  let bar: Rect | undefined;
  return {
    transparent: true,
    onAction(action) {
      if (
        action.type === "inspect" ||
        action.type === "aimShot" ||
        (bar && action.type === "pointer" && action.kind === "click" && contains(bar, action.cell))
      ) {
        copying?.copy();
        return;
      }
      if (
        action.type === "cancel" ||
        action.type === "confirm" ||
        action.type === "interact" ||
        (action.type === "pointer" && action.kind === "click")
      ) {
        stack.pop();
      }
    },
    render(term) {
      term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
        { color: "restDark", opacity: 0.65 },
      ]);
      const { x, y } = centered(term, BADGE_SIZE.width, BADGE_SIZE.height);
      drawBadge(term, x, y, card);
      bar = undefined;
      const note = copying?.note();
      if (text && (note || copying?.state === "fresh")) {
        bar = { x, y: y + BADGE_SIZE.height, width: BADGE_SIZE.width, height: 1 };
        fill(term, bar, "panel");
        const line = note?.text ?? `X — ${text.t("ui.copier.take")}`;
        print(term, x + 2, bar.y, line, note?.tone ?? "action", "panel", bar.width - 4);
      }
    },
  };
}
