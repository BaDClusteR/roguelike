import type { CalendarStart } from "../core/calendar";
import type { DialogLine } from "../dialog/types";
import type { ItemTemplateId } from "../state/items";
import type { StaffRef } from "./traces";

export const incidentPhases = [
  "intrusion",
  "alarm",
  "defense",
  "power",
  "evacuation",
  "signal",
] as const;
export const incidentRelations = ["friends", "colleagues", "supervision"] as const;
export const incidentIntents = ["escape", "locker", "arm", "hide", "help", "hold"] as const;
export const incidentOutcomes = ["escaped", "enRoute", "shelter", "defense", "turned"] as const;
export type IncidentRelation = (typeof incidentRelations)[number];
export type IncidentIntent = (typeof incidentIntents)[number];
export type IncidentOutcome = (typeof incidentOutcomes)[number];

export interface IncidentDispatch extends DialogLine {
  readonly id: string;
  readonly senderKey: string;
  readonly sender?: StaffRef;
  readonly informal?: true;
  readonly subjectKey: string;
  readonly date: CalendarStart;
  readonly quote?: DialogLine;
}

export interface IncidentPlan {
  readonly start: CalendarStart;
  readonly scenario: "breach" | "service";
  readonly events: readonly {
    readonly phase: (typeof incidentPhases)[number];
    readonly minute: number;
    readonly level: string;
    readonly circuit?: string;
  }[];
  readonly people: Readonly<Record<string, { readonly patronymic: string }>>;
  readonly pairs: readonly {
    readonly first: string;
    readonly second: string;
    readonly relation: IncidentRelation;
    readonly everyday?: string;
    readonly emergency: string;
  }[];
}

export interface IncidentRoute {
  readonly staff: string;
  readonly intent: IncidentIntent;
  readonly outcome: IncidentOutcome;
  readonly start: number;
  readonly target: number;
  readonly end: number;
  readonly at: number;
  readonly events: readonly {
    readonly kind: "wound" | "loss";
    readonly cell: number;
    readonly minute: number;
  }[];
}

export interface IncidentTopic {
  readonly id: string;
  readonly variants: number;
  readonly relations?: readonly IncidentRelation[];
  readonly medium?: "pda";
  readonly item?: ItemTemplateId;
  readonly note?: true;
  readonly personnel?: true;
  readonly private?: true;
}

export interface IncidentContent {
  readonly patronymics: readonly (readonly string[])[];
  readonly serviceRoles: readonly string[];
  readonly everyday: readonly IncidentTopic[];
  readonly emergency: readonly IncidentTopic[];
  readonly aid: ItemTemplateId;
}
