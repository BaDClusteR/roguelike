import type { Corpse } from "../sim/state/blood";
import type { DeepReadonly } from "../sim/state/readonly";
import type { Entity } from "../sim/state/state";
import type { ContentRegistry } from "../sim/templates";
import { creatureTemplate } from "../sim/templates";
import type { ColorId } from "./theme";

export function remainsGlyph(
  content: ContentRegistry,
  body: DeepReadonly<Pick<Corpse, "templateId" | "skeleton" | "charred">>,
  container?: DeepReadonly<Entity>,
): { ch: string; fg: ColorId } {
  const kind = creatureTemplate(content, body.templateId)?.remains ?? "human";
  const loot =
    container?.container &&
    container.templateId === body.templateId &&
    container.inventory?.items.some(
      ({ templateId }) => templateId !== content.traces?.materials.badge,
    );
  if (kind === "machine") {
    return { ch: "&", fg: loot ? "wreckLoot" : "wreck" };
  }
  const ch = kind === "small" ? "," : "†";
  if (body.skeleton) {
    return { ch, fg: loot ? "skeletonLoot" : "skeleton" };
  }
  return { ch, fg: loot ? "corpseLoot" : body.charred ? "soot" : "corpse" };
}
