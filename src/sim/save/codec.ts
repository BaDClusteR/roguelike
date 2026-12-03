import { merchantTemplate } from "../rules/trade";
import { dialogNode, talkerFor } from "../dialog/dialog";
import type { DialogInteraction } from "../dialog/types";
import { chebyshevDistance } from "../core/geometry";
import { cellPoint } from "../core/grid";
import { scoreGuess } from "../security/rules";
import type { HackDifficulty } from "../security/types";
import { isKnownFaction, MIN_REPUTATION, MAX_REPUTATION } from "../rules/reputation";
import { isFlagValue, isScriptKey } from "../script/types";
import {
  isFiredTriggerSlot,
  validQuestStage,
  validateLocationScripts,
  validateMapScripts,
} from "../script/validate";
import { activities, partySituations } from "../state/state";
import type { LocationState } from "../state/state";
import type { LocationMap } from "../world/build-location";
import type { ContentRegistry } from "../templates";
import { SMOKE_DURATION, SMOKE_MAX_DENSITY } from "../rules/smoke";
import { CELL_FACES } from "../core/geometry";
import { BLOOD_CELL_CAPACITY, bloodOnWall } from "../state/blood";
import type { BloodStain } from "../state/blood";
import { isEquipSlot, isItemTemplateId } from "../state/items";
import { SAVE_VERSION } from "./types";
import { bodyZones } from "../rules/wounds";
import { isEffectId } from "../state/effects";
import { initialNeeds, needGauges, needStage } from "../rules/needs";
import { validLight } from "../rules/light";
import type { LightSource } from "../rules/light";
import { MAX_NOISE, noiseKinds } from "../rules/noise";
import { validBlast } from "../rules/blast";
import type { BlastProfile } from "../templates";
import type { GameSnapshot } from "./types";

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
  const { tactics, diversion } = memory;
  return (
    (tactics === undefined ||
      (record(tactics) &&
        (tactics.post === undefined || point(tactics.post, width, height)) &&
        (tactics.warned === undefined || (integer(tactics.warned, 1) && tactics.warned < nextId)) &&
        (tactics.called === undefined || (integer(tactics.called, 1) && tactics.called < nextId)) &&
        (tactics.packed === undefined || tactics.packed === true) &&
        (tactics.waypoint === undefined ||
          (integer(tactics.waypoint) && tactics.waypoint < CELL_FACES.length)) &&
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
  return (
    (value.kind === "caves" || value.kind === "rooms") &&
    integer(value.width, 24) &&
    integer(value.height, 24) &&
    tile(value.floor) &&
    tile(value.wall) &&
    (value.bedrock === undefined || (value.kind === "rooms" && tile(value.bedrock))) &&
    (value.lamp === undefined ||
      (value.kind === "rooms" &&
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

function validHack(
  session: Record<string, unknown>,
  profile: HackDifficulty,
  content: ContentRegistry,
): boolean {
  const allowed = (text: unknown, exact: boolean): text is string =>
    typeof text === "string" &&
    (exact ? text.length === profile.length : text.length <= profile.length) &&
    [...text].every((symbol) => profile.alphabet.includes(symbol));
  const { secret, entered, attempts, attemptsLeft, excluded, used, revealed, outcome } = session;
  if (
    !allowed(secret, true) ||
    !allowed(entered, false) ||
    !integer(attemptsLeft) ||
    !Array.isArray(attempts) ||
    (outcome !== undefined && outcome !== "success" && outcome !== "failed") ||
    (outcome !== "success" && (outcome === "failed") !== (attemptsLeft === 0)) ||
    (excluded !== undefined &&
      (typeof excluded !== "string" ||
        new Set(excluded).size !== excluded.length ||
        [...excluded].some(
          (symbol) =>
            !profile.alphabet.includes(symbol) ||
            secret.includes(symbol) ||
            entered.includes(symbol),
        ))) ||
    (used !== undefined &&
      (!record(used) ||
        !Object.entries(used).every(
          ([id, count]) =>
            integer(count, 1) &&
            (content.hackPrograms ?? []).some(
              (program) => program.id === id && count <= program.uses,
            ),
        ))) ||
    (revealed !== undefined &&
      (!record(revealed) ||
        !Object.entries(revealed).every(
          ([key, symbol]) =>
            String(Number(key)) === key &&
            integer(Number(key)) &&
            Number(key) < secret.length &&
            symbol === secret[Number(key)],
        )))
  ) {
    return false;
  }
  if (!attempts.length && outcome !== undefined) {
    return false;
  }
  return attempts.every((attempt, index) => {
    if (!record(attempt) || !allowed(attempt.guess, true)) {
      return false;
    }
    const { exact, misplaced } = scoreGuess(secret, attempt.guess);
    return (
      attempt.exact === exact &&
      attempt.misplaced === misplaced &&
      (exact === profile.length) === (outcome === "success" && index === attempts.length - 1)
    );
  });
}

function validSnapshot(value: unknown, content: ContentRegistry): value is GameSnapshot {
  if (!record(value) || !record(value.core) || !Array.isArray(value.locations)) {
    return false;
  }
  const { core } = value;
  const { time, playerId, nextId, activeLocationId, rng, meta, log, world } = core;
  if (
    !record(meta) ||
    (core.fullbright !== undefined && core.fullbright !== true) ||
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
  function item(data: unknown): boolean {
    if (!record(data) || !isItemTemplateId(data.templateId) || !integer(data.count, 1)) {
      return false;
    }
    const template = content.items?.[data.templateId];
    return (
      !!template &&
      (data.lit === undefined || (data.lit === true && !!template.light)) &&
      (template.stackable || data.count === 1) &&
      (data.loaded === undefined ||
        (template.kind === "ranged" &&
          integer(data.loaded) &&
          data.loaded <= template.weapon.capacity))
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
            record(action.blast) &&
            validBlast(action.blast as unknown as BlastProfile),
        ))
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
          !point(position, width, height)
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
      const combat = entity.combat;
      if (
        combat !== undefined &&
        (!record(combat) ||
          (combat.busyUntil !== undefined && !integer(combat.busyUntil)) ||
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
          (combat.parley !== undefined &&
            (!record(combat.parley) ||
              !integer(combat.parley.since) ||
              combat.parley.since > time ||
              (combat.parley.searched !== undefined && combat.parley.searched !== true) ||
              (combat.parley.spared !== undefined && combat.parley.spared !== true) ||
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
          (door.locked === undefined || (door.locked === true && !door.open)) &&
          (door.duringHours === undefined ||
            (record(door.hours) && typeof door.duringHours === "boolean")) &&
          (door.codeFailures === undefined ||
            (record(door.codeLock) &&
              record(door.codeLock.lockout) &&
              integer(door.codeFailures, 1) &&
              integer(door.codeLock.lockout.failures, 1) &&
              door.codeFailures < door.codeLock.lockout.failures)) &&
          (door.codeLockedUntil === undefined ||
            (record(door.codeLock) &&
              record(door.codeLock.lockout) &&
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
    for (const [id, entry] of Object.entries(index)) {
      if (
        !record(entry) ||
        entry.id !== id ||
        !lighting(entry.lighting) ||
        typeof entry.nameKey !== "string" ||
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
  if (core.interaction !== undefined) {
    const active = value.locations.find((map) => map.id === activeLocationId) as
      LocationState | undefined;
    const interaction = core.interaction;
    if (!record(interaction)) {
      return false;
    }
    const hero = active?.entities[playerId];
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
          !validHack(interaction, profile, content) ||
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
      } else if (
        interaction.kind === "transfer"
          ? npc.companion?.leaderId !== playerId
          : !merchantTemplate(content, npc)
      ) {
        return false;
      }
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
