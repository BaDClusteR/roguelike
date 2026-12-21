import type { Translator } from "../../i18n";
import { hashString } from "../../sim/core/hash";
import { TICKS_PER_MINUTE } from "../../sim/core/time";
import type { Game } from "../../sim/game";
import type { SaveHeader } from "../../sim/save/types";
import type { ContentRegistry } from "../../sim/templates";
import { dayPeriod } from "../../sim/world/schedule";
import { isWet, localWeather } from "../../sim/world/weather";
import type { RunClock } from "../clock";
import { gameDateLabel } from "../game-time";
import { clamp01, smoothStep } from "../half-cells";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { BLOCK_LETTER_ROWS, drawBlockLetters } from "../widgets/block-letters";
import type { MenuItem } from "../widgets/menu-list";
import { MenuList } from "../widgets/menu-list";
import { engrave, wrapText } from "../widgets/text";
import { drawRoadEnd } from "./death-road";
import type { Screen, ScreenStack } from "./screen-stack";
import { createStatisticsScreen, damageCauseLabel } from "./statistics-screen";

export interface DeathActions {
  list(): Promise<readonly SaveHeader[]>;
  load(id: string): Promise<unknown>;
  /** All the saves on a screen of their own. */
  browse(): void;
  error(error: unknown): string;
}

/** The place below the ground where the hero lies, drawn by the one who knows how to draw maps. */
export type DrawGrave = (term: Terminal, area: Rect, time: number) => void;

const LEFT = 4;
const COLUMN = 36;
const MENU_WIDTH = 46;
/** A still picture for those who do not want motion: the scene has already settled. */
const SETTLED_MS = 24000;
/** The game goes out, it stays dark for a moment, and the last screen comes out of that dark. */
const CURTAIN = { fall: 900, dark: 420, rise: 1100 };
const CURTAIN_DOWN = CURTAIN.fall + CURTAIN.dark;
const CURTAIN_STEP = 33;
const lastWords = { road: 3, dark: 3 } as const;

