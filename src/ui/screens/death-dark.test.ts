import { expect, it } from "vitest";
import { MemoryTerminal } from "../memory-terminal";
import { drawDark, lightsOut } from "./death-dark";

const area = { x: 0, y: 0, width: 40, height: 15 };

/** What colors are left on a floor that was bright before the dark came. */
function colorsAt(time: number) {
  const term = new MemoryTerminal(area.width, area.height);
  for (let y = 0; y < area.height; y += 1) {
    for (let x = 0; x < area.width; x += 1) {
      term.put(x, y, ".", "floor");
    }
  }
  drawDark(term, area, {
    time,
    hero: { x: 20, y: 7 },
    light: "lantern",
    ahead: { x: 1, y: 0 },
    reaches: () => true,
  });
  term.flush();
  const cells = Array.from({ length: area.width * area.height }, (_, index) =>
    JSON.stringify(term.cellAt(index % area.width, Math.floor(index / area.width))),
  );
  return cells.join();
}

it("keeps the smallest light of the lantern for some seconds, and then there is none", () => {
  const out = lightsOut("lantern");
  expect(out).toBeGreaterThanOrEqual(13_600 + 5000);
  expect(out).toBeLessThanOrEqual(13_600 + 10_000);
  expect(colorsAt(out - 3000)).toContain("lanternGlow");
  for (const time of [out, out + 4000, out + 60_000]) {
    expect(colorsAt(time)).not.toContain("lanternGlow");
    expect(colorsAt(time)).not.toContain("warmLight");
    expect(colorsAt(time)).not.toContain("bloodPool");
  }
});

it("takes the color away slowly once the lantern is out, and no cell gets lighter", () => {
  const shown = (time: number) => {
    const term = new MemoryTerminal(area.width, area.height);
    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        term.put(x, y, ".", "floor");
      }
    }
    drawDark(term, area, {
      time,
      hero: { x: 20, y: 7 },
      light: "lantern",
      ahead: { x: 1, y: 0 },
      reaches: () => true,
    });
    term.flush();
    const cells = Array.from({ length: area.width * area.height }, (_, index) => {
      const cell = term.cellAt(index % area.width, Math.floor(index / area.width));
      const dark = cell?.layers?.find(({ color }) => color === "background");
      return { light: 1 - (dark?.opacity ?? 0), faded: cell?.faded ?? 0 };
    });
    // The eyes and the hero are drawn over the dark.
    return cells;
  };
  const out = lightsOut("lantern");
  const before = shown(out - 1);
  const after = shown(out);
  after.forEach(({ light, faded }, index) => {
    expect(light).toBeLessThanOrEqual(before[index]!.light + 0.04);
    expect(faded).toBe(0);
  });
  expect(shown(out + 1500)[0]!.faded).toBeGreaterThan(0);
  expect(shown(out + 1500)[0]!.faded).toBeLessThan(0.8);
  expect(shown(out + 9000)[0]!.faded).toBeGreaterThan(0.8);
});

it("never shows cells that are not seen from where the hero lies", () => {
  for (const time of [4000, lightsOut("lantern") + 4000]) {
    const term = new MemoryTerminal(area.width, area.height);
    term.put(30, 7, ".", "memory");
    drawDark(term, area, {
      time,
      hero: { x: 20, y: 7 },
      light: "lantern",
      ahead: { x: 1, y: 0 },
      reaches: ({ x }) => x < 25,
    });
    term.flush();
    expect(term.cellAt(30, 7)?.layers).toEqual([{ color: "background", opacity: 1 }]);
  }
});
