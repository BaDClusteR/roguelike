import { findChoice } from "../dialog/steps";
import type { DialogId, DialogLine } from "../dialog/types";
import { dayPeriods } from "../world/schedule";
import { validHours } from "../world/schedule-validation";
import { isWeatherKind } from "../world/weather";
import type { QuestId, QuestSourceChange } from "../quests/types";
import { isKnownFaction, MIN_REPUTATION, MAX_REPUTATION } from "../rules/reputation";
import { isInBounds } from "../core/grid";
import { bodyZones } from "../rules/wounds";
import { MAX_NOISE, noiseKinds } from "../rules/noise";
import { validBlast } from "../rules/blast";
import type { BlastProfile } from "../templates";
import { isAttribute } from "../state/progression";
import type { LocationState } from "../state/state";
import type { ContentRegistry, PersonId } from "../templates";
import type { LocationMap } from "../world/build-location";
import { conditionHandlers } from "./conditions";
import { effectHandlers } from "./effects";
import { keypadLooks } from "../security/types";
import { isFlagValue, isScriptKey } from "./types";

type KeyExists = (key: string) => boolean;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function integer(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}

function exists(values: object | undefined, key: unknown): boolean {
  return typeof key === "string" && !!values && Object.hasOwn(values, key);
}

function requireValid(test: unknown, source: string, detail: string): asserts test {
  if (!test) {
    throw new Error(`Invalid script in ${source}: ${detail}.`);
  }
}

