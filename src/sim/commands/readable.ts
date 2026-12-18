import { chebyshevDistance } from "../core/geometry";
import type { GameEvent } from "../events/event";
import { runEffects } from "../script/effects";
import type { ScriptContext } from "../script/effects";
import { noteCodes } from "../security/codes";
import type { TraceDocument } from "../world/traces";
import type { ReadCommand, RejectedCommand } from "./command";

export function openDocument(document: TraceDocument, context: ScriptContext): GameEvent[] {
  const {
    content,
    state: { core, location },
  } = context;
  if (!content.traces?.documents[document.template]) {
    return [];
  }
  core.interaction = { kind: "readable", document };
  noteCodes(core, location.id, document.params);
  const read = (core.readDocuments ??= {});
  if (read[document.id]) {
    return [];
  }
  read[document.id] = true;
  const events: GameEvent[] = [
    { type: "documentRead", actor: core.playerId, at: core.time, document: document.id },
  ];
  const ref = document.fragment;
  const story = ref && content.traces.stories[ref.story];
  const fragment = story?.fragments.find(({ id }) => id === ref?.id);
  if (story && ref && fragment) {
    const findings = (core.findings ??= {});
    const progress = (findings[ref.story] ??= { entries: [] });
    if (!progress.entries.some(({ fragment }) => fragment === ref.id)) {
      progress.entries.push({ fragment: ref.id, at: core.time });
      events.push({
        type: "storyFragmentFound",
        actor: core.playerId,
        at: core.time,
        story: ref.story,
        fragment: ref.id,
      });
      events.push(...runEffects(fragment.effects ?? [], context));
      if (
        story.fragments.every(({ id }) => progress.entries.some(({ fragment }) => fragment === id))
      ) {
        events.push(...runEffects(story.effects ?? [], context));
      }
    }
  }
  return events;
}

export function readDocument(
  command: ReadCommand,
  context: ScriptContext,
): { ok: true; events: GameEvent[] } | RejectedCommand {
  const {
    state: { core, location },
    subject,
    content,
  } = context;
  if (core.interaction || !subject?.position || subject.id !== core.playerId) {
    return { ok: false, reason: "command.interactionActive" };
  }
  const target = location.entities[command.target];
  const item = subject.inventory?.items.find(({ id }) => id === command.target);
  if (!item && (!target?.position || chebyshevDistance(subject.position, target.position) > 1)) {
    return { ok: false, reason: "command.outOfReach" };
  }
  const document = item?.readable ?? target?.readable ?? target?.item?.readable;
  if (!document || !content.traces?.documents[document.template]) {
    return { ok: false, reason: "command.noReadable" };
  }
  return { ok: true, events: openDocument(document, context) };
}
