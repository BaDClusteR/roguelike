import type { LocationId, TemplateId } from "../core/ids";
import { createRngState, deriveSeed, Rng } from "../core/rng";
import type { DialogLine } from "../dialog/types";
import type { Effect, ObjectId } from "../script/types";
import type { ItemTemplateId } from "../state/items";
import type { ContentRegistry } from "../templates";
import { facilityLayout } from "./facility";
import type { FacilityTemplate } from "./facility";
import type { LocationDefinition } from "./world";
import type { IncidentContent, IncidentDispatch, IncidentPlan, IncidentRoute } from "./incident";

export interface StaffRef {
  readonly facility: string;
  readonly id: string;
}

export interface RoomRef {
  readonly level: LocationId;
  readonly room: number;
}

export type StaffFate = "died" | "barricaded" | "left" | "wanders";

export interface StaffMember {
  readonly id: string;
  readonly name: string;
  readonly surname: string;
  readonly job: string;
  readonly clearance: number;
  readonly cabin: RoomRef;
  readonly work: RoomRef;
  readonly fate: StaffFate;
}

export interface StaffJob {
  readonly title: string;
  readonly count: number;
  readonly clearance: number;
  readonly workRoles: readonly string[];
  /** Rooms where this job can have independent access to its assigned workplace. */
  readonly badgeRoles?: readonly string[];
  readonly zone?: string;
  readonly fates: readonly StaffFate[];
  readonly rank?: number;
}

export interface TraceSite {
  readonly staff?: readonly StaffJob[];
  readonly cabinRole?: string;
  readonly desk?: ObjectId;
  readonly events: readonly {
    readonly kind: SiteEvent;
    readonly count: number;
    readonly roles?: readonly string[];
  }[];
  readonly sceneLimit: number;
  readonly patterns?: readonly string[];
  readonly keepMainRouteClear?: true;
}

export type SiteEvent = "breach" | "fire" | "barricade" | "looting" | "nest" | "blackout";

export interface TraceTarget {
  readonly facility: string;
  readonly levels?: readonly number[];
  readonly role?: string;
  readonly zone?: string;
  readonly minArea?: number;
}

export interface TraceScene {
  readonly once: "world";
  readonly targets: readonly TraceTarget[];
  readonly document: string;
  readonly object?: ObjectId;
  readonly creature?: TemplateId;
}

export interface TraceFragment {
  readonly id: string;
  readonly document: string;
  readonly targets: readonly TraceTarget[];
  readonly after?: string;
  readonly entry: string;
  readonly effects?: readonly Effect[];
}

export interface TraceStory {
  readonly name: string;
  readonly fragments: readonly TraceFragment[];
  readonly staffJob: string;
  readonly effects?: readonly Effect[];
}

export interface TracePattern {
  readonly kind: "responsible" | "loop" | "cache" | "power";
  readonly barriers: readonly ("code" | "key" | "power")[];
  readonly holders: readonly ("remains" | "locker" | "device" | "staff" | "safe")[];
  readonly clues: readonly ("paper" | "device" | "sign")[];
  readonly turns?: readonly ("changedCode" | "movedHolder")[];
  readonly texts: readonly string[];
  readonly rewards?: readonly ("lift" | "exit" | "none")[];
}

export interface TraceDocumentTemplate {
  readonly title: string;
  readonly media: "paper" | "device";
  // Whose hands the device passed through decides how its housing looks.
  readonly casing?: "raider";
  readonly pages: readonly string[];
  readonly params?: Readonly<
    Record<string, "staff" | "job" | "room" | "code" | "oldCode" | "holder">
  >;
}

export interface TracesContent {
  readonly incident?: IncidentContent;
  readonly shiftNames?: TracesContent["names"];
  readonly names: readonly {
    readonly first: readonly string[];
    readonly last: readonly string[];
  }[];
  readonly materials: {
    readonly sign: ObjectId;
    readonly remains: ObjectId;
    readonly corpse?: ObjectId;
    readonly locker: ObjectId;
    readonly badgeBox?: ObjectId;
    readonly safe: ObjectId;
    readonly wreckage: ObjectId;
    readonly barricade: ObjectId;
    readonly papers: Readonly<Record<TraceDocumentTemplate["media"], ItemTemplateId>>;
    readonly badge: ItemTemplateId;
    readonly keycard: ItemTemplateId;
    readonly loot: ItemTemplateId;
    readonly bed: ObjectId;
    readonly debris: number;
    readonly charred: number;
    readonly terminal?: import("../terminal/types").TerminalId;
  };
  readonly documents: Readonly<Record<string, TraceDocumentTemplate>>;
  readonly scenes: Readonly<Record<string, TraceScene>>;
  readonly stories: Readonly<Record<string, TraceStory>>;
  readonly patterns: Readonly<Record<string, TracePattern>>;
}

