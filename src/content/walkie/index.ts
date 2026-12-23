import { parseDialog } from "../../sim/dialog/parse";
import type { WalkieRules } from "../../sim/rules/walkie";
import depotFloor from "./depot-floor.dlg?raw";
import depot from "./depot.dlg?raw";
import guideFloor from "./guide-floor.dlg?raw";
import guide from "./guide.dlg?raw";
import pass from "./pass.dlg?raw";

/*
 * Who can be reached by a walkie-talkie. Every walkie is set to one frequency at the factory;
 * who answers depends on the place and sometimes the hour.
 */
export const walkieFrequency = 433_075;

const scripts = {
  "dialog.walkie.depot": parseDialog("dialog.walkie.depot", depot, "walkie/depot.dlg"),
  "dialog.walkie.depotFloor": parseDialog(
    "dialog.walkie.depotFloor",
    depotFloor,
    "walkie/depot-floor.dlg",
  ),
  "dialog.walkie.pass": parseDialog("dialog.walkie.pass", pass, "walkie/pass.dlg"),
  "dialog.walkie.guide": parseDialog("dialog.walkie.guide", guide, "walkie/guide.dlg"),
  "dialog.walkie.guideFloor": parseDialog(
    "dialog.walkie.guideFloor",
    guideFloor,
    "walkie/guide-floor.dlg",
  ),
};

export const walkie = {
  calls: [
    {
      frequency: walkieFrequency,
      location: "location.depot",
      dialog: "dialog.walkie.depot",
      barks: "dialog.walkie.depotFloor",
    },
    {
      frequency: walkieFrequency,
      location: "location.settlement",
      // From eight in the evening till six in the morning.
      hours: { from: 20 * 60, to: 6 * 60 },
      dialog: "dialog.walkie.pass",
    },
    {
      frequency: walkieFrequency,
      location: "location.securityWing",
      dialog: "dialog.walkie.guide",
      unless: "guide.seen",
      barks: "dialog.walkie.guideFloor",
    },
  ],
} as const satisfies WalkieRules;

export const walkieDialogs = Object.fromEntries(
  Object.entries(scripts).map(([id, { dialog }]) => [id, dialog]),
);
export const walkieTexts: Readonly<Record<string, string>> = Object.assign(
  {},
  ...Object.values(scripts).map(({ texts }) => texts),
);
export const walkieSources = Object.values(scripts).flatMap(({ sources }) => sources);
