import { giveXp } from "../commands/progression";
import type { GameEvent } from "../events/event";
import type { ScriptContext } from "../script/effects";
import type { QuestEffect, QuestId, QuestState } from "./types";

export function changeQuest(
  effect: QuestEffect,
  { state, content }: Pick<ScriptContext, "state" | "content">,
): GameEvent[] {
  const { core, location } = state;
  const id = effect.quest;
  const template = content.quests?.[id];
  if (!template) {
    return [];
  }
  const progress = core.quests?.[id];

  function append(
    quest: QuestId,
    state: QuestState,
    entry: { textKey: string; xp?: number },
  ): GameEvent[] {
    if (state.entries.some(({ textKey }) => textKey === entry.textKey)) {
      return [];
    }
    state.entries.push({ textKey: entry.textKey, at: core.time });
    const hero = location.entities[core.playerId];
    return [
      { type: "questEntryAdded", actor: core.playerId, at: core.time, quest },
      ...(hero && entry.xp ? giveXp(content, hero, core.time, entry.xp) : []),
    ];
  }

  if (effect.type === "startQuest") {
    if (progress) {
      return [];
    }
    const state: QuestState = {
      status: "active",
      stage: template.start,
      startedAt: core.time,
      entries: [],
      read: 0,
    };
    (core.quests ??= {})[id] = state;
    return append(id, state, template.stages[template.start]!);
  }
  if (progress?.status !== "active") {
    return [];
  }
  switch (effect.type) {
    case "setQuestStage": {
      const stage = template.stages[effect.stage];
      if (!stage || progress.stage === effect.stage) {
        return [];
      }
      progress.stage = effect.stage;
      return append(id, progress, stage);
    }
    case "finishQuest": {
      progress.status = effect.status;
      return append(id, progress, template.outcomes[effect.status]);
    }
    case "journalEntry": {
      return append(id, progress, effect);
    }
  }
}
