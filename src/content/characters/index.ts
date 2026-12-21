import { parseDialog, type ParsedDialog } from "../../sim/dialog/parse";
import type { DialogId, DialogTemplate } from "../../sim/dialog/types";
import companionTalk from "./companion/dialog.dlg?raw";
import * as contact from "./contact/character";
import contactTalk from "./contact/dialog.dlg?raw";
import * as guard from "./guard/character";
import guardTalk from "./guard/barks.dlg?raw";
import * as ilya from "./ilya/character";
import ilyaTalk from "./ilya/dialog.dlg?raw";
import * as gleb from "./gleb/character";
import glebTalk from "./gleb/dialog.dlg?raw";
import * as keeper from "./keeper/character";
import keeperTalk from "./keeper/dialog.dlg?raw";
import * as korneev from "./korneev/character";
import * as medic from "./medic/character";
import medicTalk from "./medic/dialog.dlg?raw";
import * as merchant from "./merchant/character";
import merchantTalk from "./merchant/dialog.dlg?raw";
import * as savelyev from "./savelyev/character";
import * as settler from "./settler/character";
import settlerTalk from "./settler/dialog.dlg?raw";
import sparedTalk from "./surrendered/spared.dlg?raw";
import surrenderTalk from "./surrendered/surrender.dlg?raw";
import * as technician from "./technician/character";
import technicianTalk from "./technician/dialog.dlg?raw";
import * as traveler from "./traveler/character";
import travelerTalk from "./traveler/dialog.dlg?raw";
import * as villagers from "./villagers/character";
import * as vera from "./vera/character";
import veraTalk from "./vera/dialog.dlg?raw";

export const people = {
  ...settler.creatures,
  ...medic.creatures,
  ...contact.creatures,
  ...technician.creatures,
  ...merchant.creatures,
  ...guard.creatures,
  ...vera.creatures,
  ...ilya.creatures,
  ...korneev.creatures,
  ...savelyev.creatures,
  ...traveler.creatures,
  ...villagers.creatures,
  ...keeper.creatures,
  ...gleb.creatures,
} as const;

export const characterNames = {
  ...settler.names,
  ...medic.names,
  ...contact.names,
  ...technician.names,
  ...merchant.names,
  ...guard.names,
  ...vera.names,
  ...ilya.names,
  ...korneev.names,
  ...savelyev.names,
  ...traveler.names,
  ...villagers.names,
  ...keeper.names,
  ...gleb.names,
} as const;

/** People the Courier can get to know, with what can be learned of them. */
export const acquaintances = {
  [keeper.acquaintance.id]: keeper.acquaintance,
} as const;

export const acquaintanceTexts = { ...keeper.texts } as const;

export const schedules = {
  ...merchant.schedules,
  ...guard.schedules,
  ...settler.schedules,
  ...savelyev.schedules,
} as const;

const talks = {
  "dialog.settler": ["settler/dialog.dlg", settlerTalk],
  "dialog.medic": ["medic/dialog.dlg", medicTalk],
  "dialog.contact": ["contact/dialog.dlg", contactTalk],
  "dialog.technician": ["technician/dialog.dlg", technicianTalk],
  "dialog.merchant": ["merchant/dialog.dlg", merchantTalk],
  "dialog.tradeGuard": ["guard/barks.dlg", guardTalk],
  "dialog.companionFighter": ["vera/dialog.dlg", veraTalk],
  "dialog.companionTechnician": ["ilya/dialog.dlg", ilyaTalk],
  "dialog.companion": ["companion/dialog.dlg", companionTalk],
  "dialog.surrender": ["surrendered/surrender.dlg", surrenderTalk],
  "dialog.spared": ["surrendered/spared.dlg", sparedTalk],
  "dialog.traveler": ["traveler/dialog.dlg", travelerTalk],
  "dialog.depotKeeper": ["keeper/dialog.dlg", keeperTalk],
  "dialog.guardGleb": ["gleb/dialog.dlg", glebTalk],
} as const satisfies Record<DialogId, readonly [string, string]>;

const parsed = Object.entries(talks).map(([id, [file, source]]): [string, ParsedDialog] => [
  id,
  parseDialog(id as DialogId, source, `characters/${file}`),
]);

export const dialogs = Object.fromEntries(parsed.map(([id, { dialog }]) => [id, dialog])) as Record<
  keyof typeof talks,
  DialogTemplate
>;

export const dialogTexts: Readonly<Record<string, string>> = Object.assign(
  {},
  ...parsed.map(([, { texts }]) => texts),
);

/** Every step of every conversation with its file and line; checked while the game is developed. */
export const dialogSources = parsed.flatMap(([, { sources }]) => sources);
