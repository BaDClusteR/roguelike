import { parseDialog } from "../../sim/dialog/parse";
import type { ChatTemplate } from "../../sim/dialog/chatter";
import type { DialogId } from "../../sim/dialog/types";
import fireCourier from "./fire-courier.dlg?raw";
import fireWinter from "./fire-winter.dlg?raw";
import fireWood from "./fire-wood.dlg?raw";
import lampCount from "./lamp-count.dlg?raw";
import lampLaundry from "./lamp-laundry.dlg?raw";
import villagers from "./villagers.dlg?raw";

/** Who takes part: the name in the text and the tag of the person on the map. */
export const chatTags = {
  oldMan: "settlement.oldMan",
  stoveKeeper: "settlement.stoveKeeper",
  lamplighter: "settlement.lamplighter",
  laundress: "settlement.laundress",
} as const;
const fireside = { Старик: chatTags.oldMan, Печница: chatTags.stoveKeeper };
const lamp = { Ламповщик: chatTags.lamplighter, Прачка: chatTags.laundress };

type Rules = Pick<ChatTemplate, "cast" | "chance" | "once" | "seated" | "if">;

const chatSources: Readonly<Record<string, readonly [string, string, Rules]>> = {
  "fire.courier": [
    "fire-courier",
    fireCourier,
    { cast: fireside, chance: 12, once: true, seated: true },
  ],
  "fire.winter": [
    "fire-winter",
    fireWinter,
    { cast: fireside, chance: 10, once: true, seated: true },
  ],
  "fire.wood": ["fire-wood", fireWood, { cast: fireside, chance: 5, seated: true }],
  "lamp.laundry": ["lamp-laundry", lampLaundry, { cast: lamp, chance: 25, once: true }],
  "lamp.count": ["lamp-count", lampCount, { cast: lamp, chance: 8 }],
};

const groups = {
  "dialog.chatter.villagers": parseDialog(
    "dialog.chatter.villagers",
    villagers,
    "chatter/villagers.dlg",
  ),
};

const SPEAKER = /^(\p{Lu}[\p{L} -]*): (.+)$/su;

const parsed = Object.entries(chatSources).map(([id, [name, source, rules]]) => {
  const file = `chatter/${name}.dlg`;
  const dialogId: DialogId = `dialog.chatter.${id}`;
  const { dialog, texts, sources } = parseDialog(dialogId, source, file);
  const speakers: Record<string, string> = {};
  const words = Object.fromEntries(
    Object.entries(texts).map(([key, line]) => {
      const [, who = "", said = ""] = SPEAKER.exec(line) ?? [];
      const tag = (rules.cast as Readonly<Record<string, string>>)[who];
      if (!tag) {
        throw new Error(`${file}: start the line with one of the speakers: "${line}"`);
      }
      speakers[key] = tag;
      return [key, said];
    }),
  );
  return {
    id,
    dialogId,
    dialog,
    sources,
    texts: words,
    chat: { ...rules, dialog: dialogId, speakers },
  };
});

export const chats: Readonly<Record<string, ChatTemplate>> = Object.fromEntries(
  parsed.map(({ id, chat }) => [id, chat]),
);

export const chatterDialogs = {
  ...Object.fromEntries(Object.entries(groups).map(([id, { dialog }]) => [id, dialog])),
  ...Object.fromEntries(parsed.map(({ dialogId, dialog }) => [dialogId, dialog])),
};

export const chatterTexts: Readonly<Record<string, string>> = Object.assign(
  {},
  ...Object.values(groups).map(({ texts }) => texts),
  ...parsed.map(({ texts }) => texts),
);

export const chatterSources = [...Object.values(groups), ...parsed].flatMap(
  ({ sources }) => sources,
);
