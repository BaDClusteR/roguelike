import type { QuestTemplate } from "../../sim/quests/types";
import { basementTags } from "../objects";

/** The tag of the one this quest is about; see world.ts. */
export const target = "lab.technician";

export const technician = {
  nameKey: "quest.technician.name",
  source: { giver: "creature.medic.name", place: "location.settlement.short" },
  start: "search",
  stages: {
    search: { textKey: "quest.technician.search" },
    inside: { textKey: "quest.technician.inside", xp: 8 },
    clear: { textKey: "quest.technician.clear", xp: 14 },
    treated: { textKey: "quest.technician.treated" },
    warned: { textKey: "quest.technician.warned" },
  },
  outcomes: {
    done: { textKey: "quest.technician.done", xp: 40 },
    failed: { textKey: "quest.technician.failed" },
  },
  triggers: [
    {
      from: ["search"],
      on: { type: "locationEntered", location: "location.lab.basement" },
      do: [{ type: "setQuestStage", quest: "quest.technician", stage: "inside" }],
    },
    {
      from: ["search", "inside"],
      on: { type: "actorDied", tag: basementTags.guard },
      do: [{ type: "setQuestStage", quest: "quest.technician", stage: "clear" }],
    },
    {
      on: { type: "itemPickedUp", item: "item.labKey" },
      do: [{ type: "journalEntry", quest: "quest.technician", textKey: "quest.technician.key" }],
    },
    {
      on: { type: "actorDied", tag: target },
      do: [{ type: "finishQuest", quest: "quest.technician", status: "failed" }],
    },
  ],
} as const satisfies QuestTemplate;

export const texts = {
  "quest.technician.audit":
    "Чтец журнала показал проход техника к внутреннему посту в 03:05. Отметки о выходе нет. В подсобке должна быть аптечка.",
  "quest.technician.name": "Пропавший техник",
  "quest.technician.search":
    "Фельдшер попросил найти техника. Последний раз его видели у подвала лаборатории.",
  "quest.technician.inside":
    "Я спустился в подвал. Нужно осмотреть комнаты за первой дверью. Если найду техника, может пригодиться аптечка.",
  "quest.technician.clear":
    "Охранник у входа мёртв. Если техник жив, я могу сказать ему, что дорога наверх свободна.",
  "quest.technician.key": "Я подобрал ключ от подвала. Он должен подойти к запертой двери.",
  "quest.technician.treated":
    "Я отдал технику аптечку. Он придёт в себя и доберётся до выхода. Надо рассказать фельдшеру.",
  "quest.technician.warned":
    "Я показал технику дорогу мимо поста охраны. Он обещал выйти сам. Надо рассказать фельдшеру.",
  "quest.technician.done": "Я рассказал фельдшеру, где нашёл техника и как ему помог.",
  "quest.technician.failed": "Техник погиб в подвале. Просьбу фельдшера уже не выполнить.",
} as const;
