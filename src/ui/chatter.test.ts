import { expect, it } from "vitest";
import { drawSaid } from "./chatter";
import { MemoryTerminal } from "./memory-terminal";

const area = { x: 0, y: 0, width: 40, height: 10 };

it("thins the bubble out only when it covers the hero or an enemy", () => {
  const beside = new MemoryTerminal(40, 10);
  // The speaker stands at (20, 5); the bubble is over its head, the hero right below the speaker.
  drawSaid(beside, area, { x: 20, y: 5 }, "Тихо тут.", false, [{ x: 20, y: 6 }]);
  beside.flush();
  const near = beside.cellAt(20, 4);
  expect(near?.bg).toBe("panel");
  expect(near?.overlay).toBeUndefined();

  const over = new MemoryTerminal(40, 10);
  drawSaid(over, area, { x: 20, y: 5 }, "Тихо тут.", false, [
    { x: 2, y: 2 },
    { x: 20, y: 4 },
  ]);
  over.flush();
  expect(over.cellAt(20, 4)?.layers?.length).toBeGreaterThan(0);
  expect(over.cellAt(20, 4)?.bg).not.toBe("panel");
});