export function scriptValidator(content: ContentRegistry, source: string, keyExists?: KeyExists) {
  function message(key: unknown, label: string) {
    requireValid(
      typeof key === "string" && key.length > 0 && (!keyExists || keyExists(key)),
      source,
      `unknown ${label} key ${String(key)}`,
    );
  }

  function condition(value: unknown, depth = 0): void {
    requireValid(
      record(value) && depth < 32 && exists(conditionHandlers, value.type),
      source,
      `unknown or invalid condition ${record(value) ? String(value.type) : ""}`,
    );
    switch (value.type) {
      case "npcAt": {
        requireValid(
          isScriptKey(value.npc) && isScriptKey(value.location),
          source,
          "invalid NPC location condition",
        );
        break;
      }
      case "timeOfDay": {
        requireValid(
          dayPeriods.some((period) => period === value.period),
          source,
          "invalid period of the day",
        );
        break;
      }
      case "powered": {
        requireValid(isScriptKey(value.circuit), source, "invalid power circuit");
        break;
      }
      case "weather": {
        requireValid(isWeatherKind(value.kind), source, "invalid weather");
        break;
      }
      case "questStage": {
        requireValid(
          validQuestStage(content, value.quest, value.stage),
          source,
          "unknown quest stage",
        );
        break;
      }
      case "questStatus": {
        requireValid(
          validQuest(content, value.quest) &&
            (value.status === "active" ||
              value.status === "done" ||
              value.status === "failed" ||
              value.status === "unstarted"),
          source,
          "unknown quest or status",
        );
        break;
      }
      case "reputation": {
        requireValid(
          (value.faction === undefined || isKnownFaction(content, value.faction)) &&
            integer(value.atLeast, MIN_REPUTATION) &&
            value.atLeast <= MAX_REPUTATION,
          source,
          "invalid reputation condition",
        );
        break;
      }
      case "flag": {
        requireValid(
          isScriptKey(value.key) && isFlagValue(value.equals),
          source,
          "invalid flag condition",
        );
        break;
      }
      case "hasItem": {
        requireValid(
          exists(content.items, value.item) &&
            (value.count === undefined || integer(value.count, 1)),
          source,
          "invalid item condition",
        );
        break;
      }
      case "psi": {
        requireValid(integer(value.atLeast, 1), source, "invalid psi condition");
        break;
      }
      case "stat": {
        requireValid(
          isAttribute(value.stat) && integer(value.atLeast, 0),
          source,
          "invalid stat condition",
        );
        break;
      }
      case "all":
      case "any": {
        requireValid(Array.isArray(value.of), source, "expected a list of conditions");
        value.of.forEach((child) => condition(child, depth + 1));
        break;
      }
      case "not": {
        condition(value.of, depth + 1);
        break;
      }
    }
  }

  function script(value: unknown, doors?: ReadonlySet<string>, zones?: ReadonlySet<string>): void {
    requireValid(record(value) && Array.isArray(value.do), source, "expected an effect list");
    if (value.if !== undefined) {
      condition(value.if);
    }
    for (const effect of value.do as unknown[]) {
      requireValid(
        record(effect) && exists(effectHandlers, effect.type),
        source,
        `unknown effect ${record(effect) ? String(effect.type) : ""}`,
      );
      switch (effect.type) {
        case "emitNoise": {
          requireValid(
            noiseKinds.some((kind) => kind === effect.kind) &&
              (effect.loudness === undefined ||
                (integer(effect.loudness, 1) && effect.loudness <= MAX_NOISE)),
            source,
            "invalid noise",
          );
          break;
        }
        case "setPower": {
          requireValid(
            isScriptKey(effect.circuit) && typeof effect.on === "boolean",
            source,
            "invalid power effect",
          );
          break;
        }
        case "toggleLighting": {
          break;
        }
        case "explode": {
          requireValid(
            record(effect.blast) &&
              validBlast(effect.blast as unknown as BlastProfile) &&
              (effect.position === undefined ||
                (record(effect.position) &&
                  integer(effect.position.x, 0) &&
                  integer(effect.position.y, 0))),
            source,
            "invalid explosion",
          );
          break;
        }
        case "scheduleAppointment": {
          requireValid(
            isScriptKey(effect.npc) &&
              isScriptKey(effect.location) &&
              integer(effect.from, 0) &&
              integer(effect.to, 1) &&
              effect.from < effect.to &&
              record(effect.place) &&
              isScriptKey(effect.place.zone) !== isScriptKey(effect.place.tag),
            source,
            "invalid NPC appointment",
          );
          break;
        }
        case "startQuest":
        case "finishQuest":
        case "journalEntry":
        case "markEntry":
        case "setQuestSource":
        case "setQuestStage": {
          requireValid(
            validQuest(content, effect.quest),
            source,
            `unknown quest ${String(effect.quest)}`,
          );
          if (effect.type === "setQuestStage") {
            requireValid(
              validQuestStage(content, effect.quest, effect.stage),
              source,
              "unknown quest stage",
            );
          } else if (effect.type === "finishQuest") {
            requireValid(
              effect.status === "done" || effect.status === "failed",
              source,
              "invalid quest outcome",
            );
          } else if (effect.type === "journalEntry" || effect.type === "markEntry") {
            message(effect.textKey, "journal entry");
          } else if (effect.type === "setQuestSource") {
            requireValid(validQuestSource(effect.source), source, "invalid quest source");
            for (const key of Object.values(effect.source)) {
              if (key !== null) {
                message(key, "quest source");
              }
            }
          }
          break;
        }
        case "searchSurrendered": {
          requireValid(
            isScriptKey(effect.found) && isScriptKey(effect.empty),
            source,
            "invalid parley outcome",
          );
          break;
        }
        case "openTrade": {
          requireValid(content.trade, source, "trade settings are missing");
          break;
        }
        case "hangUp": {
          requireValid(content.walkie, source, "walkie settings are missing");
          break;
        }
        case "stepAside":
        case "joinParty":
        case "leaveParty":
        case "openTransfer": {
          requireValid(
            content.party && (effect.tag === undefined || isScriptKey(effect.tag)),
            source,
            "invalid party effect",
          );
          break;
        }
        case "changeReputation": {
          requireValid(
            isKnownFaction(content, effect.faction) &&
              Number.isSafeInteger(effect.delta) &&
              (effect.reasonKey === undefined || isScriptKey(effect.reasonKey)),
            source,
            "invalid reputation effect",
          );
          break;
        }
        case "revealSite": {
          requireValid(
            content.overworld?.sites.some(({ id }) => id === effect.site),
            source,
            "unknown site",
          );
          break;
        }
        case "setFlag": {
          requireValid(
            isScriptKey(effect.key) && isFlagValue(effect.value),
            source,
            "invalid flag effect",
          );
          break;
        }
        case "giveItem":
        case "takeItem": {
          requireValid(
            exists(content.items, effect.item) &&
              (effect.count === undefined || integer(effect.count, 1)),
            source,
            "invalid item effect",
          );
          break;
        }
        case "giveXp": {
          requireValid(
            integer(effect.amount, 1) && !!content.progression,
            source,
            "invalid XP effect",
          );
          break;
        }
        case "toggleDoor":
        case "setDoor": {
          requireValid(
            isScriptKey(effect.tag) && (!doors || doors.has(effect.tag)),
            source,
            `unknown door tag ${String(effect.tag)}`,
          );
          if (effect.type === "toggleDoor") {
            break;
          }
          requireValid(
            (effect.open === undefined || typeof effect.open === "boolean") &&
              (effect.locked === undefined || typeof effect.locked === "boolean") &&
              !(effect.open === true && effect.locked === true) &&
              (effect.open !== undefined || effect.locked !== undefined),
            source,
            "invalid door state",
          );
          break;
        }
        case "applyEffect": {
          const id = effect.effect;
          requireValid(
            typeof id === "string" &&
              id.startsWith("effect.") &&
              exists(content.effects, id) &&
              !content.effects?.[id as `effect.${string}`]?.wound &&
              !content.effects?.[id as `effect.${string}`]?.need &&
              integer(effect.duration, 1),
            source,
            "invalid status effect",
          );
          break;
        }
        case "spawn": {
          requireValid(
            exists(content.creatures, effect.creature),
            source,
            `unknown creature ${String(effect.creature)}`,
          );
          requireValid(
            isScriptKey(effect.at) && (!zones || zones.has(effect.at)),
            source,
            `unknown spawn zone ${String(effect.at)}`,
          );
          break;
        }
        case "message": {
          message(effect.textKey, "message");
          requireValid(
            effect.important === undefined || effect.important === true,
            source,
            "invalid message priority",
          );
          break;
        }
        case "settle": {
          requireValid(
            isScriptKey(effect.tag) &&
              isScriptKey(effect.zone) &&
              (effect.sit === undefined || effect.sit === true),
            source,
            "invalid settle effect",
          );
          break;
        }
        case "jumpDialog": {
          const dialog =
            typeof effect.dialog === "string"
              ? content.dialogs?.[effect.dialog as DialogId]
              : undefined;
          requireValid(
            !!dialog &&
              typeof effect.node === "string" &&
              Object.hasOwn(dialog.nodes, effect.node) &&
              !!dialog.entries?.includes(effect.node),
            source,
            "unknown dialog place",
          );
          break;
        }
        case "learnFact": {
          requireValid(
            typeof effect.person === "string" &&
              typeof effect.fact === "string" &&
              Object.hasOwn(content.people?.[effect.person as PersonId]?.facts ?? {}, effect.fact),
            source,
            "unknown person fact",
          );
          break;
        }
        case "learnWeakness": {
          const id = effect.creature;
          requireValid(
            typeof id === "string" &&
              exists(content.creatures, id) &&
              bodyZones(content, { templateId: id as `${string}.${string}` }).some(
                ({ id }) => id === effect.zone,
              ),
            source,
            "unknown body zone",
          );
          break;
        }
      }
    }
  }
  return { message, script, condition };
}

