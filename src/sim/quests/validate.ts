import { isScriptKey } from "../script/types";
import { scriptValidator, validateNamedEvent } from "../script/validate";
import type { ContentRegistry } from "../templates";
import type { LocationDefinition } from "../world/world";

export function validateQuests(
  content: ContentRegistry,
  world?: readonly LocationDefinition[],
  keyExists?: (key: string) => boolean,
): void {
  if (
    content.calendar &&
    (!Number.isSafeInteger(content.calendar.day) ||
      content.calendar.day < 1 ||
      !Number.isInteger(content.calendar.minute) ||
      content.calendar.minute < 0 ||
      content.calendar.minute >= 1440)
  ) {
    throw new Error("Invalid calendar start.");
  }
  const actors =
    world &&
    new Set(
      world.flatMap(({ source }) =>
        source.kind === "map"
          ? (source.map.actors ?? []).flatMap(({ tag }) => (tag ? [tag] : []))
          : [],
      ),
    );
  const locations = world && new Set(world.map(({ id }) => id));
  for (const [id, quest] of Object.entries(content.quests ?? {})) {
    function require(test: unknown, detail: string): asserts test {
      if (!test) {
        throw new Error(`Invalid quest ${id}: ${detail}.`);
      }
    }
    require(quest && isScriptKey(id) && id.startsWith("quest."), "invalid template");
    const { message, script } = scriptValidator(content, id, keyExists);
    message(quest.nameKey, "quest name");
    require(isScriptKey(quest.start) &&
      Object.hasOwn(quest.stages, quest.start), "unknown starting stage");
    const notes = new Set<string>();
    for (const [name, entry] of [
      ...Object.entries(quest.stages),
      ...Object.entries(quest.outcomes),
    ]) {
      message(entry.textKey, "journal entry");
      require(isScriptKey(name) && !notes.has(entry.textKey), "invalid stage or duplicate entry");
      require(entry.xp === undefined ||
        (Number.isSafeInteger(entry.xp) &&
          entry.xp > 0 &&
          content.progression), "invalid XP reward");
      notes.add(entry.textKey);
    }
    require(quest.outcomes.done && quest.outcomes.failed, "missing outcome");
    for (const trigger of quest.triggers) {
      validateNamedEvent(content, id, trigger.on, actors, locations);
      require(trigger.from === undefined ||
        (trigger.from.length > 0 &&
          trigger.from.every((stage) =>
            Object.hasOwn(quest.stages, stage),
          )), "unknown trigger stage");
      script(trigger);
    }
    const reachable = new Set([quest.start]);
    let canFinish = false;
    let expanded = true;
    while (expanded && !canFinish) {
      expanded = false;
      for (const trigger of quest.triggers) {
        if (trigger.from && !trigger.from.some((stage) => reachable.has(stage))) {
          continue;
        }
        for (const effect of trigger.do) {
          if (
            (effect.type === "finishQuest" || effect.type === "setQuestStage") &&
            effect.quest === id
          ) {
            if (effect.type === "finishQuest") {
              canFinish ||= effect.status === "done";
              break;
            }
            if (!reachable.has(effect.stage)) {
              reachable.add(effect.stage);
              expanded = true;
            }
          }
        }
      }
    }
    require(canFinish, "no reachable completion");
  }
}
