import type { Translator } from "../i18n";
import { keysFor } from "./key-names";
import { isColorId } from "./theme";
import type { ColoredPart } from "./widgets/text";
import { wrapTextParts } from "./widgets/text";

/** Turns "[item|word]" into a colored word and "[key|inspect]" into the key of that action. */
export function memoParts(text: Translator, value: string): ColoredPart[] {
  return value.split(/(\[[a-zA-Z]+\|[^\]]+\])/u).flatMap((piece): ColoredPart[] => {
    const mark = /^\[([a-zA-Z]+)\|([^\]]+)\]$/u.exec(piece);
    if (!mark) {
      return piece ? [{ text: piece }] : [];
    }
    const [, tone, word] = mark;
    if (tone === "key") {
      const keys = keysFor(text, word!);
      if (!keys) {
        throw new Error(`No key is bound to "${word}"`);
      }
      return [{ text: keys, tone: "item" }];
    }
    if (!isColorId(tone)) {
      throw new Error(`Unknown color in the memo: "${tone}"`);
    }
    return [{ text: word!, tone }];
  });
}

export function memoLines(text: Translator, key: string, width: number): ColoredPart[][] {
  return wrapTextParts(memoParts(text, text.t(key)), width);
}
