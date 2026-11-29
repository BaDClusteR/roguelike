import { expect, it, vi } from "vitest";
import { createTranslator } from "../i18n";
import { createDebugSink, displayMicros, RollingProfiler } from "./diagnostics";

it("measures the rolling mean and maximum in microseconds", () => {
  let now = 0;
  const profiler = new RollingProfiler(() => now, 3);
  const sample = (ms: number, label = "turn") => {
    const end = profiler.start(label);
    now += ms;
    end();
  };
  sample(16);
  sample(0.5);
  sample(1);
  sample(1.5);
  sample(8, "vision");
  expect(profiler.stats("turn")).toEqual({ average: 1000, max: 1500 });
  expect(profiler.stats("vision")).toEqual({ average: 8000, max: 8000 });
  profiler.clear();
  expect(profiler.stats("turn")).toBeUndefined();
});

it("preserves a positive mean smaller than one clock tick when displayed", () => {
  let now = 0;
  const profiler = new RollingProfiler(() => now, 120);
  for (let i = 0; i < 120; i += 1) {
    const end = profiler.start("ai");
    if (i === 0) {
      now += 0.01;
    }
    end();
  }
  const average = profiler.stats("ai")?.average ?? 0;
  expect(average).toBeGreaterThan(0);
  expect(average).toBeLessThan(10);
  expect(displayMicros(average)).toBe(0.1);
  expect(displayMicros(0)).toBe(0);
});

it("does not evaluate disabled messages and switches channels independently", () => {
  const output = vi.fn();
  const debug = createDebugSink(createTranslator("en", { trace: "Enemy {id}" }), output);
  const build = vi.fn(() => ({ key: "trace", params: { id: 7 } }));
  debug.sink.trace?.("combat", build);
  debug.set("ai", true);
  debug.sink.trace?.("combat", build);
  expect(build).not.toHaveBeenCalled();
  debug.sink.trace?.("ai", build);
  expect(output).toHaveBeenCalledExactlyOnceWith("[ai] Enemy 7");
  debug.set("ai", false);
  debug.sink.trace?.("ai", build);
  expect(build).toHaveBeenCalledOnce();
});
