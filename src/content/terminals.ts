import type { ContentRegistry } from "../sim/templates";
import { habitFlag } from "../sim/rules/habits";
import { basementTags } from "./objects";
import { labCodeKey, readerProgram, warehouseGateTag } from "./security";

export const terminalFlags = {
  program: readerProgram,
  securityOffline: "basement.securityOffline",
} as const;

export const terminals = {
  "terminal.lab": {
    durability: 10,
    nameKey: "terminal.lab.name",
    access: {
      type: "any",
      of: [
        { type: "stat", stat: "intelligence", atLeast: 5 },
        { type: "hasItem", item: "item.labKey" },
      ],
    },
    deniedKey: "terminal.lab.denied",
    mail: [
      {
        id: "shift",
        senderKey: "terminal.lab.shift.sender",
        subjectKey: "terminal.lab.shift.subject",
        textKey: "terminal.lab.shift.body",
        date: { year: 2148, month: 7, day: 19, hour: 23, minute: 48 },
        params: {
          settlement: { kind: "location", id: "location.settlement" },
          code: { kind: "code", key: labCodeKey, place: "door.labService.name" },
        },
      },
      {
        id: "echo",
        senderKey: "terminal.lab.echo.sender",
        subjectKey: "terminal.lab.echo.subject",
        textKey: "terminal.lab.echo.body",
        date: { year: 2148, month: 7, day: 19, hour: 22, minute: 11 },
        tone: "psi",
        onRead: {
          do: [
            { type: "setFlag", key: habitFlag("creature.cyborg", "investigateNoise"), value: true },
          ],
        },
      },
      {
        id: "audit",
        senderKey: "terminal.lab.audit.sender",
        subjectKey: "terminal.lab.audit.subject",
        textKey: "terminal.lab.audit.body",
        date: { year: 2148, month: 7, day: 20, hour: 3, minute: 5 },
        if: { type: "flag", key: terminalFlags.program, equals: true },
        onRead: {
          if: { type: "questStatus", quest: "quest.technician", status: "active" },
          do: [
            { type: "journalEntry", quest: "quest.technician", textKey: "quest.technician.audit" },
          ],
        },
      },
    ],
    actions: [
      {
        id: "gate",
        nameKey: "terminal.lab.gate.name",
        resultKey: "terminal.lab.gate.result",
        once: true,
        confirm: true,
        do: [{ type: "setDoor", tag: basementTags.gates, open: true }],
      },
      {
        id: "security",
        nameKey: "terminal.lab.security.name",
        resultKey: "terminal.lab.security.result",
        if: { type: "flag", key: terminalFlags.program, equals: true },
        deniedKey: "terminal.programRequired",
        once: true,
        confirm: true,
        do: [{ type: "setFlag", key: terminalFlags.securityOffline, value: true }],
      },
      {
        id: "lights",
        nameKey: "terminal.lab.lights.name",
        resultKey: "terminal.lab.lights.result",
        do: [{ type: "toggleLighting" }],
      },
    ],
  },
  "terminal.settlement": {
    durability: 10,
    nameKey: "terminal.settlement.name",
    mail: [
      {
        id: "relay",
        senderKey: "terminal.settlement.mail.sender",
        subjectKey: "terminal.settlement.mail.subject",
        textKey: "terminal.settlement.mail.body",
        date: { year: 2148, month: 7, day: 19, hour: 20, minute: 16 },
      },
    ],
    actions: [
      {
        id: "download",
        nameKey: "terminal.settlement.download.name",
        resultKey: "terminal.settlement.download.result",
        once: true,
        do: [{ type: "setFlag", key: terminalFlags.program, value: true }],
      },
    ],
  },
  "terminal.storekeeper": {
    durability: 10,
    nameKey: "terminal.storekeeper.name",
    owner: {
      surnameKey: "terminal.storekeeper.surname",
      nameKey: "terminal.storekeeper.person",
      jobKey: "terminal.storekeeper.job",
      face: { head: "long", hair: "grey", skin: "pale", clothing: "slate" },
    },
    protection: { level: 1, entrance: true, password: true },
    mail: [
      {
        id: "count",
        senderKey: "terminal.storekeeper.count.sender",
        subjectKey: "terminal.storekeeper.count.subject",
        textKey: "terminal.storekeeper.count.body",
        date: { year: 2148, month: 7, day: 18, hour: 21, minute: 40 },
      },
      {
        id: "son",
        senderKey: "terminal.storekeeper.son.sender",
        subjectKey: "terminal.storekeeper.son.subject",
        textKey: "terminal.storekeeper.son.body",
        date: { year: 2148, month: 7, day: 12, hour: 8, minute: 5 },
      },
    ],
    actions: [],
  },
  "terminal.warehouse": {
    durability: 10,
    nameKey: "terminal.warehouse.name",
    deniedKey: "terminal.warehouse.denied",
    protection: {
      level: 1,
      entrance: true,
      password: true,
      onFailure: [{ type: "message", textKey: "terminal.warehouse.alarm" }],
    },
    mail: [],
    actions: [
      {
        id: "open",
        nameKey: "terminal.warehouse.open.name",
        resultKey: "terminal.warehouse.open.result",
        doorSwitch: {
          tag: warehouseGateTag,
          openedKey: "terminal.warehouse.open.result",
          closedKey: "terminal.warehouse.closed.result",
        },
        do: [],
      },
    ],
  },
} as const satisfies NonNullable<ContentRegistry["terminals"]>;
