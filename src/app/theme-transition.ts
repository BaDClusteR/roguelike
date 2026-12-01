import type { Theme } from "../ui/theme";
import { blendThemes } from "../ui/theme";

const TRANSITION_MS = 20_000;

export function createThemeTransition(
  initial: Theme,
  clock: { now(): number; frame(draw: (time: number) => void): void; reducedMotion(): boolean },
  draw: (theme: Theme) => void,
): (theme: Theme) => void {
  let painted = initial;
  let target = initial;
  let revision = 0;
  return (next) => {
    if (next === target) {
      return;
    }
    target = next;
    const from = painted;
    const current = ++revision;
    const started = clock.now();
    function update(time: number): void {
      if (current !== revision) {
        return;
      }
      const progress = clock.reducedMotion()
        ? 1
        : Math.max(0, Math.min(1, (time - started) / TRANSITION_MS));
      const eased = progress * progress * (3 - 2 * progress);
      painted = blendThemes(from, next, eased);
      draw(painted);
      if (progress < 1) {
        clock.frame(update);
      }
    }
    if (clock.reducedMotion()) {
      update(started);
    } else {
      clock.frame(update);
    }
  };
}
