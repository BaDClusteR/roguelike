import type { LocationId } from "../sim/core/ids";
import type { SpentLock } from "../sim/security/codes";
import type { CoreState } from "../sim/state/state";
import type { DeepReadonly } from "../sim/state/readonly";

/** Written instead of the room while nobody knows what the code opens. */
export const UNKNOWN_PLACE = "???";

export interface NotedCode {
  readonly key: string;
  readonly digits: string;
  readonly location: LocationId;
  readonly at: number;
  readonly place?: string;
  /** A lock is crossed out only when the hero knows which one it was. */
  readonly spent?: SpentLock;
}

/** Codes the hero has come across, in the order of finding. */
export function notedCodes(core: DeepReadonly<CoreState>): NotedCode[] {
  return Object.entries(core.codes ?? {})
    .flatMap(([key, { location, at, place }]) => {
      const digits = core.flags?.[key];
      const spent = place && core.spentLocks?.[key];
      return typeof digits === "string"
        ? [{ key, digits, location, at, ...(place && { place }), ...(spent && { spent }) }]
        : [];
    })
    .sort((a, b) => a.at - b.at);
}