export interface TraceAssignment {
  readonly facility: string;
  readonly levels: readonly LocationId[];
}

export interface WorldTraces {
  readonly scenes: Readonly<Record<string, TraceAssignment>>;
  readonly stories: Readonly<Record<string, TraceAssignment>>;
  readonly endings?: Readonly<Record<string, "lift" | "exit" | "none">>;
}

export interface FacilityTracesPlan {
  readonly incident?: IncidentPlan;
  readonly staff: readonly StaffMember[];
  readonly scenes: Readonly<
    Record<LocationId, readonly { readonly id: string; readonly target: TraceTarget }[]>
  >;
  readonly stories: Readonly<Record<string, readonly LocationId[]>>;
  readonly ending?: "lift" | "exit" | "none";
  readonly seed: string;
  readonly commonOnly?: true;
}

export interface PdaWear {
  readonly blood?: true;
  readonly crack?: true;
  // One bit per function key under the display, lowest bit for the leftmost key.
  readonly lostKeys?: number;
}

export interface PdaDevice {
  readonly inventoryNumber?: number;
  readonly charge: number;
  readonly owner?: StaffRef | string;
  readonly wear?: PdaWear;
}

export function pdaDevice(seed: string, id: string, owner?: PdaDevice["owner"]): PdaDevice {
  const rng = new Rng(createRngState(deriveSeed(seed, "pda battery", id)));
  return {
    charge: typeof owner === "string" ? rng.int(5, 95) : rng.int(1, 20),
    ...(owner && { owner }),
  };
}

export interface TraceDocument {
  device?: PdaDevice;
  readonly id: string;
  readonly template: string;
  readonly params?: DialogLine["params"];
  readonly fragment?: { readonly story: string; readonly id: string };
  readonly dispatches?: readonly IncidentDispatch[];
}

export interface TraceDependency {
  readonly id: string;
  readonly barrier: number;
  readonly holder: number;
  readonly clue: number;
  readonly method: "code" | "key" | "power";
  readonly codeKey?: string;
  readonly code?: string;
}

export interface TraceLevel {
  readonly routes?: readonly IncidentRoute[];
  readonly departure?: number;
  readonly scenes: readonly { readonly id: string; readonly room: number }[];
  readonly events: readonly {
    readonly kind: SiteEvent;
    readonly room: number;
    readonly cell?: number;
  }[];
  readonly patterns: readonly {
    readonly id: string;
    readonly text: string;
    readonly variant: string;
    readonly dependency?: TraceDependency;
  }[];
  readonly fragments: readonly {
    readonly story: string;
    readonly id: string;
    readonly room: number;
    readonly cell: number;
  }[];
}

export interface StoryFinding {
  readonly entries: { readonly fragment: string; readonly at: number }[];
}

export function traceStaff(
  content: Pick<ContentRegistry, "facilities">,
  member: StaffRef,
  plan?: import("../state/readonly").DeepReadonly<FacilityTracesPlan>,
) {
  const person = plan?.staff.find(({ id }) => id === member.id);
  const job =
    person &&
    content.facilities?.find(({ id }) => id === member.facility)?.traces?.staff?.[
      Number(person.job)
    ];
  return person && job ? { person, job } : undefined;
}

export function staffPatronymic(
  content: ContentRegistry,
  person: StaffMember,
  plan: import("../state/readonly").DeepReadonly<FacilityTracesPlan>,
): string | undefined {
  const assigned = plan.incident?.people[person.id]?.patronymic;
  if (assigned) {
    return assigned;
  }
  // Authored employees outside the incident roster still sign their devices with initials.
  const names = content.traces?.names.findIndex(({ first }) => first.includes(person.name));
  const pool = content.traces?.incident?.patronymics[names ?? -1];
  if (pool?.length) {
    return new Rng(createRngState(deriveSeed(plan.seed, "patronymic", person.id))).pick(pool);
  }
}