export function validateScriptLine(
  content: ContentRegistry,
  source: string,
  line: DialogLine,
  keyExists?: KeyExists,
): void {
  const { message } = scriptValidator(content, source, keyExists);
  message(line.textKey, "line");
  for (const [name, param] of Object.entries(line.params ?? {})) {
    requireValid(isScriptKey(name), source, `invalid parameter ${name}`);
    switch (param.kind) {
      case "hero": {
        break;
      }
      case "item": {
        const item = content.items?.[param.id];
        requireValid(item, source, `unknown item ${param.id}`);
        message(item.nameKey, "item name");
        break;
      }
      case "location": {
        message(`${param.id}.name`, "location");
        break;
      }
      case "code": {
        requireValid(
          exists(content.doorCodes, param.key),
          source,
          `unknown door code ${param.key}`,
        );
        if (param.place !== undefined) {
          message(param.place, "code place");
        }
        break;
      }
      case "staff": {
        requireValid(
          isScriptKey(param.staff.facility) &&
            isScriptKey(param.staff.id) &&
            (param.field === "job" || param.field === "name"),
          source,
          `invalid staff parameter ${name}`,
        );
        break;
      }
      case "room": {
        requireValid(
          Object.hasOwn(content.roomRoles ?? {}, param.role),
          source,
          `unknown room role ${param.role}`,
        );
        break;
      }
      case "label": {
        message(param.key, "label");
        break;
      }
      case "literal": {
        requireValid(typeof param.value === "string", source, `invalid literal parameter ${name}`);
        break;
      }
      default: {
        throw new Error(`Invalid parameter ${name} in ${source}.`);
      }
    }
  }
}

