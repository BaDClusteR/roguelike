import { FOLD } from "../book";
import { UNKNOWN_PLACE } from "../found-codes";
import type { NotedCode } from "../found-codes";
import type { Translator } from "../../i18n";
import { pictureSize } from "../widgets/picture";
import { wrapText } from "../widgets/text";
import type { Note, Photo, Topic } from "./journal-topics";

/** Rows of a page before its first line and after the last one. */
export const TOP = 3;
const BOTTOM = 2;
/** Columns by the spine left without writing: the paper bends there. */
export const INNER = 2;
const PLACE_X = 12;
/** The part of a page, along either side, that an enlarged photo may take. */
const LARGEST = 0.7;

export interface PageSize {
  /** Without the columns by the spine. */
  readonly width: number;
  readonly height: number;
  /** Whether the screen can show pictures made of dots. */
  readonly pictures: boolean;
}

/** Rows are counted from the first line of a page. */
export type ContentsLine = { readonly at: number } & (
  { readonly group: string } | { readonly topic: Topic; readonly lines: readonly string[] }
);

export type NoteLine = { readonly at: number } & (
  | (Omit<Note, "words"> & { readonly lines: readonly string[] })
  | { readonly code: NotedCode; readonly placeX: number; readonly lines: readonly string[] }
);

const roomOf = ({ height }: PageSize) => Math.max(1, height - TOP - BOTTOM);

export const contentsIndent = (list: readonly Topic[]): number =>
  list.some(({ glyph }) => glyph) ? 7 : 5;

/** The contents cut into pages. The heading of a group never stays alone at the bottom. */
export function layContents(list: readonly Topic[], size: PageSize): ContentsLine[][] {
  const room = roomOf(size);
  const indent = contentsIndent(list);
  const lay = (loose: boolean) => {
    const pages: ContentsLine[][] = [[]];
    let at = 0;
    list.forEach((topic, index) => {
      const lines = wrapText(topic.title, size.width - indent - 3);
      const rows = lines.length + (topic.under ? 1 : 0);
      const group = topic.group !== list[index - 1]?.group ? topic.group : undefined;
      if (at > 0 && at + (group ? 3 : 0) + rows > room) {
        pages.push([]);
        at = 0;
      }
      if (group) {
        at += at ? 1 : 0;
        pages.at(-1)!.push({ group, at });
        at += 2;
      }
      pages.at(-1)!.push({ topic, lines, at });
      at += rows + (topic.under || (loose && !topic.mark) ? 1 : 0);
    });
    return pages;
  };
  // Short lists breathe, long ones stand close.
  const loose = lay(true);
  return loose.length > 2 ? lay(false) : loose;
}

/** The part of a page before its bend. */
export const flatWidth = (width: number): number => width + INNER - FOLD;

/** The leaf under a photo, in cells: margins at the sides, above and, for a picture, below. */
export function photoLeaf(photo: Photo, scale: number): { width: number; height: number } {
  const { width } = pictureSize(photo.rows);
  return {
    width: width * scale + 4,
    height: Math.ceil((photo.rows.length * scale) / 2) + (photo.portrait ? 1 : 2),
  };
}

/**
 * How much a photo is enlarged on the left page; undefined when it does not fit at all. A photo
 * that would take most of a small page stays as it is.
 */
export function photoScale(photo: Photo, size: PageSize): number | undefined {
  if (!size.pictures) {
    return undefined;
  }
  const fits = (scale: number, width: number, height: number) => {
    const leaf = photoLeaf(photo, scale);
    return leaf.width <= width && leaf.height <= height;
  };
  const flat = flatWidth(size.width);
  if (fits(2, flat * LARGEST, size.height * LARGEST)) {
    return 2;
  }
  return fits(1, flat - 1, roomOf(size) - 1) ? 1 : undefined;
}

/** What is written about a topic, page by page. A photo keeps the first page to itself. */
export function layTopic(topic: Topic, size: PageSize, text: Translator): NoteLine[][] {
  if (topic.codes) {
    return layCodes(topic.codes, topic.heading?.under ? 1 : 0, size, text);
  }
  const photo = topic.photo && photoScale(topic.photo, size);
  const lead = photo ? topic.lead : undefined;
  const under = !photo && (topic.heading?.under || topic.figure);
  const pages = layNotes(topic.notes, size.width - 9, roomOf(size), lead || under ? 2 : 0);
  return photo ? [[], ...pages] : pages;
}

/** Notes cut into pages. One that is longer than a page goes on over the leaf. */
function layNotes(notes: readonly Note[], width: number, room: number, skip: number): NoteLine[][] {
  const pages: NoteLine[][] = [[]];
  let at = skip;
  let start = skip;
  const turn = () => {
    pages.push([]);
    at = start = 0;
  };
  for (const { words, date, ...note } of notes) {
    let rest = wrapText(words, Math.max(4, width - (note.bullet ? 2 : 0)));
    let first = true;
    while (rest.length) {
      const dated = date && first ? 1 : 0;
      // A note that does not fit what is left of a page starts on the next one.
      if (at > start && at + dated + rest.length > room) {
        turn();
      }
      const lines = rest.slice(0, Math.max(1, room - at - dated));
      pages.at(-1)!.push({
        ...note,
        ...(dated && { date }),
        ...(note.bullet && { bullet: first }),
        lines,
        at,
      });
      at += dated + lines.length + 1;
      rest = rest.slice(lines.length);
      first = false;
      if (rest.length) {
        turn();
      }
    }
  }
  return pages;
}

/** Codes one after another, as they were found. */
function layCodes(
  codes: readonly NotedCode[],
  skip: number,
  size: PageSize,
  text: Translator,
): NoteLine[][] {
  const pages: NoteLine[][] = [[]];
  const room = roomOf(size);
  let at = skip;
  for (const code of codes) {
    const placeX = Math.max(PLACE_X, code.digits.length * 2 + 4);
    const lines = code.place
      ? wrapText(text.t(code.place).toLowerCase(), size.width - placeX - 2).slice(0, 2)
      : [UNKNOWN_PLACE];
    if (pages.at(-1)!.length && at + lines.length > room) {
      pages.push([]);
      at = 0;
    }
    pages.at(-1)!.push({ code, placeX, lines, at });
    at += lines.length + 1;
  }
  return pages;
}