export function createDeathScreen(
  stack: ScreenStack,
  text: Translator,
  game: Game,
  content: ContentRegistry,
  options: {
    readonly saves?: DeathActions;
    readonly run?: RunClock;
    /** Nothing above the ground. */
    readonly grave?: DrawGrave;
  } = {},
): Screen {
  const { saves, run, grave } = options;
  let time = SETTLED_MS;
  /** Since the moment of death, while the curtain moves; nothing afterwards. */
  let curtain: number | undefined;
  let lastPicture: (() => void) | undefined;
  let stop: (() => void) | undefined;
  let records: readonly SaveHeader[] = [];
  let busy = false;
  let failure: string | undefined;
  const menu = new MenuList(items);

  function items(): MenuItem[] {
    const latest = records[0];
    return [
      ...(latest
        ? [
            {
              label: text.t("ui.menu.load"),
              value: savedAt(latest),
              activate: () => load(latest.id),
            },
            ...(records.length > 1
              ? [
                  {
                    label: text.t("ui.death.others"),
                    value: text.t("ui.death.more", { count: records.length - 1 }),
                    activate: () => saves?.browse(),
                  },
                ]
              : []),
          ]
        : []),
      {
        label: text.t("ui.death.summary"),
        value: "Shift+K",
        activate: () => stack.push(createStatisticsScreen(stack, game, content, text)),
      },
      { label: text.t("ui.death.back"), value: "Esc", activate: () => stack.pop() },
    ];
  }

  function savedAt({ summary }: SaveHeader): string {
    const date = gameDateLabel(text, summary.time, content.calendar);
    const { time, meta } = game.state.core;
    const minutes = Math.floor((time - summary.time) / TICKS_PER_MINUTE);
    return summary.seed === meta.worldSeed && minutes >= 0 && minutes < 100
      ? text.t(minutes ? "ui.death.before" : "ui.death.just", { date, minutes })
      : date;
  }

  function load(id: string): void {
    busy = true;
    failure = undefined;
    void saves
      ?.load(id)
      .catch((error: unknown) => {
        failure = text.t(saves.error(error));
      })
      .finally(() => {
        busy = false;
        stack.requestRender();
      });
  }

  function facts(): [label: string, value: string][] {
    const { core } = game.state;
    const minutes = Math.floor(core.time / TICKS_PER_MINUTE);
    const { steps, doors, kills } = core.statistics;
    const killed = Object.values(kills).reduce<number>((sum, count) => sum + (count ?? 0), 0);
    return [
      [
        text.t("ui.death.time"),
        text.t("ui.death.hours", {
          hours: Math.floor(minutes / 60),
          minutes: String(minutes % 60).padStart(2, "0"),
        }),
      ],
      [text.t("ui.death.steps"), steps.toLocaleString("ru")],
      ...(grave
        ? [[text.t("ui.death.doors"), String(doors)] as [label: string, value: string]]
        : []),
      [text.t("ui.death.read"), String(Object.keys(core.readDocuments ?? {}).length)],
      [text.t("ui.death.kills"), String(killed)],
    ];
  }

  function drawScene(term: Terminal): void {
    if (grave) {
      const x = Math.min(50, Math.floor(term.cols * 0.48));
      grave(term, { x, y: 0, width: term.cols - x, height: term.rows }, time);
      return;
    }
    const { core, location } = game.state;
    const period = content.dayCycle && dayPeriod(content, core.time);
    drawRoadEnd(term, {
      time,
      night: period === "night" ? 0.55 : period === "evening" || period === "morning" ? 0.3 : 0,
      rain: isWet(localWeather(content, core, location)?.kind),
    });
  }

  function play(): void {
    stop = run?.((ms) => {
      curtain = ms;
      time = ms === undefined ? SETTLED_MS : Math.max(0, ms - CURTAIN_DOWN);
      if (ms !== undefined && ms >= CURTAIN_DOWN + CURTAIN.rise) {
        // The scene itself moves slower than the curtain, so it needs fewer frames.
        const from = time;
        curtain = undefined;
        stop?.();
        stop = run((passed) => {
          time = passed === undefined ? SETTLED_MS : from + passed;
        });
      }
    }, CURTAIN_STEP);
  }

  return {
    onEnter() {
      if (run) {
        curtain = 0;
        play();
      }
      void saves?.list().then(
        (list) => {
          const { worldSeed } = game.state.core.meta;
          // The saves of this very way come first: it is the one to be taken up again.
          const own = list.filter(({ summary }) => summary.seed === worldSeed);
          records = [...own, ...list.filter(({ summary }) => summary.seed !== worldSeed)];
          stack.requestRender();
        },
        () => {},
      );
    },
    onExit() {
      stop?.();
    },
    onAction(action) {
      // Keys of the last fight must not choose anything that is not seen yet.
      if (busy || (curtain !== undefined && curtain < CURTAIN_DOWN)) {
        return;
      }
      if (action.type === "showStatistics") {
        stack.push(createStatisticsScreen(stack, game, content, text));
      } else if (action.type === "cancel") {
        stack.pop();
      } else {
        menu.onAction(action);
      }
    },
    render(term) {
      if (curtain !== undefined && curtain < CURTAIN_DOWN) {
        lastPicture ??= term.capture();
        lastPicture();
        cover(term, curtain / CURTAIN.fall);
        return;
      }
      if (term.cols < LEFT + MENU_WIDTH || term.rows < 22) {
        menu.hide();
        return;
      }
      drawScene(term);
      const roomy = term.rows >= 34;
      const top = roomy ? Math.max(3, Math.floor((term.rows - 32) / 3)) : 1;
      const line = BLOCK_LETTER_ROWS + 1;
      text
        .t("ui.death.title")
        .split(" ")
        .forEach((word, row) => {
          drawBlockLetters(term, LEFT, top + row * line, word, "hero", 6);
        });
      const { core, location } = game.state;
      const cause = damageCauseLabel(text, content, core.statistics.death, true);
      const place = text.t(core.world?.locations[location.id]?.nameKey ?? `${location.id}.name`);
      let y = top + 2 * line + (roomy ? 1 : 0);
      const write = (value: string, tone: ColorId, x = LEFT) => engrave(term, x, y, value, tone);
      for (const row of wrapText(
        text.t(cause === text.t("ui.statistics.unknown") ? "ui.death.place" : "ui.death.cause", {
          cause,
          place,
          date: gameDateLabel(text, core.time, content.calendar),
        }),
        COLUMN + 4,
      ).slice(0, 3)) {
        write(row, "danger");
        y += 1;
      }
      y += 1;
      facts().forEach(([label, value], index) => {
        if (time > 900 + index * 250) {
          write(label, "dim");
          write(value, "text", LEFT + COLUMN - [...value].length);
        }
        y += 1;
      });
      y += roomy ? 3 : 1;
      menu.render(term, LEFT - 1, y, MENU_WIDTH, roomy ? 2 : 1, true);
      const pool = grave ? "dark" : "road";
      const words = `ui.death.words.${pool}.${1 + (hashString(core.meta.worldSeed + core.time) % lastWords[pool])}`;
      engrave(
        term,
        LEFT,
        Math.min(term.rows - 2, y + items().length * (roomy ? 2 : 1) + 1),
        failure ?? text.t(words),
        failure ? "warn" : "dim",
      );
      if (curtain !== undefined) {
        cover(term, 1 - (curtain - CURTAIN_DOWN) / CURTAIN.rise);
      }
    },
  };
}

function cover(term: Terminal, part: number): void {
  const opacity = smoothStep(clamp01(part));
  if (opacity > 0) {
    term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
      { color: "background", opacity },
    ]);
  }
}
