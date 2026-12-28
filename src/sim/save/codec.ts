import { PDA_FUNCTION_KEYS } from "../rules/pda";
import { numberPdas } from "../world/pda";
import { floorPile, heapAt, itemsOnFloor } from "../rules/items";
import { merchantTemplate } from "../rules/trade";
import { talkerFor } from "../dialog/dialog";
import type { DialogId } from "../dialog/types";
import { isLogKind } from "../events/log-kind";
import { isFoundCode, isSpentLock } from "../security/codes";
import { isAttribute } from "../state/progression";
import { chebyshevDistance } from "../core/geometry";
import { cellPoint, isInBounds } from "../core/grid";
import type { Lockout } from "../security/types";
import { DUMP_BLOCKS, isDumpWord, validBlock } from "../security/dump";
import {
  DEALINGS_LIMIT,
  isKnownFaction,
  MAX_REPUTATION,
  MIN_REPUTATION,
} from "../rules/reputation";
import { isFlagValue, isScriptKey } from "../script/types";
import {
  isFiredTriggerSlot,
  validQuestSource,
  validQuestStage,
  validateLocationScripts,
  validateMapScripts,
} from "../script/validate";
import { activities, partySituations, THREAT_NOTICE_COOLDOWN_TURNS } from "../state/state";
import type { LocationState } from "../state/state";
import { isSiteId, siteKinds } from "../world/overworld";
import type { LocationMap } from "../world/build-location";
import type { ContentRegistry } from "../templates";
import { creatureTemplate } from "../templates";
import { SMOKE_DURATION, SMOKE_MAX_DENSITY } from "../rules/smoke";
import { CELL_FACES } from "../core/geometry";
import { BLOOD_CELL_CAPACITY, bloodOnWall } from "../state/blood";
import type { BloodStain } from "../state/blood";
import { isEquipSlot, isItemTemplateId } from "../state/items";
import { fittedRight, fittedWeapon } from "../rules/fittings";
import { ordnanceOf } from "../rules/ordnance";
import { decodeBadge } from "../world/staff-badges";
import { radioBands } from "../rules/radio";
import { MAX_AGE } from "../rules/rust";
import { SAVE_VERSION } from "./types";
import { bodyZones } from "../rules/wounds";
import { isEffectId, isPsiAbilityId } from "../state/effects";
import { freshStatistics } from "../state/statistics";
import { initialNeeds, needGauges, needStage } from "../rules/needs";
import { validLight } from "../rules/light";
import type { LightSource } from "../rules/light";
import { MAX_NOISE, noiseKinds } from "../rules/noise";
import { validBlast } from "../rules/blast";
import type { BlastProfile } from "../templates";
import type { GameSnapshot } from "./types";
import { daysInMonth } from "../core/calendar";
import {
  incidentIntents,
  incidentOutcomes,
  incidentPhases,
  incidentRelations,
} from "../world/incident";

export type SaveError = "save.invalid" | "save.newerVersion";
export type Checked<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: SaveError };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function lighting(value: unknown): boolean {
  return value === undefined || value === "dark" || value === "lit" || value === "outdoor";
}

function validWound(
  effect: Record<string, unknown>,
  type: unknown,
  content: ContentRegistry,
): boolean {
  const { wound, effectId } = effect;
  if (wound === undefined) {
    return !isEffectId(effectId) || !content.effects?.[effectId]?.wound;
  }
  return (
    record(wound) &&
    typeof type === "string" &&
    isEffectId(effectId) &&
    !!content.effects?.[effectId]?.wound &&
    (wound.severity === "light" || wound.severity === "heavy") &&
    (wound.treated === undefined || (wound.treated === true && wound.severity === "heavy")) &&
    (wound.severity !== "heavy" ||
      wound.treated === true ||
      effect.expiresAt === Number.MAX_SAFE_INTEGER) &&
    effect.nextTickAt === undefined &&
    effect.stacks === 1 &&
    bodyZones(content, { templateId: type as `${string}.${string}` }).some(
      (zone) => zone.id === wound.zone && zone.injury === effectId,
    )
  );
}

/** The limit of errors of a code lock: its own or the common one. */
function lockoutOf(content: ContentRegistry, lock: Record<string, unknown>): Lockout | undefined {
  const { lockout } = lock;
  if (lockout === undefined) {
    return content.keypadLockout;
  }
  return record(lockout) && integer(lockout.failures, 1) && integer(lockout.ticks, 1)
    ? { failures: lockout.failures, ticks: lockout.ticks }
    : undefined;
}

function integer(value: unknown, minimum = 0): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

function point(
  value: unknown,
  width = Infinity,
  height = Infinity,
): value is { x: number; y: number } {
  return (
    record(value) && integer(value.x) && integer(value.y) && value.x < width && value.y < height
  );
}

function cells(
  value: unknown,
  size: number,
  valid: (cell: unknown, index: number) => boolean,
): boolean {
  return (
    value === undefined ||
    (record(value) &&
      Object.entries(value).every(([key, cell]) => {
        const index = Number(key);
        return integer(index) && String(index) === key && index < size && valid(cell, index);
      }))
  );
}

function bloodColor(value: unknown): boolean {
  return typeof value === "string" && value.startsWith("blood.");
}

function acousticMemory(
  memory: Record<string, unknown>,
  width: number,
  height: number,
  time: number,
): boolean {
  const { awareness, noise, awakenedUntil, decoyAt } = memory;
  return (
    (awareness === undefined ||
      (record(awareness) &&
        (awareness.level === "alert" || awareness.level === "suspicious") &&
        integer(awareness.until))) &&
    (awakenedUntil === undefined || integer(awakenedUntil)) &&
    (decoyAt === undefined || (integer(decoyAt) && decoyAt <= time)) &&
    (noise === undefined ||
      (record(noise) &&
        point(noise.position, width, height) &&
        noiseKinds.some((kind) => kind === noise.kind) &&
        (noise.reaction === "investigate" ||
          noise.reaction === "flee" ||
          noise.reaction === "alarm") &&
        integer(noise.at) &&
        noise.at <= time &&
        integer(noise.loudness, 1) &&
        noise.loudness <= MAX_NOISE &&
        integer(noise.repeats, 1) &&
        noise.repeats <= 3 &&
        (noise.alarmed === undefined || noise.alarmed === true) &&
        (noise.checkingSince === undefined ||
          (integer(noise.checkingSince) &&
            noise.checkingSince <= time &&
            noise.checkingSince >= noise.at))))
  );
}

function tacticalMemory(
  memory: Record<string, unknown>,
  width: number,
  height: number,
  nextId: number,
): boolean {
  const { tactics, diversion, attackedBy, post } = memory;
  return (
    (post === undefined || point(post, width, height)) &&
    (attackedBy === undefined ||
      (record(attackedBy) &&
        integer(attackedBy.id, 1) &&
        attackedBy.id < nextId &&
        integer(attackedBy.until))) &&
    (tactics === undefined ||
      (record(tactics) &&
        (tactics.post === undefined || point(tactics.post, width, height)) &&
        (tactics.warned === undefined || (integer(tactics.warned, 1) && tactics.warned < nextId)) &&
        (tactics.called === undefined || (integer(tactics.called, 1) && tactics.called < nextId)) &&
        (tactics.packed === undefined || tactics.packed === true) &&
        (tactics.waypoint === undefined ||
          (integer(tactics.waypoint) && tactics.waypoint < CELL_FACES.length)) &&
        (tactics.coverAfter === undefined || integer(tactics.coverAfter)) &&
        (tactics.ambush === undefined ||
          (record(tactics.ambush) &&
            point(tactics.ambush.point, width, height) &&
            integer(tactics.ambush.until))) &&
        (tactics.retreat === undefined ||
          (record(tactics.retreat) &&
            point(tactics.retreat.from, width, height) &&
            integer(tactics.retreat.until))))) &&
    (diversion === undefined ||
      (record(diversion) &&
        integer(diversion.source, 1) &&
        diversion.source < nextId &&
        point(diversion.point, width, height) &&
        integer(diversion.until)))
  );
}

function bloodStain(value: unknown): value is BloodStain {
  return (
    record(value) &&
    bloodColor(value.color) &&
    integer(value.amount, 1) &&
    value.amount <= BLOOD_CELL_CAPACITY &&
    (value.scorched === undefined || value.scorched === true)
  );
}

function cellBlood(value: unknown): boolean {
  if (record(value) && Object.hasOwn(value, "faces")) {
    const faces = value.faces;
    return (
      record(faces) &&
      Object.keys(faces).length > 0 &&
      Object.entries(faces).every(
        ([face, stain]) => CELL_FACES.some((side) => side === face) && bloodStain(stain),
      )
    );
  }
  return bloodStain(value);
}

function powerRef(value: unknown): value is { circuit: string; roomCircuit?: string } {
  return (
    record(value) &&
    isScriptKey(value.circuit) &&
    (value.roomCircuit === undefined ||
      (typeof value.roomCircuit === "string" && /^light\.room\.\d+$/u.test(value.roomCircuit)))
  );
}

function validPowerMemory(value: unknown, content: ContentRegistry): boolean {
  if (!record(value) || !isScriptKey(value.circuit) || typeof value.on !== "boolean") {
    return false;
  }
  switch (value.kind) {
    case "door":
    case "exit":
    case "switch":
      return true;
    case "terminal":
      return isScriptKey(value.terminal) && Object.hasOwn(content.terminals ?? {}, value.terminal);
    case "object":
      return isScriptKey(value.object) && Object.hasOwn(content.objects ?? {}, value.object);
    default:
      return false;
  }
}

function zoneOverride(content: ContentRegistry, definition: unknown) {
  const source = record(definition) && definition.source;
  if (
    record(source) &&
    source.kind === "facility" &&
    typeof source.theme === "string" &&
    typeof source.depth === "number"
  ) {
    return content.generationThemes?.[source.theme]?.facilityZones?.[source.depth];
  }
}

function facilityMap(
  map: Record<string, unknown>,
  world: unknown,
  content: ContentRegistry,
  length: number,
): boolean {
  if (map.facility === undefined) {
    return map.power === undefined;
  }
  const layout = map.facility;
  if (
    !record(layout) ||
    !isScriptKey(layout.id) ||
    !record(world) ||
    !record(world.facilities) ||
    !record(world.facilities[layout.id]) ||
    !(layout.byCell instanceof Uint16Array) ||
    layout.byCell.length !== length ||
    !Array.isArray(layout.rooms) ||
    !record(map.power)
  ) {
    return false;
  }
  const level = content.facilities
    ?.find(({ id }) => id === layout.id)
    ?.levels.find(({ id }) => id === map.id);
  if (!level) {
    return false;
  }
  const definition =
    typeof map.id === "string" && record(world.locations) ? world.locations[map.id] : undefined;
  const zones = new Set((zoneOverride(content, definition) ?? level.zones).map(({ id }) => id));
  const source = record(definition) && record(definition.source) ? definition.source : undefined;
  const guardCircuit =
    source?.kind === "facility" && typeof source.theme === "string"
      ? content.generationThemes?.[source.theme]?.laboratoryAmenities?.shift?.security?.doorCircuit
      : undefined;
  if (
    !Object.entries(map.power).every(
      ([zone, on]) =>
        (zones.has(zone) ||
          zone === guardCircuit ||
          (/^light\.room\.\d+$/u.test(zone) &&
            Number(zone.slice(11)) < (layout.rooms as unknown[]).length)) &&
        typeof on === "boolean",
    )
  ) {
    return false;
  }
  const occupied = new Set<number>();
  const byCell = layout.byCell;
  const index = (cell: unknown): cell is number => integer(cell) && cell < length;
  return (
    validTraceLevel(layout.traces, layout.rooms.length, length, content, (id) =>
      staffRef({ facility: layout.id, id }, world),
    ) &&
    layout.rooms.every(
      (room, id) =>
        record(room) &&
        room.id === id &&
        typeof room.zone === "string" &&
        zones.has(room.zone) &&
        isScriptKey(room.role) &&
        Object.hasOwn(content.roomRoles ?? {}, room.role) &&
        Number.isSafeInteger(room.score) &&
        (room.visited === undefined || room.visited === true) &&
        (room.remark === undefined || isScriptKey(room.remark)) &&
        (room.relaxed === undefined ||
          (Array.isArray(room.relaxed) && room.relaxed.every(isScriptKey))) &&
        Array.isArray(room.doors) &&
        room.doors.every(index) &&
        Array.isArray(room.cells) &&
        room.cells.every((cell: unknown) => {
          if (!index(cell) || byCell[cell] !== id + 1 || occupied.has(cell)) {
            return false;
          }
          occupied.add(cell);
          return true;
        }),
    ) &&
    byCell.every((id, cell) => id === 0 || occupied.has(cell)) &&
    record(layout.signs) &&
    cells(layout.signs, length, (id) => integer(id) && !!(layout.rooms as unknown[])[id]) &&
    record(layout.lamps) &&
    cells(
      layout.lamps,
      length,
      (ref) =>
        powerRef(ref) &&
        Object.hasOwn(map.power as object, ref.circuit) &&
        (ref.roomCircuit === undefined || Object.hasOwn(map.power as object, ref.roomCircuit)),
    ) &&
    record(layout.revealed) &&
    Object.entries(layout.revealed).every(([zone, known]) => zones.has(zone) && known === true) &&
    record(layout.spoken) &&
    Object.entries(layout.spoken).every(([key, heard]) => isScriptKey(key) && heard === true)
  );
}

