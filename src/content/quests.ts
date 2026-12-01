import type { ContentRegistry } from "../sim/templates";
import { basementTags } from "./objects";

export const questTags = { technician: "lab.technician", contact: "wastes.contact" } as const;

export const quests = {
  "quest.delivery": {
    nameKey: "quest.delivery.name",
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
        from: ["road"],
        on: { type: "dialogChosen", dialog: "dialog.contact", node: "hello", choice: "deliver" },
        do: [
          { type: "takeItem", item: "item.parcel" },
          { type: "giveItem", item: "item.token", count: 18 },
          { type: "finishQuest", quest: "quest.delivery", status: "done" },
        ],
      },
      {
        on: { type: "actorDied", tag: questTags.contact },
        do: [{ type: "finishQuest", quest: "quest.delivery", status: "failed" }],
      },
    ],
  },
  "quest.technician": {
    nameKey: "quest.technician.name",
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
        from: ["inside", "clear"],
        on: {
          type: "dialogChosen",
          dialog: "dialog.technician",
          node: "hello",
          choice: "medicine",
        },
        do: [
          { type: "takeItem", item: "item.medkit" },
          { type: "setQuestStage", quest: "quest.technician", stage: "treated" },
        ],
      },
      {
        from: ["clear"],
        on: { type: "dialogChosen", dialog: "dialog.technician", node: "hello", choice: "clear" },
        do: [{ type: "setQuestStage", quest: "quest.technician", stage: "warned" }],
      },
      {
        from: ["treated", "warned"],
        on: { type: "dialogChosen", dialog: "dialog.medic", node: "search", choice: "report" },
        do: [{ type: "finishQuest", quest: "quest.technician", status: "done" }],
      },
      {
        on: { type: "actorDied", tag: questTags.technician },
        do: [{ type: "finishQuest", quest: "quest.technician", status: "failed" }],
      },
    ],
  },
} as const satisfies NonNullable<ContentRegistry["quests"]>;
