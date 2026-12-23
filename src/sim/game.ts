import { numberPdas, wearPdas } from "./world/pda";
import { validateTraces } from "./world/validate-traces";
import type { BlastCause } from "./state/statistics";
import { zoneContains } from "./world/facility";
import { readDocument } from "./commands/readable";
import { assignWorldTraces } from "./world/traces";
import { sizeLocations } from "./world/size-locations";
import { groupDuty } from "./ai/groups";
import { powered } from "./world/facility";
import { rememberPower } from "./world/power-memory";
import { GENERATOR_PERIOD, generatorNoise, runningGenerators } from "./commands/facility";
import { nextDrip, runLeaks } from "./commands/leaks";
import { reputationEvents } from "./events/reputation";
import { validateQuests } from "./quests/validate";
import { executeTrade } from "./commands/trade-turn";
import { validateTrade } from "./trade/validate";
import { executeDialog } from "./commands/dialog-turn";
import { validateDialogs } from "./dialog/validate";
import type { DialogInteraction, Interaction } from "./dialog/types";
import { validateTerminals } from "./terminal/validate";
import { terminalAccess, terminalAt } from "./terminal/terminal";
import { CAMERA_TURN_DEGREES, rememberSurveillance } from "./terminal/surveillance";
import { executeTerminal } from "./commands/terminal-turn";
import { executeSecurity } from "./commands/security-turn";
import { initializeDoorCodes } from "./security/rules";
import { validateSecurity } from "./security/validate";
import { validateSchedules } from "./world/schedule-validation";
import {
  validateLocationScripts,
  validateMapScripts,
  validateObjectScripts,
} from "./script/validate";
import { decide, observeEnemies } from "./ai/decide";
import { resupplyInCombat } from "./ai/resupply";
import { isChokepoint } from "./ai/tactics";
import type { TacticalPlan } from "./ai/tactics";
import { combatant } from "./commands/actor-death";
import type { ActionObserver } from "./commands/blast";
import { detonate } from "./commands/blast";
import type {
  Command,
  DevWorldCommand,
  RejectedCommand,
  TravelCommand,
  TurnCommand,
} from "./commands/command";
import { isDevCommand, isDialogCommand, isSecurityCommand } from "./commands/command";
import { executeDev } from "./commands/dev-turn";
import { reactToMorale } from "./commands/morale";
import { advanceTimedEffects, updateNeedEffects } from "./commands/effects";
import { initialNeeds } from "./rules/needs";
import { expireDevices } from "./commands/throw";
import { travel } from "./commands/travel";
import type { NpcTurnPlan } from "./commands/turn";
import { executeInventory } from "./commands/inventory-turn";
import { executeDevice } from "./commands/devices";
import { inspectLock } from "./commands/doors";
import { markMemoRead } from "./rules/memo";
import { executeTurn } from "./commands/turn";
import { companionSpeech, reactToPartyDamage } from "./commands/party-turn";
import { companionsOf, sameParty } from "./rules/party";
import type {
  DebugEntry,
  DebugMessage,
  DebugSink,
  Profiler,
  TraceChannel,
} from "./core/diagnostics";
import { noopDebugSink, noopProfiler } from "./core/diagnostics";
import type { Point } from "./core/geometry";
import { CELL_FACES, chebyshevDistance, distanceSquared, step } from "./core/geometry";
import { cellIndex, cellPoint, isInBounds } from "./core/grid";
import {
  hasDarkOutline,
  invalidateLighting,
  invalidateLightLevels,
  isLitFor,
  lightField,
  lightVisibility,
  silhouetteGlyph,
} from "./rules/light";
import type { LightField, Visibility } from "./rules/light";
import type { EntityId } from "./core/ids";
import type { RngState } from "./core/rng";
import { Rng } from "./core/rng";
import { nextActor, TICKS_PER_MINUTE, TICKS_PER_SECOND } from "./core/time";
import type { GameEvent } from "./events/event";
import { runReactors } from "./events/reactors";
import { alarmBeeps } from "./security/alarm";
import { lineOfFire } from "./rules/line-of-fire";
import { maximumHealth, meleeWeapon } from "./rules/combat";
import { ammoAvailable, heldGun, placeItem } from "./rules/items";
import { avoidsMine, mineAt } from "./rules/ordnance";
import { SEIZED_AGE } from "./rules/rust";
import { activityOf } from "./rules/activity";
import { cries, frightenedByFlare, metFlag } from "./rules/cries";
import { habitFlag } from "./rules/habits";
import { emitNoise, hasNoiseTask, memoryOfSound, noiseBearing, weaponNoise } from "./rules/noise";
import type { NoiseField, NoiseSource } from "./rules/noise";
import { areHostile } from "./rules/relations";
import { chatFlag } from "./dialog/chatter";
import { partialCover } from "./rules/cover";
import { recovered } from "./rules/rest";
import { blastRings, explosiveAt } from "./rules/blast";
import { throwPath, throwRange } from "./rules/devices";
import type { BlastProfile } from "./templates";
import {
  applyBusinessHours,
  dayPeriod,
  MINUTES_PER_DAY,
  minuteOfDay,
  placeScheduledActors,
  scheduleCells,
  scheduledAtTime,
} from "./world/schedule";
import { clearExpiredSmoke, SIGHT_UNITS_PER_CELL, smokeField, smokeSightCost } from "./rules/smoke";
import { activeFlares, flareLightAt } from "./rules/flares";
import { doorAt, hasLineOfSight, solidAt, tileAt } from "./rules/terrain";
import { locationVision, seesCombatTarget } from "./rules/vision";
import type { WeatherKind } from "./world/weather";
import { localWeather, WEATHER_OVERRIDE, weatherSight } from "./world/weather";
import { specialArea } from "./rules/special-attack";
import { learnZone, sightRadius, woundPenalties } from "./rules/wounds";
import type { GameStart } from "./state/create-state";
import { createState } from "./state/create-state";
import type { DeepReadonly } from "./state/readonly";
import { SpatialIndex } from "./state/spatial-index";
import type { Actor, Entity, GameView, LocationState } from "./state/state";
import { THREAT_NOTICE_COOLDOWN_TURNS } from "./state/state";
import type { ContentRegistry } from "./templates";
import { creatureTemplate } from "./templates";
import { encounterLocation, installOverworld, siteAt } from "./world/overworld";
import { installExits } from "./world/generate-location";
import { createLocationStore } from "./world/location-store";
import {
  initializeNamedNpcs,
  npcDuty,
  npcDutyCells,
  npcExit,
  npcMayTravel,
  reconcileNpcTravel,
} from "./world/npc-travel";
import type { GameSnapshot } from "./save/types";
import type { LocationReader, LocationStore } from "./world/location-store";
import type { LocationDefinition } from "./world/world";

export type CommandResult =
  { readonly ok: true; readonly events: readonly GameEvent[] } | RejectedCommand;

type Listener = (events: readonly GameEvent[]) => void;

export interface Game {
  readonly state: DeepReadonly<GameView>;
  readonly locations: LocationReader;
  actorAt(point: Point): EntityId | undefined;
  isVisible(point: Point): boolean;
  inSight(point: Point): boolean;
  visibilityAt(point: Point): Visibility;
  silhouetteAt(point: Point): string | undefined;
  lightLevel(point: Point): number;
  lastNoise(): DeepReadonly<NoiseField> | undefined;
  tacticsOverlay(
    id: EntityId,
  ): { readonly goal?: Point; readonly danger: readonly Point[] } | undefined;
  visionDistance(point: Point): number;
  execute(command: Command, observeAction?: ActionObserver): CommandResult;
  snapshot(): GameSnapshot;
  markSaved(versions: Readonly<Record<string, number>>, saves: number): void;
  subscribe(listener: Listener): () => void;
}

interface RuntimeOptions {
  readonly profiler?: Profiler;
  readonly debug?: DebugSink;
  readonly allowDevCommands?: boolean;
  readonly playerOnly?: boolean;
}

export interface CreateGameOptions extends RuntimeOptions {
  readonly content: ContentRegistry;
  readonly seed: string;
  readonly start: GameStart;
  readonly world?: readonly LocationDefinition[];
}

export function createGame({ content, seed, start, world, ...options }: CreateGameOptions): Game {
  validateObjectScripts(content);
  if (world?.some(({ source }) => source.kind === "facility")) {
    validateTraces(content);
  }
  validateDialogs(content);
  validateTerminals(content);
  validateSecurity(content);
  validateSchedules(content);
  validateQuests(content, world);
  validateTrade(content);
  validateLocationScripts(content, start.location);
  const state = createState(content, seed, start);
  if (world || Object.values(state.location.doors ?? {}).some(({ codeLock }) => codeLock)) {
    initializeDoorCodes(state.core, content);
  }
  const locations = createLocationStore();
  locations.put(state.location);
  if (world) {
    const definitions = sizeLocations(content, world, seed);
    const index = Object.fromEntries(
      definitions.map((definition) => [
        definition.id,
        {
          ...structuredClone(definition),
          generated: definition.id === state.location.id,
          revision: 0,
        },
      ]),
    );
    if (Object.keys(index).length !== world.length || !Object.hasOwn(index, state.location.id)) {
      throw new Error("Invalid world location index.");
    }
    for (const definition of world) {
      if (definition.source.kind === "map") {
        validateMapScripts(content, definition.source.map);
      }
      if (definition.exits.some((exit) => !Object.hasOwn(index, exit.destination))) {
        throw new Error(`Unknown linked location in ${definition.id}.`);
      }
    }
    const traces = assignWorldTraces(content, seed, definitions);
    state.core.world = { locations: index, ...(traces && { traces }) };
    if (
      content.overworld &&
      content.overworld.sites.every((site) => !!site.local || Object.hasOwn(index, site.location))
    ) {
      installOverworld(state.core.world, content.overworld, seed, state.location.id);
    }
    installExits(state.location, index[state.location.id]!, content);
    state.location.lastSimulatedAt = state.core.time;
  }
  numberPdas(content, seed, state.location, Object.values(state.core.world?.locations ?? {}));
  wearPdas(content, seed, state.location);
  applyBusinessHours(state.location, content, state.core.time);
  placeScheduledActors(state.location, content, state.core.time);
  initializeNamedNpcs(state, locations, content);
  return bindGame(state, locations, content, options, true);
}

