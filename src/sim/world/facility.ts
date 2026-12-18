import { cellIndex, isInBounds } from "../core/grid";
import type { FacilityTracesPlan, TraceLevel, TraceSite } from "./traces";
import type { Point } from "../core/geometry";
import type { LocationId } from "../core/ids";
import { createRngState, deriveSeed, Rng } from "../core/rng";
import type { ObjectId } from "../script/types";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { LocationDefinition, LocationExit, WorldIndex } from "./world";

export const MAIN_CIRCUIT = "main";

export interface Powered {
  readonly circuit: string;
  readonly roomCircuit?: string;
}

export const roomLightCircuit = (room: number) => `light.room.${room}`;
export const isRoomLightCircuit = (circuit: string) => /^light\.room\.\d+$/u.test(circuit);

export function facilitySwitchName(on: boolean, lamp = false): string {
  return lamp
    ? on
      ? "facility.object.roomLightOn"
      : "facility.object.roomLightOff"
    : on
      ? "facility.object.switchOn"
      : "facility.object.switchOff";
}

export interface FurnitureRule {
  readonly object?: ObjectId;
  readonly terminal?: import("../terminal/types").TerminalId;
  readonly tile?: number;
  /** Rows stand across the room with a narrow aisle between them. */
  readonly at: "wall" | "corner" | "center" | "door" | "near" | "rows";
  readonly count: number;
  readonly perArea?: number;
  /** Some of the tiles are of another kind. */
  readonly variant?: { readonly tile: number; readonly chance: number };
}

/** Things without a purpose of their own, brought in after everything else has its place. */
export interface Fitting {
  /** Letters of ContentRegistry.fittings, "." is free floor. The first row stands by the wall. */
  readonly plan: readonly string[];
  /**
   * wall, corner — along a wall, as long as it goes; middle — with a passage around it;
   * rows — the plan repeats over the whole room; across — from wall to wall with an opening;
   * trail — a way over the floor; floor — one thing from the plan anywhere.
   */
  readonly at: "wall" | "corner" | "middle" | "rows" | "across" | "trail" | "floor";
  readonly count?: number;
  readonly perArea?: number;
  readonly chance?: number;
  /** A trail runs between these things, otherwise between far corners. */
  readonly between?: string;
  /** A trail lies over this instead of the floor. */
  readonly over?: `tile.${string}`;
}

export interface RoomRole {
  readonly nameKey: string;
  readonly descriptionKey?: string;
  readonly requires?: {
    readonly minArea?: number;
    readonly maxArea?: number;
    readonly maxExits?: number;
    readonly minExits?: number;
    readonly deadEnd?: true;
    readonly required?: true;
    readonly room?: true;
  };
  readonly relax?: readonly (keyof NonNullable<RoomRole["requires"]>)[];
  readonly prefers?: {
    readonly nearEntry?: number;
    readonly deep?: number;
    readonly gate?: number;
    readonly nearRole?: string;
    readonly template?: string;
  };
  readonly furniture?: readonly FurnitureRule[];
  readonly fittings?: readonly Fitting[];
  readonly remarks?: { readonly chance: number; readonly keys: readonly string[] };
  /** The room may have its own light switch by the door. */
  readonly lightSwitch?: true;
  /** A zone that can have such a room always gets one, where rooms have their own light. */
  readonly always?: true;
  /** Those who broke in do not wait here. */
  readonly unraided?: true;
}

export interface FacilityZone {
  readonly id: string;
  readonly area: number;
  readonly mandatory?: readonly string[];
  readonly roles: readonly {
    readonly id: string;
    readonly weight: number;
    readonly max?: number;
    readonly share?: number;
  }[];
}

export interface FacilityTemplate {
  readonly nameKey?: string;
  readonly traces?: TraceSite;
  readonly id: string;
  readonly levels: readonly { readonly id: LocationId; readonly zones: readonly FacilityZone[] }[];
  readonly fallback: string;
  readonly offPercent?: number;
  readonly switch?: ObjectId;
  readonly schematic?: ObjectId;
  readonly generatorRole?: string;
  readonly switchboardRole?: string;
  readonly lift?: {
    readonly top: Point;
    readonly bottom: Point;
    readonly sealedRooms: number;
    readonly rewardPercent?: number;
  };
}

export interface FacilityLevelPlan {
  readonly seed: string;
  readonly off: readonly string[];
}

export interface FacilityPlan {
  readonly traces?: FacilityTracesPlan;
  readonly id: string;
  readonly levels: Readonly<Record<LocationId, FacilityLevelPlan>>;
  readonly legacy: readonly LocationId[];
  mainOn: boolean;
}

