import type { InputAction } from "./input";

/** Russian letters by the place of the key, so the layout of the keyboard does not matter. */
const BY_KEY: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    [..."QWERTYUIOPASDFGHJKLZXCVBNM"].map((key, index) => [
      `Key${key}`,
      [..."ЙЦУКЕНГШЩЗФЫВАПРОЛДЯЧСМИТЬ"][index]!,
    ]),
  ),
  BracketLeft: "Х",
  BracketRight: "Ъ",
  Semicolon: "Ж",
  Quote: "Э",
  Comma: "Б",
  Period: "Ю",
};

/** The capital Russian letter that was meant, or nothing. */
export function cyrillicLetter(action: Extract<InputAction, { type: "text" }>): string | undefined {
  const typed = action.text.toUpperCase().replace("Ё", "Е");
  if (/^[А-Я]$/u.test(typed)) {
    return typed;
  }
  return action.code === undefined ? undefined : BY_KEY[action.code];
}
