import { expect, it } from "vitest";
import { resolveKey } from "./bindings";
import type { Keystroke } from "./input";

function stroke(code: string, key: string, modifiers: Partial<Keystroke> = {}): Keystroke {
  return {
    code,
    key,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    ...modifiers,
  };
}

it.each([
  ["KeyQ", "q", "й", "northWest"],
  ["KeyZ", "z", "я", "southWest"],
  ["KeyC", "c", "с", "southEast"],
  ["Numpad9", "9", "PageUp", "northEast"],
  ["Numpad1", "1", "End", "southWest"],
])("binds %s independently of layout and Num Lock", (code, english, other, direction) => {
  const expected = { type: "move", direction };
  expect(resolveKey(stroke(code, english), false)).toEqual(expected);
  expect(resolveKey(stroke(code, other), false)).toEqual(expected);
});

it("uses the typed character only in text mode and retains control keys", () => {
  expect(resolveKey(stroke("KeyQ", "й"), true)).toEqual({ type: "text", text: "й", code: "KeyQ" });
  expect(resolveKey(stroke("Space", " "), true)).toEqual({
    type: "text",
    text: " ",
    code: "Space",
  });
  expect(resolveKey(stroke("Enter", "Enter"), true)).toEqual({ type: "confirm" });
  expect(resolveKey(stroke("Escape", "Escape"), true)).toEqual({ type: "cancel" });
});

it("binds world actions by physical key independently of the keyboard layout", () => {
  expect(resolveKey(stroke("KeyL", "l"), false)).toEqual({ type: "openLog" });
  expect(resolveKey(stroke("KeyL", "д"), false)).toEqual({ type: "openLog" });
  expect(resolveKey(stroke("KeyA", "ф"), false)).toEqual({ type: "aimAttack" });
  expect(resolveKey(stroke("KeyM", "ь"), false)).toEqual({ type: "openMinimap" });
  expect(resolveKey(stroke("KeyE", "у"), false)).toEqual({ type: "interact" });
  expect(resolveKey(stroke("KeyT", "е"), false)).toEqual({ type: "cycleTarget", delta: 1 });
  expect(resolveKey(stroke("Space", " "), false)).toEqual({ type: "wait" });
  expect(resolveKey(stroke("Numpad5", "Clear"), false)).toEqual({ type: "wait" });
});

it.each([
  ["F1", "F1", false],
  ["Slash", "?", true],
  ["Digit7", "?", true],
] as const)("opens help by %s in either layout", (code, key, shiftKey) => {
  expect(resolveKey(stroke(code, key, { shiftKey }), false)).toEqual({ type: "openHelp" });
});

it("recognizes font shortcuts and leaves unrelated and browser shortcuts available", () => {
  expect(resolveKey(stroke("Equal", "+", { shiftKey: true }), false)).toEqual({
    type: "changeFontSize",
    delta: 1,
  });
  expect(resolveKey(stroke("NumpadSubtract", "-"), false)).toEqual({
    type: "changeFontSize",
    delta: -1,
  });
  expect(resolveKey(stroke("Tab", "Tab"), false)).toBeUndefined();
  expect(resolveKey(stroke("Tab", "Tab"), false, true)).toEqual({ type: "switchPanel" });
  expect(resolveKey(stroke("Equal", "=", { ctrlKey: true }), false)).toBeUndefined();
  expect(resolveKey(stroke("Minus", "-", { metaKey: true }), false)).toBeUndefined();
  expect(resolveKey(stroke("Enter", "Enter", { isComposing: true }), true)).toBeUndefined();
});