function validWorldTraces(value: unknown, content: ContentRegistry): boolean {
  if (value === undefined) {
    return true;
  }
  if (!record(value) || !record(value.scenes) || !record(value.stories)) {
    return false;
  }
  return (
    [value.scenes, value.stories].every((catalog, kind) =>
      Object.entries(catalog).every(([key, assignment]) => {
        const count =
          kind === 0
            ? Number(Object.hasOwn(content.traces?.scenes ?? {}, key))
            : (content.traces?.stories[key]?.fragments.length ?? 0);
        const site =
          record(assignment) && content.facilities?.find(({ id }) => id === assignment.facility);
        return (
          count > 0 &&
          !!site &&
          record(assignment) &&
          Array.isArray(assignment.levels) &&
          assignment.levels.length === count &&
          assignment.levels.every((id) => site.levels.some((level) => level.id === id))
        );
      }),
    ) &&
    (value.endings === undefined ||
      (record(value.endings) &&
        Object.entries(value.endings).every(
          ([id, ending]) =>
            content.facilities?.some((site) => site.id === id) &&
            (ending === "lift" || ending === "exit" || ending === "none"),
        )))
  );
}

function validTracePlan(value: unknown, facility: string, content: ContentRegistry): boolean {
  if (value === undefined) {
    return true;
  }
  if (
    !record(value) ||
    typeof value.seed !== "string" ||
    !record(value.scenes) ||
    !record(value.stories) ||
    !Array.isArray(value.staff) ||
    (value.ending !== undefined &&
      value.ending !== "lift" &&
      value.ending !== "exit" &&
      value.ending !== "none")
  ) {
    return false;
  }
  const template = content.facilities?.find(({ id }) => id === facility);
  const trace = template?.traces;
  const level = (id: unknown) => template?.levels.some((floor) => floor.id === id) === true;
  const room = (value: unknown) => record(value) && level(value.level) && integer(value.room);
  const ids = new Set<string>();
  return (
    !!trace &&
    value.staff.every((member) => {
      if (
        !record(member) ||
        !isScriptKey(member.id) ||
        ids.has(member.id) ||
        typeof member.job !== "string" ||
        !/^[0-9]+$/u.test(member.job) ||
        typeof member.name !== "string" ||
        typeof member.surname !== "string"
      ) {
        return false;
      }
      const job = trace.staff?.[Number(member.job)];
      ids.add(member.id);
      return (
        !!job &&
        member.clearance === job.clearance &&
        job.fates.some((fate) => fate === member.fate) &&
        room(member.cabin) &&
        room(member.work) &&
        [...(content.traces?.names ?? []), ...(content.traces?.shiftNames ?? [])].some(
          ({ first, last }) =>
            first.some((key) => key === member.name) && last.some((key) => key === member.surname),
        )
      );
    }) &&
    (value.incident === undefined || validIncident(value.incident, ids, level, content)) &&
    Object.entries(value.scenes).every(
      ([id, scenes]) =>
        level(id) &&
        Array.isArray(scenes) &&
        scenes.length <= trace.sceneLimit &&
        scenes.every(
          (scene) =>
            record(scene) &&
            isScriptKey(scene.id) &&
            record(scene.target) &&
            scene.target.facility === facility &&
            Object.hasOwn(content.traces?.scenes ?? {}, scene.id),
        ),
    ) &&
    Object.entries(value.stories).every(
      ([id, levels]) =>
        Object.hasOwn(content.traces?.stories ?? {}, id) &&
        Array.isArray(levels) &&
        levels.length === content.traces?.stories[id]?.fragments.length &&
        levels.every(level),
    )
  );
}

function historicDate(value: unknown): boolean {
  return (
    record(value) &&
    integer(value.year, 1) &&
    integer(value.month, 1) &&
    value.month <= 12 &&
    integer(value.day, 1) &&
    value.day <= daysInMonth(value.year, value.month) &&
    integer(value.hour) &&
    value.hour < 24 &&
    integer(value.minute) &&
    value.minute < 60
  );
}

function validIncident(
  value: unknown,
  staff: ReadonlySet<string>,
  level: (id: unknown) => boolean,
  content: ContentRegistry,
): boolean {
  const rules = content.traces?.incident;
  if (
    !rules ||
    !record(value) ||
    !historicDate(value.start) ||
    (value.scenario !== "breach" && value.scenario !== "service") ||
    !record(value.people) ||
    !Array.isArray(value.pairs) ||
    !Array.isArray(value.events)
  ) {
    return false;
  }
  const people = value.people;
  const paired = new Set<string>();
  let previous = -1;
  return (
    Object.entries(people).every(
      ([id, person]) =>
        staff.has(id) &&
        record(person) &&
        rules.patronymics.some((names) => names.some((key) => key === person.patronymic)),
    ) &&
    value.pairs.every((pair) => {
      if (
        !record(pair) ||
        !isScriptKey(pair.first) ||
        !isScriptKey(pair.second) ||
        pair.first === pair.second ||
        !Object.hasOwn(people, pair.first) ||
        !Object.hasOwn(people, pair.second) ||
        paired.has(pair.first) ||
        paired.has(pair.second)
      ) {
        return false;
      }
      paired.add(pair.first);
      paired.add(pair.second);
      return (
        incidentRelations.some((kind) => kind === pair.relation) &&
        (pair.everyday === undefined || rules.everyday.some(({ id }) => id === pair.everyday)) &&
        rules.emergency.some(({ id }) => id === pair.emergency)
      );
    }) &&
    value.events.every((event) => {
      if (
        !record(event) ||
        !incidentPhases.some((phase) => phase === event.phase) ||
        !integer(event.minute) ||
        event.minute < previous ||
        !level(event.level)
      ) {
        return false;
      }
      previous = event.minute;
      return event.phase === "power" ? isScriptKey(event.circuit) : event.circuit === undefined;
    }) &&
    value.events[0]?.phase === "intrusion" &&
    ["alarm", "defense", "evacuation", "signal"].every(
      (phase) =>
        value.events instanceof Array && value.events.some((event) => event.phase === phase),
    )
  );
}

function staffRef(value: unknown, world: unknown): boolean {
  if (
    !record(value) ||
    !isScriptKey(value.facility) ||
    !isScriptKey(value.id) ||
    !record(world) ||
    !record(world.facilities)
  ) {
    return false;
  }
  const plan = world.facilities[value.facility];
  return (
    record(plan) &&
    record(plan.traces) &&
    Array.isArray(plan.traces.staff) &&
    plan.traces.staff.some((member) => record(member) && member.id === value.id)
  );
}

function dispatches(value: unknown, world: unknown, content: ContentRegistry): boolean {
  const line = (value: unknown) =>
    record(value) &&
    isScriptKey(value.textKey) &&
    value.textKey.startsWith("incident.") &&
    (value.params === undefined ||
      (record(value.params) &&
        Object.values(value.params).every(
          (param) =>
            record(param) &&
            ((param.kind === "staff" &&
              staffRef(param.staff, world) &&
              (param.field === "address" || param.field === "vocative")) ||
              (param.kind === "room" &&
                isScriptKey(param.role) &&
                Object.hasOwn(content.roomRoles ?? {}, param.role)) ||
              (param.kind === "label" && isScriptKey(param.key)) ||
              (param.kind === "location" && isScriptKey(param.id))),
        )));
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (entry) =>
        record(entry) &&
        line(entry) &&
        isScriptKey(entry.id) &&
        isScriptKey(entry.senderKey) &&
        isScriptKey(entry.subjectKey) &&
        historicDate(entry.date) &&
        (entry.sender === undefined || staffRef(entry.sender, world)) &&
        (entry.recipient === undefined || staffRef(entry.recipient, world)) &&
        (entry.informal === undefined || (entry.informal === true && entry.sender !== undefined)) &&
        (entry.quote === undefined || line(entry.quote)),
    )
  );
}

// Only the shape is checked. Conversations are edited as text, so a save may remember a place or
// a line that is gone: lines are skipped when shown, for places see `repairConversation`.
function validConversation(content: ContentRegistry, dialog: Record<string, unknown>): boolean {
  const keys = (value: unknown) =>
    value === undefined || (Array.isArray(value) && value.every(isScriptKey));
  return (
    isScriptKey(dialog.nodeId) &&
    keys(dialog.lines) &&
    keys(dialog.choices) &&
    (dialog.lines === undefined) === (dialog.choices === undefined) &&
    (dialog.history === undefined ||
      (Array.isArray(dialog.history) &&
        dialog.history.every(
          (turn: unknown) =>
            record(turn) &&
            isScriptKey(turn.node) &&
            isScriptKey(turn.choice) &&
            keys(turn.lines) &&
            (turn.handover === undefined ||
              (Array.isArray(turn.handover) &&
                turn.handover.length > 0 &&
                turn.handover.every(
                  (item: unknown) =>
                    record(item) &&
                    isItemTemplateId(item.id) &&
                    !!content.items?.[item.id] &&
                    integer(item.count, 1),
                ))),
        )))
  );
}

/** A conversation stopped in a place that no longer exists starts over. */
function repairConversation(snapshot: unknown, content: ContentRegistry): unknown {
  const core = record(snapshot) && record(snapshot.core) ? snapshot.core : undefined;
  const open = core?.interaction;
  if (!record(snapshot) || !record(open) || open.kind !== "dialog") {
    return snapshot;
  }
  const dialog = content.dialogs?.[open.dialogId as DialogId];
  if (!dialog || typeof open.nodeId !== "string" || Object.hasOwn(dialog.nodes, open.nodeId)) {
    return snapshot;
  }
  const { kind, npcId, dialogId, device } = open;
  return {
    ...snapshot,
    core: {
      ...core,
      interaction: {
        kind,
        npcId,
        dialogId,
        nodeId: dialog.start,
        ...(device !== undefined && { device }),
      },
    },
  };
}

function pdaWear(value: unknown): boolean {
  return (
    record(value) &&
    (value.blood === undefined || value.blood === true) &&
    (value.crack === undefined || value.crack === true) &&
    (value.lostKeys === undefined ||
      (integer(value.lostKeys, 1) && value.lostKeys < 1 << PDA_FUNCTION_KEYS)) &&
    (value.blood === true || value.crack === true || value.lostKeys !== undefined)
  );
}

