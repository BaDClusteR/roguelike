import type { MemoSection, MemoTopic } from "../content/memo/types";
import type { MemoRecord } from "../sim/rules/memo";

/** Where the marks live: in a game, or in its last save when the game is not running. */
export interface MemoSource {
  record(): Readonly<MemoRecord> | undefined;
  /** Without it the memo can only be leafed through, and nothing in it counts as new. */
  markRead?(topic: string): void;
}

export interface Memo {
  readonly sections: readonly MemoSection[];
  readonly hasUnread: boolean;
  isOpen(topic: MemoTopic): boolean;
  isUnread(topic: MemoTopic): boolean;
  markRead(topic: MemoTopic): void;
}

export function createMemo(sections: readonly MemoSection[], source: MemoSource): Memo {
  const isOpen = (topic: MemoTopic) => !topic.opens || !!source.record()?.[topic.id];
  const isUnread = (topic: MemoTopic) =>
    !!source.markRead && isOpen(topic) && source.record()?.[topic.id] !== "read";
  return {
    sections,
    isOpen,
    isUnread,
    get hasUnread() {
      return sections.some(({ topics }) => topics.some(isUnread));
    },
    markRead(topic) {
      if (isUnread(topic)) {
        source.markRead?.(topic.id);
      }
    },
  };
}

export interface MemoPlace {
  readonly section: MemoSection;
  readonly topic: MemoTopic;
  /** The number of the paragraph, such as "2.3". */
  readonly number: string;
}

export function memoPlaces(sections: readonly MemoSection[]): MemoPlace[] {
  return sections.flatMap((section, part) =>
    section.topics.map((topic, index) => ({
      section,
      topic,
      number: `${part + 1}.${index + 1}`,
    })),
  );
}
