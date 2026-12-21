import type { Translator } from "../i18n";
import { bindings } from "./input/bindings";

const names: Readonly<Partial<Record<string, string>>> = {
  ArrowUp: "↑",
  ArrowRight: "→",
  ArrowDown: "↓",
  ArrowLeft: "←",
  Escape: "Esc",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Equal: "+",
  Minus: "−",
  Comma: ",",
};

function keyName(text: Translator, code: string): string {
  const shift = code.startsWith("Shift+");
  const key = shift ? code.slice("Shift+".length) : code;
  const name =
    key === "Space"
      ? text.t("ui.keys.space")
      : (names[key] ?? key.replace(/^(Key|Numpad|Digit)/u, ""));
  return shift ? `Shift+${name}` : name;
}

/** The keys of an action as they are told to the player: the first one of every binding. */
export function keysFor(text: Translator, label: string, source = bindings): string {
  const keys = source.filter((binding) => binding.label === label).map(({ codes }) => codes[0]!);
  return [...new Set(keys.map((code) => keyName(text, code)))].join(" ");
}
