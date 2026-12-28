import { grain } from "./grain";
import type { ColorId, Terminal } from "./terminal";
import type { Rect } from "./widgets/box";
import { fill } from "./widgets/box";
import { engrave, print } from "./widgets/text";

/** A larger window shows more of the room around the board, not a larger board. */
const BOARD = { width: 104, height: 36 };
/** The plate of the clip goes over both sides of the title. */
const CLIP_SIDE = 3;
/** Colored strips along the tongues of the sheets, one after another. */
const strips: readonly ColorId[] = [
  "portraitCopper",
  "portraitSage",
  "neutral",
  "portraitClay",
  "portraitBlond",
  "psi",
];

/** Where the board lies. The sheet starts under the clip and ends above the lower edge. */
export function layClipboard(term: Terminal): Rect {
  const width = Math.min(BOARD.width, term.cols);
  const height = Math.min(BOARD.height, term.rows);
  return {
    x: Math.floor((term.cols - width) / 2),
    y: Math.floor((term.rows - height) / 2),
    width,
    height,
  };
}

/**
 * A pressed board with a pile of dark sheets under a metal clip. The sheets have tongues on both
 * sides of the clip: the open one is a part of its tongue, the others look out from behind it.
 */
export function drawClipboard(
  term: Terminal,
  board: Rect,
  title: string,
  labels: readonly string[],
  open: number,
): { readonly tabs: Rect[]; readonly age: () => void } {
  const { x, y, width, height } = board;
  const sheet = { x: x + 1, y: y + 2, width: width - 2, height: height - 3 };
  const bottom = y + height - 1;
  fill(term, board, "boardBody");
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const inside = row >= 2 && row < height - 1 && col >= 1 && col < width - 1;
      if (!inside) {
        term.tint({ x: x + col, y: y + row, width: 1, height: 1 }, [
          {
            color: "boardDark",
            opacity: Math.round(grain(61, Math.floor(col / 2), row) * 10) / 22,
            backgroundOnly: true,
          },
        ]);
      }
    }
  }
  fill(term, sheet, "background");
  // The edge of the pile shows under the open sheet.
  term.tint({ x: sheet.x + 1, y: bottom, width: sheet.width - 1, height: 1 }, [
    { color: "boardSheet", opacity: 1, backgroundOnly: true, band: [0, 0.2] },
    { color: "boardDark", opacity: 0.8, backgroundOnly: true, band: [0.2, 0.4] },
  ]);

  const clipWidth = [...title].length + 2 * CLIP_SIDE;
  const clip = { x: x + Math.floor((width - clipWidth) / 2), width: clipWidth };
  // On a small screen the tongues are narrower, so that all of them look out beside the clip.
  const padding = width < 96 ? 1 : 2;
  const widths = labels.map((label) => [...label].length + 2 * padding);
  const before = Math.ceil(labels.length / 2);
  let left = x + 3;
  const tabs = labels.map((label, index): Rect => {
    if (index === before) {
      left = clip.x + clip.width + 2;
    }
    const tab = { x: left, y, width: widths[index]!, height: 2 };
    left += tab.width + 1;
    const active = index === open;
    const paper: ColorId = active ? "background" : "boardSheet";
    term.tint({ ...tab, height: 1 }, [
      { color: paper, opacity: 1, backgroundOnly: true, band: [0.4, 1] },
      {
        color: strips[index % strips.length]!,
        opacity: active ? 1 : 0.55,
        backgroundOnly: true,
        band: [0.4, 0.6],
      },
    ]);
    fill(term, { ...tab, y: y + 1, height: 1 }, paper);
    print(term, tab.x + padding, y + 1, label, active ? "hero" : "dim", paper);
    if (!active) {
      term.tint({ ...tab, y: y + 1, height: 1 }, [
        { color: "boardDark", opacity: 0.8, backgroundOnly: true, band: [0.88, 1] },
      ]);
    }
    return tab;
  });

  term.tint({ x: clip.x + 2, y, width: clip.width - 4, height: 1 }, [
    { color: "clipBody", opacity: 1, backgroundOnly: true, band: [0.3, 1] },
    { color: "clipLight", opacity: 1, backgroundOnly: true, band: [0.3, 0.48] },
  ]);
  fill(term, { ...clip, y: y + 1, height: 1 }, "clipBody");
  term.tint({ ...clip, y: y + 1, height: 1 }, [
    { color: "clipLight", opacity: 0.5, backgroundOnly: true, band: [0, 0.12] },
    { color: "clipDark", opacity: 1, backgroundOnly: true, band: [0.88, 1] },
  ]);
  engrave(term, clip.x + CLIP_SIDE, y + 1, title, "clipInk");
  term.letter(clip.x + 1, y + 1, "•", "clipDark");
  term.letter(clip.x + clip.width - 2, y + 1, "•", "clipDark");
  // Laid over the written words, but only behind them: the sheet is dark paper, not a screen.
  const age = () => {
    for (let row = 0; row < sheet.height; row += 1) {
      for (let col = 0; col < sheet.width; col += 1) {
        const at = sheet.x + col;
        const opacity = 0.3 + Math.round(grain(67, col, row) * 4) / 50;
        term.tint({ x: at, y: sheet.y + row, width: 1, height: 1 }, [
          { color: "boardSheet", opacity, backgroundOnly: true },
        ]);
      }
    }
    // The jaw presses the sheets down.
    term.tint({ x: clip.x + 3, y: sheet.y, width: clip.width - 6, height: 1 }, [
      { color: "clipDark", opacity: 1, backgroundOnly: true, band: [0, 0.35] },
    ]);
    const tab = tabs[open];
    if (tab) {
      term.tint({ ...tab, y: y + 1, height: 1 }, [
        { color: "boardSheet", opacity: 0.33, backgroundOnly: true },
      ]);
      term.tint({ ...tab, height: 1 }, [
        { color: "boardSheet", opacity: 0.33, backgroundOnly: true, band: [0.6, 1] },
      ]);
    }
  };
  return { tabs, age };
}
