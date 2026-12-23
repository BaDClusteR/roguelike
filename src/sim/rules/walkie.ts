import type { LocationId } from "../core/ids";
import type { DialogId } from "../dialog/types";
import type { DeepReadonly } from "../state/readonly";
import type { ItemInstance } from "../state/items";
import type { GameView } from "../state/state";
import type { ContentRegistry } from "../templates";
import { inDailyInterval, minuteOfDay } from "../world/schedule";
import type { DailyInterval } from "../world/schedule";

/** Somebody at the other end: in one place, on one frequency and maybe only at some hours. */
export interface WalkieCall {
  /** Kilohertz. */
  readonly frequency: number;
  readonly location: LocationId;
  /** Minutes of the day. */
  readonly hours?: DailyInterval;
  readonly dialog: DialogId;
  /** What the thing says by itself while it lies on the floor. */
  readonly barks?: DialogId;
  /** A flag that silences the call for good: only noise is left on the frequency. */
  readonly unless?: string;
}

export interface WalkieRules {
  readonly calls: readonly WalkieCall[];
}

/** The one frequency of a walkie-talkie: it is set at the factory and has no knob. */
export function walkieFrequency(
  content: ContentRegistry,
  item: Readonly<ItemInstance> | undefined,
): number | undefined {
  const template = item && content.items?.[item.templateId];
  return template?.kind === "misc" ? template.frequency : undefined;
}

/** Who answers on the frequency of the device here and now. */
export function walkieCall(
  content: ContentRegistry,
  { core, location }: DeepReadonly<GameView>,
  item: Readonly<ItemInstance> | undefined,
): WalkieCall | undefined {
  const frequency = walkieFrequency(content, item);
  const minute = minuteOfDay(content, core.time);
  return content.walkie?.calls.find(
    (call) =>
      call.frequency === frequency &&
      call.location === location.id &&
      (!call.unless || !core.flags?.[call.unless]) &&
      (!call.hours || inDailyInterval(minute, call.hours)),
  );
}
