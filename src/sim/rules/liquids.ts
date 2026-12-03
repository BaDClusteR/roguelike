import type { TemplateId } from "../core/ids";
import type { ContentRegistry } from "../templates";

export interface LiquidProfile {
  readonly blastRetention: { readonly drops: number; readonly pool: number };
}

export function liquidAfterBlast(
  content: ContentRegistry,
  color: TemplateId,
  amount: number,
  pooled: boolean,
): number {
  const retention = content.liquids?.[color]?.blastRetention;
  return Math.ceil((amount * (retention?.[pooled ? "pool" : "drops"] ?? 100)) / 100);
}
