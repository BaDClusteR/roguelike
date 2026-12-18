import type { Translator } from "../../i18n";
import type { CalendarStart } from "../../sim/core/calendar";
import { TICKS_PER_MINUTE } from "../../sim/core/time";
import type { SaveHeader } from "../../sim/save/types";
import type { FontSettings } from "../font-settings";
import { gameDateLabel } from "../game-time";
import { fill } from "../widgets/box";
import type { MenuItem } from "../widgets/menu-list";
import { MenuList } from "../widgets/menu-list";
import type { SeedCopying } from "../widgets/seed-label";
import { SeedLabel, shortSeed } from "../widgets/seed-label";
import { print } from "../widgets/text";
import { drawMenuScene, sceneLayout } from "./menu-scene";
import type { Screen, ScreenStack } from "./screen-stack";
import type { WeatherAnimationSetting } from "./setting-items";
import { settingItems } from "./setting-items";
import { createTextPrompt } from "./text-prompt";

export interface MainMenuOptions {
  newGame(seed?: string): Screen;
  readonly resume?: {
    // The save that "Continue" opens.
    latest(): SaveHeader | undefined;
    resume(): void;
    load(): void;
  };
  readonly calendar?: CalendarStart;
  readonly weather?: WeatherAnimationSetting;
  // Seeds for new worlds. Without it a new game starts at once, with no question about the seed.
  readonly randomSeed?: () => string;
  readonly seedCopying?: SeedCopying;
  readonly memo?: { readonly hasUnread: boolean; open(): void };
}

const MENU = { x: -36, depth: 3, width: 24 };
const SETTINGS_WIDTH = 32;
const ITEMS = { resume: 0, newGame: 1 };

export function createMainMenu(
  stack: ScreenStack,
  text: Translator,
  font: FontSettings,
  options: MainMenuOptions,
): Screen {
  const { resume, randomSeed, memo } = options;
  let view: "menu" | "settings" = "menu";
  // Until the player moves, the menu offers to continue as soon as a save is found.
  let touched = false;
  let seed = randomSeed?.();
  const list = new MenuList(() => (view === "menu" ? menuItems() : settings()));
  const seedLabel = new SeedLabel(text, () => stack.requestRender(), options.seedCopying);

  function start(chosen?: string): void {
    const world = options.newGame(chosen);
    seed = randomSeed?.();
    stack.push(world);
  }

  function askSeed(next: string): void {
    const prompt = createTextPrompt(
      stack,
      text,
      text.t("ui.menu.seed"),
      text.t("ui.menu.seedHint", { seed: shortSeed(next) }),
      (value) => start(value.trim() || next),
    );
    stack.push({ ...prompt, transparent: true });
  }

  function menuItems(): MenuItem[] {
    return [
      {
        label: text.t("ui.menu.continue"),
        disabled: !resume?.latest(),
        activate: () => resume?.resume(),
      },
      {
        label: text.t("ui.menu.newGame"),
        activate: () => (seed === undefined ? start() : askSeed(seed)),
      },
      {
        label: text.t("ui.menu.load"),
        disabled: !resume,
        activate: () => resume?.load(),
      },
      ...(memo
        ? [{ label: text.t("ui.memo.title"), fresh: memo.hasUnread, activate: () => memo.open() }]
        : []),
      {
        label: text.t("ui.menu.settings"),
        activate: () => {
          view = "settings";
          list.selected = 0;
        },
      },
    ];
  }

  function closeSettings(): void {
    view = "menu";
    // The settings are the last item.
    list.selected = menuItems().length - 1;
  }

  function settings(): MenuItem[] {
    return settingItems(text, font, options.weather, closeSettings);
  }

  function saveLines({ summary }: SaveHeader): string[] {
    const minutes = Math.floor(summary.time / TICKS_PER_MINUTE);
    const way = text.t("ui.menu.saveWay", {
      hours: Math.floor(minutes / 60),
      minutes: minutes % 60,
    });
    return [
      text.t(summary.location),
      text.t("ui.menu.saveMoment", {
        date: gameDateLabel(text, summary.time, options.calendar),
        level: summary.level,
      }),
      summary.seed === undefined
        ? way
        : `${way} · ${text.t("ui.seed.saved", { seed: shortSeed(summary.seed) })}`,
    ];
  }

  return {
    onCover: () => seedLabel.stop(),
    onExit: () => seedLabel.stop(),
    onAction(action) {
      if (action.type === "cancel") {
        if (view === "settings") {
          closeSettings();
        }
        return;
      }
      const before = list.selected;
      list.onAction(action);
      touched ||= action.type === "move" || list.selected !== before;
      if (seed !== undefined) {
        seedLabel.onAction(action, seed);
      }
    },
    render(term) {
      if (term.cols === 0 || term.rows === 0) {
        list.hide();
        return;
      }
      const save = resume?.latest();
      if (view === "menu" && (!touched || (list.selected === ITEMS.resume && !save))) {
        list.selected = save ? ITEMS.resume : ITEMS.newGame;
      }
      drawMenuScene(term, text.t("ui.title"));
      const { middle, horizon } = sceneLayout(term);
      const x = middle + MENU.x;
      const y = horizon + MENU.depth;
      list.render(term, x, y, view === "menu" ? MENU.width : SETTINGS_WIDTH);
      if (save) {
        const lines = saveLines(save);
        const top = y + menuItems().length + 1;
        // One dark block, so that no scrap of the road is left between the lines.
        const width = Math.max(...lines.map((line) => [...line].length)) + 2;
        fill(term, { x: x + 1, y: top, width, height: lines.length }, "background");
        lines.forEach((line, row) => print(term, x + 2, top + row, line, "dim"));
      }
      print(term, 2, term.rows - 1, text.t("ui.menu.controls"), "faint");
      if (seed !== undefined) {
        seedLabel.render(term, term.cols - 3, term.rows - 1, "ui.seed.next", seed, true);
      }
    },
  };
}
