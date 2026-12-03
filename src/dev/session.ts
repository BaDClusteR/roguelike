import type { Translator } from "../i18n";
import type { DevCommand } from "../sim/commands/command";
import type { DebugSink, Profiler } from "../sim/core/diagnostics";
import type { EntityId } from "../sim/core/ids";
import type { Point } from "../sim/core/geometry";
import type { GameEvent } from "../sim/events/event";
import type { Game } from "../sim/game";
import type { GameSnapshot, SaveHeader } from "../sim/save/types";
import { playReplay } from "../sim/replay";
import type { ContentRegistry } from "../sim/templates";
import type { InputAction } from "../ui/input/input";
import type { ScreenStack } from "../ui/screens/screen-stack";
import type { Terminal } from "../ui/terminal";
import { ConsoleError, createConsoleCommands } from "./console-commands";
import { ConsoleEditor } from "./console-editor";
import { createConsoleScreen } from "./console-screen";
import { createDebugSink, RollingProfiler, traceChannels } from "./diagnostics";
import { renderMetrics } from "./metrics-overlay";
import { parseReplay, recordGame } from "./replay";

export interface DevHost {
  readonly stack: ScreenStack;
  readonly content: ContentRegistry;
  readonly text: Translator;
  readonly now: () => number;
  readonly create: (seed: string | undefined, profiler: Profiler, debug: DebugSink) => Game;
  readonly show: (game: Game) => void;
  readonly actorUnderPointer: () => EntityId | undefined;
  readonly pointUnderPointer?: () => Point | undefined;
  readonly saveFile: (json: string) => void;
  readonly selectFile: () => Promise<string | undefined>;
  readonly restore: (snapshot: GameSnapshot, profiler: Profiler, debug: DebugSink) => Game;
  readonly saves?: {
    save(game: Game, name: string): Promise<unknown>;
    load(id?: string): Promise<unknown>;
    list(): Promise<SaveHeader[]>;
    metrics(): { bytes: number; snapshots: number; ms: number } | undefined;
  };
}

export function createDevSession(host: DevHost) {
  const { stack, text } = host;
  const editor = new ConsoleEditor();
  const entries: string[] = [];
  const profiler = new RollingProfiler(host.now);
  const debug = createDebugSink(text, output);
  let recording: ReturnType<typeof recordGame> | undefined;
  let canReplay = true;
  let consoleOpen = false;
  let metricsOpen = false;
  let noiseOverlay = false;
  let tacticsActor: number | undefined;

  function output(line: string): void {
    entries.push(line);
    if (entries.length > 300) {
      entries.shift();
    }
    if (consoleOpen) {
      stack.requestRender();
    }
  }

  function display(game: Game): void {
    const reopen = consoleOpen;
    host.show(game);
    if (reopen) {
      openConsole();
    }
  }

  function execute(game: Game, command: DevCommand): readonly GameEvent[] {
    const result = game.execute(command);
    if (!result.ok) {
      throw new ConsoleError(result.reason);
    }
    if (result.events.some((event) => event.type === "playerDied")) {
      display(game);
    }
    return result.events;
  }

  async function replayLoad(): Promise<boolean> {
    const previous = recording;
    const json = await host.selectFile();
    if (json === undefined) {
      return false;
    }
    if (previous !== recording) {
      throw new ConsoleError("dev.error.sessionChanged");
    }
    const replay = parseReplay(json);
    if (!replay) {
      throw new ConsoleError("dev.error.replayFormat");
    }
    const next = recordGame(host.create(replay.seed, profiler, debug.sink));
    try {
      playReplay(next.game, replay);
    } catch {
      throw new ConsoleError("dev.error.replayMismatch");
    }
    recording = next;
    canReplay = true;
    display(next.game);
    return true;
  }

  const commands = createConsoleCommands({
    text,
    content: host.content,
    activeGame: () => recording?.game,
    actorUnderPointer: host.actorUnderPointer,
    pointUnderPointer: host.pointUnderPointer,
    execute,
    output,
    clear() {
      entries.length = 0;
    },
    setChannel: debug.set,
    setNoiseOverlay(visible) {
      noiseOverlay = visible;
      stack.requestRender();
    },
    setTacticsOverlay(id) {
      tacticsActor = id;
      stack.requestRender();
    },
    replaySave() {
      if (!recording) {
        throw new ConsoleError("dev.error.noGame");
      }
      if (!canReplay) {
        throw new ConsoleError("dev.error.replayNeedsNewGame");
      }
      host.saveFile(JSON.stringify(recording.replay(), null, 2));
    },
    replayLoad,
    saves: host.saves,
  });

  function openConsole(): void {
    consoleOpen = true;
    stack.push(
      createConsoleScreen(stack, {
        text,
        editor,
        entries: () => entries,
        names: commands.names,
        output,
        run: commands.run,
        channels: () =>
          traceChannels
            .map((channel) => `${channel}:${debug.isEnabled(channel) ? "on" : "off"}`)
            .join("  "),
        close() {
          consoleOpen = false;
        },
      }),
    );
  }

  return {
    profiler,
    showsNoise: () => noiseOverlay,
    tacticsActor: () => tacticsActor,
    startGame(seed?: string): Game {
      tacticsActor = undefined;
      profiler.clear();
      recording = recordGame(host.create(seed, profiler, debug.sink));
      canReplay = true;
      return recording.game;
    },
    restoreGame(snapshot: GameSnapshot): Game {
      tacticsActor = undefined;
      const game = host.restore(snapshot, profiler, debug.sink);
      recording = recordGame(game);
      canReplay = false;
      return recording.game;
    },
    traceSave() {
      const metrics = host.saves?.metrics();
      if (metrics) {
        debug.sink.trace?.("save", () => ({
          key: "dev.trace.save",
          params: { ...metrics, ms: Math.round(metrics.ms) },
        }));
      }
    },
    handle(action: InputAction): boolean {
      if (action.type === "devConsole") {
        if (consoleOpen) {
          stack.pop();
        } else {
          openConsole();
        }
        return true;
      }
      if (action.type === "devMetrics") {
        metricsOpen = !metricsOpen;
        stack.requestRender();
        return true;
      }
      return false;
    },
    renderOverlay(term: Terminal): void {
      if (metricsOpen && !consoleOpen) {
        renderMetrics(term, recording?.game, profiler, text, host.saves?.metrics());
      }
    },
  };
}
