import { expect, it, vi } from "vitest";
import type { AnimatePile } from "./sheet-turn";
import { createSheetPile } from "./sheet-turn";

it("turns every sheet between the open one and the asked one, and says when all have landed", () => {
  let paint: ((progress: number | undefined) => void) | undefined;
  const animate: AnimatePile = (_duration, frame) => {
    paint = frame;
    return () => {};
  };
  const repaint = vi.fn();
  const pile = createSheetPile(animate, repaint);
  pile.fit(4);
  expect(pile.page()).toBe(0);
  pile.goTo(2);
  // The number is of the sheet that will lie open, the sheets themselves are still on their way.
  expect(pile.page()).toBe(2);
  expect(pile.phases()).toEqual([0, 0, 0]);
  paint?.(0.5);
  const [first, second, third] = pile.phases();
  expect(first).toBeGreaterThan(second!);
  expect(second).toBeGreaterThan(0);
  expect(second).toBeLessThan(1);
  expect(third).toBe(0);
  expect(repaint).toHaveBeenCalled();
  paint?.(undefined);
  expect(pile.phases()).toEqual([1, 1, 0]);
  pile.goTo(0);
  paint?.(undefined);
  expect(pile.phases()).toEqual([0, 0, 0]);
});

it("changes sheets at once when nothing is animated", () => {
  const pile = createSheetPile(undefined, () => {});
  pile.fit(3);
  pile.goTo(1);
  expect(pile.page()).toBe(1);
  expect(pile.phases()).toEqual([1, 0]);
});
