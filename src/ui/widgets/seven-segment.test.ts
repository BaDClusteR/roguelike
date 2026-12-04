import { expect, it } from "vitest";
import { MemoryTerminal } from "../memory-terminal";
import { digitHeight, digitWidth, drawDigit } from "./seven-segment";

it.each([1, 2])("renders digits and the three status messages at scale %s", (scale) => {
  const display = "0123456789-ErrOPEnbLOC";
  const stride = digitWidth(scale) + 1;
  const term = new MemoryTerminal(display.length * stride, digitHeight(scale));
  [...display].forEach((digit, index) => drawDigit(term, index * stride, 0, digit, scale));
  term.flush();
  expect(term.toText()).toMatchSnapshot();
  expect(term.toColorMap()).toMatchSnapshot();
  expect(term.cellAt(1, 0)?.fg).toBe("keypadSegment");
  expect(term.cellAt(stride + 1, 0)?.fg).toBe("keypadGreenOff");
});
