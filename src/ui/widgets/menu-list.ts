import type { InputAction } from "../input/input";
import type { Terminal } from "../terminal";
import type { Rect } from "./box";
import { contains, fill } from "./box";
import { engrave, print, printRight } from "./text";

export interface MenuItem {
  readonly label: string;
  readonly value?: string;
  readonly disabled?: boolean;
  // Something new waits behind this item.
  readonly fresh?: boolean;
  readonly activate: () => void;
  // Changes the value with the arrows or with a click on either side of it.
  readonly turn?: (delta: -1 | 1) => void;
}

/** A menu drawn over a picture: its items may change between frames. */
export class MenuList {
  selected = 0;
  private rows: { area: Rect; index: number }[] = [];

  constructor(private readonly items: () => readonly MenuItem[]) {}

  onAction(action: InputAction): void {
    const items = this.items();
    if (action.type === "confirm") {
      const item = items[this.selected];
      if (!item?.disabled) {
        item?.activate();
      }
    } else if (action.type === "move") {
      if (action.direction === "north" || action.direction === "south") {
        const delta = action.direction === "north" ? -1 : 1;
        let next = this.selected;
        do {
          next = (next + delta + items.length) % items.length;
        } while (items[next]?.disabled && next !== this.selected);
        this.selected = next;
      } else if (action.direction === "west" || action.direction === "east") {
        items[this.selected]?.turn?.(action.direction === "west" ? -1 : 1);
      }
    } else if (
      action.type === "pointer" &&
      (action.kind === "move" || action.kind === "click") &&
      !!action.cell
    ) {
      const { cell } = action;
      const row = this.rows.find(({ area }) => contains(area, cell));
      const item = row && items[row.index];
      if (!row || !item || item.disabled) {
        return;
      }
      this.selected = row.index;
      if (action.kind === "click") {
        const length = [...(item.value ?? "")].length;
        const values = row.area.x + row.area.width - length;
        if (item.turn && cell.x >= values) {
          item.turn(cell.x < values + (length - 1) / 2 ? -1 : 1);
        } else {
          item.activate();
        }
      }
    }
  }

  hide(): void {
    this.rows = [];
  }

  /** Over a picture the rows have no background of their own. */
  render(term: Terminal, x: number, y: number, width: number, spacing = 1, over = false): void {
    const solid = Math.floor(width * 0.6);
    this.rows = this.items().map((item, index) => {
      const here = index === this.selected && !item.disabled;
      const area = { x, y: y + index * spacing, width, height: 1 };
      if (over) {
        engrave(term, x + 2, area.y, item.label, item.disabled ? "faint" : here ? "hero" : "text");
        const value = [...(item.value ?? "")];
        engrave(term, x + width - 1 - value.length, area.y, value.join(""), here ? "item" : "dim");
        if (here) {
          term.letter(x, area.y, "▌", "warn");
        }
      } else {
        fill(term, area, "background");
        print(term, x + 2, area.y, item.label, item.disabled ? "faint" : here ? "hero" : "text");
      }
      if (item.fresh) {
        print(term, x + 3 + [...item.label].length, area.y, "•", "item");
      }
      if (item.value && !over) {
        printRight(term, x + width - 1, area.y, item.value, here ? "item" : "dim");
      }
      if (here) {
        if (!over) {
          term.put(x, area.y, "▌", "warn");
        }
        // The highlight melts into the dark at its right end.
        for (let column = 0; column < width; column += 1) {
          const opacity = Math.min(1, 1 - (column - solid) / (width - solid));
          term.tint({ x: x + column, y: area.y, width: 1, height: 1 }, [
            { color: "selection", opacity, backgroundOnly: true },
          ]);
        }
      }
      return { area, index };
    });
  }
}