export function validateObjectScripts(content: ContentRegistry, keyExists?: KeyExists): void {
  for (const [id, object] of Object.entries(content.objects ?? {})) {
    requireValid(
      record(object) && isScriptKey(id) && id.startsWith("object."),
      id,
      "invalid object template",
    );
    const { message, script } = scriptValidator(content, id, keyExists);
    message(object.nameKey, "object name");
    if (object.deniedKey !== undefined) {
      message(object.deniedKey, "interaction rejection");
    }
    requireValid(
      object.cost === undefined || integer(object.cost, 1),
      id,
      "invalid interaction cost",
    );
    requireValid(
      object.pushStrength === undefined || integer(object.pushStrength, 1),
      id,
      "invalid pushing strength",
    );
    script(object);
  }
}

export function validateLocationScripts(
  content: ContentRegistry,
  location: Pick<
    LocationState,
    "id" | "width" | "height" | "doors" | "entities" | "zones" | "triggers"
  >,
  { keyExists, saved = false }: { keyExists?: KeyExists; saved?: boolean } = {},
): void {
  const source = location.id;
  const tags = new Set<string>();
  const doors = new Set<string>();
  const actors = new Set<string>();
  const zones = new Set<string>();
  const ids = new Set<string>();

  function tag(name: unknown): name is string {
    if (name === undefined) {
      return false;
    }
    requireValid(
      isScriptKey(name) && !tags.has(name),
      source,
      `invalid or duplicate tag ${String(name)}`,
    );
    tags.add(name);
    return true;
  }

  function validPoint(value: unknown): boolean {
    return (
      record(value) &&
      integer(value.x, 0) &&
      integer(value.y, 0) &&
      isInBounds(location, { x: value.x, y: value.y })
    );
  }
  if (location.zones !== undefined) {
    requireValid(record(location.zones), source, "expected named zones");
    for (const [id, zone] of Object.entries(location.zones)) {
      requireValid(
        isScriptKey(id) &&
          record(zone) &&
          validPoint(zone) &&
          integer(zone.width, 1) &&
          integer(zone.height, 1) &&
          integer(zone.x, 0) &&
          integer(zone.y, 0) &&
          zone.x + zone.width <= location.width &&
          zone.y + zone.height <= location.height,
        source,
        `invalid zone ${id}`,
      );
      zones.add(id);
    }
  }

  const objects = new Set<string>();
  const terminals = new Set<NonNullable<LocationState["entities"][number]["terminal"]>>();
  const locks = [];
  for (const entity of Object.values(location.entities)) {
    if (tag(entity.tag) && entity.actor) {
      actors.add(entity.tag);
    }
    if (entity.object !== undefined) {
      requireValid(
        exists(content.objects, entity.object) &&
          validPoint(entity.position) &&
          !entity.actor &&
          !entity.item &&
          !entity.terminal,
        source,
        `invalid object ${entity.object}`,
      );
      objects.add(entity.object);
    }
    if (entity.terminal !== undefined) {
      requireValid(
        exists(content.terminals, entity.terminal) &&
          validPoint(entity.position) &&
          !entity.actor &&
          !entity.item,
        source,
        `invalid terminal ${entity.terminal}`,
      );
      terminals.add(entity.terminal);
    }
  }
  for (const door of Object.values(location.doors ?? {})) {
    if (door.hours !== undefined) {
      requireValid(record(door.hours) && validHours(door.hours), source, "invalid business hours");
    }
    if (tag(door.tag)) {
      doors.add(door.tag);
    }
    if (door.interaction !== undefined) {
      requireValid(
        exists(content.objects, door.interaction),
        source,
        `unknown door interaction ${door.interaction}`,
      );
      objects.add(door.interaction);
    }
    if (door.codeLock !== undefined) {
      const lock = door.codeLock;
      requireValid(
        record(lock) &&
          isScriptKey(lock.codeKey) &&
          ((exists(content.doorCodes, lock.codeKey) &&
            content.doorCodes?.[lock.codeKey]?.length === lock.length) ||
            (saved &&
              lock.length === 4 &&
              "facility" in location &&
              (location as LocationState).facility?.traces?.patterns.some(
                ({ dependency }) =>
                  dependency?.method === "code" && dependency.codeKey === lock.codeKey,
              ))) &&
          (lock.look === undefined || keypadLooks.includes(lock.look)) &&
          (lock.lockout === undefined ||
            (record(lock.lockout) &&
              integer(lock.lockout.failures, 1) &&
              integer(lock.lockout.ticks, 1))),
        source,
        "invalid code lock",
      );
      if (lock.titleKey !== undefined) {
        requireValid(
          isScriptKey(lock.titleKey) && (!keyExists || keyExists(lock.titleKey)),
          source,
          `unknown code lock title key ${String(lock.titleKey)}`,
        );
      }
      locks.push(lock);
    }
  }
  for (const entity of Object.values(location.entities)) {
    if (entity.schedule !== undefined) {
      const entries = content.schedules?.[entity.schedule];
      requireValid(
        entity.actor && exists(content.schedules, entity.schedule) && entries,
        source,
        "unknown NPC schedule",
      );
      for (const { place, location: destination } of entries) {
        if (saved || (destination !== undefined && destination !== location.id)) {
          continue;
        }
        requireValid(
          "zone" in place ? zones.has(place.zone) : tags.has(place.tag),
          source,
          `unknown place in ${entity.schedule}`,
        );
      }
    }
  }
  const { script } = scriptValidator(content, source, keyExists);
  for (const lock of locks) {
    if (lock.onError !== undefined) {
      script({ do: lock.onError }, saved ? undefined : doors, zones);
    }
  }
  for (const object of objects) {
    script(content.objects?.[object as `object.${string}`], saved ? undefined : doors, zones);
  }
  for (const id of terminals) {
    const terminal = content.terminals?.[id];
    requireValid(terminal, source, `unknown terminal ${id}`);
    if (terminal.protection?.onFailure) {
      script({ do: terminal.protection.onFailure }, saved ? undefined : doors, zones);
    }
    for (const action of terminal.actions) {
      script(action, saved ? undefined : doors, zones);
    }
    for (const { onRead } of terminal.mail) {
      if (onRead) {
        script(onRead, saved ? undefined : doors, zones);
      }
    }
  }
  if (location.triggers === undefined) {
    return;
  }
  requireValid(Array.isArray(location.triggers), source, "expected a list of triggers");
  for (const value of location.triggers as unknown[]) {
    requireValid(
      record(value) &&
        isScriptKey(value.id) &&
        !ids.has(value.id) &&
        (value.once === undefined || typeof value.once === "boolean") &&
        record(value.on),
      source,
      "invalid or duplicate trigger",
    );
    ids.add(value.id);
    const on = value.on;
    switch (on.type) {
      case "enterCell":
      case "enterZone": {
        requireValid(
          on.playerOnly === undefined || typeof on.playerOnly === "boolean",
          source,
          "invalid actor filter",
        );
        requireValid(
          on.type === "enterCell"
            ? validPoint(on.position)
            : isScriptKey(on.zone) && zones.has(on.zone),
          source,
          `unknown entry cell or zone in ${value.id}`,
        );
        break;
      }
      default: {
        validateNamedEvent(content, source, on, saved ? undefined : actors);
        break;
      }
    }
    script(value, saved ? undefined : doors, zones);
  }
}

