import type { Translator } from "../../i18n";
import { testerStartedFlag } from "../../sim/commands/devices";
import type { DeviceCommand, InventoryCommand } from "../../sim/commands/command";
import type { CommandResult, Game } from "../../sim/game";
import { planBadgeCopies, resolveBadgeCopy } from "../../sim/rules/badge";
import type { ItemId } from "../../sim/state/items";
import type { ContentRegistry } from "../../sim/templates";
import { clamp01, smoothNoise } from "../half-cells";
import type { ColorId, Terminal } from "../terminal";
import { contains, fill } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, printRight, wrapText } from "../widgets/text";
import { badgeCard, BADGE_SIZE, copyCard, drawBadge } from "./badge-screen";
import type { BadgeCard } from "./badge-screen";
import { drawCopierDesk } from "./copier";
import type { Screen } from "./screen-stack";
import type { AnimateTerminalText } from "./terminal-screen";

const WIDTH = 76;
const HEIGHT = { low: 15, tall: 23 };
/** The badge, the keyboard and the line with the keys fit from this height on. */
const TALL_ROWS = 34;
const LIST_WIDTH = 23;
const HAND_ROWS = 6;
/** Records it can keep: 512 kilobytes is far more than there are badges in the world. */
const MEMORY = 4096;

const DOCK_MS = 260;
const READ_MS = 1150;
const SHOW_MS = 1500;
const COPY_MS = DOCK_MS + READ_MS + SHOW_MS;
/** When each line of the first start appears, and how long the last one stays. */
const BOOT_LINES = [0, 500, 1100, 1700, 2500, 3400];
const BOOT_MS = 4400;

const keyNames = ["copy", "all", "fold", "off"] as const;
type KeyName = (typeof keyNames)[number];

type CopyOutcome = "stored" | "known" | "broken" | "batch";
type CopyCard = NonNullable<ReturnType<typeof copyCard>>;

interface Floor {
  readonly id: string;
  readonly label: string;
  readonly cards: readonly CopyCard[];
}
type Row = { readonly floor: Floor; readonly card?: CopyCard };

interface HandBadge {
  readonly id: ItemId;
  readonly card: BadgeCard;
  readonly name: string;
  state: "fresh" | "recorded" | "unreadable";
}

