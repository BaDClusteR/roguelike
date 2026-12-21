import type { Translator } from "../../i18n";
import type { Command } from "../../sim/commands/command";
import type { Point } from "../../sim/core/geometry";
import type { Game } from "../../sim/game";
import { badgeHolders, localBadge, isBadgeCopier } from "../../sim/rules/badge";
import { doorAt } from "../../sim/rules/terrain";
import type { ContentRegistry } from "../../sim/templates";
import { powered } from "../../sim/world/facility";
import { staffInitials } from "../script-text";
import { centered, contains, fill, frame, type Rect } from "../widgets/box";
import type { CellPosition, Terminal } from "../terminal";
import { drawScrollbar } from "../widgets/scrollbar";
import { print, printRight } from "../widgets/text";
import {
  badgeCard,
  copyCard,
  drawBadge,
  COPY_BARCODE_HEIGHT,
  type BadgeCard,
} from "./badge-screen";
import { drawCopierCase, drawCopierKey } from "./copier";
import type { Screen, ScreenStack } from "./screen-stack";
import type { AnimateTerminalText } from "./terminal-screen";

const DISPLAY_ROWS = 4;
const DOCK_MS = 180;
const SCAN_MS = 540;
const VERDICT_MS = 1150;
const SLIDE_MS = 160;

// With paper passes in front, the tester waits under the lower edge: only its head is seen.
const TESTER_PEEK = 3;
const TESTER_HEIGHT = { min: 13, max: 19 };
/** Rows of the tester around its list. */
const TESTER_MARGINS = 8;

