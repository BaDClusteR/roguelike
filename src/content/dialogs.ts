import type { DialogChoice, DialogTemplate } from "../sim/dialog/types";
import type { ContentRegistry } from "../sim/templates";

const delivery: DialogChoice = {
  id: "parcel",
  textKey: "dialog.settler.parcel",
  next: "parcel",
  if: {
    type: "all",
    of: [
      { type: "questStatus", quest: "quest.delivery", status: "unstarted" },
      { type: "not", of: { type: "flag", key: "wastes.contactLost", equals: true } },
    ],
  },
  do: [
    { type: "giveItem", item: "item.parcel" },
    { type: "startQuest", quest: "quest.delivery" },
  ],
};

const askSearch: DialogChoice = { id: "search", textKey: "dialog.medic.searchAsk", next: "search" };
const observations: readonly DialogChoice[] = [
  {
    id: "blood",
    textKey: "dialog.medic.bloodAsk",
    next: "blood",
    if: { type: "stat", stat: "intelligence", atLeast: 5 },
  },
  { id: "echo", textKey: "dialog.medic.echoAsk", next: "echo", if: { type: "psi", atLeast: 12 } },
];
const bye: DialogChoice = { id: "bye", textKey: "dialog.bye" };

function shortDialog(lines: readonly string[]): DialogTemplate {
  const entries = lines.map((textKey) => [textKey, { textKey, choices: [bye] }] as const);
  return {
    randomStart: true,
    starts: entries.map(([node]) => ({ node })),
    nodes: Object.fromEntries(entries),
  };
}

function recruit(textKey: string): DialogTemplate {
  return {
    starts: [{ node: "invite" }],
    nodes: {
      invite: {
        textKey,
        choices: [{ id: "join", textKey: "dialog.party.join", do: [{ type: "joinParty" }] }, bye],
      },
    },
  };
}

