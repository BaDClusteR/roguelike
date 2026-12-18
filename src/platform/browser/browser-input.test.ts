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

it("marks only the second click of a browser click sequence as a double-click", () => {
  const target = new EventTarget();
  const receive = vi.fn();
  const cell = { x: 3, y: 5 };
  const input = new BrowserInput(
    target as HTMLCanvasElement,
    () => undefined,
    () => cell,
  );
  input.subscribe(receive, () => false);

  for (const detail of [1, 2, 3]) {
    target.dispatchEvent(event("click", { clientX: 31, clientY: 52, detail }));
  }
  expect(receive.mock.calls.flat()).toEqual([
    { type: "pointer", kind: "click", cell },
    { type: "pointer", kind: "click", cell, doubleClick: true },
    { type: "pointer", kind: "click", cell },
  ]);
});

it("reports where the main button went down and each release exactly once", () => {
  const target = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() });
  const press = vi.fn();
  const input = new BrowserInput(
    target as unknown as HTMLCanvasElement,
    () => undefined,
    (x, y) => (x < 0 ? undefined : { x: Math.floor(x / 10), y: Math.floor(y / 10) }),
    undefined,
    press,
  );
  input.subscribe(vi.fn(), () => false);
  const send = (type: string, clientX: number, extra: object = {}) =>
    target.dispatchEvent(
      event(type, { clientX, clientY: 12, pointerId: 7, button: 0, isPrimary: true, ...extra }),
    );
  send("pointerdown", 11, { button: 2 });
  send("pointerdown", -5);
  send("pointerup", 11);
  expect(press).not.toHaveBeenCalled();
  send("pointerdown", 11);
  expect(press).toHaveBeenLastCalledWith({ x: 1, y: 1 });
  send("pointerup", 31, { pointerId: 8 });
  expect(press).toHaveBeenCalledTimes(1);
  send("pointerup", 31);
  send("lostpointercapture", 31);
  expect(press.mock.calls).toEqual([[{ x: 1, y: 1 }], []]);
  send("pointerdown", 11);
  send("pointercancel", 11);
  expect(press).toHaveBeenCalledTimes(4);
  expect(press).toHaveBeenLastCalledWith();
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
    dragStart: true,
  });
});

it("reports a new hover when the pointer crosses into the lower half of a cell", () => {
  const target = new EventTarget();
  const receive = vi.fn();
  const input = new BrowserInput(
    target as HTMLCanvasElement,
    () => undefined,
    (_x, y) => (y < 5 ? { x: 0, y: 0 } : { x: 0, y: 0, lowerHalf: true }),
  );
  input.subscribe(receive, () => false);
  for (const clientY of [1, 3, 5, 7, 2]) {
    target.dispatchEvent(event("pointermove", { clientX: 4, clientY }));
  }
  expect(receive.mock.calls.flat()).toEqual([
    { type: "pointer", kind: "move", cell: { x: 0, y: 0 } },
    { type: "pointer", kind: "move", cell: { x: 0, y: 0, lowerHalf: true } },
    { type: "pointer", kind: "move", cell: { x: 0, y: 0 } },
  ]);
});

it("repeats movement on its own timer, stops on keyup, and preserves wait repeat", () => {
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    const receive = vi.fn();
    const input = new BrowserInput(
      target as HTMLCanvasElement,
      ({ code }) => (code === "Space" ? { type: "wait" } : { type: "move", direction: "east" }),
      () => undefined,
    );
    const unsubscribe = input.subscribe(receive, () => false);
    target.dispatchEvent(event("keydown", { code: "ArrowRight", repeat: false }));
    target.dispatchEvent(event("keydown", { code: "ArrowRight", repeat: true }));
    vi.advanceTimersByTime(184);
    expect(receive).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(receive).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(185);
    target.dispatchEvent(event("keyup", { code: "ArrowRight" }));
    vi.advanceTimersByTime(300);
    target.dispatchEvent(event("keydown", { code: "Space", repeat: true }));
    target.dispatchEvent(event("keydown", { code: "Space", repeat: false }));
    expect(receive.mock.calls.flat()).toEqual([
      { type: "move", direction: "east" },
      { type: "move", direction: "east", repeat: true },
      { type: "move", direction: "east", repeat: true },
      { type: "wait", repeat: true },
      { type: "wait" },
    ]);
    unsubscribe();
  } finally {
    vi.useRealTimers();
  }
});

