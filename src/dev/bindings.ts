import type { KeyBinding } from "../ui/input/input";

const editingKeys = {
  Backspace: "backspace",
  Delete: "delete",
  Home: "home",
  End: "end",
  Tab: "complete",
} as const;

export function withDevBindings(base: KeyBinding): KeyBinding {
  return (event, wantsText) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
      return base(event, wantsText);
    }
    if (event.code === "Backquote") {
      return { type: "devConsole" };
    }
    if (event.code === "F2") {
      return { type: "devMetrics" };
    }
    if (event.code === "F4" && !wantsText) {
      return { type: "devCoordinates" };
    }
    if (wantsText && !event.shiftKey) {
      if (Object.hasOwn(editingKeys, event.code)) {
        return { type: "editText", key: editingKeys[event.code as keyof typeof editingKeys] };
      }
      if (event.code === "PageUp" || event.code === "PageDown") {
        return { type: "scrollText", delta: event.code === "PageUp" ? -1 : 1 };
      }
    }
    return base(event, wantsText);
  };
}
