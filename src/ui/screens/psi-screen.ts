import type { Translator } from "../../i18n";
import type { PsiAbilityId } from "../../sim/state/effects";
import type { PsiAbility } from "../../sim/templates";
import type { RunClock } from "../clock";
import type { CellPosition, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { print, printRight, shortcut, wrapText } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

export interface PsiChoice {
  readonly id: PsiAbilityId;
  readonly ability: PsiAbility;
}

export interface PsiScreenOptions {
  readonly stack: ScreenStack;
  readonly text: Translator;
  readonly choices: readonly PsiChoice[];
  readonly psi: () => { readonly points: number; readonly maximum: number };
  /** The map and the Courier on it: the list keeps to the freer side. */
  readonly view: () => { readonly area: Rect; readonly hero: CellPosition } | undefined;
  /** The world shows what the ability reaches; without one it is lit again. */
  readonly look: (choice: PsiChoice | undefined, now: number) => void;
  readonly select: (choice: PsiChoice) => string | undefined;
  readonly run?: RunClock;
}

const WIDTH = 34;
/** Free columns between the longest reach and the words. */
const GAP = 3;
const FRAME_MS = 90;

/** The abilities are picked right in the world: no window, only words beside the Courier. */
export function createPsiScreen({
  stack,
  text,
  choices,
  psi,
  view,
  look,
  select,
  run,
}: PsiScreenOptions): Screen {
  let at = 0;
  let now = 0;
  let covered = false;
  let message: string | undefined;
  let rows: Rect | undefined;
  let stop: (() => void) | undefined;

  function choose(index: number): void {
    at = (index + choices.length) % choices.length;
    message = undefined;
    look(choices[at], now);
  }

  function confirm(): void {
    const choice = choices[at];
    if (choice) {
      message = select(choice);
    }
  }

  function draw(term: Terminal, area: Rect, hero: CellPosition): void {
    const choice = choices[at];
    if (!choice) {
      return;
    }
    const { ability } = choice;
    const width = Math.min(WIDTH, area.width);
    const reach = Math.max(
      ...choices.map(({ ability: { aim } }) => (aim.kind === "self" ? 0 : aim.range)),
    );
    const end = area.x + area.width;
    // Beside the reach if there is room for it, at the edge of the map otherwise.
    const left =
      end - hero.x > hero.x - area.x
        ? Math.min(hero.x + reach + GAP, end - width)
        : Math.max(hero.x - reach - GAP - width + 1, area.x);
    const x = left + 2;
    const right = left + width - 2;
    const { points, maximum } = psi();
    const lines = [
      ...wrapText(
        text.has(`${choice.id}.about`) ? text.t(`${choice.id}.about`) : "",
        right - x + 1,
      ).map((line) => ({ line, tone: "text" as const })),
      {
        line:
          ability.aim.kind === "self"
            ? text.t("ui.psi.self")
            : text.t("ui.psi.reach", { range: ability.aim.range }),
        tone: "dim" as const,
      },
      ...wrapText(message ? text.t(message) : "", right - x + 1).map((line) => ({
        line,
        tone: "warn" as const,
      })),
    ];
    const height = Math.min(area.height, choices.length + lines.length + 7);
    const top = Math.max(
      area.y,
      Math.min(hero.y - Math.floor(height / 2), area.y + area.height - height),
    );
    fill(term, { x: left, y: top, width, height }, "background");
    print(term, x, top, text.t("ui.psi.title").toUpperCase(), "psi", "background");
    const affordable = points >= ability.cost;
    printRight(
      term,
      right,
      top,
      affordable ? text.t("ui.psi.spend", { points, rest: points - ability.cost }) : String(points),
      affordable ? "text" : "warn",
      "background",
    );
    // The stock as a row of dots; what the chosen ability takes is pale.
    const dots = Math.min(maximum, right - x + 1);
    const share = maximum / Math.max(1, dots);
    for (let dot = 0; dot < dots; dot += 1) {
      const full = dot * share < points;
      const spent = full && affordable && dot * share >= points - ability.cost;
      const tone = spent ? "psiDim" : full ? "psi" : "faint";
      term.put(x + dot, top + 1, full ? "●" : "·", tone, "background");
    }
    rows = { x: left, y: top + 3, width, height: choices.length };
    for (const [row, { ability: one }] of choices.entries()) {
      const y = rows.y + row;
      const here = row === at;
      const ground = here ? "psiGlow" : "background";
      fill(term, { x: left, y, width, height: 1 }, ground);
      if (here) {
        print(term, left, y, "›", "hero", ground);
      }
      print(term, x, y, text.t(one.nameKey), here ? "hero" : "dim", ground);
      printRight(term, right, y, String(one.cost), here ? "psi" : "dim", ground);
    }
    const words = rows.y + choices.length + 1;
    const keys = top + height - 1;
    lines.slice(0, Math.max(0, keys - words)).forEach(({ line, tone }, row) => {
      print(term, x, words + row, line, tone, "background");
    });
    const next = shortcut(term, x, keys, "Enter", text.t("ui.psi.choose"), "background");
    shortcut(term, next + 2, keys, "Esc", text.t("ui.close"), "background");
  }

  return {
    transparent: true,
    onEnter() {
      look(choices[at], now);
      stop = run?.((ms) => {
        if (ms !== undefined) {
          now = ms;
          look(choices[at], now);
        }
      }, FRAME_MS);
    },
    onExit() {
      stop?.();
      stop = undefined;
      look(undefined, now);
    },
    onCover() {
      covered = true;
    },
    onReveal() {
      covered = false;
    },
    onAction(action) {
      if (action.type === "cancel" || action.type === "openPsi") {
        stack.pop();
      } else if (action.type === "confirm") {
        confirm();
      } else if (action.type === "move") {
        if (action.direction === "north" || action.direction === "south") {
          choose(at + (action.direction === "north" ? -1 : 1));
        }
      } else if (action.type === "pointer" && action.kind !== "leave" && action.kind !== "wheel") {
        if (!rows || !contains(rows, action.cell)) {
          return;
        }
        const row = action.cell.y - rows.y;
        if (row !== at) {
          choose(row);
        }
        if (action.kind === "click") {
          confirm();
        }
      }
    },
    render(term) {
      const seen = view();
      rows = undefined;
      // While the target is being picked, only the reach stays on the floor.
      if (seen && !covered) {
        draw(term, seen.area, seen.hero);
      }
    },
  };
}
