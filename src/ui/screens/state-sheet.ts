import type { Translator } from "../../i18n";
import type { Game } from "../../sim/game";
import type { ContentRegistry } from "../../sim/templates";
import { createEffectWords } from "../effect-words";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { print, printRight, wrapText } from "../widgets/text";

const MUTED = 0.62;

interface Line {
  readonly text: string;
  readonly tone: ColorId;
  readonly muted?: true;
  readonly right?: { readonly text: string; readonly tone: ColorId };
}

/** Everything that acts on the body now, one after another, and beside it what it comes to. */
export function createStateSheet(game: Game, content: ContentRegistry, text: Translator) {
  const words = createEffectWords(text, content);
  const hero = () => game.state.location.entities[game.state.core.playerId];
  const asideOf = (area: Rect) => (area.width >= 90 ? 30 : 23);
  const widthOf = (area: Rect) => area.width - asideOf(area) - 6;

  /** The notes sheet by sheet. A note stays whole. */
  function pages(area: Rect): Line[][] {
    const actor = hero();
    const width = widthOf(area);
    const room = area.height - 2;
    const sheets: Line[][] = [[]];
    for (const note of actor ? words.notes(actor, game.state.core.time) : []) {
      const tone: ColorId = note.good ? "ok" : "hostile";
      const lines: Line[] = [
        {
          text: note.name,
          tone,
          right: { text: note.left, tone: note.urgent ? "warn" : "text" },
        },
        ...wrapText(note.does, width).map((line) => ({ text: line, tone, muted: true }) as const),
        ...(note.after ? wrapText(note.after, width) : []).map(
          (line) => ({ text: line, tone: "hostile", muted: true }) as const,
        ),
      ];
      const open = sheets.at(-1)!;
      if (!open.length) {
        open.push(...lines);
      } else if (open.length + 1 + lines.length <= room) {
        open.push({ text: "", tone: "dim" }, ...lines);
      } else {
        sheets.push(lines);
      }
    }
    return sheets;
  }

  return {
    pages: (area: Rect): number => pages(area).length,
    render(term: Terminal, area: Rect, page: number): void {
      const actor = hero();
      if (!actor) {
        return;
      }
      const aside = asideOf(area);
      const seam = area.x + area.width - aside - 3;
      const width = widthOf(area);
      for (let row = 0; row < area.height; row += 1) {
        term.put(seam, area.y + row, "│", "faint");
      }
      print(term, area.x, area.y, text.t("ui.state.now"), "dim");
      const lines = pages(area)[page] ?? [];
      if (!lines.length) {
        wrapText(text.t("ui.state.calm"), width).forEach((line, row) => {
          print(term, area.x, area.y + 2 + row, line, "text");
        });
      }
      lines.forEach((line, row) => {
        const y = area.y + 2 + row;
        const opacity = line.muted ? MUTED : 1;
        print(term, area.x, y, line.text, line.tone, undefined, width, opacity);
        if (line.right) {
          printRight(term, area.x + width - 1, y, line.right.text, line.right.tone);
        }
      });
      const x = seam + 3;
      print(term, x, area.y, text.t("ui.state.total"), "dim");
      const totals = words.totals(actor);
      if (!totals.length) {
        print(term, x, area.y + 2, text.t("ui.state.even"), "dim");
      }
      totals.slice(0, area.height - 2).forEach(({ name, value, good }, row) => {
        print(term, x, area.y + 2 + row, name, "text");
        printRight(term, x + aside - 1, area.y + 2 + row, value, good ? "ok" : "hostile");
      });
    },
  };
}
