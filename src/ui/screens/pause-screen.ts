import type { Translator } from "../../i18n";
import type { FontSettings } from "../font-settings";
import type { CellPosition, Terminal } from "../terminal";
import { BLOCK_LETTER_ROWS, drawBlockLetters } from "../widgets/block-letters";
import type { MenuItem } from "../widgets/menu-list";
import { MenuList } from "../widgets/menu-list";
import type { SeedCopying } from "../widgets/seed-label";
import { SeedLabel } from "../widgets/seed-label";
import { print, wrapText } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";
import type { WeatherAnimationSetting } from "./setting-items";
import { settingItems } from "./setting-items";

export interface PauseProgress {
  // Real minutes since the last save of this run; nothing if it was never saved.
  readonly minutes?: number;
  // Nothing has happened since that save.
  readonly kept: boolean;
  readonly hours: number;
  readonly gameMinutes: number;
  readonly level: number;
  // The last save of this run has the same one.
  readonly seed: string;
  // The line under the heading, by what is seen on the map.
  /** A line about the weather that has stopped with the rest of the world. */
  readonly mood?: string;
}

export interface PauseActions {
  readonly seedCopying?: SeedCopying;
  progress(): PauseProgress;
  heroCell(): CellPosition | undefined;
  save(): void;
  load(): void;
  // The help opened by its key: keys and signs first.
  help(): void;
  readonly memo: { readonly hasUnread: boolean; open(): void };
  exit(): void;
  saveAndExit(): Promise<unknown>;
  // The key of the message for a failed save.
  error(error: unknown): string;
  // Calls back with the progress from 0 to 1 and then with nothing. Returns a way to stop it.
  animate?(paint: (progress: number | undefined) => void): () => void;
}

type View = "menu" | "settings" | "exit";

const LEFT = 4;
const WIDTH = 32;
// The menu is dark up to here and then lets the map through.
const SHADE = { solid: 34, fade: 12 };
// Around the hero the colors stay, this many cells far.
const WARM_REACH = 13;

// The world stands still behind the menu and loses its color, starting from the far cells.
function stopWorld(term: Terminal, hero: CellPosition | undefined, part: number): void {
  const center = hero ?? { x: Math.floor(term.cols / 2), y: Math.floor(term.rows / 2) };
  // The controls take the bottom line, so its left part must not shine through them.
  for (let x = 1; x < Math.min(term.cols - 1, SHADE.solid + SHADE.fade); x += 1) {
    term.put(x, term.rows - 2, " ", "text", "panel");
  }
  const far = Math.sqrt(term.cols ** 2 + (2 * term.rows) ** 2);
  for (let y = 0; y < term.rows; y += 1) {
    for (let x = 0; x < term.cols; x += 1) {
      if (hero && x === hero.x && y === hero.y) {
        continue;
      }
      const away = Math.sqrt((x - center.x) ** 2 + (2 * (y - center.y)) ** 2);
      const wave = Math.max(0, Math.min(1, (part * (far + 12) - away) / 12));
      const warmth = Math.max(0, 1 - Math.max(0, away - 2) / WARM_REACH);
      term.fade(x, y, wave * (1 - 0.75 * warmth));
    }
  }
  for (let x = 1; x < Math.min(term.cols - 1, SHADE.solid + SHADE.fade); x += 1) {
    const dark = Math.min(1, (SHADE.solid + SHADE.fade - x) / SHADE.fade);
    term.tint({ x, y: 1, width: 1, height: term.rows - 2 }, [
      { color: "background", opacity: part * dark },
    ]);
  }
}

