import { staffPatronymic, traceStaff } from "../sim/world/traces";
import type { StaffRef, StaffMember, FacilityTracesPlan } from "../sim/world/traces";
import type { IncidentDispatch } from "../sim/world/incident";
import type { GramCase, Noun } from "../i18n";
import type { Translator } from "../i18n";
import type { DialogLine } from "../sim/dialog/types";
import type { DeepReadonly } from "../sim/state/readonly";
import type { ItemInstance } from "../sim/state/items";
import type { Entity, GameView } from "../sim/state/state";
import type { ContentRegistry } from "../sim/templates";
import { creatureTemplate } from "../sim/templates";

export function staffInitials(
  content: ContentRegistry,
  text: Translator,
  plan: DeepReadonly<FacilityTracesPlan>,
  person: StaffMember,
) {
  const middle = staffPatronymic(content, person, plan);
  return text.t("ui.pda.initials", {
    surname: text.t(person.surname),
    first: text.t(person.name).slice(0, 1),
    middle: middle ? text.t(middle).slice(0, 1) + "." : "",
  });
}

export function badgeStaff(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  item: Readonly<ItemInstance>,
) {
  const ref = item.staff;
  if (!ref || item.templateId !== content.traces?.materials.badge) {
    return;
  }
  const plan = state.core.world?.facilities?.[ref.facility]?.traces;
  const entry = traceStaff(content, ref, plan);
  if (!plan || !entry) {
    return;
  }
  return { plan, ...entry };
}

export function badgeOwner(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  text: Translator,
  item: Readonly<ItemInstance>,
) {
  const entry = badgeStaff(content, state, item);
  if (!entry) {
    return;
  }
  const { plan } = entry;
  return {
    level: entry.person.work.level,
    name: staffInitials(content, text, plan, entry.person),
    job: text.t(entry.job.title),
  };
}

export function lockerOwner(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  text: Translator,
  fixture: DeepReadonly<Entity> | undefined,
) {
  const staff = fixture?.staff;
  if (!staff || fixture.object !== content.traces?.materials.locker) {
    return;
  }
  const plan = state.core.world?.facilities?.[staff.facility]?.traces;
  const entry = traceStaff(content, staff, plan);
  if (entry && plan) {
    return { name: staffInitials(content, text, plan, entry.person), job: text.t(entry.job.title) };
  }
}

export function staffName(
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  text: Translator,
  staff: StaffRef,
): Noun | undefined {
  const plan = state.core.world?.facilities?.[staff.facility]?.traces;
  const entry = traceStaff(content, staff, plan);
  if (entry) {
    const { name, surname } = entry.person;
    const cases: readonly GramCase[] = ["nom", "gen", "dat", "acc", "ins", "prep"];
    const render = (at: GramCase) =>
      text.t(`trace.name.full.${at}`, {
        first: { kind: "nounKey", key: name },
        last: { kind: "nounKey", key: surname },
      });
    return {
      kind: "noun",
      gender:
        text.t("trace.name.gender", { first: { kind: "nounKey", key: name } }) === "f"
          ? "feminine"
          : "masculine",
      animate: true,
      forms: Object.fromEntries(cases.map((at) => [at, render(at)])) as Noun["forms"],
    };
  }
}

export function staffLabel(
  text: Translator,
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  staff: StaffRef,
) {
  const plan = state.core.world?.facilities?.[staff.facility]?.traces;
  const entry = traceStaff(content, staff, plan);
  const name = staffName(content, state, text, staff);
  return entry && name ? text.t("trace.badge.label", { name, job: entry.job.title }) : undefined;
}

export function badgeLabel(
  text: Translator,
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  item: Readonly<ItemInstance>,
) {
  if (item.staff && item.templateId === content.traces?.materials.badge) {
    return staffLabel(text, content, state, item.staff);
  }
}

const familiarName = (name: string) => name.match(/^trace\.shift\.first\.([mf]\.\d+)$/u)?.[1];

export function dispatchSender(
  text: Translator,
  content: ContentRegistry,
  state: DeepReadonly<GameView>,
  dispatch: Pick<IncidentDispatch, "sender" | "senderKey" | "informal">,
): string {
  const { sender, senderKey, informal } = dispatch;
  if (!sender) {
    return text.t(senderKey);
  }
  const plan = state.core.world?.facilities?.[sender.facility]?.traces;
  const person = informal && traceStaff(content, sender, plan)?.person;
  const short = person && familiarName(person.name);
  return person && short
    ? text.t("incident.shortSender", {
        first: text.t(`incident.name.${short}.short`),
        last: { kind: "nounKey", key: person.surname },
      })
    : (staffName(content, state, text, sender)?.forms.nom ?? text.t(senderKey));
}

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
        case "staff": {
          const plan = core.world?.facilities?.[param.staff.facility]?.traces;
          const entry = traceStaff(content, param.staff, plan);
          if (entry && (param.field === "address" || param.field === "vocative")) {
            const first = { kind: "nounKey" as const, key: entry.person.name };
            const patronymic = plan && staffPatronymic(content, entry.person, plan);
            const short = familiarName(entry.person.name);
            return [
              key,
              param.field === "vocative" && short
                ? text.t(`incident.name.${short}.vocative`)
                : text
                    .t("incident.address", {
                      first,
                      patronymic: patronymic ? text.t(patronymic) : "",
                    })
                    .trim(),
            ];
          }
          return [
            key,
            param.field === "job"
              ? entry
                ? text.t(entry.job.title)
                : "—"
              : (staffName(content, state, text, param.staff) ?? "—"),
          ];
        }
        case "room":
          return [key, text.t(content.roomRoles?.[param.role]?.nameKey ?? "facility.room.empty")];
        case "label":
          return [key, text.t(param.key)];
        case "literal":
          return [key, param.value];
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