function readable(value: unknown, world: unknown, content: ContentRegistry): boolean {
  if (!record(value) || !isScriptKey(value.id) || !isScriptKey(value.template)) {
    return false;
  }
  const template = content.traces?.documents[value.template];
  if (!template || (value.params !== undefined && !record(value.params))) {
    return false;
  }
  const device = value.device;
  if (
    device !== undefined &&
    (template.media !== "device" ||
      !record(device) ||
      !integer(device.charge, 1) ||
      device.charge > (typeof device.owner === "string" ? 95 : 20) ||
      (device.inventoryNumber !== undefined &&
        (!integer(device.inventoryNumber, 100_000_000) || device.inventoryNumber > 999_999_999)) ||
      (device.wear !== undefined && !pdaWear(device.wear)) ||
      (device.owner !== undefined &&
        !staffRef(device.owner, world) &&
        !(
          isScriptKey(device.owner) &&
          Array.isArray(value.dispatches) &&
          value.dispatches.some(
            (entry: unknown) => record(entry) && entry.senderKey === device.owner,
          )
        )))
  ) {
    return false;
  }
  if (
    value.dispatches !== undefined &&
    (template.media !== "device" || !dispatches(value.dispatches, world, content))
  ) {
    return false;
  }
  const params = value.params ?? {};
  if (
    Object.keys(params).length !== Object.keys(template.params ?? {}).length ||
    !Object.entries(template.params ?? {}).every(([key, source]) => {
      const param = params[key];
      if (!record(param)) {
        return false;
      }
      switch (source) {
        case "staff":
        case "job":
          return (
            (param.kind === "staff" &&
              param.field === (source === "staff" ? "name" : "job") &&
              staffRef(param.staff, world)) ||
            (param.kind === "literal" && param.value === "—")
          );
        case "room":
          return (
            param.kind === "room" &&
            isScriptKey(param.role) &&
            Object.hasOwn(content.roomRoles ?? {}, param.role)
          );
        case "holder":
          return param.kind === "label" && isScriptKey(param.key);
        case "code":
          return (
            param.kind === "code" &&
            isScriptKey(param.key) &&
            (param.place === undefined || isScriptKey(param.place))
          );
        case "oldCode":
          return param.kind === "literal" && typeof param.value === "string";
      }
    })
  ) {
    return false;
  }
  const fragment = value.fragment;
  return (
    fragment === undefined ||
    (record(fragment) &&
      isScriptKey(fragment.story) &&
      !!content.traces?.stories[fragment.story]?.fragments.some(
        ({ id, document }) => id === fragment.id && document === value.template,
      ))
  );
}

function validTraceLevel(
  value: unknown,
  rooms: number,
  size: number,
  content: ContentRegistry,
  validStaff: (id: unknown) => boolean,
): boolean {
  if (value === undefined) {
    return true;
  }
  const room = (room: unknown) => integer(room) && room < rooms;
  const cell = (cell: unknown) => integer(cell) && cell < size;
  const kinds = ["breach", "fire", "barricade", "looting", "nest", "blackout"];
  return (
    record(value) &&
    (value.routes === undefined ||
      (Array.isArray(value.routes) &&
        value.routes.every(
          (route) =>
            record(route) &&
            validStaff(route.staff) &&
            incidentIntents.some((intent) => intent === route.intent) &&
            incidentOutcomes.some((outcome) => outcome === route.outcome) &&
            cell(route.start) &&
            cell(route.target) &&
            cell(route.end) &&
            integer(route.at) &&
            Array.isArray(route.events) &&
            route.events.every(
              (event) =>
                record(event) &&
                (event.kind === "wound" ||
                  event.kind === "loss" ||
                  event.kind === "trapped" ||
                  event.kind === "reroute") &&
                cell(event.cell) &&
                integer(event.minute) &&
                integer(route.at) &&
                event.minute <= route.at,
            ),
        ))) &&
    (value.departure === undefined || cell(value.departure)) &&
    Array.isArray(value.scenes) &&
    value.scenes.every(
      (scene) =>
        record(scene) &&
        room(scene.room) &&
        isScriptKey(scene.id) &&
        Object.hasOwn(content.traces?.scenes ?? {}, scene.id),
    ) &&
    Array.isArray(value.events) &&
    value.events.every(
      (event) =>
        record(event) &&
        room(event.room) &&
        typeof event.kind === "string" &&
        kinds.includes(event.kind) &&
        (event.cell === undefined || cell(event.cell)),
    ) &&
    Array.isArray(value.fragments) &&
    value.fragments.every(
      (fragment) =>
        record(fragment) &&
        room(fragment.room) &&
        cell(fragment.cell) &&
        isScriptKey(fragment.story) &&
        !!content.traces?.stories[fragment.story]?.fragments.some(({ id }) => id === fragment.id),
    ) &&
    Array.isArray(value.patterns) &&
    value.patterns.every((pattern) => {
      if (
        !record(pattern) ||
        !isScriptKey(pattern.id) ||
        !isScriptKey(pattern.variant) ||
        !content.traces?.patterns[pattern.id]?.texts.some((text) => text === pattern.text)
      ) {
        return false;
      }
      const dep = pattern.dependency;
      return (
        dep === undefined ||
        (record(dep) &&
          isScriptKey(dep.id) &&
          cell(dep.barrier) &&
          cell(dep.holder) &&
          cell(dep.clue) &&
          (dep.method === "power" ||
            dep.method === "key" ||
            (dep.method === "code" &&
              isScriptKey(dep.codeKey) &&
              typeof dep.code === "string" &&
              /^[0-9]{4}$/u.test(dep.code))))
      );
    })
  );
}

function plans(value: unknown, index: Record<string, unknown>, content: ContentRegistry): boolean {
  return (
    value === undefined ||
    (record(value) &&
      Object.entries(value).every(([id, plan]) => {
        const template = content.facilities?.find((template) => template.id === id);
        if (
          !template ||
          !record(plan) ||
          id !== plan.id ||
          typeof plan.mainOn !== "boolean" ||
          !Array.isArray(plan.legacy) ||
          !plan.legacy.every((id) => template.levels.some((level) => level.id === id)) ||
          !record(plan.levels) ||
          !validTracePlan(plan.traces, id, content)
        ) {
          return false;
        }
        const levels = plan.levels;
        return (
          Object.keys(levels).length === template.levels.length &&
          template.levels.every(({ id, zones }) => {
            const level = levels[id];
            return (
              Object.hasOwn(index, id) &&
              record(level) &&
              typeof level.seed === "string" &&
              Array.isArray(level.off) &&
              level.off.every((zone) =>
                (zoneOverride(content, index[id]) ?? zones).some(({ id }) => id === zone),
              )
            );
          })
        );
      }))
  );
}

function exit(
  value: unknown,
  width?: number,
  height?: number,
): value is {
  destination: string;
  position: { x: number; y: number };
} {
  return (
    record(value) &&
    (value.kind === "exit" ||
      value.kind === "up" ||
      value.kind === "down" ||
      value.kind === "overworld" ||
      value.kind === "site" ||
      value.kind === "lift") &&
    (value.powered === undefined || powerRef(value.powered)) &&
    typeof value.destination === "string" &&
    point(value.position, width, height) &&
    point(value.arrival)
  );
}

function worldSource(value: unknown, id: string, content: ContentRegistry): boolean {
  const tile = (index: unknown) => integer(index) && !!content.tiles[index];
  const optionalActivity = (value: unknown) =>
    value === undefined || activities.some((activity) => activity === value);
  if (!record(value)) {
    return false;
  }
  if (value.kind === "map") {
    const map = value.map;
    if (!(
      record(map) &&
      map.id === id &&
      lighting(map.lighting) &&
      integer(map.width, 1) &&
      integer(map.height, 1) &&
      tile(map.background) &&
      Array.isArray(map.areas) &&
      Array.isArray(map.features) &&
      (map.actors === undefined ||
        (Array.isArray(map.actors) &&
          map.actors.every((spawn) => record(spawn) && optionalActivity(spawn.activity))))
    )) {
      return false;
    }
    validateMapScripts(content, map as unknown as LocationMap);
    return true;
  }
  const generated = value.kind === "maze" || value.kind === "facility";
  const theme =
    generated &&
    typeof value.theme === "string" &&
    content.generationThemes &&
    Object.hasOwn(content.generationThemes, value.theme) &&
    content.generationThemes[value.theme];
  return (
    (value.kind === "caves" || value.kind === "rooms" || generated) &&
    (!generated || (!!theme && integer(value.depth, 1) && Number(value.depth) <= 20)) &&
    (value.kind !== "maze" ||
      (integer(value.passageWidth, 1) &&
        value.passageWidth <= 4 &&
        integer(value.deadEndRemoval) &&
        value.deadEndRemoval <= 100 &&
        integer(value.rooms) &&
        value.rooms <= 100)) &&
    (value.kind !== "facility" ||
      ((value.layout === "laboratory" || value.layout === "ship") &&
        integer(value.width, 35) &&
        integer(value.height, value.layout === "ship" ? 24 : Number(value.depth) > 1 ? 54 : 40) &&
        !!theme &&
        !!theme.rooms?.length &&
        value.door !== undefined &&
        (value.code === undefined ||
          (record(value.code) &&
            typeof value.code.key === "string" &&
            content.doorCodes?.[value.code.key]?.length === 4 &&
            Array.isArray(value.code.terminals) &&
            value.code.terminals.length > 0 &&
            value.code.terminals.every(
              (id) => typeof id === "string" && Object.hasOwn(content.terminals ?? {}, id),
            ))))) &&
    integer(value.width, 24) &&
    integer(value.height, 24) &&
    tile(value.floor) &&
    tile(value.wall) &&
    (value.bedrock === undefined ||
      ((value.kind === "rooms" || value.kind === "facility") && tile(value.bedrock))) &&
    (value.lamp === undefined ||
      ((value.kind === "rooms" || value.kind === "facility") &&
        typeof value.lamp === "number" &&
        tile(value.lamp) &&
        content.tiles[value.lamp]?.passable === true &&
        content.tiles[value.lamp]?.transparent === true &&
        !!content.tiles[value.lamp]?.light)) &&
    Array.isArray(value.population) &&
    value.population.every(
      (spawn) =>
        record(spawn) &&
        typeof spawn.templateId === "string" &&
        Object.hasOwn(content.creatures, spawn.templateId) &&
        integer(spawn.count) &&
        optionalActivity(spawn.activity) &&
        (spawn.cluster === undefined || spawn.cluster === true),
    ) &&
    (value.door === undefined ||
      (record(value.door) && tile(value.door.openTile) && tile(value.door.closedTile)))
  );
}

function validHack(session: Record<string, unknown>, content: ContentRegistry): boolean {
  const { secret, hintKey, blocks, alarm, limit, tried, warm, used, outcome } = session;
  return (
    isDumpWord(secret) &&
    isScriptKey(hintKey) &&
    Array.isArray(blocks) &&
    blocks.length === DUMP_BLOCKS &&
    blocks.every(validBlock) &&
    blocks.some(({ words }) => words.some(({ word }) => word === secret)) &&
    integer(limit, 1) &&
    integer(alarm) &&
    alarm <= limit &&
    (outcome === undefined || outcome === "success" || outcome === "failed") &&
    (outcome === "failed") === alarm >= limit &&
    (warm === undefined || (integer(warm) && warm < DUMP_BLOCKS)) &&
    (tried === undefined ||
      (Array.isArray(tried) && tried.every((word) => isDumpWord(word) && word !== secret))) &&
    (used === undefined ||
      (record(used) &&
        Object.entries(used).every(
          ([id, count]) =>
            integer(count, 1) &&
            (content.hackPrograms ?? []).some(
              (program) => program.id === id && count <= program.uses,
            ),
        )))
  );
}

function validDamageCause(value: unknown, content: ContentRegistry): boolean {
  if (!record(value)) {
    return false;
  }
  const item = (id: unknown) => isItemTemplateId(id) && !!content.items?.[id];
  const weapon = value.weapon === undefined || item(value.weapon);
  switch (value.kind) {
    case "attack":
      return (
        weapon &&
        (value.creature === undefined ||
          (typeof value.creature === "string" && Object.hasOwn(content.creatures, value.creature)))
      );
    case "blast":
      return (
        weapon &&
        (value.explosive === undefined ||
          item(value.explosive) ||
          (typeof value.explosive === "string" &&
            !!content.objects &&
            Object.hasOwn(content.objects, value.explosive)))
      );
    case "effect":
      return (
        item(value.id) ||
        (isEffectId(value.id) && !!content.effects?.[value.id]) ||
        (isPsiAbilityId(value.id) && !!content.psiAbilities?.[value.id])
      );
    default:
      return false;
  }
}

