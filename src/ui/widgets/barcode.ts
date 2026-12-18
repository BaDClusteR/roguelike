import type { ColorId, Terminal } from "../terminal";

// Each cell holds two bits, most significant first.
const stripes = [" ", "▐", "▌", "█"];

export function drawBarcode(
  term: Terminal,
  x: number,
  y: number,
  bits: string,
  ink: ColorId,
  paper: ColorId,
): void {
  for (let i = 0; i < bits.length; i += 2) {
    term.put(x + i / 2, y, stripes[parseInt(bits.slice(i, i + 2), 2)]!, ink, paper);
  }
}
