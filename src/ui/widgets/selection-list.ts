import type { Terminal } from "../terminal";
import type { Rect } from "./box";
import { highlightRow } from "./box";
import { print } from "./text";

interface ListItem {
  readonly label: string;
  readonly disabled?: boolean;
}

export class SelectionList {
  private offset = 0;
  private index: number;

  constructor(private items: readonly ListItem[]) {
    this.index = items.findIndex((item) => !item.disabled);
  }

  get selected(): number {
    return this.index;
  }

  get firstVisible(): number {
    return this.offset;
  }

  replace(items: readonly ListItem[], selected: number, height: number): void {
    this.items = items;
    this.index = Math.min(Math.max(0, selected), items.length - 1);
    if (items[this.index]?.disabled) {
      const after = items.findIndex((item, i) => i > this.index && !item.disabled);
      this.index = after >= 0 ? after : this.index - 1;
      while (items[this.index]?.disabled) {
        this.index -= 1;
      }
    }
    this.offset = Math.max(
      0,
      Math.min(this.offset, this.index, items.length - height),
      this.index - height + 1,
    );
  }

  selectRow(row: number): boolean {
    const index = this.offset + row;
    const item = this.items[index];
    if (!item || item.disabled) {
      return false;
    }
    this.index = index;
    return true;
  }

  move(delta: -1 | 1, height: number): void {
    if (this.index < 0) {
      return;
    }

    let next = this.index + delta;
    while (this.items[next]?.disabled) {
      next += delta;
    }
    if (!this.items[next]) {
      return;
    }

    this.index = next;
    this.offset = Math.max(this.index - height + 1, Math.min(this.index, this.offset));
  }

  scroll(delta: -1 | 1, height: number): void {
    this.offset = Math.max(0, Math.min(this.items.length - height, this.offset + delta));
  }

  render(term: Terminal, { x, y, width, height }: Rect): void {
    this.items.slice(this.offset, this.offset + height).forEach((item, row) => {
      const selected = this.offset + row === this.index;
      const bg = selected ? "selection" : "background";
      const fg = item.disabled ? "dim" : selected ? "hero" : "text";
      if (selected) {
        highlightRow(term, x, y + row, width);
      }
      print(term, x + 2, y + row, item.label, fg, bg, width - 2);
    });
  }
}
