import type { Command, RejectReason } from "../commands/command";

export interface Profiler {
  start(label: string): () => void;
}

export type DebugEntry =
  | { readonly type: "commandRejected"; readonly command: Command; readonly reason: RejectReason }
  | { readonly type: "profilerFailed"; readonly error: unknown }
  | { readonly type: "listenerFailed"; readonly error: unknown };

export interface DebugSink {
  report(entry: DebugEntry): void;
  trace?: Trace;
}

export type TraceChannel = "ai" | "combat" | "save" | "script" | "dialog" | "hack" | "noise" | "gen";
export interface DebugMessage {
  readonly key: string;
  readonly params: Readonly<Record<string, string | number>>;
}
export type Trace = (channel: TraceChannel, message: () => DebugMessage) => void;

export const noopProfiler: Profiler = { start: () => () => {} };
export const noopDebugSink: DebugSink = { report: () => {} };
