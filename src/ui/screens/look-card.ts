import type { CellPosition, ColorId, Terminal } from "../terminal";
import { drawBar } from "../widgets/bar";
import { fill, frame } from "../widgets/box";
import { drawPicture, pictureSize } from "../widgets/picture";
import { print, printRight, wrapText } from "../widgets/text";
import type { BadgeCard } from "./badge-screen";
import { BADGE_SIZE, badgePosition, drawBadge } from "./badge-screen";

export interface LookText {
  readonly text: string;
  readonly tone: ColorId;
}

export interface LookLine extends LookText {
  /** Drawn at the right edge of the first row. */
  readonly aside?: LookText;
  /** Words for the mood: left out when the card has no room for all of them. */
  readonly spare?: true;
}

export interface LookAction {
  readonly key: string;
  readonly label: string;
  /** The skill it takes, and the one the hero has when it is not enough. */
  readonly need?: { readonly label: string; readonly lack?: string };
}

export interface LookCard {
  readonly strip?: {
    readonly left: string;
    readonly right?: string;
    readonly tone: ColorId;
    /** A solid strip is only for what can hurt. */
    readonly loud?: true;
  };
  readonly picture?: {
    readonly rows: readonly string[];
    readonly tones: Readonly<Record<string, string>>;
    /** It is one of several that take turns, so the card has to be drawn again and again. */
    readonly moving?: true;
  };
  /** The picture takes a window of the full width, the lines go below it. */
  readonly showcase?: true;
  /** The first line is the name. */
  readonly lines: readonly LookLine[];
  readonly health?: {
    readonly hp: number;
    readonly max: number;
    readonly tone: ColorId;
    readonly label: string;
  };
  /** What can be done here. The first one is drawn on the frame, the second one above it. */
  readonly actions?: readonly LookAction[];
  /** Alone it is the whole card, otherwise it hangs below on its clip. */
  readonly badge?: BadgeCard;
}

const WIDTH = BADGE_SIZE.width;
const ROWS = { small: 7, strip: 9, clipped: 8, clippedBrief: 4 };
/** A thing on the floor: its picture, the name and up to four grey rows about it. */
const SHOWCASE = { window: 6, chrome: 3, fewest: 3, most: 5 };

function showcaseRows(lines: readonly LookLine[]): number {
  const rows = lines.reduce((sum, { text, aside }) => {
    const margin = aside ? [...aside.text].length + 1 : 0;
    return sum + wrapText(text, WIDTH - 4 - margin).length;
  }, 0);
  return Math.max(SHOWCASE.fewest, Math.min(SHOWCASE.most, rows));
}

/** The heights a card can take, the best one first. */
export function lookCardHeights({ lines, badge, showcase, strip }: LookCard): readonly number[] {
  if (badge) {
    const { height } = BADGE_SIZE;
    // In a small window the badge stays behind: the creature itself matters more.
    return lines.length
      ? [ROWS.clipped + height, ROWS.clippedBrief + height, ROWS.strip]
      : [height];
  }
  if (showcase) {
    const rows = showcaseRows(lines);
    return [SHOWCASE.chrome + SHOWCASE.window + rows, SHOWCASE.chrome + rows];
  }
  return [strip ? ROWS.strip : ROWS.small];
}

/** Opens the card next to the target; takes a shorter one when the full one would cover the hero. */
export function showLookCard(
  term: Terminal,
  bottom: number,
  target: CellPosition,
  hero: CellPosition | undefined,
  card: LookCard,
): void {
  const places = lookCardHeights(card).flatMap((height) => {
    // The map comes first, but a full card may lie over the lines below it.
    return [bottom, term.rows - 1].flatMap((limit) => {
      const place = badgePosition(term.cols, limit, target, hero, { width: WIDTH, height });
      return place && place.y >= 0 ? [{ ...place, height }] : [];
    });
  });
  const place = places.find(({ coversHero }) => !coversHero) ?? places.at(-1);
  if (place) {
    drawLookCard(term, place.x, place.y, card, place.height);
  }
}

export function drawLookCard(
  term: Terminal,
  x: number,
  y: number,
  card: LookCard,
  height = lookCardHeights(card)[0]!,
): void {
  const { lines, showcase } = card;
  const badge = lines.length && height === ROWS.strip ? undefined : card.badge;
  const own = badge ? height - BADGE_SIZE.height : height;
  if (lines.length) {
    drawFrame(term, x, y, card, own);
    if (own === ROWS.clippedBrief) {
      drawBrief(term, x, y, card);
    } else if (showcase) {
      drawShowcase(term, x, y, card, own);
    } else {
      drawBody(term, x, y, card, !badge);
    }
  }
  if (badge) {
    drawBadge(term, x, y + own, badge);
    if (lines.length) {
      drawClip(term, x + 16, y + own - 1);
    }
  }
  // A badge has no room for them: they stay on the card it hangs from.
  const bottom = y + (lines.length ? own : height) - 1;
  card.actions?.forEach((action, index) => drawAction(term, x, bottom - index, action));
}