export function createPauseScreen(
  stack: ScreenStack,
  text: Translator,
  font: FontSettings,
  actions: PauseActions,
  weather?: WeatherAnimationSetting,
): Screen {
  let view: View = "menu";
  let failure: string | undefined;
  let busy = false;
  let part = 1;
  let stop: (() => void) | undefined;
  const list = new MenuList(items);
  const seedLabel = new SeedLabel(text, () => stack.requestRender(), actions.seedCopying);

  function show(next: View, index = 0): void {
    view = next;
    list.selected = index;
    failure = undefined;
  }

  function saveAndExit(): void {
    busy = true;
    failure = undefined;
    void actions
      .saveAndExit()
      .catch((error: unknown) => {
        failure = text.t(actions.error(error));
      })
      .finally(() => {
        busy = false;
        stack.requestRender();
      });
  }

  function items(): MenuItem[] {
    if (view === "settings") {
      return settingItems(text, font, weather, () => show("menu", 4));
    }
    if (view === "exit") {
      return [
        { label: text.t("ui.pause.saveAndExit"), activate: saveAndExit },
        { label: text.t("ui.pause.exitUnsaved"), activate: actions.exit },
        { label: text.t("ui.pause.stay"), activate: () => show("menu", 5) },
      ];
    }
    return [
      { label: text.t("ui.menu.return"), activate: () => stack.pop() },
      { label: text.t("ui.menu.save"), activate: actions.save },
      { label: text.t("ui.menu.load"), activate: actions.load },
      {
        label: text.t("ui.memo.title"),
        fresh: actions.memo.hasUnread,
        activate: () => actions.memo.open(),
      },
      { label: text.t("ui.menu.settings"), activate: () => show("settings") },
      {
        label: text.t("ui.death.back"),
        activate: () => {
          if (actions.progress().kept) {
            actions.exit();
          } else {
            show("exit");
          }
        },
      },
    ];
  }

  return {
    transparent: true,
    onEnter() {
      if (actions.animate) {
        part = 0;
        stop = actions.animate((progress) => {
          part = progress ?? 1;
          stack.requestRender();
        });
      }
    },
    onExit() {
      stop?.();
      seedLabel.stop();
    },
    onCover() {
      seedLabel.stop();
    },
    onAction(action) {
      if (busy) {
        return;
      }
      if (action.type === "cancel") {
        if (view === "menu") {
          stack.pop();
        } else {
          show("menu", view === "settings" ? 4 : 5);
        }
      } else if (action.type === "openHelp") {
        actions.help();
      } else {
        list.onAction(action);
        seedLabel.onAction(action, actions.progress().seed);
      }
    },
    render(term) {
      if (term.cols < LEFT + WIDTH || term.rows < 22) {
        list.hide();
        return;
      }
      stopWorld(term, actions.heroCell(), part);
      const roomy = term.rows > 28;
      const top = Math.floor((term.rows - (roomy ? 25 : 20)) / 2);
      const progress = actions.progress();
      drawBlockLetters(term, LEFT, top, text.t("ui.menu.pause"), "hero");
      const heading =
        failure ??
        (view === "menu"
          ? progress.mood && text.t(progress.mood)
          : text.t(view === "settings" ? "ui.menu.settings" : "ui.pause.unsaved"));
      wrapText(heading ?? "", WIDTH - 2).forEach((line, row) => {
        print(
          term,
          LEFT,
          top + BLOCK_LETTER_ROWS + 1 + row,
          line,
          failure || view === "exit" ? "warn" : "dim",
        );
      });
      list.render(term, LEFT - 1, top + BLOCK_LETTER_ROWS + 4, WIDTH, roomy ? 2 : 1);
      const foot = top + (roomy ? 20 : 15);
      const { minutes, kept, hours, gameMinutes, level, seed } = progress;
      print(
        term,
        LEFT,
        foot,
        kept
          ? text.t("ui.pause.kept")
          : minutes === undefined
            ? text.t("ui.pause.neverSaved")
            : minutes < 1
              ? text.t("ui.pause.justSaved")
              : text.t("ui.pause.saved", { minutes }),
        kept ? "ok" : minutes !== undefined && minutes < 10 ? "dim" : "warn",
      );
      print(
        term,
        LEFT,
        foot + 1,
        text.t("ui.pause.progress", { hours, minutes: gameMinutes, level }),
        "dim",
      );
      seedLabel.render(term, LEFT, foot + 2, "ui.seed.current", seed);
      print(term, LEFT, term.rows - 2, text.t("ui.pause.controls"), "faint");
    },
  };
}
