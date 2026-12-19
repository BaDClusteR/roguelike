/**
 * Runs while something moves by itself: milliseconds since its start. Nothing comes when motion is
 * reduced, then the picture stands still.
 */
export type RunClock = (
  paint: (ms: number | undefined) => void,
  /** The time between two frames, in milliseconds. */
  step?: number,
) => () => void;
