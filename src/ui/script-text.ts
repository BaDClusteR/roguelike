import type { Translator } from "../i18n";
import type { DialogLine } from "../sim/dialog/types";
import type { DeepReadonly } from "../sim/state/readonly";
import type { GameView } from "../sim/state/state";
import type { ContentRegistry } from "../sim/templates";
import { creatureTemplate } from "../sim/templates";

export function scriptText(
  text: Translator,
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  line: DialogLine,
): string {
  const { core, location } = state;
  const params = Object.fromEntries(
    Object.entries(line.params ?? {}).map(([key, param]) => {
      switch (param.kind) {
        case "hero": {
          const player = location.entities[core.playerId];
          return [
            key,
            creatureTemplate(content, player?.templateId)?.nameKey ?? "creature.unknown.name",
          ];
        }
        case "item": {
          return [
            key,
            { kind: "nounKey" as const, key: content.items?.[param.id]?.nameKey ?? param.id },
          ];
        }
        case "location": {
          return [key, core.world?.locations[param.id]?.nameKey ?? `${param.id}.name`];
        }
        case "code": {
          const value = core.flags?.[param.key];
          return [key, typeof value === "string" ? value : "—"];
        }
      }
    }),
  );
  return text.t(line.textKey, params);
}
