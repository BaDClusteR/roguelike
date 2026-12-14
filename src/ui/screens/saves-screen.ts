import type { Translator } from "../../i18n";
import type { SaveHeader } from "../../sim/save/types";
import type { CalendarStart } from "../../sim/core/calendar";
import type { MarqueeAnimation } from "../widgets/marquee";
import { createMarquee } from "../widgets/marquee";
import { gameDateLabel } from "../game-time";
import { contains, highlightRow, titledFrame } from "../widgets/box";
import type { Rect } from "../widgets/box";
import { print, printRight } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";
import { createTextPrompt } from "./text-prompt";

export interface SaveActions {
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
          move(action.delta * (area?.height ?? 1));
        } else if (action.type === "pointer" && action.kind === "wheel") {
          move(action.delta);
        } else if (
          action.type === "pointer" &&
          action.kind === "click" &&
          area &&
          contains(area, action.cell)
        ) {
          const index = offset + action.cell.y - area.y;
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
        return;
      }
      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t(mode === "save" ? "ui.menu.save" : "ui.menu.load"),
      );
      const width = term.cols - 6;
      area = { x: 3, y: 4, width, height: term.rows - 9 };
      const names = width - 43;
      const columns = [area.x + 2, area.x + names, area.x + names + 18, area.x + width - 6];
      const keys = ["name", "date", "time", "level"];
      if (!entries[selected - newRow]) {
        marquee.stop();
      }
      keys.forEach((key, i) => print(term, columns[i]!, 2, text.t(`ui.save.column.${key}`), "dim"));
      const count = entries.length + newRow;
      offset = Math.max(
        0,
        Math.min(
          Math.max(0, count - area.height),
          selected < offset ? selected : Math.max(offset, selected - area.height + 1),
        ),
      );
      for (let row = 0; row < area.height && offset + row < count; row += 1) {
        const i = offset + row;
        const y = area.y + row;
        const bg = i === selected ? "selection" : undefined;
        if (bg) {
          highlightRow(term, area.x, y, width);
        }
        if (newRow && i === 0) {
          print(term, columns[0]!, y, text.t("ui.save.new"), "hero", bg);
          continue;
        }
        const entry = entries[i - newRow]!;
        const { summary } = entry;
        const name = displayName(entry);
        const values = [
          summary.cheats ? text.t("ui.save.cheated", { name }) : name,
          date.format(new Date(entry.createdAt)),
          gameDateLabel(text, summary.time, actions.calendar),
          String(summary.level),
        ];
        values.forEach((value, column) => {
          const x = columns[column]!;
          const columnWidth = (columns[column + 1] ?? area!.x + width + 1) - x - 1;
          print(
            term,
            x,
            y,
            column === 0 ? marquee.read(value, columnWidth, i === selected) : value,
            column === 0 ? "text" : "dim",
            bg,
            columnWidth,
          );
        });
      }
      if (count === 0 && !busy) {
        print(term, 3, 4, text.t("ui.save.empty"), "dim");
      }
      const feedback = confirmation
        ? text.t("ui.save.confirmDelete", {
            name: displayName(confirmation),
          })
        : busy
          ? text.t("ui.save.working")
          : message;
      if (feedback) {
        print(term, 3, term.rows - 4, feedback, "warn", undefined, width);
      } else if (usage !== undefined) {
        print(
          term,
          3,
          term.rows - 4,
          text.t("ui.save.usage", { size: Math.ceil(usage / 1024) }),
          "dim",
        );
      }
      const summary = entries[selected - newRow]?.summary;
      if (summary) {
        const saves = text.t("ui.statistics.saves", { value: summary.saves ?? 0 });
        print(
          term,
          3,
          term.rows - 3,
          text.t(summary.location),
          "dim",
          undefined,
          width - saves.length - 2,
        );
        printRight(term, term.cols - 3, term.rows - 3, saves, "dim");
      }
      print(term, 3, term.rows - 2, text.t("ui.save.controls"), "dim", undefined, width);
    },
  };
  return screen;
}
