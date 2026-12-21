import type { MemoOpening } from "../../sim/rules/memo";

/** A character on the map and the name of its color. */
export interface Sign {
  readonly ch: string;
  readonly fg: string;
  readonly bg?: string;
}

/**
 * A small view of the map. "#" turns into a wall, "@" is the Courier, "." is the floor.
 * Other characters may get their own sign; the rest are shown as plain dim text.
 */
export interface MemoPicture {
  readonly rows: readonly string[];
  readonly signs?: Readonly<Record<string, Sign>>;
}

export interface MemoPageText {
  readonly title: string;
  readonly picture?: MemoPicture;
  /** "[hostile|word]" colors a word, "[key|inspect]" shows the key from the binding table. */
  readonly text: string;
}

export interface MemoTopicText {
  /** Remembered by saves, so it never changes. */
  readonly id: string;
  readonly title: string;
  /** Topics without openings are there from the beginning. */
  readonly opens?: readonly MemoOpening[];
  readonly pages: readonly MemoPageText[];
}

export interface MemoSectionText {
  readonly id: string;
  readonly title: string;
  readonly topics: readonly MemoTopicText[];
}

export interface MemoPage {
  readonly titleKey: string;
  readonly textKey: string;
  readonly picture?: MemoPicture;
}

export interface MemoTopic {
  readonly id: string;
  readonly titleKey: string;
  readonly opens?: readonly MemoOpening[];
  readonly pages: readonly MemoPage[];
}

export interface MemoSection {
  readonly id: string;
  readonly titleKey: string;
  readonly topics: readonly MemoTopic[];
}
