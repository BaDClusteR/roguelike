import { signColumns } from "../../content/memo/signs";
import type { Translator } from "../../i18n";
import { isColorId } from "../theme";
import type { CellPosition, Terminal } from "../terminal";
import { print } from "../widgets/text";

const COLUMNS = [3, 28, 53];

export function drawSignSheet(term: Terminal, { x, y }: CellPosition, text: Translator): void {
  signColumns.forEach((groups, column) => {
    const left = x + COLUMNS[column]!;
    let row = y;
    for (const { titleKey, signs } of groups) {
      print(term, left, row, text.t(titleKey).toUpperCase(), "dim");
      row += 1;
      for (const { ch, fg, key } of signs) {
        term.put(left, row, ch, isColorId(fg) ? fg : "text");
        print(term, left + 3, row, text.t(key), "text");
        row += 1;
      }
      row += 1;
    }
  });
}
