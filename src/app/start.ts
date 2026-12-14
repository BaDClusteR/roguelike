import { upgradeDepotSave } from "./upgrade-depot-save";
import { depotContent } from "../content/depot";
import { roomPaletteAt } from "../content/room-palettes";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { BrowserInput } from "../platform/browser/browser-input";
import { CanvasTerminal } from "../platform/browser/canvas-terminal";
import {
  browserSettingStorage,
  readWeatherAnimation,
  saveWeatherAnimation,
} from "../platform/browser/setting-storage";
import { createIndexedSaveStorage } from "../platform/browser/indexed-save-storage";
import { downloadSave, selectSaveFile } from "../platform/browser/save-files";
import type { Game } from "../sim/game";
import { loadGame } from "../sim/game";
import { nearCampfire } from "../sim/rules/light";
import type { SaveHeader, SaveKind } from "../sim/save/types";
import { createFontSettings, FONT_SIZE } from "../ui/font-settings";
import { resolveKey } from "../ui/input/bindings";
import { createMainMenu, createPauseMenu } from "../ui/screens/menus";
import { createSavesScreen } from "../ui/screens/saves-screen";
import { ScreenStack } from "../ui/screens/screen-stack";
import type { WorldScreen } from "../ui/screens/world-screen";
import { createWorldScreen, REST_ANIMATION_MS } from "../ui/screens/world-screen";
import { MIN_COLUMNS, MIN_ROWS } from "../ui/terminal";
import type { Theme } from "../ui/theme";
import { coldLightTheme, hearthTheme } from "../ui/theme";
import { loadDevWhenEnabled } from "./dev-flag";
import type { attachDevMode } from "./dev-mode";
import { createDepotGame } from "./new-game";
import { createThemeTransition } from "./theme-transition";
import { SaveFailure, SaveService } from "./save-service";
import { print } from "../ui/widgets/text";