it("uses native Shift arrow repeat on screens with item groups", () => {
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    const receive = vi.fn();
    const action = { type: "panCamera", direction: "south" } as const;
    const input = new BrowserInput(
      target as HTMLCanvasElement,
      () => action,
      () => undefined,
    );
    let grouped = true;
    const unsubscribe = input.subscribe(
      receive,
      () => false,
      () => false,
      () => grouped,
    );
    const press = (repeat: boolean) =>
      target.dispatchEvent(event("keydown", { code: "ArrowDown", shiftKey: true, repeat }));
    press(false);
    vi.advanceTimersByTime(500);
    press(true);
    expect(receive.mock.calls.flat()).toEqual([{ type: "shift", pressed: true }, action, action]);

    grouped = false;
    press(false);
    vi.advanceTimersByTime(185);
    expect(receive).toHaveBeenCalledTimes(5);
    grouped = true;
    vi.advanceTimersByTime(185);
    expect(receive).toHaveBeenCalledTimes(5);
    unsubscribe();
  } finally {
    vi.useRealTimers();
  }
});

it("turns each press of R into at most one reload action", () => {
  const target = new EventTarget();
  const receive = vi.fn();
  const input = new BrowserInput(
    target as HTMLCanvasElement,
    () => ({ type: "reload" }),
    () => undefined,
  );
  input.subscribe(receive, () => false);
  target.dispatchEvent(event("keydown", { code: "KeyR", repeat: false }));
  target.dispatchEvent(event("keydown", { code: "KeyR", repeat: true }));
  target.dispatchEvent(event("keydown", { code: "KeyR", repeat: true }));
  expect(receive).toHaveBeenCalledExactlyOnceWith({ type: "reload" });
});

it("reports Shift separately without claiming the key and includes it on pointer actions", () => {
  const target = new EventTarget();
  const receive = vi.fn();
  const input = new BrowserInput(
    target as HTMLCanvasElement,
    () => undefined,
    (clientX, clientY) => ({ x: clientX, y: clientY }),
  );
  input.subscribe(receive, () => false);
  expect(target.dispatchEvent(event("keydown", { code: "ShiftLeft", shiftKey: true }))).toBe(true);
  target.dispatchEvent(event("pointermove", { clientX: 4, clientY: 3, shiftKey: true }));
  target.dispatchEvent(event("click", { clientX: 4, clientY: 3, shiftKey: true }));
  target.dispatchEvent(event("keyup", { code: "ShiftLeft", shiftKey: false }));
  expect(receive.mock.calls.map(([action]) => action)).toEqual([
    { type: "shift", pressed: true },
    { type: "pointer", kind: "move", cell: { x: 4, y: 3 }, shift: true },
    { type: "pointer", kind: "click", cell: { x: 4, y: 3 }, shift: true },
    { type: "shift", pressed: false },
  ]);
});

it("routes native paste as plain text only while the active screen accepts it", () => {
  const target = new EventTarget();
  const receive = vi.fn();
  const input = new BrowserInput(
    target as HTMLCanvasElement,
    () => undefined,
    () => undefined,
  );
  let accepts = false;
  const unsubscribe = input.subscribe(
    receive,
    () => true,
    () => accepts,
  );
  const getData = vi.fn(() => "give item.ammo 5");
  const paste = () => target.dispatchEvent(event("paste", { clipboardData: { getData } }));
  expect(paste()).toBe(true);
  expect(getData).not.toHaveBeenCalled();
  accepts = true;
  expect(paste()).toBe(false);
  expect(getData).toHaveBeenCalledExactlyOnceWith("text/plain");
  expect(receive).toHaveBeenCalledExactlyOnceWith({ type: "paste", text: "give item.ammo 5" });
  unsubscribe();
  expect(paste()).toBe(true);
});

it("lets the browser scroll an oversized canvas in the overflowing direction", () => {
  const target = Object.assign(new EventTarget(), {
    ownerDocument: { documentElement: { clientWidth: 400, clientHeight: 300 } },
    clientWidth: 800,
    clientHeight: 500,
  });
  const receive = vi.fn();
  const input = new BrowserInput(
    target as unknown as HTMLCanvasElement,
    () => undefined,
    () => ({ x: 1, y: 1 }),
  );
  input.subscribe(receive, () => false);
  const wheel = (shiftKey = false) =>
    target.dispatchEvent(event("wheel", { deltaY: 30, shiftKey }));
  expect(wheel()).toBe(true);
  target.clientHeight = 300;
  expect(wheel(true)).toBe(true);
  expect(receive).not.toHaveBeenCalled();
  expect(wheel()).toBe(false);
  expect(receive).toHaveBeenCalledOnce();
});
