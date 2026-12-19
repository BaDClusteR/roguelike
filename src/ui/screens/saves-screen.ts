import type { Translator } from "../../i18n";
import type { SaveHeader } from "../../sim/save/types";
import type { CalendarStart } from "../../sim/core/calendar";
import { TICKS_PER_MINUTE } from "../../sim/core/time";
import type { MarqueeAnimation } from "../widgets/marquee";
import { createMarquee } from "../widgets/marquee";
import { gameDateLabel } from "../game-time";
import type { ColorId, Terminal } from "../terminal";
import { contains } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { engrave, print } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";
import { createTextPrompt } from "./text-prompt";

/** A place as it is kept in a save. */
export interface SavedView {
  readonly health?: { readonly hp: number; readonly max: number };
  draw(term: Terminal, area: Rect): void;
}

const LIST_WIDTH = 46;
/** Columns over which the map comes out of the dark next to the list. */
const MELT = 12;

export interface SaveActions {
  /** The place where the hero is now, for a new save. */
  readonly here?: SavedView;
  view?(id: string): Promise<SavedView>;
  readonly calendar?: CalendarStart;
  readonly animateName?: MarqueeAnimation;
  list(): Promise<SaveHeader[]>;
  save(name: string): Promise<unknown>;
  load(id: string): Promise<unknown>;
  delete(id: string): Promise<unknown>;
  export(id: string): Promise<unknown>;
  import(): Promise<unknown>;
  estimate(): Promise<number | undefined>;
  error(error: unknown): string;
}