export async function start(
  canvas: HTMLCanvasElement,
  theme: Theme = coldLightTheme,
): Promise<void> {
  const text = createTranslator("ru", ruMessages, ruLexicon);
  const title = text.t("ui.title");
  document.title = title;
  canvas.setAttribute("aria-label", title);
  canvas.textContent = title;
  canvas.style.backgroundColor = theme.background;
  canvas.style.color = theme.dim;
  await document.fonts.ready;

  const terminal = new CanvasTerminal(canvas, {
    theme,
    minCols: MIN_COLUMNS,
    minRows: MIN_ROWS,
    minFontSize: FONT_SIZE.min,
    smallWindowMessage: text.t("ui.smallWindow"),
  });
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let animateWeather = readWeatherAnimation();
  const weatherSetting = {
    get enabled() {
      return animateWeather;
    },
    toggle() {
      animateWeather = !animateWeather;
      saveWeatherAnimation(animateWeather);
    },
  };
  const transitionTo = createThemeTransition(
    theme,
    {
      now: () => performance.now(),
      frame: (draw) => requestAnimationFrame(draw),
      reducedMotion: () => reducedMotion.matches,
    },
    (palette) => {
      terminal.setTheme(palette);
      terminal.flush();
      canvas.style.backgroundColor = palette.background;
      canvas.style.color = palette.dim;
    },
  );
  const font = createFontSettings(browserSettingStorage, (size) => terminal.setFontSize(size));
  const devModule = await loadDevWhenEnabled(
    import.meta.env.DEV,
    window.location.search,
    () => import("./dev-mode"),
  );
  let currentWorld: WorldScreen | undefined;
  let currentGame: Game | undefined;
  let latest: SaveHeader | undefined;
  let feedback: string | undefined;
  const randomId = () => crypto.randomUUID();
  const saves = new SaveService(
    createIndexedSaveStorage(),
    depotContent,
    randomId,
    Date.now,
    () => performance.now(),
    async () => navigator.storage?.persist(),
    upgradeDepotSave,
  );
  const screens = new ScreenStack(terminal, (render) => requestAnimationFrame(render), {
    measure: () => dev?.profiler.start("ui.render"),
    drawOverlay(term) {
      terminal.setCrt(screens.showsCrt);
      if (feedback && term.cols > 6 && term.rows > 5) {
        if (
          (currentGame?.state.core.interaction?.kind === "terminal" ||
            currentGame?.state.core.interaction?.kind === "hack") &&
          currentWorld?.isInteractionTop()
        ) {
          const width = term.cols - 4;
          print(term, 3, term.rows - 3, text.t(feedback).padEnd(width), "tech", "techBg", width);
        } else {
          print(term, 3, 3, text.t(feedback), "warn", "panel", term.cols - 6);
        }
      }
      dev?.renderOverlay(term);
    },
  });
  reducedMotion.addEventListener("change", () => screens.requestRender());
  const errorKey = (error: unknown) => (error instanceof SaveFailure ? error.key : "save.storage");
  function status(key: string): void {
    feedback = key;
    screens.requestRender();
  }
  async function refreshLatest(): Promise<void> {
    latest = (await saves.list())[0];
    screens.requestRender();
  }
  async function save(game: Game, kind: SaveKind, name = ""): Promise<void> {
    await saves.save(game, kind, name);
    dev?.traceSave();
    if (kind !== "auto" && currentGame === game) {
      currentWorld?.notify("save.saved");
    }
    await refreshLatest();
  }
  async function load(id?: string): Promise<void> {
    const chosen = id ?? (await saves.list())[0]?.id;
    if (!chosen) {
      throw new SaveFailure("save.missing");
    }
    const game = await saves.load(
      chosen,
      (snapshot) => dev?.restoreGame(snapshot) ?? loadGame(snapshot, depotContent),
    );
    showGame(game);
    currentWorld?.notify("save.loaded");
  }
  function animate(
    duration: number,
    paint: (value: number | undefined) => void,
    loop = false,
  ): () => void {
    let start: number | undefined;
    let frameId: number | undefined;
    function frame(time: number): void {
      frameId = undefined;
      start ??= time;
      const elapsed = time - start;
      if (reducedMotion.matches || (!loop && elapsed >= duration)) {
        paint(undefined);
        return;
      }
      frameId = requestAnimationFrame(frame);
      paint((elapsed % duration) / duration);
    }
    function cancelFrame() {
      if (frameId !== undefined) {
        cancelAnimationFrame(frameId);
        frameId = undefined;
      }
    }
    function restart() {
      cancelFrame();
      start = undefined;
      if (!reducedMotion.matches) {
        frameId = requestAnimationFrame(frame);
      } else {
        paint(undefined);
      }
    }
    if (loop) {
      reducedMotion.addEventListener("change", restart);
    }
    restart();
    return () => {
      cancelFrame();
      if (loop) {
        reducedMotion.removeEventListener("change", restart);
      }
    };
  }
  function showSaves(mode: "save" | "load"): void {
    const game = currentGame;
    screens.push(
      createSavesScreen(screens, text, mode, {
        list: () => saves.list(),
        save: (name) =>
          game ? save(game, "manual", name) : Promise.reject(new SaveFailure("save.dead")),
        load,
        async delete(id) {
          await saves.delete(id);
          await refreshLatest();
        },
        async export(id) {
          await downloadSave(await saves.export(id));
        },
        async import() {
          let json: string | undefined;
          try {
            json = await selectSaveFile();
          } catch {
            throw new SaveFailure("save.invalid");
          } finally {
            canvas.focus({ preventScroll: true });
          }
          if (json !== undefined) {
            await saves.import(json);
            await refreshLatest();
          }
        },
        estimate: async () => (await navigator.storage?.estimate())?.usage,
        error: errorKey,
        calendar: depotContent.calendar,
        animateName: (ms, update) => animate(ms, update, true),
      }),
    );
  }
  function showGame(game: Game): void {
    feedback = undefined;
    screens.reset(menu());
    screens.push(world(game));
  }

  function world(game: Game): WorldScreen {
    const schedule = (ms: number, clear: () => void) => {
      const timeout = window.setTimeout(() => {
        clear();
        screens.requestRender();
      }, ms);
      return () => window.clearTimeout(timeout);
    };
    const screen = createWorldScreen(screens, game, depotContent, text, {
      dev: !!devModule,
      animateName: (ms, update) => animate(ms, update, true),
      animateShot: (paint, clips) => animate(Math.min(1400, 155 * clips), paint),
      animateBlast: (paint, clips) => animate(Math.min(1900, 610 + 320 * (clips - 1)), paint),
      animateSpecial: (paint, clips) => animate(Math.min(1500, 315 * clips), paint),
      animateThrow: (milliseconds, paint) => animate(milliseconds, paint),
      animateTerminalText: (milliseconds, paint) =>
        animate(milliseconds, (progress) => {
          paint(progress);
          screens.requestRender();
        }),
      blinkTerminalCursor: (halfPeriod, paint) => {
        let visible = true;
        return animate(
          halfPeriod * 2,
          (progress) => {
            const next = progress === undefined || progress < 0.5;
            if (next !== visible) {
              visible = next;
              paint(visible);
              screens.requestRender();
            }
          },
          true,
        );
      },
      animateBreak: (paint) => animate(REST_ANIMATION_MS, paint),
      animateFire: (paint) => animate(24000, paint, true),
      scheduleKeypad: schedule,
      keypadBlinks: () => !reducedMotion.matches,
      scheduleSoundCue: schedule,
      scheduleWalk: schedule,
      scheduleWeather: schedule,
      weatherAnimation: () => weatherSetting.enabled && !reducedMotion.matches,
      showNoise: () => dev?.showsNoise() ?? false,
      tacticsActor: () => dev?.tacticsActor(),
      animateNotice: (paint) => animate(1600, paint, true),
      animateCritical: (paint) => animate(2200, paint, true),
      onPause: () =>
        screens.push(
          createPauseMenu(
            screens,
            text,
            font,
            {
              save: () => showSaves("save"),
              load: () => showSaves("load"),
              exit: () => screens.reset(menu()),
            },
            weatherSetting,
          ),
        ),
      onLoad: () => showSaves("load"),
    });
    const updatePalette = () => {
      const { core, location } = game.state;
      const position = location.entities[core.playerId]?.position;
      const warm =
        roomPaletteAt(location.id, position) === "amber" ||
        (position && nearCampfire(depotContent, location, position));
      transitionTo(warm ? hearthTheme : theme);
    };
    let unsubscribe: (() => void) | undefined;
    const wrapped: WorldScreen = {
      ...screen,
      onEnter() {
        currentWorld = wrapped;
        currentGame = game;
        unsubscribe = game.subscribe((events) => {
          updatePalette();
          if (
            events.some(({ type }) => type === "locationEntered") &&
            game.state.location.entities[game.state.core.playerId]
          ) {
            void save(game, "auto").catch((error: unknown) => status(errorKey(error)));
          }
        });
        updatePalette();
        screen.onEnter?.();
      },
      onExit() {
        unsubscribe?.();
        if (currentWorld === wrapped) {
          currentWorld = undefined;
          currentGame = undefined;
        }
        transitionTo(theme);
        screen.onExit?.();
      },
    };
    return wrapped;
  }

  function menu() {
    return createMainMenu(
      screens,
      text,
      font,
      (seed = randomId()) => world(dev?.startGame(seed) ?? createDepotGame(seed)),
      {
        available: () => latest !== undefined,
        resume: () => {
          void load().catch((error: unknown) => status(errorKey(error)));
        },
        load: () => showSaves("load"),
      },
      weatherSetting,
    );
  }

  const dev: ReturnType<typeof attachDevMode> | undefined = devModule?.attachDevMode(
    screens,
    canvas,
    showGame,
    () => currentWorld?.actorUnderPointer(),
    () => currentWorld?.pointUnderPointer(),
    {
      save: (game, name) => save(game, "manual", name),
      load,
      list: () => saves.list(),
      metrics: () => saves.metrics,
    },
    animate,
  );
  const input = new BrowserInput(
    canvas,
    (event, wantsText) =>
      event.code === "Tab" && screens.wantsTab
        ? resolveKey(event, wantsText, true)
        : (dev?.resolveKey ?? resolveKey)(event, wantsText),
    (x, y) => terminal.cellAt(x, y),
  );

  input.subscribe(
    (action) => {
      if (action.type !== "pointer") {
        feedback = undefined;
      }
      if (
        currentWorld &&
        (currentWorld.isInteractionTop() ||
          (screens.isTop(currentWorld) && !currentWorld.isAwaitingNotice()))
      ) {
        if (action.type === "quickSave" && currentGame) {
          void save(currentGame, "quick").catch((error: unknown) => status(errorKey(error)));
          return;
        }
        if (action.type === "quickLoad") {
          void saves
            .list()
            .then((entries) => {
              const quick = entries.find(({ kind }) => kind === "quick");
              if (!quick) {
                throw new SaveFailure("save.noQuick");
              }
              return load(quick.id);
            })
            .catch((error: unknown) => status(errorKey(error)));
          return;
        }
      }
      if (action.type === "changeFontSize") {
        font.change(action.delta);
      }
      if (
        terminal.cols > 0 &&
        terminal.rows > 0 &&
        ((currentWorld?.isAwaitingNotice() && !currentWorld.isInteractionTop()) ||
          !dev?.handle(action))
      ) {
        screens.handle(action);
      }
    },
    () => screens.wantsText,
    () => screens.wantsPaste,
    () => screens.nativePanRepeat,
  );
  screens.push(menu());
  void refreshLatest().catch((error: unknown) => status(errorKey(error)));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && currentGame) {
      void save(currentGame, "auto").catch((error: unknown) => status(errorKey(error)));
    }
  });
  canvas.focus({ preventScroll: true });
}
