import type { QuestTemplate } from "../../sim/quests/types";

/** The tag of the one this quest is about; see world.ts. */
export const target = "wastes.contact";

export const delivery = {
  nameKey: "quest.delivery.name",
  source: { giver: "quest.delivery.giver", place: "location.settlement.short" },
  start: "parcel",
  stages: {
    parcel: { textKey: "quest.delivery.parcel" },
    road: { textKey: "quest.delivery.road", xp: 8 },
  },
  outcomes: {
    done: { textKey: "quest.delivery.done", xp: 32 },
    failed: { textKey: "quest.delivery.failed" },
  },
  triggers: [
    {
      from: ["parcel"],
      on: { type: "locationEntered", location: "location.wastes" },
      do: [{ type: "setQuestStage", quest: "quest.delivery", stage: "road" }],
    },
    {
      on: { type: "actorDied", tag: target },
      do: [{ type: "finishQuest", quest: "quest.delivery", status: "failed" }],
    },
  ],
} as const satisfies QuestTemplate;

export const texts = {
  "quest.delivery.name": "Посылка на пустошь",
  "quest.delivery.giver": "Проводник",
  "quest.delivery.parcel":
    "Я взял у проводника свёрток. Его ждёт связной у западного входа на пустошь, немного южнее тропы.",
  "quest.delivery.road": "Я вышел на пустошь. Надо найти связного и передать свёрток.",
  "quest.delivery.done": "Я передал свёрток связному и получил восемнадцать жетонов.",
  "quest.delivery.failed": "Связной погиб. Теперь посылку некому передать.",
} as const;
