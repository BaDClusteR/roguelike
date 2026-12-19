import { depotContent } from "../content/depot";
import { testDreams } from "../content/dreams";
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
import type { RunClock } from "../ui/clock";
import { resolveKey } from "../ui/input/bindings";
import { createDreamScreen } from "../ui/screens/dream-screen";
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
  runClock?: RunClock,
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
    openDream: (kind) => stack.push(createDreamScreen(stack, text, testDreams[kind], runClock)),
    saveFile: saveReplayFile,
    selectFile: () => selectReplayFile().finally(() => canvas.focus({ preventScroll: true })),
  });
  return { ...session, resolveKey: withDevBindings(resolveKey) };
}
