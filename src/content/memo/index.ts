import type { MemoRule } from "../../sim/rules/memo";
import { basics } from "./basics";
import { combat } from "./combat";
import { courier } from "./courier";
import { people } from "./people";
import { road } from "./road";
import { sites } from "./sites";
import type { MemoSection } from "./types";

/** The order on the screen. The numbers of the paragraphs follow from it. */
const sections = [basics, road, sites, combat, courier, people];

const texts: Record<string, string> = {};

function say(key: string, value: string): string {
  if (Object.hasOwn(texts, key)) {
    throw new Error(`The memo has two texts called ${key}`);
  }
  texts[key] = value;
  return key;
}

export const memoSections: readonly MemoSection[] = sections.map(({ id, title, topics }) => ({
  id,
  titleKey: say(`memo.section.${id}`, title),
  topics: topics.map((topic) => ({
    id: topic.id,
    titleKey: say(`memo.${topic.id}`, topic.title),
    opens: topic.opens,
    pages: topic.pages.map((page, index) => ({
      titleKey: say(`memo.${topic.id}.${index + 1}.title`, page.title),
      textKey: say(`memo.${topic.id}.${index + 1}.text`, page.text),
      picture: page.picture,
    })),
  })),
}));

/** What the simulation has to know about the topics: when they open. */
export const memoRules: readonly MemoRule[] = memoSections.flatMap(({ topics }) =>
  topics.map(({ id, opens }) => ({ id, ...(opens ? { opens } : {}) })),
);

export const memoTexts: Readonly<Record<string, string>> = texts;
