import { signColumns } from "../../content/memo/signs";
import type { Translator } from "../../i18n";
import { isColorId } from "../theme";
import type { CellPosition, Terminal } from "../terminal";
import { drawSleep, sleeperOpacity } from "../sleepers";
import { print } from "../widgets/text";

const COLUMNS = [3, 28, 53];

export function drawSignSheet(
  term: Terminal,
  { x, y }: CellPosition,
  text: Translator,
  spread = 0,
): void {
  signColumns.forEach((groups, column) => {
    const left = x + COLUMNS[column]! + column * spread;
    let row = y;
    for (const { titleKey, signs } of groups) {
      print(term, left, row, text.t(titleKey).toUpperCase(), "dim");
      row += 1;
      for (const { ch, fg, bg, key, asleep } of signs) {
        const cell = { x: left, y: row };
        const tone = isColorId(fg) ? fg : "text";
        const back = isColorId(bg) ? bg : undefined;
        term.put(left, row, ch, tone, back, asleep ? sleeperOpacity(cell, false) : 1);
        if (asleep) {
          drawSleep(term, cell, false);
        }
        print(term, left + 3, row, text.t(key), "text");
        row += 1;
      }
      row += 1;
    }
  });
}
