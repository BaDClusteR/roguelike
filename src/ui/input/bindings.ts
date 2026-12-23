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
  {
    codes: ["Shift+ArrowUp"],
    section: "world",
    label: "panCamera",
    action: { type: "panCamera", direction: "north" },
  },
  {
    codes: ["Shift+ArrowRight"],
    section: "world",
    label: "panCamera",
    action: { type: "panCamera", direction: "east" },
  },
  {
    codes: ["Shift+ArrowDown"],
    section: "world",
    label: "panCamera",
    action: { type: "panCamera", direction: "south" },
  },
  {
    codes: ["Shift+ArrowLeft"],
    section: "world",
    label: "panCamera",
    action: { type: "panCamera", direction: "west" },
  },
  movement("north", "ArrowUp", "Numpad8"),
  movement("east", "ArrowRight", "Numpad6"),
  movement("south", "ArrowDown", "Numpad2"),
  movement("west", "ArrowLeft", "Numpad4"),
  movement("northWest", "KeyQ", "Numpad7"),
  movement("northEast", "Numpad9"),
  movement("southWest", "KeyZ", "Numpad1"),
  movement("southEast", "KeyC", "Numpad3"),
  { codes: ["Space", "Numpad5"], section: "world", label: "wait", action: { type: "wait" } },
  { codes: ["KeyJ"], section: "world", label: "rest", action: { type: "rest" } },
  { codes: ["Shift+KeyJ"], section: "world", label: "restMenu", action: { type: "openRest" } },
  { codes: ["KeyX"], section: "world", label: "inspect", action: { type: "inspect" } },
  { codes: ["KeyA"], section: "world", label: "attack", action: { type: "aimAttack" } },
  { codes: ["KeyO"], section: "world", label: "door", action: { type: "aimDoor" } },
  { codes: ["KeyE"], section: "world", label: "interact", action: { type: "interact" } },
  { codes: ["KeyL"], section: "world", label: "log", action: { type: "openLog" } },
  {
    codes: ["Shift+KeyL"],
    section: "world",
    label: "toggleLight",
    action: { type: "toggleLight" },
  },
  { codes: ["KeyV"], section: "inventory", label: "heal", action: { type: "heal" } },
  { codes: ["KeyN"], section: "inventory", label: "eat", action: { type: "eat" } },
  { codes: ["KeyF"], section: "ranged", label: "aim", action: { type: "aimShot" } },
  { codes: ["KeyY"], section: "ranged", label: "aimZone", action: { type: "aimZone" } },
  { codes: ["KeyB"], section: "ranged", label: "focusAttack", action: { type: "focusAttack" } },
  { codes: ["KeyK"], section: "interface", label: "showPerks", action: { type: "showPerks" } },
  {
    codes: ["Shift+KeyK"],
    section: "interface",
    label: "showStatistics",
    action: { type: "showStatistics" },
  },
  { codes: ["KeyW"], section: "interface", label: "showWounds", action: { type: "showWounds" } },
  { codes: ["KeyR"], section: "ranged", label: "reload", action: { type: "reload" } },
  { codes: ["KeyU", "Shift+KeyR"], section: "ranged", label: "unload", action: { type: "unload" } },
  {
    codes: ["KeyT"],
    section: "world",
    label: "talkOrTarget",
    action: { type: "cycleTarget", delta: 1 },
  },
  {
    codes: ["Shift+KeyT"],
    section: "ranged",
    label: "cycleTarget",
    action: { type: "cycleTarget", delta: -1 },
  },
  { codes: ["KeyI"], section: "inventory", label: "inventory", action: { type: "openInventory" } },
  { codes: ["KeyP"], section: "world", label: "psi", action: { type: "openPsi" } },
  { codes: ["KeyH"], section: "world", label: "character", action: { type: "openCharacter" } },
  { codes: ["F3"], section: "interface", label: "journal", action: { type: "openJournal" } },
  { codes: ["F7"], section: "interface", label: "sites", action: { type: "openSites" } },
  { codes: ["KeyM"], section: "interface", label: "minimap", action: { type: "openMinimap" } },
  { codes: ["F5"], section: "interface", label: "quickSave", action: { type: "quickSave" } },
  { codes: ["F9"], section: "interface", label: "quickLoad", action: { type: "quickLoad" } },
  {
    codes: ["PageUp"],
    section: "interface",
    label: "characterScroll",
    action: { type: "scrollText", delta: -1 },
  },
  {
    codes: ["PageDown"],
    section: "interface",
    label: "characterScroll",
    action: { type: "scrollText", delta: 1 },
  },
  { codes: ["Comma"], section: "inventory", label: "pickUp", action: { type: "pickUp" } },
  { codes: ["KeyG"], section: "world", label: "belt", action: { type: "useBelt" } },
  // Р for радио in the Russian layout; W for the walkie.
  { codes: ["Shift+KeyH"], section: "world", label: "radio", action: { type: "takeRadio" } },
  { codes: ["Shift+KeyW"], section: "world", label: "walkie", action: { type: "takeWalkie" } },
  {
    codes: ["Enter", "NumpadEnter"],
    section: "inventory",
    label: "confirm",
    action: { type: "confirm" },
  },
  { codes: ["Tab"], section: "interface", label: "terminalPanel", action: { type: "switchPanel" } },
  // Back through the same tabs.
  {
    codes: ["Shift+Tab"],
    section: "interface",
    label: "panelBack",
    action: { type: "switchPanel", back: true },
  },
  { codes: ["KeyD"], section: "inventory", label: "drop", action: { type: "dropItem" } },
  {
    codes: ["Shift+KeyG"],
    section: "world",
    label: "beltAlt",
    action: { type: "throwItem" },
  },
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

export function resolveKey(
  event: Keystroke,
  wantsText: boolean,
  wantsTab = false,
): InputAction | undefined {
  if (
    event.isComposing ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    (event.code === "Tab" && !wantsTab)
  ) {
    return;
  }
  if (wantsText && /^[^\p{C}]\p{M}*$/u.test(event.key)) {
    return { type: "text", text: event.key, code: event.code };
  }
  if (wantsText && event.code === "Backspace") {
    return { type: "editText", key: "backspace" };
  }
  if (wantsText && event.shiftKey && (event.code === "ArrowUp" || event.code === "ArrowDown")) {
    return { type: "scrollText", delta: event.code === "ArrowUp" ? -1 : 1, line: true };
  }
  if (!event.shiftKey && /^Digit[0-9]$/u.test(event.code)) {
    return { type: "selectNumber", number: Number(event.code.slice(-1)) };
  }
  return byCode.get(event.shiftKey ? `Shift+${event.code}` : event.code);
}