export const dialogs = {
  "dialog.companionFighter": recruit("dialog.party.fighter"),
  "dialog.companionTechnician": recruit("dialog.party.technician"),
  "dialog.companion": {
    starts: [{ node: "main" }],
    nodes: {
      main: {
        textKey: "dialog.party.ready",
        choices: [
          { id: "transfer", textKey: "dialog.party.transfer", do: [{ type: "openTransfer" }] },
          { id: "aside", textKey: "dialog.party.aside", do: [{ type: "stepAside" }] },
          { id: "leave", textKey: "dialog.party.dismiss", next: "leave" },
          bye,
        ],
      },
      leave: {
        textKey: "dialog.party.confirm",
        choices: [
          { id: "confirm", textKey: "dialog.party.dismissConfirm", do: [{ type: "leaveParty" }] },
          bye,
        ],
      },
    },
  },
  "dialog.tradeGuard": shortDialog([
    "dialog.tradeGuard.business",
    "dialog.tradeGuard.watch",
    "dialog.tradeGuard.prices",
  ]),
  "dialog.surrender": {
    starts: [{ node: "hello" }],
    nodes: {
      hello: {
        textKey: "dialog.surrender.hello",
        choices: [
          {
            id: "pockets",
            textKey: "dialog.surrender.search",
            do: [{ type: "searchSurrendered", found: "handed", empty: "empty" }],
          },
          { id: "spare", textKey: "dialog.surrender.spare" },
        ],
      },
      handed: { textKey: "dialog.surrender.handed", choices: [bye] },
      empty: { textKey: "dialog.surrender.empty", choices: [bye] },
    },
  },
  "dialog.spared": {
    starts: [{ node: "hello" }],
    nodes: { hello: { textKey: "dialog.spared.hello", choices: [bye] } },
  },
  "dialog.settler": {
    starts: [
      { node: "again", if: { type: "flag", key: "settlement.metGuide", equals: true } },
      { node: "hello" },
    ],
    nodes: {
      hello: {
        textKey: "dialog.settler.hello",
        params: { hero: { kind: "hero" } },
        choices: [
          {
            id: "directions",
            textKey: "dialog.settler.ask",
            next: "directions",
            do: [
              { type: "setFlag", key: "settlement.metGuide", value: true },
              { type: "revealSite", site: "site.wastes" },
            ],
          },
          { id: "bye", textKey: "dialog.bye" },
        ],
      },
      again: {
        textKey: "dialog.settler.again",
        choices: [
          {
            id: "directions",
            textKey: "dialog.settler.askAgain",
            next: "directions",
            do: [{ type: "revealSite", site: "site.wastes" }],
          },
          { id: "bye", textKey: "dialog.bye" },
        ],
      },
      directions: {
        textKey: "dialog.settler.directions",
        params: {
          wastes: { kind: "location", id: "location.wastes" },
          lab: { kind: "location", id: "location.lab.basement" },
        },
        choices: [
          {
            id: "help",
            textKey: "dialog.settler.help",
            next: "help",
            do: [
              { type: "setFlag", key: "settlement.sentToMedic", value: true },
              { type: "changeReputation", faction: "faction.settlers", delta: 10 },
            ],
            if: { type: "not", of: { type: "flag", key: "settlement.sentToMedic", equals: true } },
          },
          delivery,
          bye,
        ],
      },
      parcel: {
        textKey: "dialog.settler.parcelReply",
        important: { textKey: "dialog.settler.parcelTaken" },
        choices: [bye],
      },
      help: {
        textKey: "dialog.settler.helpReply",
        choices: [{ id: "bye", textKey: "dialog.bye" }],
      },
    },
  },
  "dialog.merchant": {
    starts: [{ node: "hello", if: { type: "reputation", atLeast: -9 } }, { node: "refuse" }],
    nodes: {
      hello: {
        textKey: "dialog.merchant.hello",
        choices: [
          { id: "goods", textKey: "dialog.merchant.ask", do: [{ type: "openTrade" }] },
          { id: "supplies", textKey: "dialog.merchant.supplies", next: "goods" },
          { id: "bye", textKey: "dialog.bye" },
        ],
      },
      goods: { textKey: "dialog.merchant.goods", choices: [{ id: "bye", textKey: "dialog.bye" }] },
      refuse: {
        textKey: "dialog.merchant.refuse",
        choices: [{ id: "bye", textKey: "dialog.bye" }],
      },
    },
  },
  "dialog.medic": {
    starts: [
      { node: "thanks", if: { type: "flag", key: "settlement.medicGift", equals: true } },
      { node: "hello" },
    ],
    nodes: {
      hello: {
        textKey: "dialog.medic.hello",
        action: { textKey: "dialog.medic.hands" },
        choices: [
          {
            id: "gift",
            textKey: "dialog.medic.ask",
            next: "gift",
            if: {
              type: "all",
              of: [
                { type: "flag", key: "settlement.sentToMedic", equals: true },
                { type: "reputation", faction: "faction.settlers", atLeast: 10 },
              ],
            },
            do: [
              { type: "giveItem", item: "item.medkit" },
              { type: "setFlag", key: "settlement.medicGift", value: true },
            ],
          },
          askSearch,
          ...observations,
          bye,
        ],
      },
      blood: {
        textKey: "dialog.medic.blood",
        action: { textKey: "dialog.medic.cuff" },
        important: { textKey: "dialog.medic.trail" },
        choices: [askSearch, bye],
      },
      echo: {
        textKey: "dialog.medic.echo",
        action: { textKey: "dialog.medic.listen" },
        important: { textKey: "dialog.medic.knock" },
        choices: [askSearch, bye],
      },
      gift: {
        textKey: "dialog.medic.gift",
        important: { textKey: "dialog.medic.medkitTaken" },
        params: { item: { kind: "item", id: "item.medkit" } },
        choices: [{ id: "bye", textKey: "dialog.bye" }],
      },
      thanks: { textKey: "dialog.medic.thanks", choices: [askSearch, ...observations, bye] },
      search: {
        textKey: "dialog.medic.search",
        choices: [
          {
            id: "accept",
            textKey: "dialog.medic.accept",
            if: {
              type: "all",
              of: [
                { type: "questStatus", quest: "quest.technician", status: "unstarted" },
                { type: "not", of: { type: "flag", key: "basement.technicianLost", equals: true } },
              ],
            },
            do: [{ type: "startQuest", quest: "quest.technician" }],
          },
          {
            id: "report",
            textKey: "dialog.medic.report",
            if: {
              type: "any",
              of: [
                { type: "questStage", quest: "quest.technician", stage: "treated" },
                { type: "questStage", quest: "quest.technician", stage: "warned" },
              ],
            },
          },
          bye,
        ],
      },
    },
  },
  "dialog.contact": {
    starts: [{ node: "hello" }],
    nodes: {
      hello: {
        textKey: "dialog.contact.hello",
        choices: [
          {
            id: "deliver",
            textKey: "dialog.contact.deliver",
            next: "received",
            if: {
              type: "all",
              of: [
                { type: "questStage", quest: "quest.delivery", stage: "road" },
                { type: "hasItem", item: "item.parcel" },
              ],
            },
          },
          bye,
        ],
      },
      received: { textKey: "dialog.contact.received", choices: [bye] },
    },
  },
  "dialog.technician": {
    starts: [{ node: "hello" }],
    nodes: {
      hello: {
        textKey: "dialog.technician.hello",
        choices: [
          {
            id: "medicine",
            textKey: "dialog.technician.medicine",
            next: "safe",
            if: {
              type: "all",
              of: [
                {
                  type: "any",
                  of: [
                    { type: "questStage", quest: "quest.technician", stage: "inside" },
                    { type: "questStage", quest: "quest.technician", stage: "clear" },
                  ],
                },
                { type: "hasItem", item: "item.medkit" },
              ],
            },
          },
          {
            id: "clear",
            textKey: "dialog.technician.clear",
            next: "safe",
            if: { type: "questStage", quest: "quest.technician", stage: "clear" },
          },
          bye,
        ],
      },
      safe: { textKey: "dialog.technician.safe", choices: [bye] },
    },
  },
} as const satisfies NonNullable<ContentRegistry["dialogs"]>;