export function validateMapScripts(
  content: ContentRegistry,
  map: LocationMap,
  keyExists?: KeyExists,
): void {
  const entities = [
    ...(map.actors ?? []).map((spawn) => ({ ...spawn, actor: { nextActAt: 0 } })),
    ...(map.objects ?? []).map(({ tag, position, templateId }, index) => ({
      id: index + 1,
      tag,
      position,
      object: templateId,
    })),
    ...(map.terminals ?? []).map(({ position, templateId }, index) => ({
      id: index + 1,
      position,
      terminal: templateId,
    })),
  ];
  validateLocationScripts(
    content,
    {
      ...map,
      entities: Object.fromEntries(entities.map((entity, index) => [index, entity])),
      doors: Object.fromEntries((map.doors ?? []).map((door, index) => [index, door])),
    },
    { keyExists },
  );
}

export function isFiredTriggerSlot(value: string): boolean {
  try {
    const parts: unknown = JSON.parse(value);
    return (
      Array.isArray(parts) &&
      parts.length === 2 &&
      typeof parts[0] === "string" &&
      isScriptKey(parts[1]) &&
      JSON.stringify(parts) === value
    );
  } catch {
    return false;
  }
}

export function validQuest(content: ContentRegistry, value: unknown): value is QuestId {
  return typeof value === "string" && value.startsWith("quest.") && exists(content.quests, value);
}