function drawAction(term: Terminal, x: number, y: number, { key, label, need }: LookAction): void {
  const parts: LookText[] = [
    { text: ` ${key} — ${label}`, tone: "action" },
    ...(need
      ? [
          { text: " · ", tone: "faint" } as const,
          {
            text: need.lack ? `${need.label} ${need.lack}` : need.label,
            tone: need.lack ? "hostile" : "ok",
          } as const,
        ]
      : []),
    { text: " ", tone: "text" },
  ];
  let at = x + WIDTH - 2 - parts.reduce((sum, { text }) => sum + [...text].length, 0);
  for (const { text, tone } of parts) {
    print(term, at, y, text, tone, "panel");
    at += [...text].length;
  }
}

function drawFrame(term: Terminal, x: number, y: number, card: LookCard, height: number): void {
  const { strip } = card;
  const rect = { x, y, width: WIDTH, height };
  fill(term, rect, "panel");
  frame(term, rect, strip?.tone ?? "faint", "panel");
  if (!strip) {
    return;
  }
  const { left, right, tone, loud } = strip;
  const row = { x: x + 1, y: y + 1, width: WIDTH - 2, height: 1 };
  const ink = loud ? "background" : tone;
  const paper = loud ? tone : "panel";
  fill(term, row, paper);
  print(term, x + 2, y + 1, left, ink, paper, WIDTH - 4);
  if (right) {
    printRight(term, x + WIDTH - 3, y + 1, right, ink, paper);
  }
  if (!loud) {
    term.tint(row, [{ color: tone, opacity: 0.2, backgroundOnly: true }]);
  }
}

function drawBody(term: Terminal, x: number, y: number, card: LookCard, bar: boolean): void {
  const top = y + (card.strip ? 2 : 1);
  const picture = term.supportsHalfBlocks ? card.picture : undefined;
  let left = x + 2;
  if (picture) {
    const { width, height } = pictureSize(picture.rows);
    fill(term, { x: left, y: top, width, height }, "background");
    drawPicture(term, left, top, picture.rows, picture.tones);
    left += width + 2;
  }
  drawLines(term, left, top, x + WIDTH - 2 - left, 5, card.lines);
  if (bar && card.health && card.strip) {
    const { hp, max, tone, label } = card.health;
    drawBar(term, x + 2, top + 5, 21, hp, max, tone, "panel");
    printRight(term, x + WIDTH - 3, top + 5, label, "dim", "panel");
  }
}

function drawShowcase(
  term: Terminal,
  x: number,
  y: number,
  { picture, lines }: LookCard,
  height: number,
): void {
  let top = y + 2;
  const rows = showcaseRows(lines);
  if (height === SHOWCASE.chrome + SHOWCASE.window + rows) {
    const window = { x: x + 1, y: top, width: WIDTH - 2, height: SHOWCASE.window };
    fill(term, window, "background");
    if (picture && term.supportsHalfBlocks) {
      const size = pictureSize(picture.rows);
      drawPicture(
        term,
        x + Math.floor((WIDTH - size.width) / 2),
        top + Math.floor((window.height - size.height) / 2),
        picture.rows,
        picture.tones,
      );
    }
    top += window.height;
  }
  drawLines(term, x + 2, top, WIDTH - 4, rows, lines);
}

// The card of a fight squeezed into two rows: the name with the condition, then whatever fits.
function drawBrief(term: Terminal, x: number, y: number, { lines }: LookCard): void {
  const [name, condition, next] = lines;
  if (name) {
    print(term, x + 2, y + 2, name.text, name.tone, "panel", WIDTH - 4);
  }
  if (condition) {
    printRight(term, x + WIDTH - 3, y + 2, condition.text, condition.tone, "panel");
  }
  if (next) {
    print(term, x + 2, y + 3, next.text, next.tone, "panel", WIDTH - 4);
  }
}

function drawClip(term: Terminal, x: number, y: number): void {
  print(term, x, y, "┤    ├", "dim", "panel");
  print(term, x + 1, y, "▄▄▄▄", "wall", "panel");
  print(term, x, y + 1, "┤    ├", "item", "panel");
  print(term, x + 1, y + 1, "▀▀▀▀", "wreck", "panel");
}

function drawLines(
  term: Terminal,
  x: number,
  y: number,
  width: number,
  rows: number,
  lines: readonly LookLine[],
): void {
  let free = rows;
  for (const { text, tone, aside, spare } of lines) {
    const margin = aside ? [...aside.text].length + 1 : 0;
    const wrapped = wrapText(text, width - margin);
    if (spare && wrapped.length > free) {
      continue;
    }
    const shown = wrapped.slice(0, free);
    shown.forEach((row, index) => {
      const cut = index === shown.length - 1 && wrapped.length > shown.length;
      const words = cut ? `${[...row].slice(0, width - margin - 1).join("")}…` : row;
      print(term, x, y + rows - free + index, words, tone, "panel", width - margin);
    });
    if (aside && shown.length) {
      printRight(term, x + width - 1, y + rows - free, aside.text, aside.tone, "panel");
    }
    free -= shown.length;
  }
}
