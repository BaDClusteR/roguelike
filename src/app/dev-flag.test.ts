import { expect, it, vi } from "vitest";
import { resolveKey } from "../ui/input/bindings";
import { loadDevWhenEnabled } from "./dev-flag";

it("does not import developer tools or bind console and metrics keys in production without the flag", async () => {
  const load = vi.fn(async () => ({ enabled: true }));
  expect(await loadDevWhenEnabled(false, "", load)).toBeUndefined();
  expect(await loadDevWhenEnabled(false, "?dev=0", load)).toBeUndefined();
  expect(load).not.toHaveBeenCalled();
  const modifiers = {
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
  };
  expect(resolveKey({ ...modifiers, code: "Backquote", key: "ё" }, false)).toBeUndefined();
  expect(resolveKey({ ...modifiers, code: "F2", key: "F2" }, false)).toBeUndefined();
});

it("loads developer tools in a dev build or on the explicit URL flag", async () => {
  const load = vi.fn(async () => ({ enabled: true }));
  expect(await loadDevWhenEnabled(true, "", load)).toEqual({ enabled: true });
  expect(await loadDevWhenEnabled(false, "?dev=1", load)).toEqual({ enabled: true });
  expect(load).toHaveBeenCalledTimes(2);
});