function validStatistics(value: unknown, content: ContentRegistry): boolean {
  if (!record(value)) {
    return false;
  }
  const {
    steps,
    saves,
    doors,
    damageDealt,
    damageTaken,
    shots,
    itemsUsed,
    kills,
    strongest,
    strongestHit,
    death,
  } = value;
  const item = (id: string) => isItemTemplateId(id) && !!content.items?.[id];
  return (
    integer(steps) &&
    integer(saves) &&
    // Migrations check older saves too, before anybody counted the doors.
    (doors === undefined || integer(doors)) &&
    integer(damageDealt) &&
    integer(damageTaken) &&
    record(shots) &&
    Object.entries(shots).every(
      ([id, shot]) =>
        isItemTemplateId(id) &&
        content.items?.[id]?.kind === "ranged" &&
        record(shot) &&
        integer(shot.fired, 1) &&
        integer(shot.hit) &&
        shot.hit <= shot.fired,
    ) &&
    record(itemsUsed) &&
    Object.entries(itemsUsed).every(([id, count]) => item(id) && integer(count, 1)) &&
    record(kills) &&
    Object.entries(kills).every(
      ([id, count]) => Object.hasOwn(content.creatures, id) && integer(count, 1),
    ) &&
    (strongest === undefined ||
      (record(strongest) &&
        typeof strongest.creature === "string" &&
        Object.hasOwn(kills, strongest.creature) &&
        integer(strongest.health))) &&
    (strongestHit === undefined ||
      (record(strongestHit) &&
        integer(strongestHit.amount, 1) &&
        strongestHit.amount <= damageDealt &&
        validDamageCause(strongestHit.cause, content))) &&
    (death === undefined || validDamageCause(death, content))
  );
}

function validRadio(value: unknown): boolean {
  return (
    record(value) &&
    radioBands.some((id) => id === value.band) &&
    integer(value.step) &&
    Array.isArray(value.heard) &&
    value.heard.every(isScriptKey) &&
    new Set(value.heard).size === value.heard.length &&
    (value.caught === undefined ||
      (Array.isArray(value.caught) &&
        value.caught.every(isScriptKey) &&
        new Set(value.caught).size === value.caught.length &&
        value.heard.every((id) => (value.caught as unknown[]).includes(id))))
  );
}

function validDealings(value: unknown, content: ContentRegistry): boolean {
  return (
    record(value) &&
    Object.entries(value).every(([faction, dealings]) => {
      let latest = 0;
      return (
        isKnownFaction(content, faction) &&
        Array.isArray(dealings) &&
        dealings.length <= DEALINGS_LIMIT &&
        dealings.every((dealing: unknown) => {
          if (
            !record(dealing) ||
            !record(dealing.reason) ||
            !integer(dealing.at, latest) ||
            !integer(dealing.delta, MIN_REPUTATION * 2) ||
            dealing.delta > MAX_REPUTATION * 2
          ) {
            return false;
          }
          latest = dealing.at;
          const { type, who, textKey } = dealing.reason;
          return type === "words"
            ? isScriptKey(textKey)
            : (type === "attack" || type === "kill") &&
                (who === undefined ||
                  (typeof who === "string" && Object.hasOwn(content.creatures, who)));
        })
      );
    })
  );
}

