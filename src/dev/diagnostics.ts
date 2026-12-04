import type { DebugSink, Profiler, TraceChannel } from "../sim/core/diagnostics";
import type { Translator } from "../i18n";

export const traceChannels: readonly TraceChannel[] = [
  "ai",
  "combat",
  "save",
  "script",
  "dialog",
  "hack",
  "noise",
  "gen",
];

export function createDebugSink(text: Translator, output: (line: string) => void) {
  const enabled = new Set<TraceChannel>();
  const sink: DebugSink = {
    report(entry) {
      if (entry.type !== "commandRejected") {
        output(text.t("dev.trace.failed", { detail: String(entry.error) }));
      }
    },
    trace(channel, build) {
      if (enabled.has(channel)) {
        const message = build();
        output(`[${channel}] ${text.t(message.key, message.params)}`);
      }
    },
  };
  return {
    sink,
    set(channel: TraceChannel, active: boolean) {
      if (active) {
        enabled.add(channel);
      } else {
        enabled.delete(channel);
      }
    },
    isEnabled: (channel: TraceChannel) => enabled.has(channel),
  };
}

export class RollingProfiler implements Profiler {
  private readonly samples = new Map<string, number[]>();

  constructor(
    private readonly now: () => number,
    private readonly windowSize = 120,
  ) {
    if (!Number.isSafeInteger(windowSize) || windowSize < 1) {
      throw new RangeError("A profiling window must contain at least one sample.");
    }
  }

  start(label: string): () => void {
    const began = this.now();
    return () => {
      const duration = (this.now() - began) * 1000;
      if (!Number.isFinite(duration) || duration < 0) {
        return;
      }
      const samples = this.samples.get(label) ?? [];
      samples.push(duration);
      if (samples.length > this.windowSize) {
        samples.shift();
      }
      this.samples.set(label, samples);
    };
  }

  stats(label: string): { readonly average: number; readonly max: number } | undefined {
    const samples = this.samples.get(label);
    if (samples && samples.length > 0) {
      return {
        average: samples.reduce((sum, duration) => sum + duration, 0) / samples.length,
        max: Math.max(...samples),
      };
    }
  }

  clear(): void {
    this.samples.clear();
  }
}

export function displayMicros(value: number): number {
  return value > 0 ? Math.max(0.1, Math.round(value * 10) / 10) : 0;
}
