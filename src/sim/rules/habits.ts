import type { TemplateId } from "../core/ids";

export function habitFlag(creature: TemplateId, behavior: string): string {
  return `habit.${creature}.${behavior}`;
}
