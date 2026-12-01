import { merchantTemplate } from "../rules/trade";
import { dialogNode, talkerFor } from "../dialog/dialog";
import type { DialogInteraction } from "../dialog/types";
import { chebyshevDistance } from "../core/geometry";
import { isKnownFaction, MIN_REPUTATION, MAX_REPUTATION } from "../rules/reputation";
import { isFlagValue, isScriptKey } from "../script/types";
import {
  isFiredTriggerSlot,
  validQuestStage,
  validateLocationScripts,
  validateMapScripts,
} from "../script/validate";
import type { LocationState } from "../state/state";
import type { LocationMap } from "../world/build-location";
import type { ContentRegistry } from "../templates";
import { SMOKE_DURATION, SMOKE_MAX_DENSITY } from "../rules/smoke";
import { BLOOD_CELL_CAPACITY } from "../state/blood";
import { isEquipSlot, isItemTemplateId } from "../state/items";
import { SAVE_VERSION } from "./types";
import { bodyZones } from "../rules/wounds";
import { isEffectId } from "../state/effects";
import type { GameSnapshot } from "./types";

export type SaveError = "save.invalid" | "save.newerVersion";
export type Checked<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: SaveError };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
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
    (value.kind === "exit" || value.kind === "up" || value.kind === "down") &&
    typeof value.destination === "string" &&
    point(value.position, width, height) &&
    point(value.arrival)
  );
}

