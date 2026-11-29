import { depotContent } from "../content/depot";
import { createTranslator } from "../i18n";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { BrowserInput } from "../platform/browser/browser-input";
import { CanvasTerminal } from "../platform/browser/canvas-terminal";
import { browserSettingStorage } from "../platform/browser/setting-storage";
import type { Game } from "../sim/game";
import { createFontSettings, FONT_SIZE } from "../ui/font-settings";
import { resolveKey } from "../ui/input/bindings";
import { createMainMenu } from "../ui/screens/menus";
import { ScreenStack } from "../ui/screens/screen-stack";
import type { WorldScreen } from "../ui/screens/world-screen";
import { createWorldScreen } from "../ui/screens/world-screen";
import { MIN_COLUMNS, MIN_ROWS } from "../ui/terminal";
import type { Theme } from "../ui/theme";
import { coldLightTheme } from "../ui/theme";
import { loadDevWhenEnabled } from "./dev-flag";
import type { attachDevMode } from "./dev-mode";
import { createDepotGame } from "./new-game";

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
  const font = createFontSettings(browserSettingStorage, (size) => terminal.setFontSize(size));
  const devModule = await loadDevWhenEnabled(
    import.meta.env.DEV,
    window.location.search,
    () => import("./dev-mode"),
  );
  let currentWorld: WorldScreen | undefined;
  const screens = new ScreenStack(
    terminal,
    (render) => requestAnimationFrame(render),
    devModule
      ? {
          measure: () => dev?.profiler.start("ui.render"),
          drawOverlay: (term) => dev?.renderOverlay(term),
        }
      : undefined,
  );

  function world(game: Game): WorldScreen {
    currentWorld = createWorldScreen(screens, game, depotContent, text, (paint) => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return;
      }
      let start: number | undefined;
      function frame(time: number): void {
        start ??= time;
        const elapsed = time - start;
        paint(elapsed < 120 ? elapsed / 120 : undefined);
        if (elapsed < 120) {
          requestAnimationFrame(frame);
        }
      }
      requestAnimationFrame(frame);
    });
    return currentWorld;
  }

  function menu() {
    return createMainMenu(screens, text, font, () => world(dev?.startGame() ?? createDepotGame()));
  }

  const dev: ReturnType<typeof attachDevMode> | undefined = devModule?.attachDevMode(
    screens,
    canvas,
    (game) => {
      screens.reset(menu());
      screens.push(world(game));
    },
    () => currentWorld?.actorUnderPointer(),
  );
  const input = new BrowserInput(canvas, dev?.resolveKey ?? resolveKey, (x, y) =>
    terminal.cellAt(x, y),
  );

  input.subscribe(
    (action) => {
      if (action.type === "changeFontSize") {
        font.change(action.delta);
      }
      if (
        terminal.cols > 0 &&
        terminal.rows > 0 &&
        (currentWorld?.isAwaitingNotice() || !dev?.handle(action))
      ) {
        screens.handle(action);
      }
    },
    () => screens.wantsText,
  );
  screens.push(menu());
  canvas.focus({ preventScroll: true });
}
