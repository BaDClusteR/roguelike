import { expect, it, vi } from "vitest";
import { BrowserInput } from "./browser-input";

function event(type: string, properties: Record<string, unknown>) {
  return Object.assign(new Event(type, { cancelable: true }), properties);
}

it("prevents default only for bound keys and preserves the current text mode", () => {
  const target = new EventTarget();
  const resolve = vi.fn((key: { code: string }) =>
    key.code === "Escape" ? ({ type: "cancel" } as const) : undefined,
  );
  const receive = vi.fn();
  const input = new BrowserInput(target as HTMLCanvasElement, resolve, () => undefined);
  const unsubscribe = input.subscribe(receive, () => true);

  const unbound = event("keydown", { code: "Tab" });
  expect(target.dispatchEvent(unbound)).toBe(true);
  expect(resolve).toHaveBeenLastCalledWith(unbound, true);
  expect(receive).not.toHaveBeenCalled();

  const bound = event("keydown", { code: "Escape" });
  expect(target.dispatchEvent(bound)).toBe(false);
  expect(receive).toHaveBeenCalledExactlyOnceWith({ type: "cancel" });
  const composing = event("keydown", { code: "Enter", keyCode: 229 });
  expect(target.dispatchEvent(composing)).toBe(true);
  expect(resolve).toHaveBeenCalledTimes(2);
  unsubscribe();
  expect(target.dispatchEvent(event("keydown", { code: "Escape" }))).toBe(true);
  expect(receive).toHaveBeenCalledOnce();
});

it("reports pointer entry, distinct cells, clicks, wheels and leaving the grid", () => {
  const target = new EventTarget();
  const receive = vi.fn();
  const input = new BrowserInput(
    target as HTMLCanvasElement,
    () => undefined,
    (x, y) => (x < 0 ? undefined : { x: Math.floor(x / 10), y: Math.floor(y / 10) }),
  );
  const unsubscribe = input.subscribe(receive, () => false);

  const send = (type: string, clientX: number, clientY: number, properties = {}) =>
    target.dispatchEvent(event(type, { clientX, clientY, ...properties }));
  send("pointermove", 11, 22);
  send("pointermove", 12, 23);
  send("pointermove", 22, 23);
  send("click", 22, 23);
  expect(send("wheel", 22, 23, { deltaY: -30 })).toBe(false);
  expect(send("wheel", 22, 23, { deltaY: -30, ctrlKey: true })).toBe(true);
  send("pointermove", -1, 23);
  send("pointerleave", -1, 23);

  expect(receive.mock.calls.flat()).toEqual([
    { type: "pointer", kind: "move", cell: { x: 1, y: 2 } },
    { type: "pointer", kind: "move", cell: { x: 2, y: 2 } },
    { type: "pointer", kind: "click", cell: { x: 2, y: 2 } },
    { type: "pointer", kind: "wheel", cell: { x: 2, y: 2 }, delta: -1 },
    { type: "pointer", kind: "leave" },
  ]);
  unsubscribe();
});

it("captures a drag and suppresses the click generated on release", () => {
  const target = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() });
  const receive = vi.fn();
  const input = new BrowserInput(
    target as unknown as HTMLCanvasElement,
    () => undefined,
    (x, y) => ({ x: Math.floor(x / 10), y: Math.floor(y / 10) }),
  );
  input.subscribe(receive, () => false);
  const send = (type: string, clientX: number, clientY: number) =>
    target.dispatchEvent(
      event(type, { clientX, clientY, pointerId: 7, button: 0, isPrimary: true }),
    );
  send("pointerdown", 11, 12);
  send("pointermove", 25, 46);
  send("pointerup", 25, 46);
  send("click", 25, 46);
  expect(target.setPointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  expect(receive).toHaveBeenCalledExactlyOnceWith({
    type: "pointer",
    kind: "move",
    cell: { x: 2, y: 4 },
    dragFrom: { x: 1, y: 1 },
  });
});

it("preserves browser auto-repeat on movement and wait for notice acknowledgement", () => {
  const target = new EventTarget();
  const receive = vi.fn();
  const input = new BrowserInput(
    target as HTMLCanvasElement,
    ({ code }) => (code === "Space" ? { type: "wait" } : { type: "move", direction: "east" }),
    () => undefined,
  );
  input.subscribe(receive, () => false);
  target.dispatchEvent(event("keydown", { code: "ArrowRight", repeat: true }));
  target.dispatchEvent(event("keydown", { code: "Space", repeat: true }));
  target.dispatchEvent(event("keydown", { code: "Space", repeat: false }));
  expect(receive.mock.calls.flat()).toEqual([
    { type: "move", direction: "east", repeat: true },
    { type: "wait", repeat: true },
    { type: "wait" },
  ]);
});
