export type MarqueeAnimation = (
  ms: number,
  update: (progress: number | undefined) => void,
) => () => void;

export function createMarquee(
  redraw: () => void,
  isActive: () => boolean,
  animate?: MarqueeAnimation,
) {
  let active: { value: string; width: number } | undefined;
  let cancel: (() => void) | undefined;
  let offset = 0;

  function stop(): void {
    cancel?.();
    cancel = undefined;
    active = undefined;
    offset = 0;
  }

  return {
    stop,
    read(value: string, width: number, selected: boolean): string {
      const characters = [...value];
      if (!selected) {
        return value;
      }
      if (!animate || characters.length <= width || width <= 0) {
        stop();
        return value;
      }
      if (active?.value !== value || active.width !== width) {
        stop();
        active = { value, width };
        const travel = characters.length - width;
        const steps = travel + 12;
        cancel = animate(steps * 160, (progress) => {
          const next =
            progress === undefined
              ? 0
              : Math.max(0, Math.min(travel, Math.floor(progress * steps) - 6));
          if (next !== offset) {
            offset = next;
            if (isActive()) {
              redraw();
            }
          }
        });
      }
      return characters.slice(offset, offset + width).join("");
    },
  };
}
