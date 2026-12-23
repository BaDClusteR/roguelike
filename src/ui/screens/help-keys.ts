import type { Translator } from "../../i18n";
import { keysFor } from "../key-names";
import { bindings } from "../input/bindings";
import type { CellPosition, Terminal } from "../terminal";
import { print } from "../widgets/text";

interface KeyGroup {
  readonly title: string;
  readonly labels: readonly string[];
  // The block of direction keys above the list.
  readonly pad?: true;
}

interface KeyColumn {
  readonly x: number;
  readonly groups: readonly KeyGroup[];
}

const KEY_WIDTH = 10;

/** Rows that stand for two actions at once, to fit the smallest sheet. */
const SHARED: Readonly<Record<string, readonly [string, string]>> = {
  devices: ["radio", "walkie"],
};

/** Every action the sheet tells about, the shared rows opened up. */
export function sheetLabels(): string[] {
  return keySheet.flatMap(({ groups }) =>
    groups.flatMap(({ labels }) => labels.flatMap((label) => SHARED[label] ?? [label])),
  );
}

/** "Shift+H" and "Shift+W" become "Shift+H/W". */
function sharedKeys(text: Translator, pair: readonly [string, string], source: typeof bindings) {
  const [first, second] = pair.map((label) => keysFor(text, label, source));
  const prefix = first!.slice(0, first!.lastIndexOf("+") + 1);
  return prefix && second!.startsWith(prefix)
    ? `${first}/${second!.slice(prefix.length)}`
    : `${first} ${second}`;
}

/** Where every action of the binding table stands on the sheet. */
export const keySheet: readonly KeyColumn[] = [
  {
    x: 3,
    groups: [
      { title: "move", pad: true, labels: ["wait", "panCamera"] },
      {
        title: "inventory",
        labels: ["pickUp", "drop", "split", "heal", "eat", "belt", "beltAlt", "devices"],
      },
    ],
  },
  {
    x: 28,
    groups: [
      {
        title: "world",
        labels: [
          "interact",
          "inspect",
          "talkOrTarget",
          "door",
          "attack",
          "psi",
          "rest",
          "restMenu",
          "toggleLight",
        ],
      },
      {
        title: "everywhere",
        labels: [
          "confirm",
          "cancel",
          "terminalPanel",
          "panelBack",
          "font",
          "quickSave",
          "quickLoad",
        ],
      },
    ],
  },
  {
    x: 53,
    groups: [
      {
        title: "screens",
        labels: [
          "character",
          "showPerks",
          "showStatistics",
          "showWounds",
          "inventory",
          "journal",
          "log",
          "minimap",
          "sites",
          "characterScroll",
        ],
      },
      {
        title: "ranged",
        labels: ["aim", "cycleTarget", "aimZone", "focusAttack", "reload", "unload"],
      },
    ],
  },
];

// The letters around the hero are typed by the left hand; the rest is on the arrows and the numpad.
const PAD = [
  ["Q", "↑", "9"],
  ["←", "@", "→"],
  ["Z", "↓", "C"],
] as const;
const PAD_ROWS = 6;

function drawPad(term: Terminal, x: number, y: number): void {
  PAD.forEach((line, row) =>
    line.forEach((key, column) => {
      const left = x + 1 + column * 5;
      if (key === "@") {
        term.put(left + 1, y + row * 2, "@", "hero");
      } else {
        print(term, left, y + row * 2, ` ${key} `, "item", "selection");
      }
    }),
  );
}

export function drawKeySheet(
  term: Terminal,
  { x, y }: CellPosition,
  text: Translator,
  source = bindings,
  spread = 0,
): void {
  for (const [index, column] of keySheet.entries()) {
    const left = x + column.x + index * spread;
    let row = y;
    for (const { title, labels, pad } of column.groups) {
      print(term, left, row, text.t(`ui.help.section.${title}`), "dim");
      row += 1;
      if (pad) {
        drawPad(term, left, row);
        row += PAD_ROWS;
        print(term, left, row - 1, text.t("ui.help.numpad"), "faint");
      }
      for (const label of labels) {
        const pair = SHARED[label];
        const keys =
          label === "panCamera"
            ? text.t("ui.help.arrows")
            : pair
              ? sharedKeys(text, pair, source)
              : keysFor(text, label, source);
        print(term, left, row, keys, "item");
        print(term, left + KEY_WIDTH, row, text.t(`ui.help.${label}`), "text");
        row += 1;
      }
      row += 1;
    }
  }
}
