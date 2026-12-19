import { expect, it } from "vitest";
import { drawCameraPicture, STATIC_STEP_MS, tornRows } from "./camera-static";
import { MemoryTerminal } from "./memory-terminal";

const area = { x: 2, y: 1, width: 12, height: 6 };

function picture(clock: number | undefined): string[] {
  const term = new MemoryTerminal(20, 8);
  drawCameraPicture(term, area, clock, (target) => {
    for (let y = area.y; y < area.y + area.height; y += 1) {
      [..."abcdefghijkl"].forEach((ch, x) => target.put(area.x + x, y, ch, "text"));
    }
  });
  term.flush();
  return term.toText().split("\n");
}

it("slips a row or two sideways now and then and never leaves the picture", () => {
  const frames = Array.from({ length: 200 }, (_, frame) => frame);
  const torn = frames.filter((frame) => tornRows(frame, area.height));
  expect(torn.length).toBeGreaterThan(2);
  expect(torn.length).toBeLessThan(30);
  const { from } = tornRows(torn[0]!, area.height)!;
  const rows = picture(torn[0]! * STATIC_STEP_MS);
  expect(rows[area.y + from]).toBe("     abcdefghi");
  expect(rows[0]!.trim()).toBe("");
});

it("stands still without a clock", () => {
  expect(picture(undefined).filter((row) => row === "  abcdefghijkl")).toHaveLength(area.height);
});