function validSnapshot(value: unknown, content: ContentRegistry): value is GameSnapshot {
  if (!record(value) || !record(value.core) || !Array.isArray(value.locations)) {
    return false;
  }
  const { core } = value;
  const { time, playerId, nextId, activeLocationId, rng, meta, log, world } = core;
  if (
    !record(meta) ||
    !validStatistics(core.statistics, content) ||
    (core.fullbright !== undefined && core.fullbright !== true) ||
    (core.factions !== undefined &&
      (!record(core.factions) ||
        !Object.entries(core.factions).every(
          ([id, value]) =>
            isKnownFaction(content, id) &&
            integer(value, MIN_REPUTATION) &&
            value <= MAX_REPUTATION,
        ))) ||
    (core.dealings !== undefined && !validDealings(core.dealings, content)) ||
    (core.flags !== undefined &&
      (!record(core.flags) ||
        !Object.entries(core.flags).every(
          ([key, value]) => isScriptKey(key) && isFlagValue(value),
        ))) ||
    (core.radio !== undefined && !validRadio(core.radio)) ||
    (core.firedTriggers !== undefined &&
      (!record(core.firedTriggers) ||
        !Object.entries(core.firedTriggers).every(
          ([key, value]) => value === true && isFiredTriggerSlot(key),
        ))) ||
    (core.attackedSurrendered !== undefined && core.attackedSurrendered !== true) ||
    typeof meta.worldSeed !== "string" ||
    (meta.cheats !== undefined && meta.cheats !== true) ||
    !integer(time) ||
    !integer(playerId, 1) ||
    !integer(nextId, playerId + 1) ||
    (core.recentThreats !== undefined &&
      (!record(core.recentThreats) ||
        !Object.entries(core.recentThreats).every(
          ([id, turns]) =>
            String(Number(id)) === id &&
            integer(Number(id), 1) &&
            Number(id) < nextId &&
            integer(turns, 1) &&
            turns <= THREAT_NOTICE_COOLDOWN_TURNS,
        ))) ||
    typeof activeLocationId !== "string" ||
    !Array.isArray(rng) ||
    rng.length !== 4 ||
    !rng.every((word) => integer(word) && word <= 0xffffffff) ||
    !rng.some(Boolean) ||
    !Array.isArray(log) ||
    !log.every(
      (entry) =>
        record(entry) &&
        typeof entry.key === "string" &&
        integer(entry.at) &&
        record(entry.params) &&
        (entry.kind === undefined || isLogKind(entry.kind)) &&
        (entry.place === undefined || isScriptKey(entry.place)),
    )
  ) {
    return false;
  }
  if (
    core.quests !== undefined &&
    (!record(core.quests) ||
      !Object.entries(core.quests).every(([id, quest]) => {
        if (
          !record(quest) ||
          !validQuestStage(content, id, quest.stage) ||
          (quest.status !== "active" && quest.status !== "done" && quest.status !== "failed") ||
          !integer(quest.startedAt) ||
          quest.startedAt > time ||
          !integer(quest.read) ||
          !Array.isArray(quest.entries) ||
          !quest.entries.length ||
          quest.read > quest.entries.length ||
          (quest.source !== undefined && !validQuestSource(quest.source))
        ) {
          return false;
        }
        const seen = new Set<string>();
        let latest = quest.startedAt;
        return quest.entries.every((entry) => {
          if (
            !record(entry) ||
            !isScriptKey(entry.textKey) ||
            seen.has(entry.textKey) ||
            !integer(entry.at, latest) ||
            entry.at > time ||
            (entry.mark !== undefined && entry.mark !== "done" && entry.mark !== "failed")
          ) {
            return false;
          }
          seen.add(entry.textKey);
          latest = entry.at;
          return true;
        });
      }))
  ) {
    return false;
  }
  if (
    core.people !== undefined &&
    (!record(core.people) ||
      !Object.entries(core.people).every(([person, facts]) => {
        const known = content.people?.[person as `person.${string}`]?.facts;
        return (
          !!known &&
          Array.isArray(facts) &&
          facts.every((fact) => typeof fact === "string" && Object.hasOwn(known, fact)) &&
          new Set(facts).size === facts.length
        );
      }))
  ) {
    return false;
  }
  if (
    core.knownZones !== undefined &&
    (!record(core.knownZones) ||
      !Object.entries(core.knownZones).every(([templateId, ids]) => {
        const zones = bodyZones(content, { templateId: templateId as `${string}.${string}` });
        return (
          Array.isArray(ids) &&
          ids.every((id) => zones.some((zone) => zone.id === id)) &&
          new Set(ids).size === ids.length
        );
      }))
  ) {
    return false;
  }
  const locations = new Set<string>();
  const entities = new Set<number>();
  const namedEntities = new Map<string, { id: number; location?: string }>();
  const offstage = record(world) ? world.offstage : undefined;
  const pending: Record<string, unknown> = {};
  if (offstage !== undefined) {
    if (!record(offstage)) {
      return false;
    }
    for (const [tag, waiting] of Object.entries(offstage)) {
      if (
        !record(waiting) ||
        !integer(waiting.since) ||
        waiting.since > time ||
        !record(waiting.entity) ||
        waiting.entity.tag !== tag ||
        !integer(waiting.entity.id, 1) ||
        !record(waiting.entity.actor) ||
        waiting.entity.position !== undefined ||
        Object.hasOwn(pending, waiting.entity.id)
      ) {
        return false;
      }
      pending[waiting.entity.id] = waiting.entity;
    }
  }
  let playerFound = false;
  const addId = (id: unknown) => {
    if (!integer(id, 1) || id >= nextId || entities.has(id)) {
      return false;
    }
    entities.add(id);
    return true;
  };
  function badgeCopies(value: unknown): boolean {
    if (!Array.isArray(value)) {
      return false;
    }
    const codes = new Set<string>();
    for (const copy of value) {
      if (
        !record(copy) ||
        !staffRef(copy, world) ||
        !integer(copy.revision) ||
        typeof copy.barcode !== "string" ||
        !decodeBadge(copy.barcode)
      ) {
        return false;
      }
      const key = copy.revision + ":" + copy.barcode;
      if (codes.has(key)) {
        return false;
      }
      codes.add(key);
    }
    return true;
  }
  function item(data: unknown): boolean {
    if (!record(data) || !isItemTemplateId(data.templateId) || !integer(data.count, 1)) {
      return false;
    }
    const template = content.items?.[data.templateId];
    return (
      !!template &&
      (data.staff === undefined || staffRef(data.staff, world)) &&
      (data.readable === undefined ||
        (!template.stackable && readable(data.readable, world, content))) &&
      (data.badgeCopies === undefined ||
        (template.kind === "misc" &&
          template.badgeCopier === true &&
          !template.stackable &&
          badgeCopies(data.badgeCopies))) &&
      (data.protectedBadge === undefined ||
        (data.protectedBadge === true &&
          data.staff !== undefined &&
          data.templateId === content.traces?.materials.badge)) &&
      (data.charred === undefined ||
        (data.charred === true && data.templateId === content.traces?.materials.badge)) &&
      (data.access === undefined || (!template.stackable && isScriptKey(data.access))) &&
      (data.lit === undefined || (data.lit === true && !!template.light)) &&
      (data.age === undefined ||
        (("weapon" in template || !!ordnanceOf(template)) &&
          integer(data.age, 1) &&
          data.age <= MAX_AGE)) &&
      data.channel === undefined &&
      (template.stackable || data.count === 1) &&
      (data.fittings === undefined ||
        (template.kind === "ranged" &&
          Array.isArray(data.fittings) &&
          data.fittings.length > 0 &&
          data.fittings.every(isItemTemplateId) &&
          fittedRight(content, data.templateId, data.fittings))) &&
      (data.loaded === undefined ||
        (template.kind === "ranged" &&
          integer(data.loaded) &&
          data.loaded <=
            fittedWeapon(content, template.weapon, {
              fittings: Array.isArray(data.fittings) ? data.fittings.filter(isItemTemplateId) : [],
            }).capacity))
    );
  }
  const waitingRoom = {
    id: "",
    width: 1,
    height: 1,
    tiles: new Uint16Array(1),
    explored: new Uint8Array(1),
    entities: pending,
  };
  const maps: readonly unknown[] = offstage ? [...value.locations, waitingRoom] : value.locations;
  for (const map of maps) {
    if (
      !record(map) ||
      typeof map.id !== "string" ||
      locations.has(map.id) ||
      !integer(map.width, 1) ||
      !integer(map.height, 1) ||
      !(map.tiles instanceof Uint16Array) ||
      !(map.explored instanceof Uint8Array) ||
      map.tiles.length !== map.width * map.height ||
      map.explored.length !== map.tiles.length ||
      map.explored.some((known) => known > 2) ||
      !lighting(map.lighting) ||
      (map.rememberedTiles !== undefined &&
        (!(map.rememberedTiles instanceof Uint16Array) ||
          map.rememberedTiles.length !== map.tiles.length ||
          map.rememberedTiles.some((tile) => !content.tiles[tile]))) ||
      map.tiles.some((tile) => !content.tiles[tile]) ||
      !record(map.entities) ||
      (map.lastSimulatedAt !== undefined &&
        (!integer(map.lastSimulatedAt) || map.lastSimulatedAt > time))
    ) {
      return false;
    }
    const { width, height } = map;
    const explored = map.explored;
    if (
      !cells(
        map.rememberedPower,
        explored.length,
        (value, cell) => explored[cell] === 1 && validPowerMemory(value, content),
      )
    ) {
      return false;
    }
    if (map !== waitingRoom) {
      locations.add(map.id);
    }
    if (
      map.scheduled !== undefined &&
      (!record(map.scheduled) ||
        !Object.entries(map.scheduled).every(
          ([key, action]) =>
            String(Number(key)) === key &&
            addId(Number(key)) &&
            record(action) &&
            action.type === "explode" &&
            integer(action.at, time + 1) &&
            integer(action.source, 1) &&
            action.source < nextId &&
            point(action.position, width, height) &&
            (action.item === undefined ||
              (isItemTemplateId(action.item) && !!content.items?.[action.item]?.explosion)) &&
            record(action.blast) &&
            validBlast(action.blast as unknown as BlastProfile) &&
            (action.dud === undefined || (action.dud === true && action.item !== undefined)) &&
            (action.age === undefined || (integer(action.age, 1) && action.age <= MAX_AGE)),
        ))
    ) {
      return false;
    }
    if (
      map.mines !== undefined &&
      (!record(map.mines) ||
        !Object.entries(map.mines).every(
          ([key, mine]) =>
            String(Number(key)) === key &&
            addId(Number(key)) &&
            record(mine) &&
            isItemTemplateId(mine.templateId) &&
            ordnanceOf(content.items?.[mine.templateId]) === "mine" &&
            point(mine.position, width, height) &&
            (mine.owner === undefined || (integer(mine.owner, 1) && mine.owner < nextId)) &&
            (mine.age === undefined || (integer(mine.age, 1) && mine.age <= MAX_AGE)) &&
            (mine.noticed === undefined || mine.noticed === true) &&
            (mine.tries === undefined || integer(mine.tries, 1)) &&
            integer(mine.laidAt) &&
            mine.laidAt <= time,
        ))
    ) {
      return false;
    }
    if (
      !cells(
        map.leaks,
        explored.length,
        (value) => record(value) && integer(value.at, 0) && integer(value.left, 1),
      )
    ) {
      return false;
    }
    if (
      map.devices !== undefined &&
      (!record(map.devices) ||
        !Object.entries(map.devices).every(
          ([key, device]) =>
            String(Number(key)) === key &&
            addId(Number(key)) &&
            record(device) &&
            isItemTemplateId(device.templateId) &&
            !!content.items?.[device.templateId]?.throwable &&
            content.items[device.templateId]?.throwable?.effect.kind !== "blast" &&
            content.items[device.templateId]?.throwable?.effect.kind !== "noise" &&
            point(device.position, width, height) &&
            integer(device.startedAt) &&
            device.startedAt <= time,
        ))
    ) {
      return false;
    }
    const occupied = new Set<number>();
    const partySizes = new Map<number, number>();
    for (const [key, entity] of Object.entries(map.entities)) {
      if (!record(entity) || String(entity.id) !== key || !addId(entity.id)) {
        return false;
      }
      const position = entity.position;
      const actor = entity.actor;
      const group = entity.npcGroup;
      if (
        group !== undefined &&
        (!actor ||
          !record(group) ||
          !isScriptKey(group.id) ||
          !integer(group.rank) ||
          !integer(group.postRadius) ||
          (group.protects !== undefined && group.protects !== true) ||
          (group.seeksProtection !== undefined && group.seeksProtection !== true))
      ) {
        return false;
      }
      const validCircuit = (ref: unknown) =>
        powerRef(ref) &&
        ((ref.circuit === "main" && record(map.facility)) ||
          (record(map.power) && Object.hasOwn(map.power, ref.circuit)));
      if (
        (entity.powered !== undefined && !validCircuit(entity.powered)) ||
        (entity.controls !== undefined && (!entity.object || !validCircuit(entity.controls))) ||
        (entity.schematic !== undefined &&
          (!entity.object || !record(map.facility) || !isScriptKey(entity.schematic)))
      ) {
        return false;
      }
      if (entity.soot !== undefined && (entity.soot !== true || !entity.object)) {
        return false;
      }
      const companion = entity.companion;
      if (companion !== undefined) {
        if (
          !content.party ||
          !actor ||
          !record(companion) ||
          !integer(companion.leaderId, 1) ||
          companion.leaderId === entity.id ||
          (companion.friendlyHits !== undefined &&
            (!integer(companion.friendlyHits, 1) ||
              companion.friendlyHits >= content.party.friendlyHits)) ||
          (companion.lastSpeech !== undefined &&
            (!record(companion.lastSpeech) ||
              !Object.entries(companion.lastSpeech).every(
                ([key, value]) =>
                  partySituations.some((situation) => situation === key) &&
                  integer(value) &&
                  value <= time,
              )))
        ) {
          return false;
        }
        const leader = map.entities[companion.leaderId];
        const size = (partySizes.get(companion.leaderId) ?? 0) + 1;
        if (
          !record(leader) ||
          !leader.actor ||
          leader.companion ||
          size > content.party.limit ||
          !record(entity.health) ||
          !record(entity.brain) ||
          (!point(position, width, height) &&
            !(position === undefined && record(world) && world.overworld === map.id))
        ) {
          return false;
        }
        partySizes.set(companion.leaderId, size);
      }
      if (
        entity.activity !== undefined &&
        (!actor || !activities.some((activity) => activity === entity.activity))
      ) {
        return false;
      }
      if (
        (entity.staff !== undefined && !staffRef(entity.staff, world)) ||
        (entity.readable !== undefined && !readable(entity.readable, world, content)) ||
        (entity.recordedMail !== undefined &&
          (!entity.terminal || !dispatches(entity.recordedMail, world, content))) ||
        (entity.camera !== undefined &&
          (!entity.object ||
            !!actor ||
            !record(entity.camera) ||
            !integer(entity.camera.channel, 1) ||
            !integer(entity.camera.angle) ||
            entity.camera.angle >= 360 ||
            (entity.camera.seen !== undefined &&
              (!record(entity.camera.seen) ||
                Object.entries(entity.camera.seen).some(
                  ([cell, tile]) =>
                    String(Number(cell)) !== cell ||
                    !integer(Number(cell)) ||
                    Number(cell) >= explored.length ||
                    !integer(tile) ||
                    !content.tiles[tile],
                ))))) ||
        (entity.container !== undefined &&
          (entity.container !== true || !!actor || !entity.object || !record(entity.inventory))) ||
        (entity.tetherZone !== undefined && (!actor || !isScriptKey(entity.tetherZone)))
      ) {
        return false;
      }
      if (
        entity.lightSource !== undefined &&
        (!record(entity.lightSource) || !validLight(entity.lightSource as unknown as LightSource))
      ) {
        return false;
      }
      if (actor && entity.tag !== undefined && entity.id !== playerId) {
        if (!isScriptKey(entity.tag) || !integer(entity.id, 1) || namedEntities.has(entity.tag)) {
          return false;
        }
        namedEntities.set(entity.tag, {
          id: entity.id,
          ...(map !== waitingRoom ? { location: map.id } : {}),
        });
      }
      const merchant = entity.merchant;
      if (merchant !== undefined) {
        if (!actor || !record(merchant) || typeof merchant.templateId !== "string") {
          return false;
        }
        const shop = content.trade?.merchants[merchant.templateId as `merchant.${string}`];
        if (
          !shop ||
          (merchant.stockedPeriod !== undefined &&
            (!integer(merchant.stockedPeriod) ||
              merchant.stockedPeriod > Math.floor(time / shop.period)))
        ) {
          return false;
        }
      }
      if (
        entity.talker !== undefined &&
        (!actor ||
          typeof entity.talker !== "string" ||
          !Object.hasOwn(content.dialogs ?? {}, entity.talker))
      ) {
        return false;
      }
      if (
        entity.lastBark !== undefined &&
        (!actor || typeof entity.lastBark !== "string" || entity.lastBark.length > 80)
      ) {
        return false;
      }
      const combat = entity.combat;
      if (
        combat !== undefined &&
        (!record(combat) ||
          (combat.busyUntil !== undefined && !integer(combat.busyUntil)) ||
          (combat.reloadItem !== undefined && !integer(combat.reloadItem, 1)) ||
          (combat.aim !== undefined &&
            (!record(combat.aim) ||
              !integer(combat.aim.target, 1) ||
              combat.aim.target >= nextId ||
              combat.aim.target === entity.id ||
              (combat.aim.stacks !== 1 && combat.aim.stacks !== 2) ||
              (combat.aim.position !== undefined && !point(combat.aim.position, width, height)))) ||
          (combat.preparation !== undefined &&
            (!record(combat.preparation) ||
              !Array.isArray(combat.preparation.cells) ||
              combat.preparation.cells.length < 1 ||
              !combat.preparation.cells.every((cell) => point(cell, width, height)))) ||
          (combat.morale !== undefined &&
            combat.morale !== "flee" &&
            combat.morale !== "surrender" &&
            combat.morale !== "enrage") ||
          (combat.parley !== undefined &&
            (!record(combat.parley) ||
              !integer(combat.parley.since) ||
              combat.parley.since > time ||
              (combat.parley.searched !== undefined && combat.parley.searched !== true) ||
              (combat.parley.spared !== undefined && combat.parley.spared !== true) ||
              (combat.parley.recovered !== undefined &&
                (combat.parley.recovered !== true || combat.parley.spared !== true)) ||
              (combat.parley.spared
                ? combat.morale !== undefined
                : combat.morale !== "surrender"))) ||
          (combat.fleeUntil !== undefined &&
            (combat.morale !== "flee" || !integer(combat.fleeUntil))) ||
          (combat.exposed !== undefined && combat.exposed !== true) ||
          (combat.evaded !== undefined && combat.evaded !== true) ||
          (combat.staggered !== undefined && combat.staggered !== true) ||
          (combat.victoryAwarded !== undefined && combat.victoryAwarded !== true))
      ) {
        return false;
      }
      if (position !== undefined && !point(position, width, height)) {
        return false;
      }
      if (actor !== undefined) {
        if (
          !record(actor) ||
          !integer(actor.nextActAt) ||
          typeof entity.templateId !== "string" ||
          !Object.hasOwn(content.creatures, entity.templateId)
        ) {
          return false;
        }
        if (
          record(combat) &&
          combat.preparation !== undefined &&
          !content.creatures[entity.templateId as `${string}.${string}`]?.specialAttack
        ) {
          return false;
        }
        if (point(position, width, height)) {
          const index = position.y * width + position.x;
          if (occupied.has(index)) {
            return false;
          }
          occupied.add(index);
        }
      } else if (combat !== undefined) {
        return false;
      }
      if (Number(key) === playerId) {
        if (map.id !== activeLocationId || !record(actor) || !position) {
          return false;
        }
        playerFound = true;
      }
      const floor = entity.item;
      if (
        floor !== undefined &&
        (!record(floor) || floor.id !== entity.id || !position || !!actor || !item(floor))
      ) {
        return false;
      }
      const inventory = entity.inventory;
      if (
        inventory !== undefined &&
        (!record(inventory) ||
          !Array.isArray(inventory.items) ||
          !(inventory.items as unknown[]).every(
            (entry) => record(entry) && item(entry) && addId(entry.id),
          ))
      ) {
        return false;
      }
      if (
        entity.equipment !== undefined &&
        (!record(entity.equipment) ||
          !Object.entries(entity.equipment).every(
            ([slot, id]) =>
              isEquipSlot(slot) &&
              record(inventory) &&
              Array.isArray(inventory.items) &&
              (inventory.items as unknown[]).some((entry) => record(entry) && entry.id === id),
          ))
      ) {
        return false;
      }
      if (record(combat) && combat.reloadItem !== undefined) {
        if (
          !record(entity.equipment) ||
          entity.equipment.hand !== combat.reloadItem ||
          !record(inventory) ||
          !Array.isArray(inventory.items)
        ) {
          return false;
        }
        const gun = (inventory.items as unknown[]).find(
          (entry) => record(entry) && entry.id === combat.reloadItem,
        );
        if (!record(gun) || !isItemTemplateId(gun.templateId)) {
          return false;
        }
        const template = content.items?.[gun.templateId];
        if (
          template?.kind !== "ranged" ||
          template.weapon.reloadMode !== "staged" ||
          (typeof gun.loaded === "number" &&
            gun.loaded >=
              fittedWeapon(content, template.weapon, {
                fittings: Array.isArray(gun.fittings) ? gun.fittings.filter(isItemTemplateId) : [],
              }).capacity)
        ) {
          return false;
        }
      }
      if (
        entity.bleeding !== undefined &&
        (!record(entity.bleeding) ||
          !integer(entity.bleeding.nextAt) ||
          !integer(entity.bleeding.until))
      ) {
        return false;
      }
      const effects = entity.effects;
      if (
        effects !== undefined &&
        (!Array.isArray(effects) ||
          !(effects as unknown[]).every(
            (effect) =>
              record(effect) &&
              typeof effect.effectId === "string" &&
              integer(effect.expiresAt) &&
              integer(effect.stacks, 1) &&
              validWound(effect, entity.templateId, content) &&
              (effect.nextTickAt === undefined || integer(effect.nextTickAt)),
          ))
      ) {
        return false;
      }
      const needs = entity.needs;
      if (needs !== undefined) {
        const rules = content.needs;
        if (
          entity.id !== playerId ||
          !rules ||
          !record(needs) ||
          !integer(needs.satiety) ||
          needs.satiety > rules.satiety.maximum ||
          !integer(needs.rest) ||
          needs.rest > rules.rest.maximum
        ) {
          return false;
        }
        const gauges = { satiety: needs.satiety, rest: needs.rest };
        for (const gauge of needGauges) {
          const active = Array.isArray(effects)
            ? effects.filter(
                (effect) =>
                  record(effect) &&
                  isEffectId(effect.effectId) &&
                  content.effects?.[effect.effectId]?.need === gauge,
              )
            : [];
          const expected = needStage(rules, gauges, gauge)?.effect;
          if (
            active.length !== (expected ? 1 : 0) ||
            (expected &&
              (active[0]?.effectId !== expected ||
                active[0].stacks !== 1 ||
                active[0].expiresAt !== Number.MAX_SAFE_INTEGER))
          ) {
            return false;
          }
        }
      }
      if (
        entity.health !== undefined &&
        (!record(entity.health) || !integer(entity.health.hp, 1))
      ) {
        return false;
      }
      if (
        entity.brain !== undefined &&
        (!record(entity.brain) ||
          typeof entity.brain.profileId !== "string" ||
          !content.brains?.[entity.brain.profileId as `brain.${string}`] ||
          !record(entity.brain.memory) ||
          !acousticMemory(entity.brain.memory, width, height, time) ||
          !tacticalMemory(entity.brain.memory, width, height, nextId) ||
          (entity.brain.memory.lostInSmokeAt !== undefined &&
            (!integer(entity.brain.memory.lostInSmokeAt) ||
              entity.brain.memory.lostInSmokeAt > time)))
      ) {
        return false;
      }
      if (
        entity.psi !== undefined &&
        (!record(entity.psi) ||
          !integer(entity.psi.points) ||
          !integer(entity.psi.recovery) ||
          (entity.psi.recoveryFraction !== undefined &&
            (!integer(entity.psi.recoveryFraction, 1) || entity.psi.recoveryFraction >= 100)))
      ) {
        return false;
      }
      if (
        entity.progression !== undefined &&
        (!record(entity.progression) ||
          !integer(entity.progression.xp) ||
          !Array.isArray(entity.progression.allocation) ||
          !entity.progression.allocation.every(isAttribute) ||
          !Array.isArray(entity.progression.visited) ||
          !entity.progression.visited.every((id) => typeof id === "string"))
      ) {
        return false;
      }
    }
    if (
      map.corpses !== undefined &&
      (!record(map.corpses) ||
        !Object.entries(map.corpses).every(
          ([id, corpse]) =>
            String(Number(id)) === id &&
            addId(Number(id)) &&
            record(corpse) &&
            point(corpse.position, width, height) &&
            (corpse.staff === undefined || staffRef(corpse.staff, world)) &&
            (corpse.skeleton === undefined || corpse.skeleton === true) &&
            (corpse.charred === undefined || corpse.charred === true) &&
            (corpse.leak === undefined ||
              (record(corpse.leak) &&
                bloodColor(corpse.leak.color) &&
                integer(corpse.leak.remaining, 1) &&
                integer(corpse.leak.nextAt))),
        ))
    ) {
      return false;
    }
    const { tiles } = map;
    if (!facilityMap(map, world, content, tiles.length)) {
      return false;
    }
    if (
      !cells(map.blood, tiles.length, cellBlood) ||
      !cells(map.soot, tiles.length, (stain) => stain === true) ||
      !cells(
        map.smoke,
        tiles.length,
        (smoke) =>
          record(smoke) &&
          integer(smoke.density, 1) &&
          smoke.density <= SMOKE_MAX_DENSITY &&
          integer(smoke.until, 1) &&
          smoke.until - time <= SMOKE_DURATION,
      ) ||
      !cells(map.terrainDamage, tiles.length, (damage) => integer(damage, 1)) ||
      !cells(
        map.doors,
        tiles.length,
        (door, index) =>
          record(door) &&
          typeof door.open === "boolean" &&
          (door.powered === undefined || powerRef(door.powered)) &&
          (door.gate === undefined || door.gate === true) &&
          (door.access === undefined || isScriptKey(door.access)) &&
          (door.badgeLock === undefined ||
            (record(door.badgeLock) &&
              door.locked === true &&
              door.access === undefined &&
              door.codeLock === undefined &&
              integer(door.badgeLock.room) &&
              record(map.facility) &&
              Array.isArray(map.facility.rooms) &&
              map.facility.rooms[door.badgeLock.room]?.doors.includes(index) &&
              (door.badgeLock.inspected === undefined || door.badgeLock.inspected === true) &&
              (door.badgeLock.denied === undefined ||
                (Array.isArray(door.badgeLock.denied) &&
                  door.badgeLock.denied.every((n: unknown) => integer(n, 1) && n <= 1023) &&
                  new Set(door.badgeLock.denied).size === door.badgeLock.denied.length)))) &&
          (door.locked === undefined || (door.locked === true && !door.open)) &&
          (door.duringHours === undefined ||
            (record(door.hours) && typeof door.duringHours === "boolean")) &&
          (door.codeFailures === undefined ||
            (record(door.codeLock) &&
              !!lockoutOf(content, door.codeLock) &&
              integer(door.codeFailures, 1) &&
              door.codeFailures < lockoutOf(content, door.codeLock)!.failures)) &&
          (door.codeLockedUntil === undefined ||
            (record(door.codeLock) &&
              !!lockoutOf(content, door.codeLock) &&
              integer(door.codeLockedUntil, 1))) &&
          integer(door.openTile) &&
          integer(door.closedTile) &&
          !!content.tiles[door.openTile] &&
          !!content.tiles[door.closedTile] &&
          tiles[index] === (door.open ? door.openTile : door.closedTile),
      ) ||
      !cells(
        map.exits,
        tiles.length,
        (entry, index) =>
          exit(entry, width, height) && entry.position.y * width + entry.position.x === index,
      )
    ) {
      return false;
    }
    if (map !== waitingRoom) {
      validateLocationScripts(content, map as unknown as LocationState, { saved: true });
    }
  }
  if (world !== undefined) {
    if (!record(world) || !record(world.locations)) {
      return false;
    }
    const index = world.locations;
    if (!plans(world.facilities, index, content) || !validWorldTraces(world.traces, content)) {
      return false;
    }
    for (const [id, entry] of Object.entries(index)) {
      if (
        !record(entry) ||
        entry.id !== id ||
        !lighting(entry.lighting) ||
        typeof entry.nameKey !== "string" ||
        (entry.kind !== "settlement" &&
          entry.kind !== "outdoor" &&
          entry.kind !== "dungeon" &&
          entry.kind !== "overworld") ||
        (entry.temporary !== undefined &&
          (entry.temporary !== true ||
            entry.kind !== "outdoor" ||
            id !== activeLocationId ||
            !entry.generated)) ||
        (entry.breachedWall !== undefined &&
          !content.tiles.some(({ id, passable }) => id === entry.breachedWall && passable)) ||
        !integer(entry.revision) ||
        entry.generated !== locations.has(id) ||
        !worldSource(entry.source, id, content) ||
        !point(entry.entry) ||
        !Array.isArray(entry.exits) ||
        !entry.exits.every(
          (departure) => exit(departure) && Object.hasOwn(index, departure.destination),
        )
      ) {
        return false;
      }
    }
    if ([...locations].some((id) => !Object.hasOwn(index, id))) {
      return false;
    }
    if (world.overworld !== undefined) {
      if (
        typeof world.overworld !== "string" ||
        !Object.hasOwn(index, world.overworld) ||
        !record(world.sites) ||
        !Array.isArray(world.history)
      ) {
        return false;
      }
      const atlas = index[world.overworld];
      if (
        !record(atlas) ||
        atlas.kind !== "overworld" ||
        !record(atlas.source) ||
        atlas.source.kind !== "map" ||
        !record(atlas.source.map) ||
        !Array.isArray(atlas.exits)
      ) {
        return false;
      }
      const { width, height } = atlas.source.map;
      if (!integer(width, 1) || !integer(height, 1)) {
        return false;
      }
      const cells = new Set<number>();
      const destinations = new Set<string>();
      for (const [key, site] of Object.entries(world.sites)) {
        if (
          !isSiteId(key) ||
          !record(site) ||
          site.id !== key ||
          !siteKinds.some((kind) => kind === site.kind) ||
          !point(site.position, width, height) ||
          typeof site.location !== "string" ||
          !Object.hasOwn(index, site.location) ||
          destinations.has(site.location) ||
          !integer(site.population) ||
          (site.known !== undefined && site.known !== true) ||
          (site.faction !== undefined && !isScriptKey(site.faction))
        ) {
          return false;
        }
        const { position, location } = site;
        const cell = position.y * width + position.x;
        if (
          cells.has(cell) ||
          !atlas.exits.some(
            (entry: unknown) =>
              record(entry) &&
              entry.kind === "site" &&
              entry.destination === location &&
              point(entry.position) &&
              entry.position.x === position.x &&
              entry.position.y === position.y,
          )
        ) {
          return false;
        }
        cells.add(cell);
        destinations.add(location);
      }
      if (
        !cells.size ||
        atlas.exits.length !== cells.size ||
        !(world.history as unknown[]).every(
          (fact) =>
            record(fact) &&
            isSiteId(fact.site) &&
            Object.hasOwn(world.sites as object, fact.site) &&
            Number.isSafeInteger(fact.year) &&
            isScriptKey(fact.key),
        )
      ) {
        return false;
      }
    } else if (world.sites !== undefined || world.history !== undefined) {
      return false;
    }
    const npcs = world.npcs;
    if (npcs !== undefined) {
      if (!record(npcs)) {
        return false;
      }
      const registeredIds = new Set<number>();
      for (const [tag, npc] of Object.entries(npcs)) {
        if (
          !isScriptKey(tag) ||
          !record(npc) ||
          !integer(npc.id, 1) ||
          npc.id >= nextId ||
          npc.id === playerId ||
          registeredIds.has(npc.id) ||
          !isScriptKey(npc.home) ||
          !Object.hasOwn(index, npc.home) ||
          !point(npc.homePosition) ||
          !isScriptKey(npc.location) ||
          !Object.hasOwn(index, npc.location) ||
          (npc.dead !== undefined && npc.dead !== true)
        ) {
          return false;
        }
        const entity = namedEntities.get(tag);
        if (
          npc.dead
            ? !!entity
            : entity?.id !== npc.id ||
              (entity.location !== undefined && entity.location !== npc.location)
        ) {
          return false;
        }
        registeredIds.add(npc.id);
      }
      if ([...namedEntities.keys()].some((tag) => !Object.hasOwn(npcs, tag))) {
        return false;
      }
    } else if (offstage !== undefined || world.appointments !== undefined) {
      return false;
    }
    if (world.appointments !== undefined) {
      const appointments = world.appointments;
      if (
        !record(appointments) ||
        !record(npcs) ||
        !Object.entries(appointments).every(
          ([tag, entries]) =>
            Object.hasOwn(npcs, tag) &&
            Array.isArray(entries) &&
            entries.every(
              (entry: unknown) =>
                record(entry) &&
                integer(entry.from) &&
                integer(entry.to) &&
                entry.to > entry.from &&
                isScriptKey(entry.location) &&
                Object.hasOwn(index, entry.location) &&
                record(entry.place) &&
                isScriptKey(entry.place.zone) !== isScriptKey(entry.place.tag),
            ),
        )
      ) {
        return false;
      }
    }
  }
  if (
    core.readDocuments !== undefined &&
    (!record(core.readDocuments) ||
      !Object.entries(core.readDocuments).every(([id, read]) => isScriptKey(id) && read === true))
  ) {
    return false;
  }
  if (
    (core.codes !== undefined &&
      (!record(core.codes) ||
        !Object.entries(core.codes).every(
          ([key, code]) => isScriptKey(key) && isFoundCode(code) && code.at <= time,
        ))) ||
    (core.spentLocks !== undefined &&
      (!record(core.spentLocks) ||
        !Object.entries(core.spentLocks).every(
          ([key, how]) => isScriptKey(key) && isSpentLock(how),
        )))
  ) {
    return false;
  }
  if (
    core.memo !== undefined &&
    (!record(core.memo) ||
      !Object.entries(core.memo).every(
        ([id, mark]) => isScriptKey(id) && (mark === "opened" || mark === "read"),
      ))
  ) {
    return false;
  }
  if (
    core.findings !== undefined &&
    (!record(core.findings) ||
      !Object.entries(core.findings).every(([id, progress]) => {
        const story = content.traces?.stories[id];
        const seen = new Set<string>();
        return (
          !!story &&
          record(progress) &&
          Array.isArray(progress.entries) &&
          progress.entries.every((entry) => {
            if (
              !record(entry) ||
              !isScriptKey(entry.fragment) ||
              seen.has(entry.fragment) ||
              !integer(entry.at) ||
              entry.at > time ||
              !story.fragments.some(({ id }) => id === entry.fragment)
            ) {
              return false;
            }
            seen.add(entry.fragment);
            return true;
          })
        );
      }))
  ) {
    return false;
  }
  if (core.parkedTalk !== undefined) {
    const active = value.locations.find((map) => map.id === activeLocationId) as
      LocationState | undefined;
    const talk = core.parkedTalk;
    if (
      !record(talk) ||
      talk.kind !== "dialog" ||
      !record(core.interaction) ||
      (core.interaction.kind === "dialog" && core.interaction.device !== undefined) ||
      talk.npcId !== playerId ||
      !integer(talk.device) ||
      !active?.entities[playerId]?.inventory?.items.some(({ id }) => id === talk.device) ||
      !content.walkie?.calls.some(({ dialog }) => dialog === talk.dialogId) ||
      !Object.hasOwn(content.dialogs ?? {}, talk.dialogId as DialogId) ||
      !validConversation(content, talk)
    ) {
      return false;
    }
  }
  if (core.interaction !== undefined) {
    const active = value.locations.find((map) => map.id === activeLocationId) as
      LocationState | undefined;
    const opened = core.interaction;
    if (!record(opened)) {
      return false;
    }
    const hero = active?.entities[playerId];
    if (opened.kind === "readable") {
      if (
        !hero?.actor ||
        !readable(opened.document, world, content) ||
        !record(opened.document) ||
        !isScriptKey(opened.document.id) ||
        !record(core.readDocuments) ||
        core.readDocuments[opened.document.id] !== true
      ) {
        return false;
      }
    }
    // Under an open paper the search it was found in goes on.
    const interaction = opened.kind === "readable" ? opened.from : opened;
    if (opened.kind === "readable" && interaction === undefined) {
      return playerFound && locations.has(activeLocationId);
    }
    if (
      !record(interaction) ||
      (opened.kind === "readable" &&
        interaction.kind !== "trade" &&
        interaction.kind !== "transfer")
    ) {
      return false;
    }
    if (interaction.kind === "terminal" || interaction.kind === "hack") {
      const device = integer(interaction.entityId, 1)
        ? active?.entities[interaction.entityId]
        : undefined;
      if (
        !hero?.position ||
        !device?.position ||
        !device.terminal ||
        device.terminal !== interaction.terminalId ||
        (!meta.cheats && chebyshevDistance(hero.position, device.position) > 1)
      ) {
        return false;
      }
      if (interaction.kind === "hack") {
        const level = content.terminals?.[device.terminal]?.protection?.level;
        const profile = level === undefined ? undefined : content.hackLevels?.[level];
        if (
          !profile ||
          !validHack(interaction, content) ||
          (interaction.remote !== undefined && (interaction.remote !== true || !meta.cheats)) ||
          (!interaction.remote && chebyshevDistance(hero.position, device.position) > 1)
        ) {
          return false;
        }
      }
    } else if (interaction.kind === "keypad") {
      const { cell, entered, status } = interaction;
      const door = integer(cell) ? active?.doors?.[cell] : undefined;
      if (
        !active ||
        !hero?.position ||
        !door?.codeLock ||
        !integer(cell) ||
        chebyshevDistance(hero.position, cellPoint(cell, active.width)) !== 1 ||
        typeof entered !== "string" ||
        !/^\d*$/u.test(entered) ||
        entered.length > door.codeLock.length ||
        (status !== undefined && status !== "open" && status !== "error") ||
        (status === "open") === !!door.locked
      ) {
        return false;
      }
    } else if (interaction.kind === "dialog" && interaction.device !== undefined) {
      const { device, dialogId, npcId } = interaction;
      if (
        npcId !== playerId ||
        !hero?.inventory?.items.some(({ id }) => id === device) ||
        !content.walkie?.calls.some(({ dialog }) => dialog === dialogId) ||
        !Object.hasOwn(content.dialogs ?? {}, dialogId as DialogId) ||
        !validConversation(content, interaction)
      ) {
        return false;
      }
    } else {
      if (
        interaction.kind !== "dialog" &&
        interaction.kind !== "trade" &&
        interaction.kind !== "transfer"
      ) {
        return false;
      }
      const id = interaction.kind === "trade" ? interaction.merchantId : interaction.npcId;
      const npc = integer(id, 1) ? active?.entities[id] : undefined;
      const pile = interaction.kind === "transfer" && interaction.pile === true;
      if (interaction.kind === "transfer" && interaction.pile !== undefined) {
        // A pile searched on a cell: the cell is all it needs, even if nothing is left on it.
        const at = interaction.at;
        if (
          !pile ||
          !active ||
          !hero?.position ||
          !integer(id, 1) ||
          (at === undefined
            ? !npc?.position || floorPile(active, npc.position)?.id !== id
            : !point(at) ||
              !isInBounds(active, at) ||
              chebyshevDistance(hero.position, at) > 1 ||
              (itemsOnFloor(active, at).length > 0 && heapAt(active, at, id).id !== id))
        ) {
          return false;
        }
      } else {
        if (interaction.kind === "transfer" && interaction.at !== undefined) {
          return false;
        }
        if (
          !hero?.position ||
          !npc ||
          (!npc.actor && !pile && !(interaction.kind === "transfer" && npc.container)) ||
          !npc.position ||
          npc.id === playerId ||
          chebyshevDistance(hero.position, npc.position) > 1 ||
          (!pile && !npc.container && chebyshevDistance(hero.position, npc.position) === 0)
        ) {
          return false;
        }
        if (interaction.kind === "dialog") {
          if (
            typeof interaction.dialogId !== "string" ||
            // Someone who has just joined still finishes the sentence of their own talk.
            (talkerFor(content, npc) !== interaction.dialogId &&
              (npc.talker ?? creatureTemplate(content, npc.templateId)?.talker) !==
                interaction.dialogId) ||
            !Object.hasOwn(content.dialogs ?? {}, interaction.dialogId) ||
            !validConversation(content, interaction)
          ) {
            return false;
          }
        } else if (
          interaction.kind === "transfer"
            ? !pile && !npc.container && npc.companion?.leaderId !== playerId
            : !merchantTemplate(content, npc)
        ) {
          return false;
        }
      }
    }
  }
  return playerFound && locations.has(activeLocationId);
}

