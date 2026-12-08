import { depotContent } from "../content/depot";
import { withDevBindings } from "../dev/bindings";
import { createDevSession } from "../dev/session";
import type { DevHost } from "../dev/session";
import { createTranslator } from "../i18n";
import { ruDevMessages } from "../locale/ru/dev";
import { ruLexicon } from "../locale/ru/lexicon";
import { ruMessages } from "../locale/ru/messages";
import { saveReplayFile, selectReplayFile } from "../platform/browser/replay-files";
import type { EntityId } from "../sim/core/ids";
import type { Point } from "../sim/core/geometry";
import type { Game } from "../sim/game";
import { loadGame } from "../sim/game";
import { resolveKey } from "../ui/input/bindings";
import type { ScreenStack } from "../ui/screens/screen-stack";
import { createDepotGame } from "./new-game";

export function attachDevMode(
  stack: ScreenStack,
  canvas: HTMLCanvasElement,
  show: (game: Game) => void,
  actorUnderPointer: () => EntityId | undefined,
  pointUnderPointer: () => Point | undefined,
  saves?: DevHost["saves"],
  animate?: DevHost["animate"],
) {
  const text = createTranslator("ru", { ...ruMessages, ...ruDevMessages }, ruLexicon);
  const session = createDevSession({
    stack,
    content: depotContent,
    text,
    show,
    actorUnderPointer,
    pointUnderPointer,
    now: () => performance.now(),
    animate,
    create: (seed, profiler, debug) =>
      createDepotGame(seed, { profiler, debug, allowDevCommands: true }),
    restore: (snapshot, profiler, debug) =>
      loadGame(snapshot, depotContent, { profiler, debug, allowDevCommands: true }),
    saves,
    saveFile: saveReplayFile,
    selectFile: () => selectReplayFile().finally(() => canvas.focus({ preventScroll: true })),
  });
  return { ...session, resolveKey: withDevBindings(resolveKey) };
}