function worldSource(value: unknown, id: string, content: ContentRegistry): boolean {
  const tile = (index: unknown) => integer(index) && !!content.tiles[index];
  if (!record(value)) {
    return false;
  }
  if (value.kind === "map") {
    const map = value.map;
    if (!(
      record(map) &&
      map.id === id &&
      integer(map.width, 1) &&
      integer(map.height, 1) &&
      tile(map.background) &&
      Array.isArray(map.areas) &&
      Array.isArray(map.features)
    )) {
      return false;
    }
    validateMapScripts(content, map as unknown as LocationMap);
    return true;
  }
  return (
    (value.kind === "caves" || value.kind === "rooms") &&
    integer(value.width, 24) &&
    integer(value.height, 24) &&
    tile(value.floor) &&
    tile(value.wall) &&
    Array.isArray(value.population) &&
    value.population.every(
      (spawn) =>
        record(spawn) &&
        typeof spawn.templateId === "string" &&
        Object.hasOwn(content.creatures, spawn.templateId) &&
        integer(spawn.count),
    ) &&
    (value.door === undefined ||
      (record(value.door) && tile(value.door.openTile) && tile(value.door.closedTile)))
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
    (core.factions !== undefined &&
      (!record(core.factions) ||
        !Object.entries(core.factions).every(
          ([id, value]) =>
            isKnownFaction(content, id) &&
            integer(value, MIN_REPUTATION) &&
            value <= MAX_REPUTATION,
        ))) ||
    (core.flags !== undefined &&
      (!record(core.flags) ||
        !Object.entries(core.flags).every(
          ([key, value]) => isScriptKey(key) && isFlagValue(value),
        ))) ||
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
    typeof activeLocationId !== "string" ||
    !Array.isArray(rng) ||
    rng.length !== 4 ||
    !rng.every((word) => integer(word) && word <= 0xffffffff) ||
    !rng.some(Boolean) ||
    !Array.isArray(log) ||
    !log.every(
      (entry) =>
        record(entry) && typeof entry.key === "string" && integer(entry.at) && record(entry.params),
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
          quest.read > quest.entries.length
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
            entry.at > time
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
  let playerFound = false;
  const addId = (id: unknown) => {
    if (!integer(id, 1) || id >= nextId || entities.has(id)) {
      return false;
    }
    entities.add(id);
    return true;
  };
  function item(data: unknown): boolean {
    if (!record(data) || !isItemTemplateId(data.templateId) || !integer(data.count, 1)) {
      return false;
    }
    const template = content.items?.[data.templateId];
    return (
      !!template &&
      (template.stackable || data.count === 1) &&
      (data.loaded === undefined ||
        (template.kind === "ranged" &&
          integer(data.loaded) &&
          data.loaded <= template.weapon.capacity))
    );
  }
  for (const map of value.locations as unknown[]) {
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
      map.tiles.some((tile) => !content.tiles[tile]) ||
      !record(map.entities) ||
      (map.lastSimulatedAt !== undefined &&
        (!integer(map.lastSimulatedAt) || map.lastSimulatedAt > time))
    ) {
      return false;
    }
    const { width, height } = map;
    locations.add(map.id);
    const occupied = new Set<number>();
    for (const [key, entity] of Object.entries(map.entities)) {
      if (!record(entity) || String(entity.id) !== key || !addId(entity.id)) {
        return false;
      }
      const position = entity.position;
      const actor = entity.actor;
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
      const combat = entity.combat;
      if (
        combat !== undefined &&
        (!record(combat) ||
          (combat.aim !== undefined &&
            (!record(combat.aim) ||
              !integer(combat.aim.target, 1) ||
              combat.aim.target >= nextId ||
              combat.aim.target === entity.id ||
              (combat.aim.stacks !== 1 && combat.aim.stacks !== 2))) ||
          (combat.preparation !== undefined &&
            (!record(combat.preparation) ||
              !Array.isArray(combat.preparation.cells) ||
              combat.preparation.cells.length < 1 ||
              !combat.preparation.cells.every((cell) => point(cell, width, height)))) ||
          (combat.morale !== undefined &&
            combat.morale !== "flee" &&
            combat.morale !== "surrender" &&
            combat.morale !== "enrage") ||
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
          !record(entity.brain.memory))
      ) {
        return false;
      }
      if (
        entity.psi !== undefined &&
        (!record(entity.psi) || !integer(entity.psi.points) || !integer(entity.psi.recovery))
      ) {
        return false;
      }
      if (
        entity.progression !== undefined &&
        (!record(entity.progression) ||
          !integer(entity.progression.xp) ||
          !Array.isArray(entity.progression.allocation) ||
          !entity.progression.allocation.every(
            (stat) => stat === "strength" || stat === "dexterity" || stat === "intelligence",
          ) ||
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
    if (
      !cells(
        map.blood,
        tiles.length,
        (stain) =>
          record(stain) &&
          bloodColor(stain.color) &&
          integer(stain.amount, 1) &&
          stain.amount <= BLOOD_CELL_CAPACITY,
      ) ||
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
          (door.locked === undefined || (door.locked === true && !door.open)) &&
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
    validateLocationScripts(content, map as unknown as LocationState, { saved: true });
  }
  if (world !== undefined) {
    if (!record(world) || !record(world.locations)) {
      return false;
    }
    const index = world.locations;
    for (const [id, entry] of Object.entries(index)) {
      if (
        !record(entry) ||
        entry.id !== id ||
        typeof entry.nameKey !== "string" ||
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
  }
  if (core.interaction !== undefined) {
    const active = value.locations.find((map) => map.id === activeLocationId) as
      LocationState | undefined;
    const interaction = core.interaction;
    if (!record(interaction) || (interaction.kind !== "dialog" && interaction.kind !== "trade")) {
      return false;
    }
    const id = interaction.kind === "dialog" ? interaction.npcId : interaction.merchantId;
    const hero = active?.entities[playerId];
    const npc = integer(id, 1) ? active?.entities[id] : undefined;
    if (
      !hero?.position ||
      !npc?.actor ||
      !npc.position ||
      npc.id === playerId ||
      chebyshevDistance(hero.position, npc.position) !== 1
    ) {
      return false;
    }
    if (interaction.kind === "dialog") {
      if (
        typeof interaction.dialogId !== "string" ||
        talkerFor(content, npc) !== interaction.dialogId ||
        !Object.hasOwn(content.dialogs ?? {}, interaction.dialogId) ||
        !isScriptKey(interaction.nodeId) ||
        !dialogNode(content, interaction as unknown as DialogInteraction)
      ) {
        return false;
      }
    } else if (!merchantTemplate(content, npc)) {
      return false;
    }
  }
  return playerFound && locations.has(activeLocationId);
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
  let data = snapshot;
  for (let current = version; current < SAVE_VERSION; current += 1) {
    const migrate = migrations[current];
    if (!migrate) {
      return { ok: false, reason: "save.invalid" };
    }
    data = migrate(data, content);
  }
  try {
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