export function createTesterScreen(
  game: Game,
  content: ContentRegistry,
  text: Translator,
  options: {
    readonly device: ItemId;
    readonly submit: (command: InventoryCommand | DeviceCommand) => CommandResult;
    readonly close: () => void;
    readonly animate?: AnimateTerminalText | undefined;
  },
): Screen {
  const { device: id, submit, close, animate } = options;
  const actor = game.state.core.playerId;
  const items = () => game.state.location.entities[actor]?.inventory?.items ?? [];
  const device = () => items().find((item) => item.id === id);

  const floors = readMemory();
  const local = game.state.location.id;
  const opened = new Set(floors.some((floor) => floor.id === local) ? [local] : firstFloor());
  let memory = floors;
  let hand = readHand();
  let held = Math.max(
    0,
    hand.findIndex(({ state }) => state === "fresh"),
  );
  let selected = Math.max(
    0,
    rows().findIndex(({ card }) => card),
  );
  let first = 0;
  let status: { key: string; params?: Record<string, number>; good?: boolean } | undefined;
  let work: { readonly all: boolean; elapsed: number; outcome?: CopyOutcome } | undefined;
  let boot: number | undefined;
  let stop: (() => void) | undefined;

  let list: Rect = { x: 0, y: 0, width: 0, height: 1 };
  let slot: Rect | undefined;
  let pile: { rect: Rect; index: number }[] = [];
  let keys: { rect: Rect; key: KeyName }[] = [];
  let scrollbar: ReturnType<typeof drawScrollbar>;

  if (game.state.core.flags?.[testerStartedFlag] !== true) {
    submit({ type: "startTester", actor, item: id });
    boot = animate ? 0 : undefined;
    stop = animate?.(BOOT_MS, (progress) => {
      if (progress === undefined && boot === 0) {
        // Without motion all the lines stand there until a key is pressed.
        boot = BOOT_MS - 1;
      } else {
        boot = progress === undefined ? undefined : progress * BOOT_MS;
      }
    });
  }

  function firstFloor(): string[] {
    const [floor] = floors;
    return floor ? [floor.id] : [];
  }

  /** The copies by floors: this one first, the others in the order of the places. */
  function readMemory(): Floor[] {
    const found = new Map<string, CopyCard[]>();
    for (const copy of device()?.badgeCopies ?? []) {
      const card =
        resolveBadgeCopy(game.state, content, copy) && copyCard(game, content, text, copy);
      if (card) {
        const cards = found.get(card.level) ?? [];
        cards.push(card);
        found.set(card.level, cards);
      }
    }
    const result = (content.facilities ?? []).flatMap((site) =>
      site.levels.flatMap(({ id: level }, index): Floor[] => {
        const cards = found.get(level);
        if (!cards) {
          return [];
        }
        const name =
          site.nameKey ?? game.state.core.world?.locations[site.levels[0]!.id]?.nameKey ?? "";
        const short = name.replace(/\.name$/u, ".short");
        cards.sort((a, b) => a.name.localeCompare(b.name, "ru") || a.badge.number - b.badge.number);
        const place = text.t(text.has(short) ? short : name);
        return [
          { id: level, label: text.t("ui.tester.floor", { place, level: index + 1 }), cards },
        ];
      }),
    );
    return [
      ...result.filter((floor) => floor.id === game.state.location.id),
      ...result.filter((floor) => floor.id !== game.state.location.id),
    ];
  }

  function readHand(): HandBadge[] {
    const tester = device();
    return items().flatMap((item): HandBadge[] => {
      const card = badgeCard(game, content, text, item);
      if (!card || !tester) {
        return [];
      }
      const plan = planBadgeCopies(game.state, content, tester, [item]);
      const state = plan.duplicates ? "recorded" : plan.unreadable ? "unreadable" : "fresh";
      return [{ id: item.id, card, name: card.surname, state }];
    });
  }

  function rows(): Row[] {
    return memory.flatMap((floor) => [
      { floor },
      ...(opened.has(floor.id) ? floor.cards.map((card) => ({ floor, card })) : []),
    ]);
  }

  const count = () => memory.reduce((sum, { cards }) => sum + cards.length, 0);
  const busy = () => !!work && work.elapsed < DOCK_MS + READ_MS;

  function select(next: number) {
    selected = Math.max(0, Math.min(rows().length - 1, next));
    first = Math.max(0, selected - list.height + 1, Math.min(first, selected));
  }

  function fold() {
    const row = rows()[selected];
    if (!row) {
      return;
    }
    const { id: level } = row.floor;
    if (opened.has(level)) {
      opened.delete(level);
    } else {
      opened.add(level);
    }
    select(rows().findIndex(({ floor, card }) => floor.id === level && !card));
  }

  function turnHand(delta: number) {
    if (hand.length && !busy()) {
      held = (held + delta + hand.length) % hand.length;
      settle();
    }
  }

  /** The last copy has been shown long enough: its badge comes out of the slot. */
  function settle() {
    if (work) {
      stop?.();
      work = undefined;
    }
    status = undefined;
  }

  function copy(all: boolean) {
    if (busy()) {
      return;
    }
    settle();
    if (!hand.length) {
      status = { key: "ui.tester.nothing" };
      return;
    }
    const job: NonNullable<typeof work> = { all, elapsed: 0 };
    work = job;
    const paint = (progress?: number) => {
      if (work !== job) {
        return;
      }
      job.elapsed = (progress ?? 1) * COPY_MS;
      if (all && busy()) {
        held = Math.min(hand.length - 1, Math.floor(readPart() * hand.length));
      }
      if (!busy() && !job.outcome) {
        write(job);
      }
      if (progress === undefined) {
        work = undefined;
      }
    };
    if (animate) {
      stop = animate(COPY_MS, paint);
    } else {
      paint();
    }
  }

  function write(job: NonNullable<typeof work>) {
    const badge = hand[held];
    const before = new Set(
      memory.flatMap(({ cards }) => cards.map(({ badge: { barcode } }) => barcode)),
    );
    const result = submit({
      type: "copyBadges",
      actor,
      item: id,
      ...(!job.all && badge && { badge: badge.id }),
    });
    const event = result.ok
      ? result.events.find((entry) => entry.type === "badgesCopied")
      : undefined;
    if (event) {
      job.outcome = job.all ? "batch" : "stored";
      status = {
        key: `ui.tester.${job.outcome}`,
        params: { added: event.added, unreadable: event.unreadable },
        good: true,
      };
    } else {
      const unreadable = job.all
        ? hand.some(({ state }) => state === "unreadable")
        : badge?.state === "unreadable";
      job.outcome = unreadable ? "broken" : "known";
      status = { key: `ui.tester.${job.all ? "none" : job.outcome}` };
    }
    memory = readMemory();
    hand = readHand();
    held = Math.max(0, Math.min(hand.length - 1, held));
    const added = memory
      .flatMap(({ cards }) => cards)
      .find(({ badge: { barcode } }) => !before.has(barcode));
    if (added) {
      opened.add(added.level);
      select(rows().findIndex(({ card }) => card?.badge.barcode === added.badge.barcode));
    }
  }

  const readPart = () => (work ? clamp01((work.elapsed - DOCK_MS) / READ_MS) : 0);

  function press(key: KeyName) {
    if (key === "copy" || key === "all") {
      copy(key === "all");
    } else if (key === "fold") {
      fold();
    } else {
      close();
    }
  }

  return {
    transparent: true,
    onExit() {
      stop?.();
      work = undefined;
    },
    onAction(action) {
      if (action.type === "pointer" && (action.kind === "leave" || action.kind === "move")) {
        const lines = action.kind === "move" && scrollbar?.(action.cell, action.dragFrom);
        if (lines && action.kind === "move" && action.dragFrom) {
          select(selected + lines);
        }
        return;
      }
      if (boot !== undefined) {
        stop?.();
        boot = undefined;
        return;
      }
      if (action.type === "cancel" || action.type === "openInventory") {
        close();
      } else if (action.type === "aimShot") {
        copy(false);
      } else if (action.type === "aimAttack") {
        copy(true);
      } else if (action.type === "confirm") {
        fold();
      } else if (action.type === "scrollText") {
        select(selected + action.delta * list.height);
      } else if (action.type === "move") {
        const { direction } = action;
        if (direction === "west" || direction === "east") {
          turnHand(direction === "west" ? -1 : 1);
        } else if (direction === "north" || direction === "south") {
          const { length } = rows();
          if (length) {
            select((selected + (direction === "north" ? -1 : 1) + length) % length);
          }
        }
      } else if (action.type === "pointer") {
        const { cell } = action;
        if (action.kind === "wheel") {
          if (pile.some(({ rect }) => contains(rect, cell)) || (slot && contains(slot, cell))) {
            turnHand(action.delta);
          } else {
            select(selected + action.delta);
          }
          return;
        }
        const key = keys.find(({ rect }) => contains(rect, cell))?.key;
        const other = pile.find(({ rect }) => contains(rect, cell));
        const lines = scrollbar?.(cell);
        if (key) {
          press(key);
        } else if (lines !== undefined) {
          select(selected + lines);
        } else if (other) {
          turnHand(other.index - held);
        } else if (slot && contains(slot, cell)) {
          copy(false);
        } else if (contains(list, cell)) {
          const index = first + cell.y - list.y;
          if (index < rows().length) {
            select(index);
            if (!rows()[index]?.card && !action.doubleClick) {
              fold();
            }
          }
        }
      }
    },
    render(term) {
      term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
        { color: "restDark", opacity: 0.8 },
      ]);
      const tall = term.rows >= TALL_ROWS;
      const height = tall ? HEIGHT.tall : HEIGHT.low;
      const x = Math.floor((term.cols - WIDTH) / 2);
      const spare = term.rows - BADGE_SIZE.height - height - 1;
      const y = BADGE_SIZE.height + Math.floor(spare / 2);
      drawHand(term, x, y);
      const desk = drawCopierDesk(
        term,
        { x, y, width: WIDTH, height },
        {
          title: text.t("ui.tester.title"),
          name: text.t("ui.tester.name"),
          model: text.t("ui.tester.model"),
          power: text.t("ui.tester.power"),
          reading: text.t("ui.tester.lamp.reading"),
          written: text.t("ui.tester.lamp.written"),
          rows: [0, 1, 2, 3].map((row) => text.t(`ui.tester.keyboard.${row}`)),
          reset: text.t("ui.tester.reset"),
          enter: text.t("ui.tester.enter"),
        },
        {
          reading: busy() && (work?.elapsed ?? 0) >= DOCK_MS,
          written: work?.outcome === "stored" || work?.outcome === "batch",
        },
        keyNames.length,
        tall,
      );
      // The slot is in front of the badge.
      term.tint({ x: x + 7, y, width: BADGE_SIZE.width + 2, height: 1 }, [
        { color: "copierSeam", opacity: 1, backgroundOnly: true, quarters: 3 },
      ]);
      keys = desk.keys.map((rect, index) => ({ rect, key: keyNames[index]! }));
      if (boot !== undefined) {
        drawBoot(term, desk.glass, boot);
      } else {
        drawGlass(term, desk.glass);
      }
      const bottom = term.rows - 1;
      fill(term, { x: 0, y: bottom, width: term.cols, height: 1 }, "background");
      let at = x;
      const hints = boot === undefined ? ["hand", "copy", "all", "memory", "off"] : ["skip"];
      for (const hint of hints) {
        const key = text.t(`ui.tester.hint.${hint}.key`);
        const label = ` ${text.t(`ui.tester.hint.${hint}`)}`;
        print(term, at, bottom, key, "text", "background");
        print(term, at + [...key].length, bottom, label, "dim", "background");
        at += [...key, ...label].length + 3;
      }
    },
  };

  /** The badge over the slot and the pile it was taken from. */
  function drawHand(term: Terminal, x: number, y: number): void {
    const badge = hand[held];
    pile = [];
    slot = undefined;
    if (badge) {
      const down = work ? Math.round(2 * clamp01(work.elapsed / DOCK_MS)) : 0;
      slot = { x: x + 8, y: y - BADGE_SIZE.height + down, ...BADGE_SIZE };
      drawBadge(term, slot.x, slot.y, badge.card);
    }
    const left = x + 50;
    const width = WIDTH - 50;
    const top = y - HAND_ROWS - 2;
    fill(term, { x: left - 1, y: top, width: width + 1, height: HAND_ROWS + 1 }, "background");
    print(term, left, top, text.t("ui.tester.hand"), "dim", "background");
    if (!badge) {
      wrapText(text.t("ui.tester.noHand"), width).forEach((line, row) =>
        print(term, left, top + 1 + row, line, "faint", "background", width),
      );
      return;
    }
    printRight(term, left + width - 1, top, `${held + 1} / ${hand.length}`, "faint", "background");
    const from = Math.max(0, Math.min(hand.length - HAND_ROWS, held - Math.floor(HAND_ROWS / 2)));
    hand.slice(from, from + HAND_ROWS).forEach(({ name, state, card }, row) => {
      const index = from + row;
      const line = top + 1 + row;
      const here = index === held;
      term.put(left, line, here ? "›" : " ", "item", "background");
      const ink: ColorId = here ? "hero" : state === "unreadable" ? "faint" : "text";
      print(term, left + 2, line, name, ink, "background", width - 9);
      printRight(term, left + width - 3, line, digits(card), "faint", "background");
      if (state !== "fresh") {
        const sign = state === "recorded" ? "✓" : "×";
        term.put(left + width - 1, line, sign, state === "recorded" ? "ok" : "warn", "background");
      }
      pile.push({ rect: { x: left, y: line, width, height: 1 }, index });
    });
  }

  function drawBoot(term: Terminal, glass: Rect, at: number): void {
    const shown = BOOT_LINES.filter((from) => at >= from).length;
    for (let line = 0; line < shown; line += 1) {
      const ready = line === BOOT_LINES.length - 1;
      const tone = line === 0 || ready ? "plasmaHot" : "plasmaText";
      const row = glass.y + line + (ready ? 1 : 0);
      print(term, glass.x + 1, row, text.t(`ui.tester.boot.${line}`), tone, "plasmaBack");
    }
    if (Math.floor(at / 350) % 2 === 0) {
      const next = glass.y + shown + (shown >= BOOT_LINES.length - 1 ? 1 : 0);
      term.put(
        glass.x + 1,
        Math.min(next, glass.y + glass.height - 1),
        "█",
        "plasmaText",
        "plasmaBack",
      );
    }
  }

  function drawGlass(term: Terminal, glass: Rect): void {
    const { x, y, width, height } = glass;
    const say = (dx: number, dy: number, words: string, tone: ColorId, room = width - dx - 1) =>
      print(term, x + dx, y + dy, words, tone, "plasmaBack", room);
    const rule = (dy: number) => say(1, dy, "─".repeat(width - 2), "plasmaDim");
    const total = count();
    say(1, 0, text.t("ui.tester.heading"), "plasmaHot");
    say(Math.floor(width / 2) - 2, 0, "--:--", "plasmaDim");
    const used = text.t("ui.tester.memory", {
      used: String(total).padStart(4, "0"),
      size: String(MEMORY),
    });
    printRight(term, x + width - 2, y, used, "plasmaMid", "plasmaBack");
    rule(1);

    const current = rows();
    list = { x: x + 1, y: y + 2, width: LIST_WIDTH, height: height - 5 };
    select(selected);
    first = Math.max(0, Math.min(first, current.length - list.height));
    if (!current.length) {
      say(2, 3, text.t("ui.tester.empty"), "plasmaMid", LIST_WIDTH);
      say(2, 4, text.t("ui.tester.insert"), "plasmaMid", LIST_WIDTH);
    }
    current.slice(first, first + list.height).forEach(({ floor, card }, row) => {
      const here = first + row === selected;
      const paper = here ? "plasmaMark" : "plasmaBack";
      const line = list.y + row;
      fill(term, { ...list, y: line, height: 1 }, paper);
      const ink: ColorId = here ? "plasmaHot" : card ? "plasmaText" : "plasmaMid";
      const sign = card ? " " : opened.has(floor.id) ? "▾" : "▸";
      const label = card ? card.name.toUpperCase() : floor.label;
      print(term, list.x, line, sign + label, ink, paper, LIST_WIDTH - 5);
      const value = card ? digits(card) : String(floor.cards.length);
      printRight(term, list.x + LIST_WIDTH - 1, line, value, here ? ink : "plasmaMid", paper);
    });
    for (let row = 0; row < list.height; row += 1) {
      term.put(x + 25, list.y + row, "│", "plasmaDim", "plasmaBack");
    }
    scrollbar = drawScrollbar(
      term,
      { x: x + 25, y: list.y },
      list.height,
      current.length,
      first,
      "plasmaText",
      "plasmaDim",
      "plasmaBack",
    );

    drawRecord(term, { x: x + 27, y: list.y, width: width - 28, height: list.height });
    rule(height - 3);
    drawStatus(say, height - 2);
    const step = Math.floor(width / keyNames.length);
    keyNames.forEach((key, index) => {
      const label = text.t(`ui.tester.key.${key}`);
      const size = [...label].length;
      const left = x + index * step + Math.floor((step - size) / 2);
      print(term, left, y + height - 1, label, "plasmaBack", "plasmaText");
    });
  }

  /** What is in the slot while it is read, otherwise the chosen copy. */
  function drawRecord(term: Terminal, area: Rect): void {
    const reading = work && work.elapsed >= DOCK_MS ? hand[held] : undefined;
    const row = rows()[selected];
    const card = reading?.card ?? row?.card;
    if (!card) {
      return;
    }
    const title = "wear" in card ? `${card.surname}` : card.name.toUpperCase();
    print(term, area.x, area.y, title, "plasmaHot", "plasmaBack", area.width);
    const job = [...card.title];
    const short =
      job.length > area.width ? `${job.slice(0, area.width - 1).join("")}…` : card.title;
    print(term, area.x, area.y + 1, short, "plasmaText", "plasmaBack", area.width);
    print(term, area.x, area.y + 2, card.number, "plasmaMid", "plasmaBack", area.width);
    const access = text.t("ui.tester.access", { level: card.clearance.replace(/\D+/gu, "") });
    printRight(term, area.x + area.width - 1, area.y + 2, access, "plasmaMid", "plasmaBack");
    const part = reading && busy() ? readPart() : 1;
    const broken = reading?.state === "unreadable";
    const { barcode } = card.badge;
    const halves = area.width * 2;
    const on = (half: number, line: number) =>
      half < part * halves &&
      barcode[half] === "1" &&
      !(broken && smoothNoise(17, half / 6, line) > 0.42);
    for (let line = 0; line < 3 && 3 + line < area.height; line += 1) {
      for (let column = 0; column < area.width; column += 1) {
        const left = on(column * 2, line);
        const right = on(column * 2 + 1, line);
        const ch = left && right ? "█" : left ? "▌" : right ? "▐" : " ";
        term.put(area.x + column, area.y + 3 + line, ch, "plasmaText", "plasmaBack");
      }
      if (part < 1) {
        const beam = area.x + Math.floor(part * area.width);
        term.put(beam, area.y + 3 + line, "│", "plasmaHot", "plasmaBack");
      }
    }
  }

  function drawStatus(
    say: (dx: number, dy: number, words: string, tone: ColorId) => void,
    dy: number,
  ): void {
    if (work && busy()) {
      if (work.elapsed < DOCK_MS) {
        say(1, dy, text.t("ui.tester.docked"), "plasmaText");
      } else {
        const done = Math.floor(readPart() * 10);
        const bar = "▓".repeat(done) + "░".repeat(10 - done);
        say(1, dy, `${text.t("ui.tester.reading")} ${bar}`, "plasmaText");
      }
      return;
    }
    if (!status) {
      say(1, dy, text.t("ui.tester.ready"), "plasmaMid");
      return;
    }
    const after = (work?.elapsed ?? 0) - DOCK_MS - READ_MS;
    const bright = !work || Math.floor(after / 180) % 2 === 0;
    say(1, dy, text.t(status.key, status.params), bright ? "plasmaHot" : "plasmaMid");
  }

  function digits(card: BadgeCard): string {
    return String(card.badge.number).padStart(4, "0");
  }
}