export function loadGame(
  snapshot: GameSnapshot,
  content: ContentRegistry,
  options: RuntimeOptions = {},
): Game {
  const { core, locations: maps } = structuredClone(snapshot);
  if (
    core.world ||
    maps.some((map) => Object.values(map.doors ?? {}).some(({ codeLock }) => codeLock))
  ) {
    initializeDoorCodes(core, content);
  }
  const locations = createLocationStore();
  for (const map of maps) {
    locations.put(map);
    locations.clearDirty(map.id);
  }
  const location = locations.get(core.activeLocationId);
  if (!location) {
    throw new Error("The active saved location is missing.");
  }
  const state = { core, location };
  const player = location.entities[core.playerId];
  if (player && content.needs) {
    player.needs ??= initialNeeds(content.needs);
    updateNeedEffects(state, content, player);
  }
  initializeNamedNpcs(state, locations, content);
  return bindGame(state, locations, content, options, false);
}

function bindGame(
  state: GameView,
  locations: LocationStore,
  content: ContentRegistry,
  {
    profiler = noopProfiler,
    debug = noopDebugSink,
    allowDevCommands = false,
    playerOnly = false,
  }: RuntimeOptions,
  fresh: boolean,
): Game {
  let spatial = new SpatialIndex(state.location);
  const listeners = new Set<Listener>();
  let lastNoise: NoiseField | undefined;
  let strongestNoise = 0;
  const tacticalGoals = new Map<EntityId, Point>();
  let executing = false;
  let present: ActionObserver | undefined;
  let scriptBlastDepth = 0;
  const handledImpacts = new WeakSet<GameEvent>();
  let vision: ReturnType<typeof locationVision> | undefined;
  let visionRadius = 0;
  let visionAt = state.core.time;
  let illumination: LightField | undefined;
  let observer: DeepReadonly<Entity> | undefined;
  const eventContext = {
    content,
    isVisible,
    reputationHandled: (event: GameEvent) => handledImpacts.has(event),
    script: {
      spatial: () => spatial,
      trace,
      beforeDerived(event: GameEvent) {
        const hero = state.location.entities[state.core.playerId];
        const changedDoor =
          event.type === "doorOpened" ||
          event.type === "doorClosed" ||
          event.type === "lightingChanged" ||
          event.type === "powerChanged";
        if (changedDoor) {
          invalidateLighting(state.location);
        }
        if (changedDoor || (hero && observerRadius(hero) !== visionRadius)) {
          refreshVision();
        }
      },
    },
  };

  function visibilityAt(point: Point): Visibility {
    if (!vision?.canSee(point)) {
      return "unseen";
    }
    const { core, location } = state;
    const player = location.entities[core.playerId] ?? observer;
    return player && illumination
      ? lightVisibility(
          content,
          location,
          illumination,
          player,
          point,
          visionRadius,
          core.fullbright,
        )
      : "unseen";
  }

  function isVisible(point: Point): boolean {
    return visibilityAt(point) === "visible";
  }

  function rememberTerrain(): void {
    const { location } = state;
    if (!vision) {
      return;
    }
    if ((location.lighting || location.power || location.facility) && !location.rememberedTiles) {
      location.rememberedTiles = Uint16Array.from(location.tiles, (tile, index) =>
        location.explored[index] ? tile : 0,
      );
    }
    if (location.id === state.core.world?.overworld) {
      for (const site of Object.values(state.core.world.sites ?? {})) {
        if (isVisible(site.position)) {
          site.known = true;
        }
      }
    }
    const { visible } = vision;
    for (let i = 0; i < visible.length; i += 1) {
      if (visible[i] !== 1) {
        continue;
      }
      const point = cellPoint(i, location.width);
      const visibility = visibilityAt(point);
      if (
        visibility === "unseen" ||
        (visibility === "outline" && !hasDarkOutline(content, location, point))
      ) {
        continue;
      }
      if (visibility === "visible" || location.explored[i] === 0) {
        location.explored[i] = visibility === "visible" ? 1 : 2;
      }
      if (
        location.rememberedTiles &&
        (visibility === "visible" || !location.rememberedPower?.[i])
      ) {
        location.rememberedTiles[i] = location.tiles[i]!;
      }
    }
    if (rememberPower(location, state.core.world, isVisible)) {
      locations.markDirty(location.id);
    }
  }

  function refreshLight(forceMemory = false): void {
    const { location, core } = state;
    const next = lightField(
      content,
      location,
      core.time,
      undefined,
      content.lighting ? (calculate) => profile("game.light", calculate) : undefined,
      localWeather(content, core, location),
    );
    if (forceMemory || next !== illumination) {
      illumination = next;
      rememberTerrain();
    }
  }

  function observerRadius(player: Entity): number {
    const { core, location } = state;
    const radius = sightRadius(content, player);
    if (state.location.id !== state.core.world?.overworld) {
      return weatherSight(content, radius, localWeather(content, core, location));
    }
    const span = { night: 2, evening: 3, morning: 5, day: 6 } as const;
    return weatherSight(
      content,
      Math.min(radius, span[dayPeriod(content, core.time)]),
      localWeather(content, core, location),
    );
  }

  function refreshVision(): void {
    const { location, core } = state;
    const player = location.entities[core.playerId];
    const origin = player?.position;
    visionAt = core.time;
    if (!origin) {
      observer = undefined;
      vision = undefined;
      return;
    }
    observer = player;
    visionRadius = observerRadius(player);
    vision = profile("game.fieldOfView", () =>
      locationVision(content, location, origin, visionRadius, core.time),
    );
    refreshLight(true);
  }

  function refreshAtmosphere(): void {
    const { location, core } = state;
    const hero = location.entities[core.playerId];
    if (hero && observerRadius(hero) !== visionRadius) {
      refreshVision();
    }
    if (!location.smoke && !location.devices) {
      refreshLight();
      return;
    }
    const expiredSmoke = clearExpiredSmoke(location, core.time);
    const expiredDevice = expireDevices(content, location, core.time);
    if (
      expiredSmoke ||
      expiredDevice ||
      (visionAt !== core.time &&
        (location.devices ||
          Math.floor(visionAt / TICKS_PER_SECOND) !== Math.floor(core.time / TICKS_PER_SECOND)))
    ) {
      refreshVision();
    } else {
      refreshLight();
    }
  }

  function resolveSound(source: GameEvent): GameEvent[] {
    let sound: NoiseSource;
    if (source.type === "noiseEmitted") {
      sound = source;
    } else if (source.type === "explosion") {
      sound = { position: source.center, kind: "blast" };
    } else if (source.type === "keypadAlarm") {
      sound = { position: source.position, kind: "alarm" };
    } else if (
      source.type === "doorOpened" ||
      source.type === "doorClosed" ||
      source.type === "doorForced"
    ) {
      sound = { position: source.position, kind: "door" };
    } else if (source.type === "terrainDestroyed" && source.loudness) {
      sound = { position: source.position, kind: "impact", loudness: source.loudness };
    } else if (source.type === "itemThrown" && source.device !== undefined) {
      const scared = frightenedByFlare(state, content, source.device);
      return cries(state, content, scared, isVisible);
    } else {
      return [];
    }
    const response = emitNoise(state, content, sound, source.actor, (calculate) =>
      profile("game.noise", calculate),
    );
    if (!response) {
      return [];
    }
    if (response.field.peak >= strongestNoise) {
      lastNoise = response.field;
      strongestNoise = response.field.peak;
    }
    trace?.("noise", () => ({
      key: "dev.trace.noise",
      params: {
        kind: `noise.kind.${sound.kind}`,
        x: sound.position.x,
        y: sound.position.y,
        loudness: response.field.peak,
        listeners: response.listeners,
      },
    }));
    const hero = state.location.entities[state.core.playerId];
    const heard = response.heardByPlayer;
    const voices = cries(state, content, response.callers, isVisible);
    if (hero?.position && heard) {
      return [
        {
          type: "noiseHeard",
          actor: hero.id,
          at: source.at,
          kind: sound.kind,
          loudness: heard,
          direction: noiseBearing(hero.position, sound.position),
          marker: isVisible(sound.position) ? undefined : { ...sound.position },
        },
        ...voices,
      ];
    }
    if (voices.length) {
      return voices;
    }
    if (
      source.actor === state.core.playerId &&
      response.field.peak >= 16 &&
      response.listeners > 0
    ) {
      return [{ type: "noiseAnswered", actor: source.actor, at: source.at }];
    }
    return [];
  }

  function react(events: readonly GameEvent[], turnSound?: GameEvent): GameEvent[] {
    const resolved: GameEvent[] = [];
    const terrainChanged = events.some(
      ({ type }) =>
        type === "terrainDestroyed" ||
        type === "terminalDestroyed" ||
        type === "doorOpened" ||
        type === "doorClosed" ||
        type === "doorForced" ||
        type === "powerChanged",
    );
    const atmosphereChanged = events.some(
      ({ type }) => type === "itemThrown" || type === "explosion" || type === "keypadAlarm",
    );
    if (terrainChanged) {
      invalidateLighting(state.location);
    } else if (atmosphereChanged) {
      invalidateLightLevels(state.location, content);
    }
    const hero = state.location.entities[state.core.playerId];
    const heroMoved = events.some(
      ({ type, actor }) => type === "actorMoved" && actor === state.core.playerId,
    );
    if (
      terrainChanged ||
      atmosphereChanged ||
      heroMoved ||
      (hero && observerRadius(hero) !== visionRadius)
    ) {
      refreshVision();
    } else if (events.length) {
      refreshLight();
    }
    const produced = turnSound ? [turnSound, ...events] : events;
    // Beasts answer when the deed is done: the roar follows the shot.
    const answers: GameEvent[] = [];
    for (const event of produced) {
      if (
        event.type === "damageTaken" &&
        event.zone &&
        event.target.templateId &&
        isVisible(event.target.position)
      ) {
        learnZone(state.core, event.target.templateId, event.zone.id);
      }
      const partyEvents = [
        ...reactToPartyDamage(state, content, event),
        ...(event.type === "actorDied" &&
        event.killer !== undefined &&
        event.partyLeader !== event.creditedTo
          ? companionSpeech(state, content, state.location.entities[event.killer], "victory")
          : []),
        ...((event.type === "damageTaken" ||
          event.type === "blastDamage" ||
          event.type === "effectDamage") &&
        event.amount > 0
          ? companionSpeech(
              state,
              content,
              state.location.entities[
                event.type === "damageTaken" ? event.target.id : event.subject.id
              ],
              "hurt",
            )
          : []),
      ];
      const derived = runReactors(state, event, eventContext);
      resolved.push(
        event,
        ...derived,
        ...partyEvents.flatMap((entry) => [entry, ...runReactors(state, entry, eventContext)]),
      );
      for (const source of [event, ...derived, ...partyEvents]) {
        if (source.type === "blastTriggered") {
          resolved.push(...triggerBlast(source, state.location));
        }
        for (const heard of resolveSound(source)) {
          if (heard.type === "creatureCried") {
            answers.push(heard);
          } else {
            resolved.push(heard, ...runReactors(state, heard, eventContext));
          }
        }
      }
      for (const morale of reactToMorale(state, content, event)) {
        resolved.push(morale, ...runReactors(state, morale, eventContext));
      }
    }
    for (const answer of answers) {
      resolved.push(answer, ...runReactors(state, answer, eventContext));
    }
    refreshCombat();
    return resolved;
  }

  function refreshCombat(): void {
    const { core, location } = state;
    const weather = localWeather(content, core, location);
    for (const actor of Object.values(location.entities)) {
      const combat = actor.combat;
      if (!combat) {
        continue;
      }
      if (combat.fleeUntil !== undefined && combat.fleeUntil <= core.time) {
        delete combat.morale;
        delete combat.fleeUntil;
      }
      if (combat.aim) {
        const target = location.entities[combat.aim.target]?.position;
        const aimedAt = combat.aim.position;
        if (
          !target ||
          // The target stepped aside: the aim is to be taken anew.
          (aimedAt !== undefined && (aimedAt.x !== target.x || aimedAt.y !== target.y)) ||
          !(actor.id === core.playerId
            ? isVisible(target)
            : seesCombatTarget(content, location, actor, target, core.time, false, weather))
        ) {
          delete combat.aim;
        }
      }
      if (
        combat.preparation &&
        creatureTemplate(content, actor.templateId)?.specialAttack?.shape === "leap" &&
        woundPenalties(content, actor).some(({ blockedLeap }) => blockedLeap)
      ) {
        delete combat.preparation;
      }
    }
  }

  function weatherChange(previous: WeatherKind | undefined): GameEvent[] {
    const { core, location } = state;
    const next = localWeather(content, core, location)?.kind;
    return previous && next && previous !== next
      ? [{ type: "weatherChanged", actor: core.playerId, at: core.time, weather: next }]
      : [];
  }

  function performTurn(actor: Actor, command: TurnCommand, plan?: NpcTurnPlan) {
    const at = state.core.time;
    const previousWeather =
      content.weather?.regionSize && actor.id === state.core.playerId
        ? localWeather(content, state.core, state.location)?.kind
        : undefined;
    const from = actor.position;
    const ableToAct = !actor.combat?.staggered;
    const weapon =
      command.type === "attack"
        ? meleeWeapon(content, actor)
        : command.type === "fire"
          ? heldGun(content, actor)?.template.weapon
          : undefined;
    const loudness = weapon && weaponNoise(content, weapon);
    const result = executeTurn(
      state,
      content,
      spatial,
      actor,
      command,
      plan,
      trace,
      present,
      handleImpact,
    );
    if (!result.ok) {
      return result;
    }
    let sound: NoiseSource | undefined;
    if (content.noise && from && ableToAct) {
      if ((command.type === "move" || command.type === "swap") && actor.position) {
        const rattle = tileAt(content, state.location, actor.position)?.rattle;
        sound = {
          position: actor.position,
          kind: "step",
          ...(rattle && { loudness: Math.max(rattle, content.noise.loudness.step) }),
        };
      } else if (command.type === "attack" || command.type === "fire") {
        sound = { position: from, kind: command.type === "attack" ? "melee" : "shot", loudness };
      } else if (command.type === "shout") {
        sound = { position: from, kind: command.alarm ? "alarm" : "shout" };
      }
    }
    return {
      ok: true as const,
      events: react(
        previousWeather ? [...result.events, ...weatherChange(previousWeather)] : result.events,
        sound && { type: "noiseEmitted", actor: actor.id, at, ...sound },
      ),
    };
  }

  function handleImpact(events: readonly GameEvent[]): GameEvent[] {
    return events.flatMap((event) => {
      handledImpacts.add(event);
      return [event, ...reputationEvents(state, event, eventContext)];
    });
  }

  function blastAt(
    location: LocationState,
    actor: EntityId,
    position: Point,
    blast: BlastProfile,
    explosive?: BlastCause["explosive"],
  ) {
    const source = location.entities[actor] ?? state.location.entities[actor] ?? { id: actor };
    const active = location === state.location;
    if (active) {
      return react(
        detonate(
          state,
          content,
          spatial,
          source,
          position,
          blast,
          new Rng(state.core.rng),
          present,
          handleImpact,
          { cause: { kind: "blast", ...(explosive && { explosive }) } },
        ),
      );
    }
    const distant = { core: state.core, location };
    const index = new SpatialIndex(location);
    const events = detonate(
      distant,
      content,
      index,
      source,
      position,
      blast,
      new Rng(state.core.rng),
      undefined,
      undefined,
      { cause: { kind: "blast", ...(explosive && { explosive }) } },
    );
    locations.markDirty(location.id);
    invalidateLighting(location);
    const context = {
      content,
      isVisible: () => false,
      quiet: true,
      progressionPlayer: state.location.entities[state.core.playerId],
      script: { spatial: () => index, trace },
    };
    return events.flatMap((event) => {
      if (event.type === "explosion") {
        emitNoise(distant, content, { position: event.center, kind: "blast" }, event.actor);
      }
      const derived = runReactors(distant, event, context);
      return [
        event,
        ...derived,
        ...derived.flatMap((entry) =>
          entry.type === "blastTriggered" ? triggerBlast(entry, location) : [],
        ),
      ];
    });
  }

  function triggerBlast(
    event: Extract<GameEvent, { type: "blastTriggered" }>,
    location: LocationState,
  ): GameEvent[] {
    if (scriptBlastDepth >= 16) {
      return [
        {
          type: "scriptError",
          actor: event.actor,
          at: event.at,
          reason: "limit",
          detail: "explode",
        },
      ];
    }
    scriptBlastDepth += 1;
    try {
      return blastAt(location, event.actor, event.position, event.blast);
    } finally {
      scriptBlastDepth -= 1;
    }
  }

  function nextScheduled(): number {
    const { core, location } = state;
    const heard = Object.values(location.entities).some(
      ({ actor, id }) => actor && id !== core.playerId,
    );
    let next = Math.min(
      nextDrip(location),
      heard && runningGenerators(state).length
        ? (Math.floor(core.time / GENERATOR_PERIOD) + 1) * GENERATOR_PERIOD
        : Infinity,
    );
    for (const id of locations.ids()) {
      for (const { at } of Object.values(locations.get(id)?.scheduled ?? {})) {
        next = Math.min(next, at);
      }
    }
    return next;
  }

  function runScheduled(): GameEvent[] {
    const events: GameEvent[] = [];
    const { core, location: here } = state;
    if (here.leaks && runLeaks(content, here, core.time, new Rng(core.rng))) {
      refreshVision();
    }
    if (state.core.time % GENERATOR_PERIOD === 0) {
      events.push(
        ...react(runningGenerators(state).map((device) => generatorNoise(device, state.core.time))),
      );
    }
    for (const id of locations.ids()) {
      const location = locations.get(id)!;
      const due = Object.entries(location.scheduled ?? {})
        .filter(([, entry]) => entry.at <= state.core.time)
        .sort(([a, one], [b, two]) => one.at - two.at || Number(a) - Number(b));
      for (const [key, entry] of due) {
        if (!location.scheduled?.[Number(key)]) {
          continue;
        }
        delete location.scheduled[Number(key)];
        if (!Object.keys(location.scheduled).length) {
          delete location.scheduled;
        }
        if (entry.dud && entry.item) {
          // The fuse has burned down for nothing: the grenade lies there as dead iron.
          placeItem(content, location, entry.position, {
            id: Number(key),
            templateId: entry.item,
            count: 1,
            age: Math.max(entry.age ?? 0, SEIZED_AGE),
          });
          const failed: GameEvent = {
            type: "ordnanceFailed",
            actor: entry.source,
            at: state.core.time,
            item: entry.item,
            failure: "dud",
            position: { ...entry.position },
          };
          events.push(...(location === state.location ? react([failed]) : []));
          continue;
        }
        events.push(...blastAt(location, entry.source, entry.position, entry.blast, entry.item));
      }
    }
    return events;
  }

  function changeLocation(actor: Actor, command: TravelCommand | DevWorldCommand) {
    const previous = state.location;
    const result = travel(state, content, locations, actor, command, (generate) =>
      profile("game.generateLocation", generate),
    );
    if (!result.ok) {
      return result;
    }
    if (state.location !== previous) {
      delete state.core.recentThreats;
    }
    spatial = result.spatial;
    lastNoise = undefined;
    tacticalGoals.clear();
    reconcileNpcTravel(state, locations, content, false);
    if (state.location.facility) {
      const fallback = content.facilities?.find(
        ({ id }) => id === state.location.facility?.id,
      )?.fallback;
      for (const room of state.location.facility.rooms) {
        if (room.relaxed?.length || room.role === fallback) {
          trace("gen", () => ({
            key: room.relaxed?.length ? "dev.trace.gen.relaxed" : "dev.trace.gen.fallback",
            params: { id: room.id, role: room.role, rules: room.relaxed?.join(", ") ?? "" },
          }));
        }
      }
    }
    spatial = new SpatialIndex(state.location);
    refreshVision();
    return { ok: true as const, events: react(result.events) };
  }

  function startEncounter(actor: Actor, events: GameEvent[], force: boolean): boolean {
    const { core, location } = state;
    const position = actor.position;
    const world = core.world;
    if (
      !world ||
      world.overworld !== location.id ||
      !content.overworld ||
      !position ||
      (!force && siteAt(world, position))
    ) {
      return false;
    }
    const definition = encounterLocation(
      content.overworld,
      location,
      position,
      dayPeriod(content, core.time),
      core.time,
      core.meta.worldSeed,
      force,
    );
    if (!definition) {
      return false;
    }
    world.locations[definition.id] = { ...definition, generated: false, revision: 0 };
    const result = changeLocation(actor, {
      type: "dev.goto",
      actor: actor.id,
      location: definition.id,
    });
    if (!result.ok) {
      delete world.locations[definition.id];
      return false;
    }
    events.push(
      ...result.events,
      ...react([{ type: "overworldEncounter", actor: actor.id, at: core.time }]),
    );
    return true;
  }

  function planNpc(actor: Actor): {
    command: TurnCommand;
    plan: NpcTurnPlan;
    exit?: LocationDefinition["exits"][number];
  } {
    const { location, core } = state;
    const weather = localWeather(content, core, location);
    const from = actor.position;
    const template = creatureTemplate(content, actor.templateId);
    const activity = activityOf(content, actor, core.time, location);
    const baseSight = weatherSight(content, sightRadius(content, actor), weather);
    const radius =
      activity === "sleep"
        ? Math.min(1, baseSight)
        : activity === "eat"
          ? Math.ceil(baseSight / 2)
          : baseSight;
    const special = template?.specialAttack;
    const hero = location.entities[core.playerId];
    const leader = actor.companion ? location.entities[actor.companion.leaderId] : undefined;
    const followDistance =
      from && leader?.position && content.party
        ? (() => {
            const eye = leader.position;
            const range = chebyshevDistance(from, eye);
            const trailing = companionsOf(location, leader.id).some(
              (member) =>
                member.id !== actor.id &&
                member.position &&
                chebyshevDistance(member.position, eye) > range,
            );
            return Math.max(1, content.party.distance - Number(trailing));
          })()
        : undefined;
    const heroSharesVision =
      hero && sightRadius(content, hero) === sightRadius(content, { templateId: hero.templateId });
    const smoke = smokeField(content, location, core.time);
    const illumination = lightField(content, location, core.time, undefined, undefined, weather);
    const brain = actor.brain && content.brains?.[actor.brain.profileId];
    const fearLight = brain?.behaviors.includes("fearLight");
    const scaryFlares = fearLight
      ? activeFlares(content, location, core.time).filter(({ scary }) => scary)
      : [];
    const flareThreat = from
      ? scaryFlares
          .filter((flare) => flareLightAt(content, location, from, flare, smoke) > 0)
          .sort((a, b) => distanceSquared(from, a.position) - distanceSquared(from, b.position))[0]
          ?.position
      : undefined;
    const obscuredBySmoke = (point: Point) => {
      if (!from) {
        return false;
      }
      const range = chebyshevDistance(from, point);
      return (
        range <= radius &&
        smokeSightCost(smoke, location.width, from, point) > (radius - range) * SIGHT_UNITS_PER_CELL
      );
    };
    const storedDiversion = actor.brain?.memory.diversion;
    const diversion =
      storedDiversion && storedDiversion.until > core.time ? storedDiversion : undefined;
    const canSee = (target: { id: EntityId; position: Point }): boolean => {
      if (!from || target.id === diversion?.source) {
        return false;
      }
      const distance = chebyshevDistance(from, target.position);
      if (
        distance > radius ||
        obscuredBySmoke(target.position) ||
        !isLitFor(content, location, illumination, actor, target.position)
      ) {
        return false;
      }
      return target.id === core.playerId &&
        heroSharesVision &&
        distance <= weatherSight(content, sightRadius(content, hero), weather)
        ? (vision?.hasLineOfSight(from) ?? false)
        : hasLineOfSight(
            from,
            target.position,
            (point) => !tileAt(content, location, point)?.transparent,
          );
    };
    const guard = brain?.tactics?.guardTerritory;
    const candidate =
      hero?.position && !areHostile(content, actor, hero, core, location.entities)
        ? { id: hero.id, position: hero.position }
        : undefined;
    const gates =
      guard?.gates && candidate && !leader && !actor.combat?.parley?.spared
        ? Object.entries(location.doors ?? {}).filter(
            ([, door]) => door.tag && guard.gates?.includes(door.tag),
          )
        : [];
    const gateRange =
      candidate && gates.length
        ? Math.min(
            ...gates.map(([index]) =>
              chebyshevDistance(candidate.position, cellPoint(Number(index), location.width)),
            ),
          )
        : Infinity;
    const trespasser =
      candidate && (gateRange <= 1 || gates.some(([, door]) => door.open))
        ? candidate.id
        : undefined;
    const challenge =
      candidate && guard && gateRange <= 2 && !trespasser && canSee(candidate)
        ? { key: guard.warningKey, warned: actor.brain?.memory.tactics?.warned === candidate.id }
        : undefined;
    const group = groupDuty(content, state, actor);
    const source = core.world?.locations[location.id]?.source;
    const oldPost =
      from && source?.kind === "map" && (group || actor.activity === "guard")
        ? source.map.actors
            ?.filter((spawn) =>
              actor.tag ? spawn.tag === actor.tag : spawn.templateId === actor.templateId,
            )
            .sort(
              (a, b) => distanceSquared(from, a.position) - distanceSquared(from, b.position),
            )[0]?.position
        : undefined;
    const home =
      actor.brain?.memory.post ??
      (group || actor.activity === "guard" ? (oldPost ?? from) : undefined);
    const personalThreat = actor.brain?.memory.attackedBy;
    const attackedBy =
      personalThreat && personalThreat.until > core.time ? personalThreat : undefined;
    const defended = group?.defended;
    const guarded =
      defended &&
      ((defended.brain?.memory.attackedBy?.until ?? 0) > core.time ||
        defended.brain?.memory.targetId !== undefined)
        ? defended.position
        : undefined;
    const seen = observeEnemies(
      content,
      state,
      actor,
      canSee,
      obscuredBySmoke,
      trespasser,
      group?.priority,
    );
    const acoustic =
      actor.brain && content.noise
        ? memoryOfSound(actor.brain.memory, core.time, !!seen.target)
        : {};
    const observation = {
      ...seen,
      memory: {
        ...seen.memory,
        ...acoustic,
        ...(diversion ? { diversion } : {}),
        ...(home ? { post: { ...home } } : {}),
        ...(attackedBy ? { attackedBy } : {}),
      },
    };
    const rng: RngState = [...core.rng];
    const opensDoors = !!leader || brain?.opensDoors === true;
    // Mines are seen blinking: people walk round them, beasts and the panicked do not care.
    const keepsOff = {
      id: actor.id,
      ...(leader
        ? { brainProfile: "brain.settler" as const }
        : actor.brain && { brainProfile: actor.brain.profileId }),
      fleeing: actor.combat?.morale === "flee",
    };
    const minded = (point: Point) => {
      const found = location.mines && mineAt(location, point);
      return !!found && avoidsMine(content, keepsOff, found.mine);
    };
    const danger = new Set(
      Object.values(location.entities).flatMap((other) =>
        other.id === actor.id
          ? []
          : (other.combat?.preparation?.cells ?? []).map((cell) => cellIndex(cell, location.width)),
      ),
    );
    const bombCells = new Set<number>();
    if (from) {
      for (const { position, blast, source } of Object.values(location.scheduled ?? {})) {
        if (
          source !== actor.id &&
          (chebyshevDistance(from, position) > radius ||
            obscuredBySmoke(position) ||
            !hasLineOfSight(
              from,
              position,
              (point) => !tileAt(content, location, point)?.transparent,
            ))
        ) {
          continue;
        }
        for (const ring of blastRings(content, location, position, blast.radius + 1)) {
          for (const point of ring) {
            bombCells.add(cellIndex(point, location.width));
          }
        }
      }
    }
    const blastDanger =
      bombCells.size > 0
        ? (point: Point) =>
            isInBounds(location, point) && bombCells.has(cellIndex(point, location.width))
        : undefined;
    const calm =
      !flareThreat &&
      !observation.target &&
      !observation.memory.targetId &&
      !observation.memory.noise &&
      !diversion &&
      !(from && blastDanger?.(from));
    const mayTravel = calm && npcMayTravel(state, content, actor, location);
    const namedDuty = core.world && npcDuty(content, core.world, actor, core.time);
    const duty = namedDuty ?? scheduledAtTime(content, actor, core.time);
    const exit =
      core.world && mayTravel ? npcExit(spatial, core.world, state, content, actor) : undefined;
    const schedule = exit
      ? { activity: "work" as const, cells: [exit.position] }
      : duty &&
          calm &&
          (!duty.location || duty.location === location.id) &&
          (duty.activity !== "sleep" || !observation.memory.awakenedUntil)
        ? {
            activity: duty.activity ?? ("work" as const),
            cells: namedDuty
              ? npcDutyCells(location, namedDuty)
              : duty.place
                ? scheduleCells(location, { place: duty.place })
                : [],
          }
        : undefined;
    const enemyId = seen.target?.id ?? seen.memory.targetId;
    const enemy = enemyId === undefined ? undefined : location.entities[enemyId];
    const threat = seen.target?.position ?? seen.memory.lastSeenAt;
    const lit = (point: Point) =>
      (illumination.levels[cellIndex(point, location.width)] ?? 0) >=
      (content.lighting?.minimum ?? 1);
    const exposed = (point: Point) =>
      !!threat &&
      hasLineOfSight(threat, point, (cell) => !tileAt(content, location, cell)?.transparent);
    let tactics: TacticalPlan | undefined;
    let behavior: string | undefined;
    const command = decide({
      grid: location,
      content,
      actor,
      observation,
      leader: leader?.position,
      cover: group?.cover,
      seeksCover: group?.member.seeksProtection,
      guarded,
      post: home ? { point: home, radius: group?.member.postRadius ?? 0 } : undefined,
      challenge,
      followDistance,
      resupply:
        seen.target &&
        leader?.position &&
        (actor.health?.hp ?? 0) > (maximumHealth(content, actor) ?? 0) / 3
          ? (canEnter) =>
              resupplyInCombat(
                content,
                location,
                actor,
                leader.position!,
                seen.target!.position,
                (point) =>
                  !!tileAt(content, location, point)?.passable &&
                  canEnter(point) &&
                  !blastDanger?.(point) &&
                  !obscuredBySmoke(point),
              )
          : undefined,
      isDoor: (point) => !!doorAt(location, point),
      flareThreat,
      activity: actor.activity ? activity : undefined,
      canShootAt: seen.target
        ? (point) =>
            chebyshevDistance(point, seen.target!.position) <= 3 ||
            smokeSightCost(smoke, location.width, point, seen.target!.position) <
              SIGHT_UNITS_PER_CELL
        : undefined,
      tactics:
        brain?.tactics && from
          ? {
              at: core.time,
              memory: actor.brain?.memory.tactics,
              target: seen.target,
              lastSeen: seen.memory.lastSeenAt,
              packmates: brain.tactics.pack
                ? Object.values(location.entities).flatMap((ally) =>
                    ally.id !== actor.id &&
                    ally.actor &&
                    ally.health &&
                    ally.position &&
                    ally.brain?.profileId === actor.brain?.profileId &&
                    ally.faction === actor.faction &&
                    ally.combat?.morale !== "flee"
                      ? [ally.position]
                      : [],
                  )
                : [],
              allies: brain.tactics.callForHelp
                ? Object.values(location.entities).flatMap((ally) =>
                    ally.id !== actor.id &&
                    ally.actor &&
                    ally.position &&
                    actor.faction &&
                    ally.faction === actor.faction
                      ? [ally.position]
                      : [],
                  )
                : [],
              enemyArmed: !!enemy && !!heldGun(content, enemy),
              enemyBusy:
                !!enemy &&
                ((enemy.combat?.busyUntil ?? 0) > core.time ||
                  (enemy.combat?.aim !== undefined && enemy.combat.aim.target !== actor.id) ||
                  woundPenalties(content, enemy).length > 0),
              lit,
              exposed,
              spotted: (point) =>
                !!enemy &&
                !!threat &&
                exposed(point) &&
                lightVisibility(
                  content,
                  location,
                  illumination,
                  { ...enemy, position: threat },
                  point,
                  sightRadius(content, enemy),
                  enemy.id === core.playerId && core.fullbright,
                ) !== "unseen",
              covered: (point) =>
                !!seen.target && !!partialCover(content, location, seen.target.position, point),
              chokepoint: (point) =>
                isChokepoint(
                  location,
                  point,
                  (cell) => tileAt(content, location, cell)?.passable === true,
                ),
              nearWall: (point) =>
                CELL_FACES.some(
                  (direction) => !tileAt(content, location, step(point, direction))?.passable,
                ),
            }
          : undefined,
      onTactics: (choice) => {
        tactics = choice;
      },
      onBehavior: (choice) => {
        behavior = choice;
      },
      schedule,
      rng: new Rng(rng),
      trace,
      closedDoor(point) {
        const door = doorAt(location, point);
        return door?.open === false && powered(location, door.powered, core.world);
      },
      playerPosition: location.entities[core.playerId]?.position,
      danger: danger.size > 0 ? (point) => danger.has(cellIndex(point, location.width)) : undefined,
      blastDanger,
      throwExplosive(target) {
        if (
          !from ||
          Object.values(location.scheduled ?? {}).some(({ source }) => source === actor.id)
        ) {
          return;
        }
        for (const item of actor.inventory?.items ?? []) {
          const template = content.items?.[item.templateId];
          if (
            template?.throwable?.effect.kind !== "blast" ||
            !template.explosion ||
            chebyshevDistance(from, target) > throwRange(content, actor, item)
          ) {
            continue;
          }
          const landing = throwPath(content, location, from, target, item).at(-1)!;
          const hit = new Set(
            blastRings(content, location, landing, template.explosion.radius)
              .flat()
              .map((point) => cellIndex(point, location.width)),
          );
          if (
            hit.has(cellIndex(target, location.width)) &&
            !Object.values(location.entities).some(
              (other) =>
                other.actor &&
                other.position &&
                hit.has(cellIndex(other.position, location.width)) &&
                (other.id === actor.id ||
                  !areHostile(content, actor, other, core, location.entities)),
            )
          ) {
            return { type: "throw", actor: actor.id, item: item.id, target };
          }
        }
      },
      canPrepare:
        from &&
        special &&
        (special.shape !== "leap" ||
          !woundPenalties(content, actor).some(({ blockedLeap }) => blockedLeap))
          ? (point) => {
              const area = specialArea(content, location, from, point, special);
              return (
                area.some((cell) => cell.x === point.x && cell.y === point.y) &&
                (!leader ||
                  !area.some((cell) => {
                    const occupant = spatial.actorAt(cell);
                    const target = occupant === undefined ? undefined : location.entities[occupant];
                    return target && sameParty(actor, target);
                  }))
              );
            }
          : undefined,
      shotFrom(from, to) {
        return lineOfFire(
          content,
          location,
          (point) => {
            const id = spatial.actorAt(point);
            return id === actor.id ? undefined : id;
          },
          from,
          to,
        );
      },
      canEnter(point) {
        const occupant = spatial.actorAt(point);
        const door = doorAt(location, point);
        return (
          (tileAt(content, location, point)?.passable === true ||
            (opensDoors &&
              door?.open === false &&
              !door.locked &&
              powered(location, door.powered, core.world))) &&
          (occupant === undefined || occupant === actor.id) &&
          (!actor.tetherZone || zoneContains(location, actor.tetherZone, point)) &&
          !explosiveAt(content, location.entities, point) &&
          !minded(point) &&
          !solidAt(content, location, point) &&
          (!!flareThreat ||
            !scaryFlares.some((flare) => flareLightAt(content, location, point, flare, smoke) > 0))
        );
      },
    });
    const noise = observation.memory.noise;
    const memory = {
      ...(noise && command.type === "shout" && command.alarm
        ? { ...observation.memory, noise: { ...noise, alarmed: true as const } }
        : noise &&
            noise.reaction !== "flee" &&
            noise.checkingSince === undefined &&
            (command.type === "wait" ||
              (from &&
                chebyshevDistance(from, noise.position) <= 1 &&
                spatial.actorAt(noise.position) !== undefined))
          ? { ...observation.memory, noise: { ...noise, checkingSince: core.time } }
          : observation.memory),
    };
    const tacticalMemory = { ...(tactics?.memory ?? actor.brain?.memory.tactics) };
    if (
      (challenge && command.type === "shout" && command.warning) ||
      (trespasser && actor.brain?.memory.tactics?.warned === trespasser)
    ) {
      tacticalMemory.warned = core.playerId;
    }

    if (allowDevCommands) {
      if (tactics?.goal) {
        tacticalGoals.set(actor.id, tactics.goal);
      } else {
        tacticalGoals.delete(actor.id);
      }
    }
    if (tactics?.forgetTarget) {
      delete memory.targetId;
      delete memory.lastSeenAt;
      delete memory.lostInSmokeAt;
    }
    if (
      brain?.tactics?.hitAndRun &&
      threat &&
      (command.type === "attack" || command.type === "releaseAttack")
    ) {
      tacticalMemory.retreat = {
        from: { ...threat },
        until: Math.min(Number.MAX_SAFE_INTEGER, core.time + brain.tactics.hitAndRun.ticks),
      };
    }
    if (Object.keys(tacticalMemory).length > 0) {
      Object.assign(memory, { tactics: tacticalMemory });
    }
    const note =
      behavior &&
      actor.templateId &&
      content.habits?.[actor.templateId]?.[behavior] &&
      from &&
      isVisible(from) &&
      (command.type !== "wait" || behavior === "ambush")
        ? habitFlag(actor.templateId, behavior)
        : undefined;
    const gun = actor.companion ? heldGun(content, actor) : undefined;
    const maxHp = actor.companion ? maximumHealth(content, actor) : undefined;
    const speech =
      !actor.companion || !seen.target
        ? undefined
        : behavior === "flee" || (command.type === "move" && command.intent === "flee")
          ? "flee"
          : gun && !gun.item.loaded && !ammoAvailable(actor, gun.template.weapon.ammo)
            ? "empty"
            : maxHp && actor.health && actor.health.hp * 2 <= maxHp
              ? "hurt"
              : seen.target.id !== actor.brain?.memory.targetId
                ? "enemy"
                : undefined;
    return {
      command,
      plan: {
        rng,
        memory,
        habit: note,
        hostileTo: trespasser,
        speech,
        disturbed:
          seen.target && (actor.activity === "sleep" || actor.activity === "eat")
            ? true
            : undefined,
        frightenedByLight: !!flareThreat,
        evadingBlast:
          !!from &&
          blastDanger?.(from) === true &&
          (command.type === "move" || command.type === "openDoor"),
      },
      exit: exit && from?.x === exit.position.x && from.y === exit.position.y ? exit : undefined,
    };
  }

  type BreakState = {
    readonly activity: "sleep" | "rest";
    readonly untilRecovered?: true;
    interrupted?: "threat" | "damage" | "noise";
  };

  function dangerousTurns(): boolean {
    if (Object.keys(state.location.scheduled ?? {}).length) {
      return true;
    }
    const actors = Object.values(state.location.entities).filter(({ actor }) => actor);
    return (
      actors.some(
        (a) =>
          a.brain &&
          actors.some(
            (b) => a.id !== b.id && areHostile(content, a, b, state.core, state.location.entities),
          ),
      ) ||
      actors.some(
        (actor) =>
          hasNoiseTask(actor.brain?.memory, state.core.time) ||
          (actor.brain?.memory.diversion?.until ?? 0) > state.core.time,
      )
    );
  }

  function visibleThreat(): boolean {
    const hero = state.location.entities[state.core.playerId];
    return (
      !!hero &&
      visibleActors().some((actor) =>
        areHostile(content, hero, actor, state.core, state.location.entities),
      )
    );
  }

  function recordBreakDamage(events: readonly GameEvent[], rest: BreakState): void {
    const player = state.core.playerId;
    if (
      events.some(
        (event) =>
          (event.type === "damageTaken" && event.target.id === player) ||
          ((event.type === "blastDamage" || event.type === "effectDamage") &&
            event.amount > 0 &&
            event.subject.id === player),
      )
    ) {
      rest.interrupted = "damage";
    } else if (
      rest.activity === "sleep" &&
      content.noise &&
      events.some(
        (event) =>
          (event.type === "noiseHeard" || event.type === "creatureCried") &&
          event.loudness >= content.noise!.wake,
      )
    ) {
      rest.interrupted ??= "noise";
    }
  }

  function advanceClock(
    target: number,
    events?: GameEvent[],
    rest?: BreakState,
    skipTurns = false,
  ): void {
    const { location, core } = state;
    const previousWeather = localWeather(content, core, location)?.kind;
    const before = core.time;
    advanceTimedEffects(
      state,
      content,
      spatial,
      target,
      (timed) => {
        refreshAtmosphere();
        const resolved = react(timed);
        events?.push(...resolved);
        if (rest) {
          recordBreakDamage(resolved, rest);
        }
      },
      rest ? core.playerId : undefined,
      rest && (() => !!rest.interrupted || visibleThreat() || (skipTurns && dangerousTurns())),
      rest?.activity === "sleep",
      {
        next: nextScheduled,
        run() {
          const resolved = runScheduled();
          events?.push(...resolved);
          if (rest) {
            recordBreakDamage(resolved, rest);
          }
        },
      },
    );
    for (const subject of Object.values(location.entities)) {
      const brain = subject.brain;
      if (
        brain &&
        (brain.memory.noise ||
          brain.memory.awareness ||
          brain.memory.awakenedUntil ||
          brain.memory.decoyAt !== undefined)
      ) {
        const acoustic = memoryOfSound(brain.memory, core.time);
        const memory = { ...brain.memory, ...acoustic };
        for (const key of ["noise", "awareness", "awakenedUntil", "decoyAt"] as const) {
          if (acoustic[key] === undefined) {
            delete memory[key];
          }
        }
        brain.memory = memory;
      }
    }
    refreshAtmosphere();
    // A lock that has been guessed at keeps calling for a few seconds.
    const beeps = alarmBeeps(content, location, before, core.time);
    if (beeps.length) {
      events?.push(
        ...react(
          beeps.map(({ position, at }) => ({
            type: "noiseEmitted" as const,
            actor: core.playerId,
            at,
            position,
            kind: "alarm" as const,
          })),
        ),
      );
    }
    const weatherEvents = weatherChange(previousWeather);
    if (weatherEvents.length > 0) {
      const resolved = react(weatherEvents);
      events?.push(...resolved);
    }
    const doors = applyBusinessHours(location, content, core.time);
    if (doors.length) {
      const resolved = react(doors);
      events?.push(...resolved);
      if (rest) {
        recordBreakDamage(resolved, rest);
      }
    }
    if (skipTurns) {
      if (placeScheduledActors(location, content, core.time)) {
        spatial = new SpatialIndex(location);
      }
      for (const entity of Object.values(location.entities)) {
        if (entity.actor && entity.id !== core.playerId) {
          entity.actor.nextActAt = Math.max(core.time, entity.actor.nextActAt);
        }
      }
    }
    const transitions = reconcileNpcTravel(state, locations, content, !skipTurns);
    if (transitions.length || (skipTurns && core.world?.npcs)) {
      spatial = new SpatialIndex(location);
      events?.push(...react(transitions));
    }
    refreshLight();
    refreshCombat();
  }

  function advanceToPlayer(events?: GameEvent[], rest?: BreakState): void {
    while (state.location.entities[state.core.playerId]) {
      const hero = state.location.entities[state.core.playerId]!;
      if (hero.actor && (playerOnly || state.location.id === state.core.world?.overworld)) {
        advanceClock(hero.actor.nextActAt, events, rest, true);
        return;
      }
      if (rest && hero.actor) {
        if (!rest.interrupted && visibleThreat()) {
          rest.interrupted = "threat";
        }
        if (rest.interrupted || (rest.untilRecovered && recovered(content, hero))) {
          hero.actor.nextActAt = state.core.time;
          return;
        }
        if (state.core.time < hero.actor.nextActAt && !dangerousTurns()) {
          const step = rest.untilRecovered ? 10 * TICKS_PER_SECOND : TICKS_PER_MINUTE;
          advanceClock(Math.min(state.core.time + step, hero.actor.nextActAt), events, rest, true);
          continue;
        }
      }
      const next = nextActor(state.location.entities);
      if (!next) {
        throw new Error("Expected an actor in the turn queue.");
      }
      advanceClock(next.actor.nextActAt, events, rest);
      if (!state.location.entities[state.core.playerId]) {
        return;
      }
      if (
        rest &&
        (rest.interrupted || visibleThreat() || (rest.untilRecovered && recovered(content, hero)))
      ) {
        continue;
      }
      const actor = nextActor(state.location.entities)!;
      if (actor.actor.nextActAt > state.core.time) {
        continue;
      }
      if (actor.id === state.core.playerId) {
        return;
      }
      const wait: TurnCommand = { type: "wait", actor: actor.id };
      const decision = actor.brain ? profile("game.ai", () => planNpc(actor)) : undefined;
      if (decision?.exit) {
        const transitions = reconcileNpcTravel(state, locations, content, true, {
          actor,
          exit: decision.exit,
        });
        if (transitions.length) {
          spatial = new SpatialIndex(state.location);
          events?.push(...react(transitions));
          continue;
        }
      }
      let result = performTurn(actor, decision?.command ?? wait, decision?.plan);
      if (!result.ok && decision) {
        result = performTurn(actor, wait, decision.plan);
      }
      if (!result.ok) {
        throw new Error(`Scheduled wait was rejected: ${result.reason}.`);
      }
      events?.push(...result.events);
      if (rest) {
        recordBreakDamage(result.events, rest);
      }
    }
  }

  function tacticsOverlay(id: EntityId) {
    const { location } = state;
    const subject = location.entities[id];
    const memory = subject?.brain?.memory;
    if (!allowDevCommands || !subject?.position || !memory) {
      return;
    }
    const danger = Object.values(location.entities).flatMap((other) =>
      other.id === id ? [] : (other.combat?.preparation?.cells ?? []),
    );
    const enemy = memory.targetId === undefined ? undefined : location.entities[memory.targetId];
    const threat = memory.lastSeenAt;
    const gun = enemy && heldGun(content, enemy);
    if (gun && threat) {
      const { x, y } = subject.position;
      const range = Math.min(8, gun.template.weapon.range);
      for (
        let row = Math.max(0, y - range);
        row <= Math.min(location.height - 1, y + range);
        row += 1
      ) {
        for (
          let col = Math.max(0, x - range);
          col <= Math.min(location.width - 1, x + range);
          col += 1
        ) {
          const point = { x: col, y: row };
          if (
            tileAt(content, location, point)?.passable &&
            chebyshevDistance(point, threat) <= gun.template.weapon.range &&
            hasLineOfSight(threat, point, (cell) => !tileAt(content, location, cell)?.transparent)
          ) {
            danger.push(point);
          }
        }
      }
    }
    return {
      goal:
        tacticalGoals.get(id) ??
        memory.diversion?.point ??
        memory.tactics?.ambush?.point ??
        memory.tactics?.post,
      danger,
    };
  }

  function visibleActors() {
    return Object.values(state.location.entities).filter(
      (entity) =>
        entity.actor &&
        entity.id !== state.core.playerId &&
        entity.position &&
        isVisible(entity.position),
    );
  }

  function playRound(command: Command): CommandResult {
    if (isDevCommand(command) && !allowDevCommands) {
      return { ok: false, reason: "command.devDisabled" };
    }
    if (command.actor !== state.core.playerId) {
      return { ok: false, reason: "command.notPlayer" };
    }
    const { core, location } = state;
    const player = location.entities[core.playerId];
    if (!player?.actor) {
      return { ok: false, reason: "command.playerDead" };
    }
    // A talk over a walkie does not stop the world: the hero walks on and answers at once.
    const onAir = core.interaction?.kind === "dialog" && core.interaction.device !== undefined;
    const blocking = !!core.interaction && !onAir;
    const actor =
      blocking || playerOnly || (onAir && isDialogCommand(command))
        ? (player as Actor)
        : nextActor(location.entities);
    if (!actor || actor.id !== command.actor) {
      return { ok: false, reason: "command.notYourTurn" };
    }
    if (command.type === "dev.revealSites" || command.type === "dev.encounter") {
      if (core.interaction) {
        return { ok: false, reason: "command.interactionActive" };
      }
      if (command.type === "dev.revealSites") {
        for (const site of Object.values(core.world?.sites ?? {})) {
          site.known = true;
        }
        return { ok: true, events: [] };
      }
      const events: GameEvent[] = [];
      return startEncounter(actor, events, true)
        ? { ok: true, events }
        : { ok: false, reason: "command.noEncounter" };
    }
    if (command.type === "readMemo") {
      markMemoRead(state, content, command.topic);
      return { ok: true, events: [] };
    }
    if (command.type === "finishChat") {
      const chat = Object.hasOwn(content.chats ?? {}, command.chat)
        ? content.chats?.[command.chat]
        : undefined;
      if (!chat) {
        return { ok: false, reason: "command.dialogUnavailable" };
      }
      if (chat.once) {
        (core.flags ??= {})[chatFlag(command.chat)] = true;
      }
      return { ok: true, events: [] };
    }
    // A badge shown in a shop or in someone's locker is copied right there.
    if (
      command.type === "copyBadges" &&
      (core.interaction?.kind === "trade" || core.interaction?.kind === "transfer")
    ) {
      const result = executeInventory(state, content, actor, command);
      return result.ok ? { ...result, events: react(result.events) } : result;
    }
    if (command.type === "read") {
      const result = readDocument(command, {
        state,
        content,
        subject: actor,
        rng: new Rng(core.rng),
        spatial,
        trace,
      });
      return result.ok ? { ...result, events: react(result.events) } : result;
    }
    // A keypad or a terminal opened over a talk on the walkie sets the talk aside till it closes;
    // the voice is gone with the walkie dropped or left behind in another place.
    const before = core.interaction;
    const isTalk = (value: Interaction | undefined): value is DialogInteraction =>
      value?.kind === "dialog" && value.device !== undefined;
    const keepTalk = () => {
      if (
        isTalk(before) &&
        core.interaction &&
        core.interaction !== before &&
        !isTalk(core.interaction)
      ) {
        core.parkedTalk = before;
      }
      if (!core.interaction && core.parkedTalk) {
        core.interaction = core.parkedTalk;
        delete core.parkedTalk;
      }
      const held = (talk: DialogInteraction) =>
        command.type !== "travel" &&
        !!location.entities[core.playerId]?.inventory?.items.some(({ id }) => id === talk.device);
      if (core.parkedTalk && !held(core.parkedTalk)) {
        delete core.parkedTalk;
      }
      if (isTalk(core.interaction) && !held(core.interaction)) {
        delete core.interaction;
      }
    };
    if (command.type === "endInteraction" && core.interaction?.kind === "readable") {
      if (core.interaction.from) {
        core.interaction = core.interaction.from;
        return { ok: true, events: [] };
      }
      delete core.interaction;
      keepTalk();
      advanceToPlayer();
      return { ok: true, events: [] };
    }
    if (command.type === "cameraTurn") {
      const interaction = core.interaction;
      const device =
        interaction?.kind === "terminal" ? location.entities[interaction.entityId] : undefined;
      const monitor = terminalAt(content, device);
      const source = location.entities[command.camera];
      const camera = source?.camera;
      const nearby = () =>
        !!actor.position &&
        !!device?.position &&
        chebyshevDistance(actor.position, device.position) <= 1;
      if (
        interaction?.kind !== "terminal" ||
        !monitor?.surveillance ||
        !camera ||
        !source?.position ||
        !nearby() ||
        !powered(location, device?.powered, core.world) ||
        !terminalAccess(interaction.terminalId, monitor, { state, content, subject: actor }) ||
        ![-1, 0, 1, "observe"].includes(command.turn)
      ) {
        return { ok: false, reason: "command.terminalUnavailable" };
      }
      if (command.turn === "observe") {
        rememberSurveillance(content, location, source, core.time);
        return { ok: true, events: [] };
      }
      const result = performTurn(actor, { type: "wait", actor: actor.id });
      if (!result.ok) {
        return result;
      }
      if (!result.events.some(({ type }) => type === "actorStaggered")) {
        camera.angle = (camera.angle + command.turn * CAMERA_TURN_DEGREES + 360) % 360;
      }
      advanceToPlayer(result.events);
      if (
        !location.entities[actor.id] ||
        !nearby() ||
        !location.entities[interaction.entityId] ||
        !powered(location, device?.powered, core.world)
      ) {
        delete core.interaction;
      } else if (location.entities[source.id]) {
        rememberSurveillance(content, location, source, core.time);
      }
      return result;
    }
    const terminalCommand =
      command.type === "terminalReadMail" ||
      command.type === "terminalPassword" ||
      command.type === "terminalAction" ||
      command.type === "dev.terminal" ||
      (command.type === "endInteraction" && core.interaction?.kind === "terminal");
    const tradeCommand =
      command.type === "tradeCommit" ||
      command.type === "transferItems" ||
      (command.type === "endInteraction" &&
        (core.interaction?.kind === "trade" || core.interaction?.kind === "transfer"));
    const securityCommand =
      isSecurityCommand(command) ||
      (command.type === "endInteraction" &&
        (core.interaction?.kind === "keypad" || core.interaction?.kind === "hack"));
    if (
      securityCommand ||
      terminalCommand ||
      tradeCommand ||
      isDialogCommand(command) ||
      command.type === "dev.dialog"
    ) {
      const dependencies = { state, content, spatial, trace };
      const result = securityCommand
        ? executeSecurity(actor, command, dependencies)
        : terminalCommand
          ? executeTerminal(actor, command, dependencies)
          : tradeCommand
            ? executeTrade(actor, command, state, content)
            : executeDialog(actor, command, dependencies);
      if (!result.ok) {
        return result;
      }
      const events = react(result.events);
      keepTalk();
      if (
        !core.interaction ||
        (core.interaction.kind === "dialog" && core.interaction.device !== undefined) ||
        command.type === "hackStart" ||
        command.type === "hackGuess" ||
        command.type === "hackTurn" ||
        command.type === "hackShot" ||
        command.type === "dev.hackWin"
      ) {
        advanceToPlayer(events);
      }
      const interaction = core.interaction;
      if (interaction?.kind === "hack" && !interaction.remote) {
        const position = actor.position;
        const device = location.entities[interaction.entityId]?.position;
        if (!position || !device || chebyshevDistance(position, device) > 1) {
          delete core.interaction;
        }
      }
      return { ok: true, events };
    }
    if (blocking) {
      return { ok: false, reason: "command.interactionActive" };
    }
    if (command.type === "inspectLock") {
      const result = inspectLock(state, actor, command);
      return result.ok ? { ...result, events: react(result.events) } : result;
    }
    if (command.type === "startTester" || command.type === "tuneRadio") {
      const result = executeDevice(state, content, actor, command);
      return result.ok ? { ...result, events: react(result.events) } : result;
    }
    if (command.type === "readQuest") {
      const quest = Object.hasOwn(core.quests ?? {}, command.quest) && core.quests?.[command.quest];
      if (!quest) {
        return { ok: false, reason: "command.noQuest" };
      }
      quest.read = quest.entries.length;
      return { ok: true, events: [] };
    }
    if (command.type === "dev.goto" || command.type === "dev.regen") {
      const result = changeLocation(actor, command);
      if (result.ok) {
        advanceToPlayer(result.events);
      }
      return result;
    }
    if (command.type === "dev.setTime") {
      if (
        !Number.isInteger(command.minute) ||
        command.minute < 0 ||
        command.minute >= MINUTES_PER_DAY
      ) {
        return { ok: false, reason: "command.invalidTime" };
      }
      const minute = minuteOfDay(content, core.time);
      const ticks =
        ((command.minute - minute + MINUTES_PER_DAY) % MINUTES_PER_DAY) * TICKS_PER_MINUTE -
        (core.time % TICKS_PER_MINUTE);
      const target = core.time + (ticks < 0 ? ticks + MINUTES_PER_DAY * TICKS_PER_MINUTE : ticks);
      if (!Number.isSafeInteger(target)) {
        return { ok: false, reason: "command.invalidTime" };
      }
      const events: GameEvent[] = [];
      while (core.time < target && location.entities[actor.id]) {
        advanceClock(Math.min(target, core.time + TICKS_PER_MINUTE), events, undefined, true);
      }
      actor.actor.nextActAt = core.time;
      return { ok: true, events };
    }
    if (command.type === "dev.skipTime") {
      const target = core.time + command.ticks;
      if (
        !Number.isSafeInteger(command.ticks) ||
        command.ticks < 1 ||
        !Number.isSafeInteger(target)
      ) {
        return { ok: false, reason: "command.invalidTime" };
      }
      const events: GameEvent[] = [];
      advanceClock(target, events, undefined, true);
      actor.actor.nextActAt = core.time;
      return { ok: true, events };
    }
    if (isDevCommand(command)) {
      const previousWeather =
        command.type === "dev.setFlag" && command.key === WEATHER_OVERRIDE
          ? localWeather(content, core, location)?.kind
          : undefined;
      const result = executeDev(state, content, spatial, actor, command, trace);
      if (result.ok) {
        if (command.type === "dev.fullbright") {
          refreshLight(true);
        }
        const events = react(
          previousWeather ? [...result.events, ...weatherChange(previousWeather)] : result.events,
        );
        if (command.type === "dev.advanceTime") {
          advanceToPlayer(events);
        }
        return { ok: true, events };
      }
      return result;
    }
    const seenActors = visibleActors();
    if (
      (command.type === "rest" || command.type === "sleep") &&
      seenActors.some((other) =>
        areHostile(content, actor, other, state.core, state.location.entities),
      )
    ) {
      return { ok: false, reason: "command.restThreat" };
    }
    const seen = new Set(
      seenActors
        .filter((other) => areHostile(content, actor, other, state.core, state.location.entities))
        .map(({ id }) => id),
    );
    const priorLog = core.log.at(-1);
    const first =
      command.type === "travel" ? changeLocation(actor, command) : performTurn(actor, command);
    if (!first.ok) {
      return first;
    }

    const events = first.events;
    keepTalk();
    // A walkie keeps talking while the world goes on; anything else opened by the turn waits.
    if (core.interaction && !(core.interaction.kind === "dialog" && core.interaction.device)) {
      return { ok: true, events };
    }
    const startedAt = core.time;
    const activity = events.some(({ type }) => type === "actorFellAsleep")
      ? "sleep"
      : events.some(({ type }) => type === "actorRested")
        ? "rest"
        : undefined;
    const rest: BreakState | undefined = activity
      ? { activity, untilRecovered: command.type === "rest" ? command.untilRecovered : undefined }
      : undefined;
    advanceToPlayer(events, rest);
    if (
      command.type === "move" &&
      events.some((event) => event.type === "actorMoved" && event.actor === actor.id) &&
      state.location.entities[actor.id] &&
      startEncounter(actor, events, false)
    ) {
      return { ok: true, events };
    }
    if (activity) {
      events.push(
        ...react([
          {
            type: "timePassed",
            actor: actor.id,
            at: core.time,
            activity,
            elapsed: core.time - startedAt,
            interrupted: rest?.interrupted,
          },
        ]),
      );
    }
    if (state.location.entities[state.core.playerId]) {
      const visible = visibleActors().filter(
        (entity) =>
          entity.position &&
          areHostile(content, actor, entity, state.core, state.location.entities),
      );
      for (const { templateId } of visible) {
        if (templateId && content.creatures[templateId]?.voice) {
          (core.flags ??= {})[metFlag(templateId)] = true;
        }
      }
      const recentlySeen = core.recentThreats ?? {};
      const turns = activity
        ? Math.max(1, Math.ceil((core.time - startedAt) / TICKS_PER_SECOND))
        : 1;
      const spotted = visible
        .filter(({ id }) => !seen.has(id) && (recentlySeen[id] ?? 0) < turns)
        .map((entity) => combatant(entity, entity.position!));
      const remaining = Object.fromEntries(
        Object.entries(recentlySeen)
          .filter(([, cooldown]) => cooldown > turns)
          .map(([id, cooldown]) => [id, cooldown - turns]),
      );
      if (command.type !== "travel") {
        for (const id of seen) {
          remaining[id] = THREAT_NOTICE_COOLDOWN_TURNS;
        }
      }
      for (const { id } of visible) {
        remaining[id] = THREAT_NOTICE_COOLDOWN_TURNS;
      }
      if (Object.keys(remaining).length) {
        core.recentThreats = remaining;
      } else {
        delete core.recentThreats;
      }
      const [threat, ...otherThreats] = spotted;
      if (threat) {
        const newThreats = new Set(spotted.map(({ id }) => id));
        const preparing = events.flatMap((event) => {
          if (
            event.type !== "attackPrepared" ||
            !event.threatensPlayer ||
            !newThreats.has(event.actor)
          ) {
            return [];
          }
          const start = priorLog ? core.log.indexOf(priorLog) + 1 : 0;
          const index = core.log.findIndex(
            ({ key, at, params }, index) =>
              index >= start &&
              key === event.cueKey &&
              at === event.at &&
              params.attackerId === event.actor,
          );
          if (index >= 0) {
            core.log.splice(index, 1);
            return [event.subject];
          }
          return [];
        });
        const event: GameEvent = {
          type: "threatSpotted",
          actor: actor.id,
          at: state.core.time,
          threat,
          ...(otherThreats.length ? { otherThreats } : {}),
          ...(preparing.length ? { preparing } : {}),
          ...(rest?.interrupted === "threat" ? { interrupting: activity } : {}),
        };
        events.push(...react([event]));
      }
    }
    return { ok: true, events };
  }

  function report(entry: DebugEntry): void {
    try {
      debug.report(entry);
    } catch {
      // Diagnostics must not turn a completed action into a failed call.
    }
  }

  function trace(channel: TraceChannel, build: () => DebugMessage): void {
    try {
      debug.trace?.(channel, build);
    } catch {
      // Diagnostics do not participate in the command outcome.
    }
  }

  function profile<T>(label: string, work: () => T): T {
    let finish: (() => void) | undefined;
    try {
      finish = profiler.start(label);
    } catch (error) {
      report({ type: "profilerFailed", error });
    }

    try {
      return work();
    } finally {
      try {
        finish?.();
      } catch (error) {
        report({ type: "profilerFailed", error });
      }
    }
  }

  refreshVision();
  if (fresh) {
    react([
      {
        type: "locationEntered",
        location: state.location.id,
        actor: state.core.playerId,
        at: state.core.time,
      },
    ]);
    advanceToPlayer();
  }

  return {
    state,
    locations: {
      get: locations.get,
      has: locations.has,
      isDirty: locations.isDirty,
      version: locations.version,
      ids: locations.ids,
    },
    snapshot() {
      return structuredClone({
        core: state.core,
        locations: locations.ids().map((id) => locations.get(id)!),
      });
    },
    markSaved(versions, saves) {
      state.core.statistics.saves = saves;
      for (const [id, version] of Object.entries(versions)) {
        if (locations.version(id) === version) {
          locations.clearDirty(id);
        }
      }
    },
    isVisible,
    inSight: (point) => vision?.canSee(point) ?? false,
    visibilityAt,
    silhouetteAt(point) {
      if (visibilityAt(point) !== "outline") {
        return;
      }
      const { location, core } = state;
      const id = spatial.actorAt(point);
      const actor = id === undefined ? undefined : location.entities[id];
      return actor && silhouetteGlyph(content, location.entities[core.playerId]?.position, actor);
    },
    lightLevel: (point) =>
      isInBounds(state.location, point)
        ? (illumination?.levels[cellIndex(point, state.location.width)] ?? 0)
        : 0,
    visionDistance: (point) => vision?.distanceAt(point) ?? 0,
    lastNoise: () => lastNoise,
    tacticsOverlay,
    actorAt: (point) => spatial.actorAt(point),
    execute(command, observeAction) {
      if (executing) {
        return { ok: false, reason: "command.inProgress" };
      }
      executing = true;
      strongestNoise = 0;
      present =
        observeAction &&
        ((location, visual, factions) => {
          try {
            observeAction(
              structuredClone(location),
              visual && structuredClone(visual),
              structuredClone(factions ?? state.core.factions),
            );
          } catch (error) {
            report({ type: "listenerFailed", error });
          }
        });
      try {
        const result = profile("game.execute", () => playRound(command));
        if (!result.ok) {
          report({ type: "commandRejected", command, reason: result.reason });
          return result;
        }
        if (isDevCommand(command)) {
          state.core.meta.cheats = true;
        }
        locations.markDirty(state.location.id);
        if (state.core.world) {
          state.location.lastSimulatedAt = state.core.time;
        }

        for (const listener of [...listeners]) {
          try {
            listener(result.events);
          } catch (error) {
            report({ type: "listenerFailed", error });
          }
        }
        return result;
      } finally {
        present = undefined;
        executing = false;
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
