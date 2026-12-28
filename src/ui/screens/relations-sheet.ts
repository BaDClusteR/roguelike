import type { Translator } from "../../i18n";
import type { FactionId } from "../../sim/core/ids";
import type { Game } from "../../sim/game";
import { attitude } from "../../sim/rules/relations";
import { FRIENDLY_REPUTATION, isMet, reputation } from "../../sim/rules/reputation";
import type { DealingReason } from "../../sim/rules/reputation";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { formatGameDate } from "../game-time";
import type { InputAction } from "../input/input";
import type { ColorId, Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { print, printRight, wrapText } from "../widgets/text";

/** From here on, for good or for bad, people know the Courier; shops ask the same of them. */
const NOTICED = 10;
const ROW = 3;
const MUTED = 0.77;

type Status = "friend" | "known" | "stranger" | "unwelcome" | "enemy";
const tones: Readonly<Record<Status, ColorId>> = {
  friend: "ok",
  known: "ok",
  stranger: "text",
  unwelcome: "warn",
  enemy: "hostile",
};

/** Who knows the Courier, how they look at them and what for. */
export function createRelationsSheet(game: Game, content: ContentRegistry, text: Translator) {
  let selected = 0;
  let rows: { area: Rect; index: number }[] = [];

  function groups() {
    const { core, location } = game.state;
    const hero = location.entities[core.playerId];
    return (Object.entries(content.factionNames ?? {}) as [FactionId, string][]).flatMap(
      ([faction, nameKey]) => {
        if (!hero || !isMet(core, faction)) {
          return [];
        }
        const standing = reputation(core, faction);
        const status: Status =
          attitude(content, { id: 0, faction }, hero, core) === "hostile"
            ? "enemy"
            : standing >= FRIENDLY_REPUTATION
              ? "friend"
              : standing >= NOTICED
                ? "known"
                : standing <= -NOTICED
                  ? "unwelcome"
                  : "stranger";
        return [{ faction, nameKey, status, dealings: core.dealings?.[faction] ?? [] }];
      },
    );
  }

  function reasonWords(reason: DealingReason): string {
    if (reason.type === "words") {
      return text.t(reason.textKey);
    }
    return text.t(`ui.relations.${reason.type}`, {
      who: creatureTemplate(content, reason.who)?.nameKey ?? "creature.unknown.name",
    });
  }

  const fitOf = (area: Rect) => Math.max(1, Math.floor((area.height - 1) / ROW));
  let fit = 1;

  return {
    pages(area: Rect): number {
      fit = fitOf(area);
      return Math.max(1, Math.ceil(groups().length / fit));
    },
    /** The sheet with the chosen group. */
    page: (): number => Math.floor(selected / fit),
    /** The first group of a sheet that has been turned to. */
    open(page: number): void {
      if (Math.floor(selected / fit) !== page) {
        selected = page * fit;
      }
    },
    onAction(action: InputAction): void {
      const count = groups().length;
      if (action.type === "move" && count) {
        const step = action.direction === "north" ? -1 : action.direction === "south" ? 1 : 0;
        selected = (selected + step + count) % count;
      } else if (action.type === "pointer" && action.kind === "click") {
        selected = rows.find(({ area }) => contains(area, action.cell))?.index ?? selected;
      }
    },
    /** Whether there is somebody to choose from. */
    render(term: Terminal, area: Rect, page: number): boolean {
      const { x, y, height } = area;
      const known = groups();
      rows = [];
      print(term, x, y, text.t("ui.relations.title"), "dim");
      const width = area.width >= 90 ? 37 : 27;
      const seam = x + width + 1;
      const left = seam + 3;
      const wide = x + area.width - left;
      fit = fitOf(area);
      selected = Math.min(selected, Math.max(0, known.length - 1));
      const top = page * fit;
      const chosen = Math.floor(selected / fit) === page ? selected : top;
      const group = known[chosen];
      if (!group) {
        wrapText(text.t("ui.relations.nobody"), area.width).forEach((line, row) => {
          print(term, x, y + 2 + row, line, "text");
        });
        return false;
      }
      known.slice(top, top + fit).forEach(({ faction, nameKey, status }, row) => {
        const at = y + 2 + row * ROW;
        const here = top + row === chosen;
        const bg: ColorId | undefined = here ? "selection" : undefined;
        const rect = { x: x - 1, y: at, width: width + 1, height: 2 };
        rows.push({ area: rect, index: top + row });
        if (here) {
          fill(term, rect, "selection");
          term.put(x - 1, at, "›", "hero", bg);
        }
        const mark = text.t(`ui.relations.status.${status}`);
        const room = width - 3 - [...mark].length;
        print(term, x + 1, at, text.t(nameKey), here ? "hero" : "text", bg, room);
        printRight(term, x + width - 2, at, mark, tones[status], bg);
        print(term, x + 1, at + 1, text.t(`${faction}.kind`), "dim", bg, width - 2);
      });
      for (let row = 0; row < height; row += 1) {
        term.put(seam, y + row, "│", "faint");
      }

      const { faction, nameKey, status, dealings } = group;
      const name = text.t(nameKey).toUpperCase();
      print(term, left, y, name, "hero");
      print(term, left + [...name].length, y, " · ", "dim");
      print(
        term,
        left + [...name].length + 3,
        y,
        text.t(`ui.relations.status.${status}`),
        tones[status],
      );
      print(term, left, y + 1, text.t(`${faction}.kind`), "dim");
      let row = y + 3;
      const end = y + height;
      const say = (words: string, indent = 0) => {
        for (const line of wrapText(words, wide - indent)) {
          if (row < end) {
            print(term, left + indent, row, line, "text");
          }
          row += 1;
        }
      };
      say(text.t(`${faction}.about`));
      row += 1;
      const means = `${faction}.means.${status}`;
      for (const line of text.has(means) ? text.t(means).split("\n") : []) {
        if (row < end) {
          print(term, left, row, "·", "dim");
        }
        say(line, 2);
      }
      row += 1;
      // The latest deeds first: the older ones may not fit.
      for (const { at, delta, reason } of [...dealings]
        .reverse()
        .slice(0, Math.max(0, end - row))) {
        const { day, month } = formatGameDate(at, content.calendar);
        const date = [day, month].map((part) => String(part).padStart(2, "0")).join(".");
        print(term, left, row, date, "dim");
        const tone = delta > 0 ? "ok" : "hostile";
        print(term, left + 7, row, reasonWords(reason), tone, undefined, wide - 7, MUTED);
        row += 1;
      }
      return known.length > 1;
    },
  };
}