export function traceTargets(
  template: FacilityTemplate,
  targets: readonly TraceTarget[],
  available: ReadonlySet<LocationId>,
) {
  return template.levels.flatMap((level, index) => {
    const target = targets.find(
      (target) =>
        target.facility === template.id &&
        (!target.levels || target.levels.includes(index + 1)) &&
        level.zones.some(
          (zone) =>
            (!target.zone || zone.id === target.zone) &&
            (!target.role ||
              zone.mandatory?.includes(target.role) ||
              zone.roles.some(({ id }) => id === target.role)),
        ),
    );
    return target && available.has(level.id) ? [{ level: level.id, target }] : [];
  });
}

export function assignWorldTraces(
  content: ContentRegistry,
  seed: string,
  definitions: readonly LocationDefinition[],
): WorldTraces | undefined {
  if (!content.traces || !content.facilities?.length) {
    return;
  }
  const sites = (content.facilities ?? [])
    .filter(({ traces }) => !!traces)
    .map((template) => facilityLayout(content, template, definitions));
  const available = new Set(
    definitions.filter(({ source }) => source.kind === "facility").map(({ id }) => id),
  );
  const rng = new Rng(createRngState(deriveSeed(seed, "facility-traces")));
  const scenes: Record<string, TraceAssignment> = {};
  const stories: Record<string, TraceAssignment> = {};
  const capacity: Record<LocationId, number> = {};
  const endings: Record<string, NonNullable<FacilityTracesPlan["ending"]>> = {};
  let previous: FacilityTracesPlan["ending"];
  for (const site of sites) {
    const options = (site.traces?.patterns ?? []).flatMap(
      (id) => content.traces?.patterns[id]?.rewards ?? [],
    );
    const choices = options.filter(
      (value) => value !== previous && (value !== "lift" || !!site.lift),
    );
    if (choices.length) {
      previous = endings[site.id] = rng.pick(choices);
    }
  }
  for (const [id, scene] of Object.entries(content.traces.scenes)) {
    const candidates = sites.flatMap((site) =>
      traceTargets(site, scene.targets, available)
        .filter(({ level }) => (capacity[level] ?? 0) < (site.traces?.sceneLimit ?? 0))
        .map(({ level }) => ({ facility: site.id, level })),
    );
    if (candidates.length) {
      const { facility, level } = rng.pick(candidates);
      scenes[id] = { facility, levels: [level] };
      capacity[level] = (capacity[level] ?? 0) + 1;
    }
  }
  for (const [id, story] of Object.entries(content.traces.stories)) {
    const candidates = sites.flatMap((site) => {
      if (!site.traces?.staff?.some(({ title }) => title === story.staffJob)) {
        return [];
      }
      const levels: LocationId[] = [];
      for (const fragment of story.fragments) {
        const after = story.fragments.findIndex(({ id }) => id === fragment.after);
        const min = after < 0 ? 0 : site.levels.findIndex(({ id }) => id === levels[after]);
        const options = traceTargets(site, fragment.targets, available).filter(
          ({ level }) => site.levels.findIndex(({ id }) => id === level) >= min,
        );
        if (!options.length) {
          return [];
        }
        levels.push(rng.pick(options).level);
      }
      return [{ facility: site.id, levels }];
    });
    if (candidates.length) {
      stories[id] = rng.pick(candidates);
    }
  }
  return { scenes, stories, endings };
}

export function planTraces(
  content: ContentRegistry,
  template: FacilityTemplate,
  seed: string,
  world: WorldTraces | undefined,
): FacilityTracesPlan | undefined {
  if (!content.traces || !template.traces) {
    return;
  }
  const scenes: Record<LocationId, { id: string; target: TraceTarget }[]> = {};
  for (const [id, assignment] of Object.entries(world?.scenes ?? {})) {
    if (assignment.facility !== template.id) {
      continue;
    }
    const scene = content.traces.scenes[id];
    const target = scene && traceTargets(template, scene.targets, new Set(assignment.levels))[0];
    if (target) {
      (scenes[target.level] ??= []).push({ id, target: target.target });
    }
  }
  return {
    seed: deriveSeed(seed, "facility-traces", template.id),
    ...(!world && { commonOnly: true }),
    staff: [],
    scenes,
    stories: Object.fromEntries(
      Object.entries(world?.stories ?? {}).flatMap(([id, assignment]) =>
        assignment.facility === template.id ? [[id, assignment.levels]] : [],
      ),
    ),
    ...(world?.endings?.[template.id] && { ending: world.endings[template.id] }),
  };
}