/** Shared with saves: some of the known parts, each a message key or null. */
export function validQuestSource(source: unknown): source is QuestSourceChange {
  return (
    record(source) &&
    Object.keys(source).length > 0 &&
    Object.entries(source).every(
      ([part, key]) =>
        (part === "giver" || part === "place" || part === "words") &&
        (key === null || isScriptKey(key)),
    )
  );
}

export function validQuestStage(content: ContentRegistry, quest: unknown, stage: unknown): boolean {
  return validQuest(content, quest) && exists(content.quests?.[quest]?.stages, stage);
}

export function validateNamedEvent(
  content: ContentRegistry,
  source: string,
  on: Record<string, unknown>,
  actors?: ReadonlySet<string>,
  locations?: ReadonlySet<string>,
): void {
  switch (on.type) {
    case "weatherChanged": {
      requireValid(on.kind === undefined || isWeatherKind(on.kind), source, "invalid weather");
      break;
    }
    case "actorDied": {
      requireValid(
        isScriptKey(on.tag) && (!actors || actors.has(on.tag)),
        source,
        `unknown actor tag ${String(on.tag)}`,
      );
      break;
    }
    case "itemPickedUp": {
      requireValid(
        on.item === undefined || exists(content.items, on.item),
        source,
        "unknown pickup item",
      );
      break;
    }
    case "locationEntered": {
      requireValid(
        on.location === undefined ||
          (isScriptKey(on.location) && (!locations || locations.has(on.location))),
        source,
        "unknown location",
      );
      break;
    }
    case "dialogChosen": {
      const dialog =
        typeof on.dialog === "string" ? content.dialogs?.[on.dialog as DialogId] : undefined;
      requireValid(
        isScriptKey(on.node) && isScriptKey(on.choice) && !!findChoice(dialog, on.node, on.choice),
        source,
        "unknown dialog choice",
      );
      break;
    }
    default: {
      throw new Error(`Invalid script in ${source}: unknown trigger event ${String(on.type)}.`);
    }
  }
}