export interface FacilityRoom {
  readonly id: number;
  readonly zone: string;
  readonly role: string;
  readonly cells: readonly number[];
  readonly doors: readonly number[];
  readonly score: number;
  readonly relaxed?: readonly string[];
  readonly remark?: string;
  visited?: true;
}

export interface FacilityMap {
  traces?: TraceLevel;
  readonly id: string;
  readonly rooms: FacilityRoom[];
  readonly byCell: Uint16Array;
  readonly signs: Record<number, number>;
  readonly lamps: Record<number, Powered>;
  readonly revealed: Record<string, true>;
  readonly spoken: Record<string, true>;
}

export function planFacility(
  template: FacilityTemplate,
  seed: string,
  legacy: readonly LocationId[] = [],
): FacilityPlan {
  const placeSeed = deriveSeed(seed, "facility", template.id);
  const zones = template.levels.flatMap((level) =>
    level.zones.map((zone) => ({
      location: level.id,
      zone: zone.id,
    })),
  );
  const rng = new Rng(createRngState(placeSeed));
  const off = rng
    .shuffle(zones)
    .slice(0, Math.round((zones.length * (template.offPercent ?? 0)) / 100));
  return {
    id: template.id,
    legacy: [...legacy],
    mainOn: false,
    levels: Object.fromEntries(
      template.levels.map(({ id }) => [
        id,
        {
          seed: deriveSeed(placeSeed, id),
          off: off.filter(({ location }) => location === id).map(({ zone }) => zone),
        },
      ]),
    ),
  };
}

export function facilityTemplate(content: ContentRegistry, id: LocationId) {
  return content.facilities?.find(({ levels }) => levels.some((level) => level.id === id));
}

export function facilityLayout(
  content: ContentRegistry,
  template: FacilityTemplate,
  definitions: readonly LocationDefinition[],
): FacilityTemplate {
  return {
    ...template,
    levels: template.levels.map((level) => {
      const source = definitions.find(({ id }) => id === level.id)?.source;
      const zones =
        source?.kind === "facility" &&
        content.generationThemes?.[source.theme]?.facilityZones?.[source.depth];
      return zones ? { ...level, zones } : level;
    }),
  };
}

export function facilityLift(
  template: FacilityTemplate,
  plan: DeepReadonly<FacilityPlan>,
  { id, source }: LocationDefinition,
  content: ContentRegistry,
): LocationExit | undefined {
  const { lift, levels } = template;
  const top = levels[0]?.id;
  const bottom = levels.at(-1)?.id;
  if (
    !lift ||
    !top ||
    !bottom ||
    top === bottom ||
    plan.legacy.some((level) => level === top || level === bottom)
  ) {
    return;
  }
  if (id === top || id === bottom) {
    const inset =
      source.kind === "facility"
        ? (content.generationThemes?.[source.theme]?.laboratoryTerrain?.rockBorder ?? 0)
        : 0;
    const point = ({ x, y }: Point) => ({ x: x + inset, y: y + inset });
    return {
      kind: "lift",
      position: point(id === top ? lift.top : lift.bottom),
      destination: id === top ? bottom : top,
      arrival: point(id === top ? lift.bottom : lift.top),
      powered: { circuit: MAIN_CIRCUIT },
    };
  }
}

export function powered(
  location: DeepReadonly<LocationState>,
  component: Powered | undefined,
  world?: DeepReadonly<WorldIndex>,
): boolean {
  if (!component) {
    return true;
  }
  const { circuit } = component;
  if (circuit === MAIN_CIRCUIT) {
    const id = location.facility?.id;
    return !!id && world?.facilities?.[id]?.mainOn === true;
  }
  return (
    location.power?.[circuit] === true &&
    (component.roomCircuit === undefined || location.power[component.roomCircuit] === true)
  );
}

export function powerFailure(component: Powered | undefined) {
  return component?.circuit === MAIN_CIRCUIT ? "command.noMainPower" : "command.noPower";
}

export function facilityRoomAt(location: DeepReadonly<LocationState>, cell: number, signs = false) {
  const map = location.facility;
  const id = signs
    ? (map?.signs[cell] ?? (map?.byCell[cell] ?? 0) - 1)
    : (map?.byCell[cell] ?? 0) - 1;
  return map?.rooms[id];
}

export function zoneContains(
  location: DeepReadonly<LocationState>,
  zone: string,
  point: Point,
): boolean {
  if (!isInBounds(location, point)) {
    return false;
  }
  const cell = cellIndex(point, location.width);
  return (
    facilityRoomAt(location, cell)?.zone === zone ||
    location.facility?.rooms.some((room) => room.zone === zone && room.doors.includes(cell)) ===
      true
  );
}