export function createSavesScreen(
  stack: ScreenStack,
  text: Translator,
  mode: "save" | "load",
  actions: SaveActions,
): Screen {
  const date = new Intl.DateTimeFormat("ru", { dateStyle: "short", timeStyle: "short" });
  const newRow = mode === "save" ? 1 : 0;
  let entries: SaveHeader[] = [];
  let selected = 0;
  let offset = 0;
  let area: Rect | undefined;
  let busy = false;
  let confirmation: SaveHeader | undefined;
  let message: string | undefined;
  let usage: number | undefined;
  // Rows taken by one save of the list.
  let step = 2;
  let pending: string | undefined;
  const views = new Map<string, SavedView>();
  // Saves whose place cannot be shown.
  const missing = new Set<string>();

  const marquee = createMarquee(
    () => stack.requestRender(),
    () => stack.isTop(screen),
    actions.animateName,
  );
  function displayName(entry: SaveHeader): string {
    if (entry.kind === "manual") {
      return entry.name || text.t("ui.save.kind.manual");
    }
    return text.t(entry.kind === "quick" ? "ui.save.quickName" : "ui.save.autoName", {
      location: entry.summary.location,
    });
  }

  function move(delta: number) {
    selected = Math.max(0, Math.min(entries.length + newRow - 1, selected + delta));
  }
  function perform(work: () => Promise<unknown>, update = true) {
    busy = true;
    message = undefined;
    void work()
      .then(async () => {
        if (update) {
          entries = await actions.list();
          move(0);
        }
      })
      .catch((error: unknown) => {
        message = text.t(actions.error(error));
      })
      .finally(() => {
        busy = false;
        stack.requestRender();
      });
  }

  function activate() {
    if (confirmation) {
      const id = confirmation.id;
      confirmation = undefined;
      perform(() => actions.delete(id));
    } else if (newRow && selected === 0) {
      stack.push(
        createTextPrompt(
          stack,
          text,
          text.t("ui.menu.save"),
          text.t("ui.save.nameHint"),
          (name) => {
            perform(async () => {
              await actions.save(name);
              message = text.t("save.saved");
            });
          },
        ),
      );
    } else if (mode === "load" && entries[selected - newRow]) {
      const id = entries[selected - newRow]!.id;
      perform(() => actions.load(id), false);
    }
  }

  const screen: Screen = {
    onExit: marquee.stop,
    onEnter() {
      perform(async () => {
        entries = await actions.list();
        usage = await actions.estimate().catch(() => undefined);
      }, false);
    },
    onAction(action) {
      if (busy) {
        return;
      }
      if (action.type === "cancel") {
        if (confirmation) {
          confirmation = undefined;
        } else {
          stack.pop();
        }
      } else if (action.type === "confirm") {
        activate();
      } else if (!confirmation) {
        const entry = entries[selected - newRow];
        if (action.type === "move") {
          const count = entries.length + newRow;
          if (count) {
            const delta = action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0;
            selected = (selected + delta + count) % count;
          }
        } else if (action.type === "scrollText") {
          move(action.delta * Math.max(1, Math.floor((area?.height ?? 1) / step)));
        } else if (action.type === "pointer" && action.kind === "wheel") {
          move(action.delta);
        } else if (
          action.type === "pointer" &&
          action.kind === "click" &&
          area &&
          contains(area, action.cell)
        ) {
          const index = offset + Math.floor((action.cell.y - area.y) / step);
          if (index < entries.length + newRow) {
            selected = index;
            activate();
          }
        } else if (action.type === "dropItem" && entry) {
          confirmation = entry;
        } else if ((action.type === "exportSave" || action.type === "inspect") && entry) {
          perform(() => actions.export(entry.id), false);
        } else if (action.type === "importSave" || action.type === "openMinimap") {
          perform(actions.import);
        }
      }
    },
    render(term) {
      if (term.cols < 66 || term.rows < 12) {
        area = undefined;
        return;
      }
      const count = entries.length + newRow;
      const entry = entries[selected - newRow];
      if (!entry) {
        marquee.stop();
      }
      const roomy = term.rows >= 32;
      const bottom = term.rows - 2;
      const left = { x: 4, width: Math.min(LIST_WIDTH, Math.floor(term.cols * 0.46)) };
      drawPlace(term, left.x + left.width, roomy ? 9 : 7);

      print(
        term,
        left.x,
        roomy ? 2 : 1,
        text.t(mode === "save" ? "ui.menu.save" : "ui.menu.load").toUpperCase(),
        "hero",
      );
      print(
        term,
        left.x,
        roomy ? 3 : 2,
        text.t(mode === "save" ? "ui.save.askSave" : "ui.save.askLoad"),
        "dim",
      );
      step = roomy ? 3 : 2;
      area = {
        x: left.x - 2,
        y: roomy ? 6 : 4,
        width: left.width,
        height: Math.max(step, bottom - 3 - (roomy ? 6 : 4)),
      };
      const fits = Math.max(1, Math.floor(area.height / step));
      offset = Math.max(
        0,
        Math.min(
          Math.max(0, count - fits),
          selected < offset ? selected : Math.max(offset, selected - fits + 1),
        ),
      );
      for (let row = 0; row < fits && offset + row < count; row += 1) {
        const index = offset + row;
        const y = area.y + row * step;
        const here = index === selected;
        if (here) {
          for (const line of [y, y + 1]) {
            term.put(area.x, line, "▌", "warn");
            for (let column = 0; column < area.width; column += 1) {
              const opacity = Math.min(1, (area.width - column) / (area.width * 0.4));
              term.tint({ x: area.x + column, y: line, width: 1, height: 1 }, [
                { color: "selection", opacity, backgroundOnly: true },
              ]);
            }
          }
        }
        const write = (line: number, value: string, tone: ColorId, width = area!.width - 3) =>
          engrave(term, left.x, line, value, tone, width);
        if (newRow && index === 0) {
          write(y, text.t("ui.save.new"), here ? "hero" : "text");
          write(y + 1, text.t("ui.save.now"), "dim");
          continue;
        }
        const record = entries[index - newRow]!;
        const { summary } = record;
        const shown = displayName(record);
        const name = summary.cheats ? text.t("ui.save.cheated", { name: shown }) : shown;
        const width = area.width - 4;
        const long = [...name].length > width && !here;
        write(
          y,
          long ? `${[...name].slice(0, width - 1).join("")}…` : marquee.read(name, width, here),
          here ? "hero" : "text",
          width,
        );
        write(
          y + 1,
          text.t("ui.save.brief", {
            date: gameDateLabel(text, summary.time, actions.calendar),
            level: summary.level,
          }),
          here ? "item" : "dim",
        );
      }
      if (count === 0 && !busy) {
        print(term, left.x, area.y, text.t("ui.save.empty"), "dim");
      }
      const feedback = confirmation
        ? text.t("ui.save.confirmDelete", { name: displayName(confirmation) })
        : busy
          ? text.t("ui.save.working")
          : message;
      if (feedback) {
        print(term, left.x, bottom - 1, feedback, "warn", undefined, term.cols - 8);
      } else if (usage !== undefined) {
        const size = Math.ceil(usage / 1024);
        print(term, left.x, bottom - 1, text.t("ui.save.usage", { size }), "faint");
      }
      print(term, left.x, bottom, text.t("ui.save.controls"), "dim", undefined, term.cols - 8);
    },
  };

  /** What is kept in the save: the map as it was left, with the hero in the middle. */
  function drawPlace(term: Terminal, left: number, notes: number): void {
    const entry = entries[selected - newRow];
    const view = entry ? views.get(entry.id) : newRow && selected === 0 ? actions.here : undefined;
    const window = { x: left - 2, y: 0, width: term.cols - left + 2, height: term.rows - notes };
    if (view) {
      view.draw(term, window);
      for (let x = 0; x < MELT; x += 1) {
        shade(term, { ...window, x: window.x + x, width: 1 }, 1 - x / MELT);
      }
      for (let y = 0; y < 3; y += 1) {
        shade(term, { ...window, y: window.height - 1 - y, height: 1 }, 1 - (y + 0.5) / 3);
      }
    } else if (entry && !missing.has(entry.id)) {
      look(entry.id);
    }
    if (!entry) {
      return;
    }
    const { summary, createdAt } = entry;
    const x = left + 4;
    const width = term.cols - x - 3;
    const y = term.rows - notes;
    const minutes = Math.floor(summary.time / TICKS_PER_MINUTE);
    print(term, x, y, text.t(summary.location), "hero", undefined, width);
    const facts: [label: string, value: string, tone?: ColorId][] = [
      [
        "ui.death.time",
        text.t("ui.death.hours", {
          hours: Math.floor(minutes / 60),
          minutes: String(minutes % 60).padStart(2, "0"),
        }),
      ],
    ];
    if (view?.health) {
      const { hp, max } = view.health;
      facts.push(["ui.save.health", `${hp}/${max}`, hp * 2 < max ? "warn" : undefined]);
    }
    facts.forEach(([label, value, tone], index) => {
      const at = x + index * 22;
      if (at + 20 <= term.cols) {
        print(term, at, y + 1, text.t(label), "dim");
        print(term, at + [...text.t(label)].length + 1, y + 1, value, tone ?? "text");
      }
    });
    const written = text.t("ui.save.written", { date: date.format(new Date(createdAt)) });
    const saves = text.t("ui.statistics.saves", { value: summary.saves ?? 0 });
    // Where both do not fit, the date is worth more than the count.
    const line = `${written} · ${saves}`;
    print(term, x, y + 2, line.length > width ? written : line, "faint", undefined, width);
    if (missing.has(entry.id)) {
      print(term, x, Math.floor(y / 2), text.t("ui.save.noView"), "dim", undefined, width);
    }
  }

  function look(id: string): void {
    if (!actions.view || views.has(id) || pending === id) {
      return;
    }
    pending = id;
    void actions.view(id).then(
      (view) => {
        views.set(id, view);
        pending = undefined;
        stack.requestRender();
      },
      () => {
        missing.add(id);
        pending = undefined;
        stack.requestRender();
      },
    );
  }
  return screen;
}

function shade(term: Terminal, area: Rect, opacity: number): void {
  term.tint(area, [{ color: "background", opacity }]);
}
