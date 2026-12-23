import type { EventPattern, Script } from "../script/types";

export type QuestId = `quest.${string}`;
export type QuestStatus = "active" | "done" | "failed";

export type EntryMark = "done" | "failed";

export interface QuestEntry {
  readonly textKey: string;
  readonly at: number;
  /** The hero has crossed the note out: it is behind them or it came to nothing. */
  mark?: EntryMark;
}

/** Message keys for the line under the name of a quest. */
export interface QuestSource {
  /** Who gave it. Nobody did if the Courier overheard it or read about it. */
  readonly giver?: string;
  readonly place?: string;
  /** The Courier's own words. They stand there while neither the giver nor the place is known. */
  readonly words?: string;
}

/** What the story has changed in the source: null takes away what the template says. */
export type QuestSourceChange = Readonly<Partial<Record<keyof QuestSource, string | null>>>;

export interface QuestState {
  status: QuestStatus;
  stage: string;
  readonly startedAt: number;
  readonly entries: QuestEntry[];
  read: number;
  source?: QuestSourceChange;
}

export type QuestEffect =
  | { readonly type: "startQuest"; readonly quest: QuestId }
  | { readonly type: "setQuestStage"; readonly quest: QuestId; readonly stage: string }
  | { readonly type: "finishQuest"; readonly quest: QuestId; readonly status: "done" | "failed" }
  | { readonly type: "journalEntry"; readonly quest: QuestId; readonly textKey: string }
  | {
      readonly type: "setQuestSource";
      readonly quest: QuestId;
      readonly source: QuestSourceChange;
    }
  | {
      readonly type: "markEntry";
      readonly quest: QuestId;
      readonly textKey: string;
      readonly mark: EntryMark;
    };

export type QuestEvent = Extract<
  EventPattern,
  {
    type: "dialogChosen" | "actorDied" | "itemPickedUp" | "locationEntered";
  }
>;

export interface QuestTemplate {
  readonly nameKey: string;
  readonly source?: QuestSource;
  readonly start: string;
  readonly stages: Readonly<Record<string, { readonly textKey: string; readonly xp?: number }>>;
  readonly outcomes: Readonly<
    Record<"done" | "failed", { readonly textKey: string; readonly xp?: number }>
  >;
  readonly triggers: readonly (Script & {
    readonly from?: readonly string[];
    readonly on: QuestEvent;
  })[];
}
