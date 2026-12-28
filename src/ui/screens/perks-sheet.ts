import type { Translator } from "../../i18n";
import { effectiveStats, hasPerk } from "../../sim/rules/combat";
import { ATTRIBUTES } from "../../sim/state/progression";
import type { DeepReadonly } from "../../sim/state/readonly";
import type { Entity } from "../../sim/state/state";
import type { ContentRegistry } from "../../sim/templates";
import type { InputAction } from "../input/input";
import type { Terminal } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { print, printRight, wrapText } from "../widgets/text";

const GAP = 2;
/** As many attributes with perks fit side by side on any screen. */
const COLUMNS = 3;
const RULER = { from: 4, to: 19, x: 16 } as const;

/** Few attributes stand side by side with every perk told; more of them share one ruler. */
export function createPerksSheet(content: ContentRegistry, text: Translator) {
  const columns = ATTRIBUTES.flatMap((attribute) => {
    const perks = (content.perks ?? [])
      .filter((perk) => perk.attribute === attribute)
      .sort((a, b) => a.threshold - b.threshold);
    return perks.length ? [{ attribute, perks }] : [];
  });
  const ruled = columns.length > COLUMNS;
  let line = 0;
  let place = 0;
  let marks: { rect: Rect; line: number; place: number }[] = [];

  function drawColumns(term: Terminal, area: Rect, actor: DeepReadonly<Entity>): void {
    const step = Math.floor((area.width + GAP) / columns.length);
    const width = Math.min(30, step - GAP);
    const stats = effectiveStats(content, actor);
    columns.forEach(({ attribute, perks }, index) => {
      const x = area.x + index * step;
      const name = text.t(`attribute.${attribute}`).toUpperCase();
      const value = stats[attribute];
      print(term, x, area.y, name, "hero");
      print(term, x + [...name].length + 1, area.y, String(value), "item");
      const room = Math.min(8, Math.floor((area.height - 2) / perks.length));
      perks.forEach((perk, order) => {
        const y = area.y + 2 + order * room;
        const open = hasPerk(content, actor, perk.rule);
        term.put(x, y, open ? "◆" : "◇", open ? "item" : "faint");
        print(term, x + 2, y, text.t(perk.nameKey), open ? "text" : "dim");
        const from = text.t("ui.character.perkFrom", { threshold: perk.threshold });
        printRight(term, x + width - 1, y, from, open ? "dim" : "warn");
        const last = order === perks.length - 1;
        wrapText(text.t(`${perk.nameKey}.about`), width - 2)
          .slice(0, room - 1)
          .forEach((words, row) => {
            print(term, x + 2, y + 1 + row, words, "dim", undefined, width - 2, open ? 1 : 0.7);
          });
        const next = perks[order + 1];
        for (let row = 1; !last && row < room; row += 1) {
          term.put(x, y + row, "│", next && value >= next.threshold ? "item" : "faint");
        }
      });
      if (index < columns.length - 1) {
        for (let row = 0; row < area.height; row += 1) {
          term.put(x + step - 2, area.y + row, "│", "faint");
        }
      }
    });
  }

  /** The same points one under another, so it is seen which perk is the nearest. */
  function drawRuler(term: Terminal, area: Rect, actor: DeepReadonly<Entity>): void {
    const { x, y } = area;
    const left = x + RULER.x;
    const step = Math.floor((area.width - RULER.x - 1) / (RULER.to - RULER.from));
    const at = (point: number) => left + (point - RULER.from) * step;
    const stats = effectiveStats(content, actor);
    const airy = area.height >= columns.length * 4 + 7;
    marks = [];
    for (let point = RULER.from; point <= RULER.to; point += 1) {
      print(term, at(point), y, String(point), "faint");
    }
    columns.forEach(({ attribute, perks }, index) => {
      const row = y + 2 + index * (airy ? 4 : 3) + (airy ? 1 : 0);
      const here = index === line;
      const value = stats[attribute];
      print(term, x, row, text.t(`attribute.${attribute}`).toUpperCase(), here ? "hero" : "text");
      printRight(term, x + 13, row, String(value), "item");
      for (let col = at(RULER.from); col <= at(RULER.to); col += 1) {
        const reached = col <= at(value);
        term.put(col, row, reached ? "━" : "─", reached ? "text" : "faint");
      }
      // Names of close neighbours go to different sides of the rail and never touch.
      const taken = { "-1": left - RULER.x + 14, "1": left - RULER.x + 14 };
      perks.forEach((perk, order) => {
        const name = text.t(perk.nameKey);
        const size = [...name].length;
        const side = order % 2 ? 1 : -1;
        const middle = at(perk.threshold) - Math.floor(size / 2);
        const from = Math.max(taken[side] + 2, Math.min(middle, x + area.width - size));
        taken[side] = from + size - 1;
        const open = hasPerk(content, actor, perk.rule);
        const chosen = here && order === place;
        const rect = { x: from - 1, y: row + side, width: size + 2, height: 1 };
        if (chosen) {
          fill(term, rect, "selection");
        }
        marks.push(
          { rect, line: index, place: order },
          {
            rect: { x: at(perk.threshold) - 1, y: row, width: 3, height: 1 },
            line: index,
            place: order,
          },
        );
        const mark = chosen ? "hero" : open ? "item" : "dim";
        term.put(at(perk.threshold), row, open ? "◆" : "◇", mark);
        const tone = chosen ? "hero" : open ? "text" : "dim";
        print(term, from, row + side, name, tone, chosen ? "selection" : undefined);
      });
    });
    const column = columns[line];
    const perk = column?.perks[place];
    if (!column || !perk) {
      return;
    }
    const about = wrapText(text.t(`${perk.nameKey}.about`), area.width - 2);
    const foot = y + area.height - 1 - Math.min(2, about.length);
    const open = hasPerk(content, actor, perk.rule);
    print(term, x, foot - (airy ? 2 : 1), "─".repeat(area.width), "faint");
    term.put(x, foot, open ? "◆" : "◇", open ? "item" : "dim");
    const name = text.t(perk.nameKey);
    print(term, x + 2, foot, name, open ? "item" : "text");
    const need = text.t("ui.character.perkFrom", { threshold: perk.threshold });
    const where = `${text.t(`attribute.${column.attribute}`).toLowerCase()} ${need}`;
    print(term, x + 4 + [...name].length, foot, where, "dim");
    const away = perk.threshold - stats[column.attribute];
    const left2 = open
      ? text.t("ui.character.perkOpen")
      : text.t("ui.character.perkAway", { away });
    printRight(term, x + area.width - 1, foot, left2, open ? "ok" : "warn");
    about.slice(0, 2).forEach((words, row) => print(term, x + 2, foot + 1 + row, words, "dim"));
  }

  return {
    /** Whether a perk is chosen with the arrows. */
    ruled,
    onAction(action: InputAction): void {
      if (!ruled) {
        return;
      }
      if (action.type === "move") {
        const { direction } = action;
        const down = direction === "south" ? 1 : direction === "north" ? -1 : 0;
        const aside = direction === "east" ? 1 : direction === "west" ? -1 : 0;
        line = (line + down + columns.length) % columns.length;
        const last = (columns[line]?.perks.length ?? 1) - 1;
        place = Math.max(0, Math.min(last, place + aside));
      } else if (action.type === "pointer" && action.kind === "click") {
        const mark = marks.find(({ rect }) => contains(rect, action.cell));
        if (mark) {
          ({ line, place } = mark);
        }
      }
    },
    render(term: Terminal, area: Rect, actor: DeepReadonly<Entity>): void {
      if (ruled) {
        drawRuler(term, area, actor);
      } else {
        drawColumns(term, area, actor);
      }
    },
  };
}
