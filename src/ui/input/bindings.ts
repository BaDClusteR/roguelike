import type { Direction, InputAction, Keystroke } from "./input";

type HelpSection = "world" | "ranged" | "inventory" | "interface";

interface Binding {
  readonly codes: readonly string[];
  readonly label: string;
  readonly section: HelpSection;
  readonly action: InputAction;
}

function movement(direction: Direction, ...codes: string[]): Binding {
  return { codes, label: "move", section: "world", action: { type: "move", direction } };
}

export const bindings: readonly Binding[] = [
  movement("north", "ArrowUp", "Numpad8"),
  movement("east", "ArrowRight", "Numpad6"),
  movement("south", "ArrowDown", "Numpad2"),
  movement("west", "ArrowLeft", "Numpad4"),
  movement("northWest", "KeyQ", "Numpad7"),
  movement("northEast", "KeyE", "Numpad9"),
  movement("southWest", "KeyZ", "Numpad1"),
  movement("southEast", "KeyC", "Numpad3"),
  { codes: ["Space", "Numpad5"], section: "world", label: "wait", action: { type: "wait" } },
  { codes: ["KeyA"], section: "world", label: "attack", action: { type: "aimAttack" } },
  { codes: ["KeyL"], section: "world", label: "log", action: { type: "openLog" } },
  { codes: ["KeyF"], section: "ranged", label: "aim", action: { type: "aimShot" } },
  { codes: ["KeyR"], section: "ranged", label: "reload", action: { type: "reload" } },
  {
    codes: ["KeyT"],
    section: "ranged",
    label: "cycleTarget",
    action: { type: "cycleTarget", delta: 1 },
  },
  {
    codes: ["Shift+KeyT"],
    section: "ranged",
    label: "cycleTarget",
    action: { type: "cycleTarget", delta: -1 },
  },
  { codes: ["KeyI"], section: "inventory", label: "inventory", action: { type: "openInventory" } },
  { codes: ["KeyG"], section: "inventory", label: "pickUp", action: { type: "pickUp" } },
  {
    codes: ["Enter", "NumpadEnter"],
    section: "inventory",
    label: "confirm",
    action: { type: "confirm" },
  },
  { codes: ["KeyD"], section: "inventory", label: "drop", action: { type: "dropItem" } },
  { codes: ["KeyS"], section: "inventory", label: "split", action: { type: "splitStack" } },
  {
    codes: ["F1", "Shift+Slash", "Shift+Digit7"],
    section: "interface",
    label: "help",
    action: { type: "openHelp" },
  },
  { codes: ["Escape"], section: "interface", label: "cancel", action: { type: "cancel" } },
  {
    codes: ["Equal", "Shift+Equal", "NumpadAdd"],
    section: "interface",
    label: "font",
    action: { type: "changeFontSize", delta: 1 },
  },
  {
    codes: ["Minus", "NumpadSubtract"],
    section: "interface",
    label: "font",
    action: { type: "changeFontSize", delta: -1 },
  },
];

const byCode = new Map(
  bindings.flatMap(({ codes, action }) => codes.map((code) => [code, action] as const)),
);

export function resolveKey(event: Keystroke, wantsText: boolean): InputAction | undefined {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) {
    return;
  }
  if (wantsText && /^[^\p{C}]\p{M}*$/u.test(event.key)) {
    return { type: "text", text: event.key };
  }
  return byCode.get(event.shiftKey ? `Shift+${event.code}` : event.code);
}