export function showBadgeLock(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  target: Point,
  submit: (command: Command) => ReturnType<Game["execute"]>,
  animate?: AnimateTerminalText,
  blinks = () => true,
) {
  const { core, location } = game.state;
  const door = doorAt(location, target);
  const lock = door?.badgeLock;
  const map = location.facility;
  const plan = map && core.world?.facilities?.[map.id]?.traces;
  if (!map || !plan || !lock || !door?.locked || !powered(location, door.powered, core.world)) {
    return false;
  }
  submit({ type: "inspectLock", actor: core.playerId, target });
  const role = map.rooms[lock.room]?.role;
  const room = role && content.roomRoles?.[role];
  const title = room ? text.t(room.nameKey).toUpperCase() : "";
  const staff = plan.staff.filter((person) => person.work.level === location.id);
  const names = badgeHolders(game.state, content, lock.room)
    .map((person) => staffInitials(content, text, plan, person).toUpperCase())
    .sort((a, b) => a.localeCompare(b, "ru"));
  const actor = core.playerId;
  const items = location.entities[actor]?.inventory?.items ?? [];
  type Entry = { card: BadgeCard; id: number; name: string; copy?: number };
  const physical: Entry[] = items.flatMap((item) => {
    const local = localBadge(game.state, content, item);
    if (!local) {
      return [];
    }
    const card = badgeCard(game, content, text, item);
    const person = staff.find((p) => p.id === item.staff?.id);
    return card && person
      ? [{ card, id: item.id, name: staffInitials(content, text, plan, person).toUpperCase() }]
      : [];
  });
  const hasTester = items.some((item) => isBadgeCopier(content, item));
  const copies = new Map<string, Entry>();
  for (const device of items) {
    device.badgeCopies?.forEach((copy, index) => {
      if (copy.facility !== map.id) {
        return;
      }
      const card = copyCard(game, content, text, copy);
      if (!card || card.level !== location.id) {
        return;
      }
      const entry = { card, id: device.id, name: card.name.toUpperCase(), copy: index };
      copies.set(copy.barcode, entry);
    });
  }
  const digital = [...copies.values()].sort(
    (a, b) => a.name.localeCompare(b.name, "ru") || a.card.badge.number - b.card.badge.number,
  );
  const deck = [...digital, ...physical];
  const tried = new Set(lock.denied);
  // The paper passes lie on top, so they come first.
  let selected = physical.length ? digital.length : 0;
  let display = false;
  /** How far the tester has come out from under the edge: 0 is only its head, 1 is all of it. */
  let raised = physical.length ? 0 : 1;
  let stopSlide: (() => void) | undefined;
  let offset = 0;
  let scrollNames: ReturnType<typeof drawScrollbar>;
  const tester = createPassList(0, digital.length);
  const cards = createPassList(digital.length, physical.length);
  let tabs: { rect: Rect; index: number }[] = [];
  let keys: { rect: Rect; to: "show" | "cards" }[] = [];
  let bay: Rect;
  let monitor: Rect;
  let scanning = false;
  let elapsed = 0;
  let verdict: "denied" | "unreadable" | "granted" | undefined;
  let stop: (() => void) | undefined;

  function select(index: number) {
    if (!deck.length) {
      return;
    }
    display = false;
    selected = index;
    verdict = undefined;
    raise(selected < digital.length ? 1 : 0);
  }
  /** The next pass of the same list: the other one is reached by Tab or the mouse. */
  function next(delta: number) {
    const list = selected < digital.length ? tester : cards;
    if (list.count) {
      select(list.start + ((selected - list.start + delta + list.count) % list.count));
    }
  }
  function raise(to: 0 | 1) {
    stopSlide?.();
    stopSlide = undefined;
    const from = raised;
    if (from === to || !animate || !physical.length) {
      raised = to;
      return;
    }
    stopSlide = animate(SLIDE_MS, (progress) => {
      raised = from + (to - from) * (progress ?? 1);
      if (progress === undefined) {
        stopSlide = undefined;
      }
    });
  }
  /** Where Tab leads from here: the passes, the tester, the list of those who may pass. */
  function following(): "cards" | "tester" | "names" {
    if (display) {
      return physical.length || !digital.length ? "cards" : "tester";
    }
    return selected >= digital.length && digital.length ? "tester" : "names";
  }
  function turn(to: ReturnType<typeof following>) {
    if (to === "names") {
      display = true;
    } else {
      const list = to === "cards" ? cards : tester;
      display = false;
      if (list.count) {
        select(list.selected);
      }
    }
  }
  function scroll(delta: number) {
    display = true;
    offset = Math.max(0, Math.min(names.length - DISPLAY_ROWS, offset + delta));
  }
  function scan() {
    const current = deck[selected];
    if (!current || scanning) {
      return;
    }
    scanning = true;
    elapsed = 0;
    verdict = undefined;
    const paint = (progress?: number) => {
      if (!stack.isTop(screen)) {
        return;
      }
      elapsed = (progress ?? 1) * (DOCK_MS + SCAN_MS + VERDICT_MS);
      if (elapsed >= DOCK_MS + SCAN_MS && !verdict) {
        const result = submit({
          type: "openDoor",
          actor,
          target,
          badge: current.id,
          ...(current.copy !== undefined && { copy: current.copy }),
        });
        if (!stack.isTop(screen)) {
          return;
        }
        if (!result.ok) {
          stack.pop();
          return;
        }
        const rejection = result.events.find((event) => event.type === "badgeRejected");
        verdict = rejection?.reason ?? "granted";
        if (verdict === "denied") {
          tried.add(current.card.badge.number);
        }
      }
      if (progress === undefined) {
        scanning = false;
        if (verdict === "granted") {
          stack.pop();
        }
      }
    };
    if (animate) {
      stop = animate(DOCK_MS + SCAN_MS + VERDICT_MS, paint);
    } else {
      paint();
    }
  }
  const screen: Screen = {
    transparent: true,
    acceptsTab: true,
    onExit() {
      stop?.();
      stopSlide?.();
    },
    onAction(action) {
      if (action.type === "cancel") {
        stack.pop();
        return;
      }
      if (scanning) {
        return;
      }
      if (action.type === "switchPanel") {
        turn(following());
        return;
      }
      if (action.type === "confirm" || (action.type === "move" && action.direction === "west")) {
        scan();
      } else if (
        action.type === "move" &&
        (action.direction === "north" || action.direction === "south")
      ) {
        const delta = action.direction === "south" ? 1 : -1;
        if (display) {
          scroll(delta);
        } else {
          next(delta);
        }
      } else if (action.type === "pointer" && action.kind !== "leave") {
        const { cell } = action;
        if (action.kind === "wheel") {
          if (contains(monitor, cell)) {
            scroll(action.delta);
          } else {
            const list =
              selected < digital.length && contains(tester.area, cell)
                ? tester
                : contains(cards.area, cell) && cards.count
                  ? cards
                  : undefined;
            if (list) {
              select(list.wheel(action.delta));
            } else {
              next(action.delta);
            }
          }
          return;
        }
        if (action.kind === "move" && !action.dragFrom) {
          return;
        }
        const drag = action.kind === "move" ? action.dragFrom : undefined;
        const lines = scrollNames?.(cell, drag);
        const step = tester.drag(cell, drag) ?? cards.drag(cell, drag);
        if (lines !== undefined) {
          scroll(lines);
        } else if (step !== undefined) {
          select(step);
        } else if (!drag) {
          const onTester = contains(tester.area, cell);
          const tab = tabs.find(
            ({ rect, index }) => contains(rect, cell) && onTester === index < digital.length,
          );
          const key = keys.find(({ rect }) => contains(rect, cell))?.to;
          if (key && raised === 1) {
            if (key === "cards") {
              turn("cards");
            } else {
              scan();
            }
          } else if (onTester && digital.length && selected >= digital.length) {
            turn("tester");
          } else if (tab) {
            if (tab.index === selected) {
              scan();
            } else {
              select(tab.index);
            }
          } else if (!onTester && contains(cards.area, cell)) {
            turn("cards");
          } else if (contains(bay, cell)) {
            scan();
          } else if (contains(monitor, cell)) {
            display = true;
          }
        }
      }
    },
    render(term) {
      const wide = term.cols >= 100;
      const deckW = wide ? 46 : 33;
      const rowHeight = wide ? 2 : 1;
      const gap = wide ? 47 : 45;
      const { x, y, width } = centered(term, gap + deckW, 24);
      const dx = x + gap;
      const current = deck[selected];
      const ok = verdict === "granted";
      const failed = !!verdict && !ok;
      const after = elapsed - DOCK_MS - SCAN_MS;
      const blink = !blinks() || !scanning || Math.floor(after / 180) % 2 === 0;
      const beam = scanning && elapsed >= DOCK_MS && !verdict;
      term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
        { color: "restDark", opacity: 0.78 },
      ]);
      const body = { x, y, width: 42, height: 22 };
      const both = hasTester && physical.length > 0;
      const testerHeight = !hasTester
        ? 0
        : both
          ? Math.max(
              TESTER_HEIGHT.min,
              Math.min(TESTER_HEIGHT.max, digital.length + TESTER_MARGINS),
            )
          : 22;
      const shown = both
        ? TESTER_PEEK + Math.round((testerHeight - TESTER_PEEK) * raised)
        : testerHeight;
      const testerTop = y + 22 - shown;
      if (x >= 5) {
        const length = ok ? 1 : 5;
        for (const row of [5, 14]) {
          fill(term, { x: x - length, y: y + row, width: length, height: 2 }, "dim");
          print(term, x - length, y + row, "▀".repeat(length), "wall", "dim");
        }
      }
      fill(term, body, "pdaShell");
      frame(term, body, "pdaPrint", "pdaShell");
      for (const col of [x + 1, x + 40]) {
        for (const row of [y + 1, y + 20]) {
          term.put(col, row, "⊖", "pdaPrint", "pdaShell");
        }
      }
      print(term, x + 3, y + 1, text.t("ui.reader.title"), "pdaLabel", "pdaShell");
      print(term, x + 32, y + 1, "██", ok && blink ? "pdaGreen" : "keypadGreenOff", "pdaShell");
      print(
        term,
        x + 36,
        y + 1,
        "██",
        failed && scanning && blink ? "hostile" : "keypadRedOff",
        "pdaShell",
      );
      monitor = { x: x + 2, y: y + 2, width: 38, height: 8 };
      fill(term, monitor, "techBg");
      const head = display ? "hero" : "tech";
      const count = text.t("ui.reader.allowed", { count: names.length });
      print(term, x + 3, y + 2, title, head, "techBg", 35 - count.length);
      printRight(term, x + 38, y + 2, count, "techMuted", "techBg");
      for (const row of [3, 8]) {
        print(term, x + 3, y + row, "─".repeat(36), display ? "tech" : "techDim", "techBg");
      }
      names
        .slice(offset, offset + DISPLAY_ROWS)
        .forEach((name, i) => print(term, x + 5, y + 4 + i, name, "tech", "techBg", 32));
      scrollNames = drawScrollbar(
        term,
        { x: x + 38, y: y + 4 },
        DISPLAY_ROWS,
        names.length,
        offset,
        head,
        "techDim",
        "techBg",
      );
      const status = verdict ?? (scanning ? "scan" : current ? "idle" : "empty");
      print(
        term,
        x + 3,
        y + 9,
        text.t("ui.reader." + status, { name: current?.name ?? "" }),
        failed ? "terminalError" : ok ? "hero" : "tech",
        "techBg",
        36,
      );
      print(term, x + 10, y + 10, text.t("ui.reader.lamp"), "pdaPrint", "pdaShell");
      bay = { x: x + 1, y: y + 11, width: gap - 1, height: 10 };
      fill(term, { ...bay, width: 40 }, "pdaRecess");
      print(term, x + 2, y + 20, "▄".repeat(38), beam ? "hostile" : "keypadRedOff", "pdaRecess");
      if (current) {
        const dock = scanning ? Math.min(1, elapsed / DOCK_MS, (VERDICT_MS - after) / 200) : 0;
        const travel = (wide ? 6 : 4) - (current.copy === undefined ? 0 : 2);
        const left = x + 2 + Math.round(travel * (1 - (ok ? 1 : dock)));
        drawBadge(term, left, y + 11, current.card);
        if (current.copy !== undefined && raised === 1) {
          // A flat cable goes from the card to the tester.
          print(term, left + 38, y + 15, "═".repeat(dx - left - 38), "copierBody", "background");
        }
        if (!scanning) {
          const arrow = travel >= 4 ? (wide ? " ◄◄ " : " ◄") : "◄";
          print(term, x + 2, y + 15, arrow, "dim", "pdaRecess");
        }
        if (beam) {
          const pos = Math.floor((34 * (elapsed - DOCK_MS)) / SCAN_MS);
          const height = current.copy === undefined ? 1 : COPY_BARCODE_HEIGHT;
          const top = y + 19 - height;
          // What the laser has already read stays red.
          term.tint({ x: left + 2, y: top, width: pos, height }, [
            { color: "hostile", opacity: 0.3 },
          ]);
          term.tint({ x: left + 2 + pos, y: top, width: Math.min(2, 34 - pos), height }, [
            { color: "hostile", opacity: 0.88 },
          ]);
        }
      }
      fill(term, { x: dx, y, width: deckW, height: 22 }, "background");
      tabs = [];
      keys = [];
      if (physical.length || !hasTester) {
        const height = both ? 22 - TESTER_PEEK : 22;
        const active = current?.copy === undefined;
        const startY = y + 2;
        const capacity = Math.floor((height - (both ? 3 : 4)) / rowHeight);
        cards.area = { x: dx, y, width: deckW, height };
        const first = cards.layout(capacity, rowHeight, selected);
        print(
          term,
          dx,
          y,
          text.t("ui.reader.list", { count: physical.length }),
          display || !active ? "dim" : "hero",
          "background",
        );
        if (!current) {
          print(term, dx + 1, y + 3, text.t("ui.reader.empty"), "dim", "background");
        }
        physical.slice(first, first + capacity).forEach(({ card, name }, i) => {
          const index = digital.length + first + i;
          const active = index === (selected < digital.length ? cards.selected : selected);
          const rejected = tried.has(card.badge.number);
          const row = startY + i * rowHeight;
          const start = dx + (active ? 0 : 2);
          const tab = { x: start, y: row, width: deckW - 3, height: rowHeight };
          const paper = active ? "selection" : i % 2 ? "pdaRecess" : "panel";
          fill(term, tab, paper);
          const edge = index === selected && !display ? "item" : rejected ? "pdaShell" : "faint";
          print(term, start, row, wide ? "▀".repeat(tab.width) : "▌", edge, paper);
          const line = row + rowHeight - 1;
          const ink = rejected ? (active ? "dim" : "faint") : active ? "hero" : "text";
          print(term, start + 2, line, name, ink, paper, 16);
          const jobWidth = tab.width - 21;
          const job =
            card.title.length > jobWidth ? card.title.slice(0, jobWidth - 1) + "…" : card.title;
          print(term, start + 18, line, job, rejected ? "faint" : "dim", paper, jobWidth);
          if (rejected) {
            term.put(start + tab.width - 2, line, "×", "hostile", paper);
          }
          tabs.push({ rect: tab, index });
        });
        cards.scroll = drawScrollbar(
          term,
          { x: dx + deckW - 1, y: startY },
          capacity * rowHeight,
          physical.length * rowHeight,
          first * rowHeight,
          "item",
          "faint",
          "background",
        );
        if (current && active) {
          printRight(
            term,
            dx + deckW - 1,
            both ? y : y + 21,
            selected - digital.length + 1 + " / " + physical.length,
            "dim",
            "background",
          );
        }
      }
      tester.area = { x: dx, y: testerTop, width: deckW, height: shown };
      if (hasTester) {
        const device = { x: dx, y: testerTop, width: deckW, height: testerHeight };
        const clipped = clip(term, tester.area);
        const active = current?.copy !== undefined && !display;
        const glass = drawCopierCase(clipped, device, text.t("ui.copier.list"), active);
        const head = active ? "plasmaHot" : "plasmaMid";
        print(clipped, glass.x + 1, glass.y, text.t("ui.copier.floor"), head, "plasmaBack");
        const pos = current?.copy !== undefined ? `${selected + 1} / ` : "";
        printRight(
          clipped,
          glass.x + glass.width - 2,
          glass.y,
          pos + digital.length,
          "plasmaMid",
          "plasmaBack",
        );
        const line = "─".repeat(glass.width - 2);
        print(clipped, glass.x + 1, glass.y + 1, line, "plasmaDim", "plasmaBack");
        const viewport = {
          x: glass.x,
          y: glass.y + 2,
          width: glass.width,
          height: glass.height - 3,
        };
        const first = tester.layout(viewport.height, 1, selected);
        if (!digital.length) {
          const none = text.t("ui.copier.noLocal");
          print(clipped, glass.x + 1, viewport.y, none, "plasmaMid", "plasmaBack", glass.width - 2);
        }
        digital.slice(first, first + viewport.height).forEach(({ name, card }, i) => {
          const index = first + i;
          const row = viewport.y + i;
          const focused = index === selected;
          const denied = tried.has(card.badge.number);
          const rect = { x: glass.x, y: row, width: glass.width - 1, height: 1 };
          const bg = focused ? "plasmaMark" : "plasmaBack";
          fill(clipped, rect, bg);
          if (focused) {
            clipped.put(glass.x, row, "►", "plasmaHot", bg);
          }
          const ink = denied ? "plasmaMid" : focused ? "plasmaHot" : "plasmaText";
          print(clipped, glass.x + 2, row, name, ink, bg, glass.width - 10);
          printRight(
            clipped,
            glass.x + glass.width - 4,
            row,
            String(card.badge.number).padStart(4, "0"),
            focused ? "plasmaHot" : "plasmaMid",
            bg,
          );
          if (denied) {
            clipped.put(glass.x + glass.width - 2, row, "×", "padAlarm", bg);
          }
          tabs.push({ rect, index });
        });
        tester.scroll = drawScrollbar(
          clipped,
          { x: glass.x + glass.width - 1, y: viewport.y },
          viewport.height,
          digital.length,
          first,
          "plasmaText",
          "plasmaDim",
          "plasmaBack",
        );
        // The names of the two keys are on the screen, right above them.
        const keyY = testerTop + testerHeight - 2;
        const half = Math.floor(glass.width / 2);
        keys = [
          { to: "show" as const, on: digital.length > 0 },
          { to: "cards" as const, on: physical.length > 0 },
        ].flatMap(({ to, on }, index) => {
          const middle = glass.x + index * half + Math.floor(half / 2);
          const rect = drawCopierKey(clipped, middle - 3, keyY, index === 0);
          if (!on) {
            return [];
          }
          const label = text.t(`ui.copier.${to}`);
          const start = middle - Math.floor(label.length / 2);
          const ink = active ? "plasmaText" : "plasmaMid";
          print(clipped, start, glass.y + glass.height - 1, label, "plasmaBack", ink);
          return [{ to, rect }];
        });
      }
      fill(term, { x, y: y + 23, width, height: 1 }, "background");
      print(
        term,
        x + 1,
        y + 23,
        text.t(display ? "ui.reader.scroll" : "ui.reader.keys", {
          next: `ui.reader.next.${following()}`,
        }),
        "text",
        "background",
        width - 2,
      );
    },
  };
  stack.push(screen);
  return true;
}