const GUARD_TALK = "dialog.tradeGuard";

/** Takes the channel off every item anywhere in a snapshot: bags, floors, shops, the waiting room. */
function withoutChannels(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutChannels);
  }
  if (!record(value) || value instanceof Uint8Array || value instanceof Uint16Array) {
    return value;
  }
  const isItem = typeof value.templateId === "string" && typeof value.count === "number";
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, inner]) =>
      isItem && key === "channel" ? [] : [[key, withoutChannels(inner)]],
    ),
  );
}

// Each migration accepts the previous snapshot and returns the next representation.
const migrations: Readonly<Record<number, (value: unknown, content: ContentRegistry) => unknown>> =
  {
    // Maps from version one have no smoke cells.
    1: (snapshot) => snapshot,
    2: (snapshot, content) => {
      if (
        !record(snapshot) ||
        !Array.isArray(snapshot.locations) ||
        content.brains?.["brain.hunter"]
      ) {
        return snapshot;
      }
      // The old shared hunter profile split into creature-specific morale profiles.
      const locations = (snapshot.locations as unknown[]).map((map) => {
        if (!record(map) || !record(map.entities)) {
          return map;
        }
        const entities = Object.fromEntries(
          Object.entries(map.entities).map(([id, entity]) => {
            if (
              !record(entity) ||
              !record(entity.brain) ||
              entity.brain.profileId !== "brain.hunter" ||
              typeof entity.templateId !== "string"
            ) {
              return [id, entity];
            }
            const profileId = content.creatures[entity.templateId as `${string}.${string}`]?.brain;
            return [id, profileId ? { ...entity, brain: { ...entity.brain, profileId } } : entity];
          }),
        );
        return { ...map, entities };
      });
      return { ...snapshot, locations };
    },
    // Wound metadata and zone observations start absent in older saves.
    3: (snapshot) => snapshot,
    // Absent flag and trigger records represent an empty script state.
    4: (snapshot) => snapshot,
    // Older saves start with neutral reputation and no open interaction.
    5: (snapshot) => snapshot,
    // Merchants and trade sessions are absent in older saves.
    6: (snapshot) => snapshot,
    // Before the journal, no quests had been recorded.
    7: (snapshot) => snapshot,
    // Earlier bodies and stains had no parley or scorch metadata.
    8: (snapshot) => snapshot,
    // The game content upgrade adds the original bedrock to procedural labs.
    9: (snapshot) => snapshot,
    // Older maps have no deployed devices.
    10: (snapshot) => snapshot,
    // Earlier saves have no terminal entities or smoke-specific pursuit history.
    11: (snapshot) => snapshot,
    // Older games have no access-puzzle sessions or lockout timers.
    12: (snapshot) => snapshot,
    // Older locations have no residents with assigned schedules or business hours.
    13: (snapshot) => snapshot,
    // The registry is initialized from saved actors and ungenerated authored spawns on load.
    14: (snapshot) => snapshot,
    15: (snapshot, content) => {
      const rules = content.needs;
      if (
        !rules ||
        !record(snapshot) ||
        !record(snapshot.core) ||
        !Array.isArray(snapshot.locations)
      ) {
        return snapshot;
      }
      const { activeLocationId, playerId } = snapshot.core;
      const locations = (snapshot.locations as unknown[]).map((map) => {
        if (
          !record(map) ||
          map.id !== activeLocationId ||
          !record(map.entities) ||
          !integer(playerId, 1)
        ) {
          return map;
        }
        const hero = map.entities[playerId];
        if (!record(hero) || hero.needs !== undefined) {
          return map;
        }
        const entities = {
          ...map.entities,
          [playerId]: { ...hero, needs: { ...(rules.previousMaximum ?? initialNeeds(rules)) } },
        };
        return { ...map, entities };
      });
      return { ...snapshot, locations };
    },
    // Legacy explored cells already describe fully visible terrain.
    // The content upgrade installs light fixtures in authored maps.
    16: (snapshot) => snapshot,
    17: (snapshot, content) => {
      if (!record(snapshot) || !Array.isArray(snapshot.locations)) {
        return snapshot;
      }
      const locations = snapshot.locations.map((map: unknown) => {
        if (!record(map) || !(map.tiles instanceof Uint16Array) || !record(map.blood)) {
          return map;
        }
        const tiles = map.tiles;
        const blood = Object.fromEntries(
          Object.entries(map.blood).map(([index, stain]) => {
            const tile = content.tiles[tiles[Number(index)]!];
            return [
              index,
              tile?.stainSurface === "wall" && bloodStain(stain) ? bloodOnWall(stain) : stain,
            ];
          }),
        );
        return { ...map, blood };
      });
      return { ...snapshot, locations };
    },
    // Old actors begin unaware. The acoustic field is runtime-only.
    18: (snapshot) => snapshot,
    // Old locations have no scheduled explosions.
    19: (snapshot) => snapshot,
    20: (snapshot, content) => {
      if (!record(snapshot) || !record(snapshot.core) || !Array.isArray(snapshot.locations)) {
        return snapshot;
      }
      const { playerId, time } = snapshot.core;
      const rules = content.needs;
      const previous = rules?.previousMaximum;
      const locations = snapshot.locations.map((map: unknown) => {
        if (
          !record(map) ||
          !(map.tiles instanceof Uint16Array) ||
          !(map.explored instanceof Uint8Array)
        ) {
          return map;
        }
        const explored = map.explored.slice();
        const rememberedTiles =
          map.rememberedTiles instanceof Uint16Array ? map.rememberedTiles.slice() : undefined;
        const tiles = map.tiles;
        explored.forEach((grade, i) => {
          const tile = content.tiles[(rememberedTiles ?? tiles)[i]!];
          if (
            grade === 2 &&
            tile?.transparent &&
            tile.glyph?.fg !== "door" &&
            !(record(map.exits) && Object.hasOwn(map.exits, i))
          ) {
            explored[i] = 0;
            if (rememberedTiles) {
              rememberedTiles[i] = 0;
            }
          }
        });
        const layout = { ...map, explored, ...(rememberedTiles ? { rememberedTiles } : {}) };
        if (
          !rules ||
          !previous ||
          !integer(playerId, 1) ||
          !integer(time) ||
          !record(map.entities)
        ) {
          return layout;
        }
        const hero = map.entities[playerId];
        if (
          !record(hero) ||
          !record(hero.needs) ||
          !integer(hero.needs.satiety) ||
          !integer(hero.needs.rest) ||
          hero.needs.satiety > previous.satiety ||
          hero.needs.rest > previous.rest
        ) {
          return layout;
        }
        const needs = {
          satiety: Math.round((hero.needs.satiety / previous.satiety) * rules.satiety.maximum),
          rest: Math.round((hero.needs.rest / previous.rest) * rules.rest.maximum),
        };
        const previousEffects: unknown[] = Array.isArray(hero.effects) ? hero.effects : [];
        const effects = previousEffects.filter(
          (effect) =>
            !record(effect) ||
            !isEffectId(effect.effectId) ||
            !content.effects?.[effect.effectId]?.need,
        );
        for (const gauge of needGauges) {
          const stage = needStage(rules, needs, gauge);
          if (!stage) {
            continue;
          }
          const periodic = content.effects?.[stage.effect]?.periodic;
          const nextTickAt =
            periodic &&
            rules.depletionCanKill &&
            time + periodic.interval <= Number.MAX_SAFE_INTEGER
              ? time + periodic.interval
              : undefined;
          effects.push({
            effectId: stage.effect,
            expiresAt: Number.MAX_SAFE_INTEGER,
            stacks: 1,
            ...(nextTickAt === undefined ? {} : { nextTickAt }),
          });
        }
        return {
          ...layout,
          entities: {
            ...map.entities,
            [playerId]: {
              ...hero,
              needs,
              ...(effects.length || hero.effects !== undefined ? { effects } : {}),
            },
          },
        };
      });
      return { ...snapshot, locations };
    },
    // New activity and tactical memory fields are optional in existing saves.
    21: (snapshot) => snapshot,
    // Older saves have no recruits or open exchanges.
    22: (snapshot) => snapshot,
    23: (snapshot, content) => {
      if (!record(snapshot) || !Array.isArray(snapshot.locations)) {
        return snapshot;
      }
      const locations = snapshot.locations.map((map: unknown) => {
        if (!record(map) || !(map.tiles instanceof Uint16Array) || !record(map.entities)) {
          return map;
        }
        const tiles = map.tiles;
        const entities = Object.fromEntries(
          Object.entries(map.entities).map(([id, entity]) => [
            id,
            record(entity) &&
            record(entity.combat) &&
            record(entity.combat.parley) &&
            entity.combat.parley.spared === true
              ? {
                  ...entity,
                  combat: {
                    ...entity.combat,
                    parley: { ...entity.combat.parley, recovered: true },
                  },
                }
              : entity,
          ]),
        );
        const soot = record(map.soot)
          ? Object.fromEntries(
              Object.entries(map.soot).filter(
                ([key]) => content.tiles[tiles[Number(key)]!]?.light?.kind !== "fire",
              ),
            )
          : map.soot;
        return { ...map, entities, ...(soot === undefined ? {} : { soot }) };
      });
      return { ...snapshot, locations };
    },
    // A saved reload in progress is optional. Earlier saves have no partial reload.
    24: (snapshot) => snapshot,
    // An atlas is optional for saved custom worlds. The authored world upgrade adds it by seed.
    25: (snapshot) => snapshot,
    // New generator sources live in the world index; existing map payloads are unchanged.
    26: (snapshot) => snapshot,
    // Earlier generated maps keep their existing layout and have no room or power state.
    27: (snapshot) => snapshot,
    // Older saves have no temporary memory of recently seen threats.
    28: (snapshot) => snapshot,
    // Existing worlds keep their generated maps and have no unique scene dispatch.
    29: (snapshot) => snapshot,
    // Older maps never recorded the observed power state of individual devices.
    30: (snapshot) => snapshot,
    // Older facilities have no recorded chronology or communications.
    31: (snapshot) => snapshot,
    // Earlier locations have no control-room cameras or timed route branches.
    32: (snapshot) => snapshot,
    33: (snapshot) => snapshot,
    34: (snapshot) => snapshot,

    35: (snapshot) =>
      record(snapshot) && record(snapshot.core) && snapshot.core.statistics === undefined
        ? { ...snapshot, core: { ...snapshot.core, statistics: freshStatistics() } }
        : snapshot,
    36: (snapshot) => snapshot,
    // Earlier bodies retain their appearance. Legacy PDAs derive their charge from the saved seed and ID.
    37: (snapshot) => snapshot,
    // Older conversations start their transcript at the restored node.
    38: (snapshot) => snapshot,
    39: (snapshot, content) => {
      if (!content.traces || !validSnapshot(snapshot, content)) {
        return snapshot;
      }
      const saved = structuredClone(snapshot);
      const { core, locations } = saved;
      const sites = Object.values(core.world?.locations ?? {});
      for (const location of locations) {
        const opened =
          core.activeLocationId === location.id && core.interaction?.kind === "readable"
            ? core.interaction.document
            : undefined;
        numberPdas(content, core.meta.worldSeed, location, sites, opened);
      }
      return saved;
    },
    // Devices in older saves show no blood, cracks or lost keys.
    40: (snapshot) => snapshot,
    // Earlier saves carry no record of a badge being exposed to a blast.
    41: (snapshot) => snapshot,
    // Earlier locations have no badge locks or protected badges.
    42: (snapshot) => snapshot,
    43: (snapshot) => snapshot, // Missing copier memory is empty.
    // Conversations did not remember which lines were said: the open place is read again.
    44: (snapshot) => snapshot,
    // The help was remembered by the browser; locks did not know whether they had been looked at.
    45: (snapshot) => snapshot,
    // Messages had neither a kind nor a place; nobody wrote the door codes down.
    46: (snapshot) => snapshot,
    // Water did not run out of broken things.
    47: (snapshot) => snapshot,
    // Notes about quests were not crossed out, and nobody counted the opened doors.
    48: (snapshot) =>
      record(snapshot) && record(snapshot.core) && record(snapshot.core.statistics)
        ? {
            ...snapshot,
            core: { ...snapshot.core, statistics: { doors: 0, ...snapshot.core.statistics } },
          }
        : snapshot,
    // There was no radio. A tester is switched on for the first time in every earlier save.
    49: (snapshot) => snapshot,
    // The hidden age of weapons is optional: those from older saves stay as good as new.
    // The guards of the shops no longer open a conversation, they just say a word.
    50: (snapshot) => {
      const quiet = (location: unknown) =>
        record(location) && record(location.entities)
          ? {
              ...location,
              entities: Object.fromEntries(
                Object.entries(location.entities).map(([id, entity]) => {
                  if (!record(entity) || entity.talker !== GUARD_TALK) {
                    return [id, entity];
                  }
                  const { talker: _talker, ...rest } = entity;
                  return [id, rest];
                }),
              ),
            }
          : location;
      if (!record(snapshot) || !record(snapshot.core)) {
        return snapshot;
      }
      const { interaction, ...core } = snapshot.core;
      return {
        ...snapshot,
        core:
          record(interaction) && interaction.dialogId === GUARD_TALK
            ? core
            : record(interaction) && interaction.kind === "hack"
              ? {
                  ...core,
                  // The digits are gone: the rootkit now reads words, so it starts again.
                  interaction: {
                    kind: "terminal",
                    terminalId: interaction.terminalId,
                    entityId: interaction.entityId,
                  },
                }
              : snapshot.core,
        ...(snapshot.location !== undefined && { location: quiet(snapshot.location) }),
        ...(Array.isArray(snapshot.locations) && { locations: snapshot.locations.map(quiet) }),
      };
    },
    // There were no belt, no laid mines and no parts on guns; grenades did not rust.
    // A walkie-talkie had channels: now it has one frequency, and the knob is gone.
    51: (snapshot) => withoutChannels(snapshot),
    // Who gave a quest stood only in its template and could not change.
    52: (snapshot) => snapshot,
    // Nobody remembered why they thought so of the Courier.
    53: (snapshot) => snapshot,
    // A mine could not be made out, and nobody counted the attempts to take it out.
    54: (snapshot) => snapshot,
  };