// A device that goes under the edge of the screen is drawn only above it.
function clip(term: Terminal, area: Rect): Terminal {
  const put: Terminal["put"] = (x, y, ...cell) => {
    if (contains(area, { x, y })) {
      term.put(x, y, ...cell);
    }
  };
  const letter: Terminal["letter"] = (x, y, ...ink) => {
    if (contains(area, { x, y })) {
      term.letter(x, y, ...ink);
    }
  };
  const tint: Terminal["tint"] = (rect, layers) => {
    const x = Math.max(rect.x, area.x);
    const y = Math.max(rect.y, area.y);
    const width = Math.min(rect.x + rect.width, area.x + area.width) - x;
    const height = Math.min(rect.y + rect.height, area.y + area.height) - y;
    if (width > 0 && height > 0) {
      term.tint({ x, y, width, height }, layers);
    }
  };
  return Object.create(term, {
    put: { value: put },
    letter: { value: letter },
    tint: { value: tint },
  }) as Terminal;
}

// Each list keeps its own place while the other one is in use.
function createPassList(start: number, count: number) {
  let first = 0;
  let capacity = 1;
  let rowHeight = 1;
  let current = 0;
  return {
    start,
    count,
    get selected() {
      return start + current;
    },
    area: { x: 0, y: 0, width: 0, height: 0 },
    scroll: undefined as ReturnType<typeof drawScrollbar>,
    layout(rows: number, lines: number, selected: number) {
      capacity = rows;
      rowHeight = lines;
      if (selected >= start && selected < start + count) {
        current = selected - start;
      }
      first = Math.max(
        0,
        Math.min(current, count - capacity, Math.max(first, current - capacity + 1)),
      );
      return first;
    },
    wheel(delta: number) {
      return start + Math.max(0, Math.min(count - 1, current + delta));
    },
    drag(cell: CellPosition, drag?: CellPosition) {
      const step = this.scroll?.(cell, drag);
      if (step === undefined) {
        return;
      }
      const delta = Math.sign(step) * Math.ceil(Math.abs(step) / rowHeight);
      const next = Math.max(0, Math.min(count - capacity, first + delta));
      current = Math.min(count - 1, next + current - first);
      first = next;
      return start + current;
    },
  };
}