export function checkSnapshot(
  version: unknown,
  snapshot: unknown,
  content: ContentRegistry,
): Checked<GameSnapshot> {
  if (!integer(version, 1)) {
    return { ok: false, reason: "save.invalid" };
  }
  if (version > SAVE_VERSION) {
    return { ok: false, reason: "save.newerVersion" };
  }
  try {
    let data = snapshot;
    for (let current = version; current < SAVE_VERSION; current += 1) {
      const migrate = migrations[current];
      if (!migrate) {
        return { ok: false, reason: "save.invalid" };
      }
      data = migrate(data, content);
    }
    data = repairConversation(data, content);
    if (validSnapshot(data, content)) {
      return { ok: true, value: data };
    }
  } catch {
    return { ok: false, reason: "save.invalid" };
  }
  return { ok: false, reason: "save.invalid" };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

export function encodeSave(name: string, snapshot: GameSnapshot): string {
  return JSON.stringify({ saveVersion: SAVE_VERSION, name, snapshot }, (_key, value: unknown) => {
    if (value instanceof Uint8Array) {
      return { $array: "u8", data: toBase64(value) };
    }
    if (value instanceof Uint16Array) {
      const bytes = new Uint8Array(value.length * 2);
      const writer = new DataView(bytes.buffer);
      value.forEach((word, index) => writer.setUint16(index * 2, word, true));
      return { $array: "u16", data: toBase64(bytes) };
    }
    return value;
  });
}

export function decodeSave(
  json: string,
  content: ContentRegistry,
): Checked<{ name: string; snapshot: GameSnapshot }> {
  try {
    const data: unknown = JSON.parse(json, (_key, value: unknown) => {
      if (
        !record(value) ||
        (value.$array !== "u8" && value.$array !== "u16") ||
        typeof value.data !== "string"
      ) {
        return value;
      }
      const bytes = Uint8Array.from(atob(value.data), (character) => character.charCodeAt(0));
      if (value.$array === "u8") {
        return bytes;
      }
      if (bytes.length % 2 !== 0) {
        throw new RangeError("Invalid 16-bit array.");
      }
      const reader = new DataView(bytes.buffer);
      return Uint16Array.from({ length: bytes.length / 2 }, (_, index) =>
        reader.getUint16(index * 2, true),
      );
    });
    if (!record(data) || typeof data.name !== "string") {
      return { ok: false, reason: "save.invalid" };
    }
    const result = checkSnapshot(data.saveVersion, data.snapshot, content);
    return result.ok ? { ok: true, value: { name: data.name, snapshot: result.value } } : result;
  } catch {
    return { ok: false, reason: "save.invalid" };
  }
}
