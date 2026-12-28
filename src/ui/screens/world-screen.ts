import { fittedWeapon } from "../../sim/rules/fittings";
import type { ItemId } from "../../sim/state/items";
import { createSkyChange, dimmestLayer } from "../sky-change";
import { createChatter, drawSaid } from "../chatter";
import { coverFrom } from "../../sim/rules/cover";
import {
  coverCount,
  coverLines,
  coverMarks,
  coverTone,
  coverWords,
  shootersInSight,
} from "../cover-marks";
import { createReadableScreen } from "./readable-screen";
import { badgeCard, badgeCopying, createBadgeScreen } from "./badge-screen";
import type { BadgeCopying } from "./badge-screen";
import { cureToUse, foodToEat } from "../../sim/rules/provisions";
import { showLookCard } from "./look-card";
import { attachedBadgeItem, lookAt } from "./look-subject";
import { conditionKey, intentionOf } from "../creature-facts";
import { badgeLabel, lockerOwner, staffLabel, staffName } from "../script-text";
import type { StaffRef } from "../../sim/world/traces";
import type { Translator } from "../../i18n";
import type { InputAction } from "../input/input";
import { activityOf } from "../../sim/rules/activity";
import { companionsOf } from "../../sim/rules/party";
import { talkTarget } from "../../sim/dialog/dialog";
import { createTradeScreen } from "./trade-screen";
import { createDialogScreen } from "./dialog-screen";
import type { Command } from "../../sim/commands/command";
import { objectAt } from "../../sim/commands/interact";
import { resolveBump } from "../../sim/commands/resolve-bump";
import type { Direction, Point } from "../../sim/core/geometry";
import {
  DIRECTIONS,
  CELL_FACES,
  cellFaceMask,
  chebyshevDistance,
  distanceSquared,
  step,
} from "../../sim/core/geometry";
import { hashString } from "../../sim/core/hash";
import { cellIndex, isInBounds, neighbors } from "../../sim/core/grid";
import type { EntityId } from "../../sim/core/ids";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import type { Cry, GameEvent } from "../../sim/events/event";
import type { LogEntry } from "../../sim/events/log";
import { appendLog } from "../../sim/events/log";
import type { LogKind } from "../../sim/events/log-kind";
import type { Game } from "../../sim/game";
import { effectiveStats, hasPerk, maximumHealth, reloadTicks } from "../../sim/rules/combat";
import { remainsGlyph } from "../remains";
import { corpseAt } from "../../sim/rules/corpses";
import { sightRadius, woundsOf } from "../../sim/rules/wounds";
import { locationVision } from "../../sim/rules/vision";
import { SMOKE_MAX_DENSITY, smokeField } from "../../sim/rules/smoke";
import { activeFlares, flareLightAt } from "../../sim/rules/flares";
import { throwRange } from "../../sim/rules/devices";
import {
  hasDarkOutline,
  lightField,
  lightTone,
  lightVisibility,
  MAX_LIGHT,
  silhouetteGlyph,
  surfaceGlow,
  surfaceLight,
} from "../../sim/rules/light";
import type { DeepReadonly } from "../../sim/state/readonly";
import type { CoreState, Entity, LocationState } from "../../sim/state/state";
import { ammoAvailable, floorPile, heldGun, itemsOnFloor, slotItem } from "../../sim/rules/items";
import { carriedLoad } from "../../sim/rules/carrying";
import { bedAt, canSleepAt } from "../../sim/rules/rest";
import { dayPeriod, scheduleCells, scheduledAtTime } from "../../sim/world/schedule";
import { areHostile } from "../../sim/rules/relations";
import { progressionSummary } from "../../sim/rules/progression";
import { psiCost, psiMaximum } from "../../sim/rules/psi";
import { doorAt, exitAt, hasLineOfSight, tileAt } from "../../sim/rules/terrain";
import type { PsiAbilityId } from "../../sim/state/effects";
import { ringingLocks } from "../../sim/security/alarm";
import { BLOOD_POOL_MIN, bloodFacing } from "../../sim/state/blood";
import { siteAt } from "../../sim/world/overworld";
import { createPlacesPanel, placesWidth, siteGlyph } from "./places-panel";
import { createMinimapScreen } from "./minimap-screen";
import { facilityRoomAt, isRoomLightCircuit, powered } from "../../sim/world/facility";
import { handledByStep, leverDoorChanges } from "../../sim/rules/levers";
import { rememberedPowerChange } from "../../sim/world/power-memory";
import type { RememberedPower } from "../../sim/world/power-memory";
import type { ExitKind } from "../../sim/world/world";
import type { ObjectTemplate } from "../../sim/script/types";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { terminalAt } from "../../sim/terminal/terminal";
import { CAMERA_RANGE } from "../../sim/terminal/surveillance";
import type { SurveillanceView } from "../../sim/terminal/surveillance";
import { gameDateLabel } from "../game-time";
import type { ColorId, Terminal, Tint } from "../terminal";
import { facilitySwitchAppearance } from "../facility-switch";
import {
  alarmLit,
  campfireFlicker,
  fanFrame,
  fixtureLight,
  fluorescentStart,
  machineBlink,
  drawCry,
  drawDrip,
} from "../fixture-light";
import { powerChangeColor, powerDeviceGlyph, terminalGlyph } from "../facility-power";
import { bloodTones, isColorId } from "../theme";
import { drawBar, healthColor, loadColor } from "../widgets/bar";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import type { MarqueeAnimation } from "../widgets/marquee";
import type { LogAge } from "../widgets/log-entry";
import { drawMessage, foldLog, logMark } from "../widgets/log-entry";
import { drawHudFrame, glassColor } from "./hud-frame";
import { drawTextParts, print, printRight, shortcut, wrapTextParts } from "../widgets/text";
import { followCamera } from "./camera";
import { createAimScreen } from "./aim-screen";
import type { ThrowChoice } from "./aim-screen";
import type { SavedView } from "./saves-screen";
import { createDeathScreen } from "./death-screen";
import type { DeathActions, DrawGrave } from "./death-screen";
import { drawDark } from "./death-dark";
import type { RunClock } from "../clock";
import {
  drawHandsWords,
  drawWarmth,
  handsHeld,
  handsLook,
  handsOver,
  nextStill,
} from "../fire-hands";
import type { Hands } from "../fire-hands";
import { createJournalScreen } from "./journal-screen";
import type { AnimatePage } from "./journal-screen";
import { createHelpScreen } from "./help-screen";
import { memoPlaces } from "../memo";
import type { Memo } from "../memo";
import type { MemoTopic } from "../../content/memo/types";
import { createCharacterScreen } from "./character-screen";
import { createInventoryScreen } from "./inventory-screen";
import { createLogScreen } from "./log-screen";
import { createRadioScreen } from "./radio-screen";
import { keysFor } from "../key-names";
import { markPath, somethingAt } from "../path-mark";
import { createWalkieStrip, WALKIE_ROWS } from "../walkie-strip";
import { walkieCall } from "../../sim/rules/walkie";
import { createPsiScreen } from "./psi-screen";
import type { PsiWave } from "../psi-sight";
import { drawPsiSight, drawPsiWave } from "../psi-sight";
import { createTerminalScreen } from "./terminal-screen";
import type { SurveillanceDisplay } from "./terminal-screen";
import type { AnimateTerminalText, BlinkTerminalCursor } from "./terminal-screen";
import type { WeatherKind } from "../../sim/world/weather";
import {
  groundWetness,
  isWet,
  localWeather,
  underRoof,
  weatherSight,
} from "../../sim/world/weather";
import {
  cloudShade,
  drawWeatherSign,
  fallingDrops,
  fireSigns,
  isPuddle,
  lightningFlash,
  mistDensity,
  mothSigns,
} from "../weather";
import type { Sky, WeatherSign } from "../weather";
import { showBadgeLock } from "./badge-lock-screen";
import { createKeypadScreen } from "./keypad-screen";
import { knowsMine, mineAt, ordnanceOf } from "../../sim/rules/ordnance";
import { facesLock, halves, ledges, wallBehind, wallByDoor, wallSide } from "../wall-mounts";
import type { WallMount } from "../wall-mounts";
import { blastLight, drawBlastWave, waveFront } from "../blast-wave";
import type { BlastWave } from "../blast-wave";
import { stopColors } from "../still-world";
import { drawSleep, drawStartled, sleeperOpacity } from "../sleepers";
import { createRestScreen } from "./rest-screen";
import { createHackScreen } from "./hack-screen";
import type { PsiChoice } from "./psi-screen";
import type { Screen, ScreenStack } from "./screen-stack";
import { terrainGlyph } from "./terrain-glyph";
import { walkObstacle, walkRoute } from "./walk-route";
import type { ActionVisual } from "../../sim/commands/blast";

const LOG_ROWS = 3;
const PSI_FRAME_MS = 90;
const PSI_WAVE_MS = 900;
const PSI_GATHER_MS = 1100;
const STATUS_ROWS = 2;
const HORIZONTAL_INSET = 2;
const VERTICAL_INSET = 1;
const lightBackground: Readonly<Partial<Record<number, ColorId>>> = {
  [lightTone.terminal]: "glow",
  [lightTone.ordinary]: "glow",
  [lightTone.psi]: "psiGlow",
  [lightTone.warm]: "warmGlow",
  [lightTone.fire]: "fireGlow",
  [lightTone.blast]: "fireLight",
  [lightTone.alarm]: "alarmGlow",
};
// The color a light gives to the rain falling through it.
const lightInRain: Readonly<Partial<Record<number, ColorId>>> = {
  [lightTone.terminal]: "terminalLight",
  [lightTone.ordinary]: "lit",
  [lightTone.psi]: "psi",
  [lightTone.white]: "whiteLight",
  [lightTone.warm]: "warmLight",
  [lightTone.fire]: "fireLight",
  [lightTone.flare]: "flareLight",
  [lightTone.alarm]: "alarmLight",
  [lightTone.blast]: "fireLight",
};
const REMEMBERED_WEATHER = 0.55;
const VISION_FADE_WIDTH = 7;
const VISION_EDGE_DIM = 0.9;
const VISION_SILHOUETTE_WIDTH = 1;
const NOTICE_MAP_OPACITY = 0.6;
const STARTLED_MS = 1400;
export const REST_ANIMATION_MS = 5500;
export const WALK_STEP_MS = 185;
export const exitGlyph: Readonly<Record<ExitKind, string>> = {
  exit: "→",
  up: "<",
  down: ">",
  overworld: "↗",
  site: "◆",
  lift: "⇳",
};

type Thrown = Extract<GameEvent, { type: "itemThrown" }>;
interface ActionFrame {
  readonly location: DeepReadonly<LocationState>;
  readonly at: number;
  readonly visual?: ActionVisual;
  readonly observer?: DeepReadonly<Entity>;
  readonly factions?: DeepReadonly<CoreState["factions"]>;
  readonly visible: (point: Point) => boolean;
  readonly hasLineOfSight: (point: Point) => boolean;
  readonly distanceAt: (point: Point) => number;
}
type Animate = (paint: (progress: number | undefined) => void, duration?: number) => void;

/** How long the hero lies under the blanket before the dark, and after it. */
const LIE_MS = 1400;
const SECOND_MS = 1000;
/** What can be done without getting up from the fire. */
const SEATED: ReadonlySet<InputAction["type"]> = new Set<InputAction["type"]>([
  "inspect",
  "openInventory",
  "openJournal",
  "openLog",
  "openHelp",
  "openMinimap",
  "openCharacter",
  "showWounds",
  "showPerks",
  "showStatistics",
  "eat",
  "heal",
  "takeRadio",
  "pointer",
  "shift",
  "changeFontSize",
  "scrollText",
  "quickSave",
  "devConsole",
  "devMetrics",
  "devCoordinates",
]);

/** What the hero notices underfoot just appears in the log: it does not light up. */
const CRY_MS = 3600;
/** How far the place of death is shown, and the light at which its lamps are worth going out. */
const GRAVE_SIGHT = 18;
const GRAVE_LIT = 35;
const cryTones: Readonly<Record<Cry, ColorId>> = {
  roar: "alarmLight",
  growl: "warn",
  hiss: "warn",
  squeal: "dim",
};

const quietMessages: ReadonlySet<string> = new Set([
  "log.seen",
  "log.itemSeen",
  "log.itemsSeen",
  "log.itemSeen.worn.1",
  "log.itemSeen.worn.2",
  "log.itemSeen.worn.3",
  "log.itemSeen.worn.4",
  "log.pileSeen",
  "log.corpseSeen",
  "log.corpseInPoolSeen",
  "log.hostileRemainsSeen",
  "log.neutralRemainsSeen",
  "log.fixtureSeen",
  "log.decorationSeen",
  "command.blockedTile",
]);

interface WorldScreenOptions {
  readonly animateName?: MarqueeAnimation;
  readonly animateShot?: (paint: Parameters<Animate>[0], clips: number) => void;
  readonly animateBlast?: (paint: Parameters<Animate>[0], clips: number) => void;
  readonly animateSpecial?: (paint: Parameters<Animate>[0], clips: number) => void;
  readonly animateThrow?: (milliseconds: number, paint: Parameters<Animate>[0]) => void;
  /** The night closing in round a fire and leaving again. */
  readonly animateSeat?: (milliseconds: number, paint: Parameters<Animate>[0]) => () => void;
  readonly animatePsi?: (milliseconds: number, paint: Parameters<Animate>[0]) => () => void;
  readonly animateBreak?: Animate;
  readonly animateFire?: (paint: (progress: number | undefined) => void) => () => void;
  readonly animateTerminalText?: AnimateTerminalText;
  readonly blinkTerminalCursor?: BlinkTerminalCursor;
  readonly weatherAnimation?: () => boolean;
  readonly scheduleWeather?: Parameters<typeof createKeypadScreen>[4];
  readonly scheduleKeypad?: Parameters<typeof createKeypadScreen>[4];
  readonly keypadBlinks?: () => boolean;
  readonly scheduleSoundCue?: Parameters<typeof createKeypadScreen>[4];
  readonly scheduleBadge?: Parameters<typeof createKeypadScreen>[4];
  readonly scheduleWalk?: Parameters<typeof createKeypadScreen>[4];
  /** Timer of the talks over the heads and of the seconds by the fire. */
  readonly scheduleTalk?: Parameters<typeof createKeypadScreen>[4];
  readonly showNoise?: () => boolean;
  readonly tacticsActor?: () => EntityId | undefined;
  /** The panel behind new messages lights up in their color and goes dark again. */
  readonly animateMessages?: (paint: (progress: number | undefined) => void) => () => void;
  readonly animatePage?: AnimatePage;
  readonly animateNotice?: (paint: (progress: number | undefined) => void) => () => void;
  readonly animateCritical?: (paint: (progress: number | undefined) => void) => () => void;
  readonly dev?: boolean;
  // The menu over the world needs the cell of the hero: the color leaves the map around it.
  readonly onPause?: (heroCell: () => Point | undefined) => void;
  /** What can be done when the way is over. */
  readonly deathActions?: DeathActions;
  readonly runClock?: RunClock;
  // The memo of the Courier. New topics are announced in the journal line.
  readonly memo?: Memo;
}

export interface WorldScreen extends Screen {
  actorUnderPointer(): EntityId | undefined;
  pointUnderPointer(): Point | undefined;
  isAwaitingNotice(): boolean;
  isInteractionTop(): boolean;
  notify(key: string): void;
  readonly surveillanceDisplay: SurveillanceDisplay;
  /** The map as it is now, without the panels around it. */
  readonly still: SavedView;
}

function glyphColor(color: string | undefined, fallback: ColorId): ColorId {
  return isColorId(color) ? color : fallback;
}

/** Whether a thing is drawn on the wall behind its cell, when there is one. */
const hangs = (object: ObjectTemplate | undefined) => !!object?.flat || !!object?.lever;

/** The fire clock goes round in this many milliseconds, see animateFire in app/start.ts. */
const FIRE_CYCLE_MS = 24_000;
const MINE_BLINK_MS = 1_750;
/** The night closes in round the fire for this long, and leaves as slowly. */
const DUSK_MS = 2_000;
/** After it, the words and the keys at the bottom come out of the dark one by one. */
const SEAT_CAPTION = { from: 900, length: 1_400 } as const;
const SEAT_HINTS = { from: 1_600, step: 450, length: 1_100 } as const;
const SEAT_SETTLED_MS = 3_400;
const smoothstep = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const MINE_FLASH_MS = 160;

export function createWorldScreen(
  stack: ScreenStack,
  game: Game,
  content: ContentRegistry,
  text: Translator,
  {
    animateName,
    animateShot,
    animateBlast,
    animateSpecial,
    animateThrow,
    animateSeat,
    animatePsi,
    animateBreak,
    animateFire,
    scheduleKeypad,
    animateTerminalText,
    blinkTerminalCursor,
    weatherAnimation,
    scheduleWeather,
    keypadBlinks,
    scheduleSoundCue,
    scheduleBadge,
    scheduleWalk,
    scheduleTalk,
    showNoise,
    tacticsActor,
    animateMessages,
    animateNotice,
    animatePage,
    animateCritical,
    dev = false,
    onPause,
    deathActions,
    runClock,
    memo,
  }: WorldScreenOptions = {},
): WorldScreen {
  const messages: LogEntry[] = [...game.state.core.log];
  const pendingNotices: LogEntry[] = [];
  const fresh = new Set<LogEntry>();
  let freshness = 0;
  let cancelFresh: (() => void) | undefined;
  let animatedNotice: LogEntry | undefined;
  let cancelNoticePulse: (() => void) | undefined;
  let noticeOpacity = 1;
  let lastRead = messages.at(-1);
  // A topic of the memo that has just opened, and its line once it is in the journal.
  let newTopic: MemoTopic | undefined;
  let hint: { readonly topic: MemoTopic; readonly entry: LogEntry } | undefined;
  let pointer: Point | undefined;
  let shift = false;
  let coordinatesOpen = false;
  let inspection: Point | undefined;
  let mouseOrigin: Point | undefined;
  // A card under a resting mouse. Any key hides it until the mouse moves again: the map scrolls
  // under the pointer, and cards would keep opening by themselves.
  let hoverCard = false;
  let cancelHover: (() => void) | undefined;
  function resetHover() {
    cancelHover?.();
    cancelHover = undefined;
    hoverCard = false;
  }
  function movePointer(cell: Point | undefined, wait: boolean) {
    if (
      cell &&
      pointer &&
      distanceSquared(pointer, cell) === 0 &&
      wait &&
      (hoverCard || cancelHover)
    ) {
      return;
    }
    pointer = cell;
    resetHover();
    if (!cell) {
      return;
    }
    const point =
      wait && scheduleBadge && viewport && viewOrigin && pointedCell(viewport, viewOrigin);
    const delay = point ? (preview(point)?.wait ?? 0) : 0;
    if (delay && scheduleBadge) {
      cancelHover = scheduleBadge(delay, () => {
        cancelHover = undefined;
        hoverCard = true;
        stack.requestRender();
      });
    } else {
      hoverCard = true;
    }
  }
  let walkTarget: { point: Point; from: Point } | undefined;
  let cancelWalkStep: (() => void) | undefined;
  const walkBlocked = new Set<number>();
  let walkPreview: { key: string; route: ReturnType<typeof walkRoute> } | undefined;
  let weaponHint = 0;
  let cancelWeaponHint: (() => void) | undefined;
  let hudActions: { area: Rect; action: InputAction | { type: "partyTalk"; target: EntityId } }[] =
    [];
  let psiLook: { ability: PsiChoice["ability"]; now: number } | undefined;
  let psiWave: PsiWave | undefined;
  let stopPsiWave: (() => void) | undefined;
  const places = createPlacesPanel(game, content, text);
  let camera: Point | undefined;
  let viewport: Rect | undefined;
  // Cells of walls where things are drawn, and the cells these things really take.
  const hung = new Map<number, Point>();
  let viewOrigin: Point | undefined;
  let aimFocus: Point | undefined;
  let blastVersion = 0;
  let playback:
    | {
        frame: ActionFrame;
        progress: number;
        wave?: BlastWave;
        thrown?: { readonly event: Thrown; readonly flying: boolean };
      }
    | undefined;
  let skipSingleShot: (() => void) | undefined;
  let aiming: "attack" | "door" | "closeDoor" | "interact" | "talk" | "windup" | undefined;
  // What the universal action does in the hero's own cell while it asks for a direction.
  let actionHere: (() => void) | undefined;
  let renderedLocation = game.state.location;
  let suppressRepeat = false;
  let blockedMove: Point | undefined;
  let currentTurn = game.state.core.time;
  let previousTurn = Infinity;
  let stopCriticalPulse: (() => void) | undefined;
  let criticalPulse = 0;
  let restDisplay: { elapsed: number; progress: number; duration: number } | undefined;
  // The hero in bed: getting under the blanket, then asleep until the light comes back.
  let lying: "down" | "asleep" | undefined;
  let lyingClock = 0;
  let restAnimation = 0;
  let covered = false;
  /** The walkie-talkie in the hand, a strip over the map, with a voice in it or without. */
  const walkie = createWalkieStrip(game, content, text, (command) => submit(command));
  const skyChange = createSkyChange();
  const chatter = createChatter({ game, content, text, schedule: scheduleTalk });
  /** The hero sits by this fire: the world goes on second by second. */
  let seat: { readonly fire: Point; readonly hp: number } | undefined;
  let cancelSeat: (() => void) | undefined;
  /** How dark the world is past the firelight, and how long the hero has been sitting. */
  let dusk: { readonly fire: Point; readonly level: number; readonly time: number } | undefined;
  let stopDusk: (() => void) | undefined;
  /** The hero holds their hands out to this fire. */
  let hands: (Hands & { readonly fire: Point; readonly location: string }) | undefined;
  let stopHands: (() => void) | undefined;
  let cancelStill: (() => void) | undefined;
  let lightPhase: number | undefined;
  let cardMoves = false;
  const lampStarts = new Map<string, { cancel?: () => void; scale: number }>();
  let stopFire: (() => void) | undefined;
  let soundCue: { point: Point; at: number; cry?: Cry; caller?: EntityId } | undefined;
  let clearCue: (() => void) | undefined;
  let unsubscribeSounds: (() => void) | undefined;
  // Those who slept in front of the hero, and those of them who have just been woken.
  let asleep = new Set<EntityId>();
  const startled = new Map<EntityId, () => void>();
  // Milliseconds of weather shown so far. It stops while another screen covers the map.
  let weatherClock = Math.floor(Math.random() * 600_000);
  let stopWeather: (() => void) | undefined;

  function sleepersInSight(): Set<EntityId> {
    const { core, location } = game.state;
    return new Set(
      Object.values(location.entities)
        .filter(
          (entity) =>
            entity.position &&
            game.isVisible(entity.position) &&
            activityOf(content, entity, core.time, location) === "sleep",
        )
        .map(({ id }) => id),
    );
  }

  function watchSleepers(): void {
    const { core, location } = game.state;
    const now = sleepersInSight();
    for (const id of asleep) {
      const entity = location.entities[id];
      const memory = entity?.brain?.memory;
      // Those who got up by the clock are not startled.
      const disturbed =
        memory?.targetId || memory?.noise || (memory?.awakenedUntil ?? 0) > core.time;
      if (scheduleSoundCue && disturbed && !now.has(id)) {
        startled.get(id)?.();
        startled.set(
          id,
          scheduleSoundCue(STARTLED_MS, () => startled.delete(id)),
        );
      }
    }
    asleep = now;
  }

  function forgetSleepers(): void {
    startled.forEach((cancel) => cancel());
    startled.clear();
    asleep = new Set();
  }

  function updateWeather(interval: number | undefined): void {
    if (interval !== undefined && !covered && scheduleWeather) {
      stopWeather ??= scheduleWeather(interval, () => {
        stopWeather = undefined;
        weatherClock += interval;
      });
    } else {
      stopWeather?.();
      stopWeather = undefined;
    }
  }

  function updateFire(visible: boolean): void {
    if (visible && !covered && animateFire) {
      stopFire ??= animateFire((progress) => {
        const phase = progress === undefined ? undefined : Math.floor(progress * 900) / 900;
        if (phase !== lightPhase) {
          lightPhase = phase;
          stack.requestRender();
        }
      });
    } else {
      stopFire?.();
      stopFire = undefined;
      lightPhase = undefined;
    }
  }

  function logAge(time: number): LogAge {
    return time >= currentTurn ? 0 : time >= previousTurn ? 1 : 2;
  }

  function addMessage(entry: LogEntry): void {
    appendLog(messages, entry);
    if (!animateMessages || quietMessages.has(entry.key)) {
      return;
    }
    // Messages of one action light up together.
    if (freshness < 1) {
      fresh.clear();
      cancelFresh?.();
      freshness = 1;
      cancelFresh = animateMessages((progress) => {
        freshness = progress === undefined ? 0 : 0.999 * (1 - progress);
        if (!freshness) {
          fresh.clear();
        }
        stack.requestRender();
      });
    }
    fresh.add(entry);
  }

  /** A message of the interface itself, outside the journal of the game. */
  function say(key: string, kind?: LogKind, params: LogEntry["params"] = {}): void {
    const { core, location } = game.state;
    const place = core.world?.locations[location.id]?.nameKey;
    addMessage({ key, params, at: core.time, ...(kind && { kind }), ...(place && { place }) });
  }

  function syncLog(): void {
    const log = game.state.core.log;
    const first = lastRead ? log.indexOf(lastRead) + 1 : 0;
    for (const entry of log.slice(first)) {
      addMessage(entry);
      if (entry.priority === "important") {
        stopWalking();
        pendingNotices.push(entry);
      }
    }
    lastRead = log.at(-1);
    announceTopic();
    updateNotice();
  }

  function announceTopic(): void {
    const place =
      memo && newTopic && memoPlaces(memo.sections).find(({ topic }) => topic === newTopic);
    newTopic = undefined;
    if (place) {
      const { topic } = place;
      say("log.memo.opened", "quest", { title: topic.titleKey });
      hint = { topic, entry: messages.at(-1)! };
    }
  }

  // The help key opens the new topic while its line is still in front of the player.
  function hintedTopic(): MemoTopic | undefined {
    return hint && memo?.isUnread(hint.topic) && messages.slice(-LOG_ROWS).includes(hint.entry)
      ? hint.topic
      : undefined;
  }

  function showHelp(): void {
    const topic = hintedTopic();
    stack.push(
      createHelpScreen(stack, text, { memo, ...(topic ? { tab: "memo", topic: topic.id } : {}) }),
    );
  }

  function syncLocation(): void {
    const { location } = game.state;
    if (renderedLocation === location) {
      return;
    }
    renderedLocation = location;
    places.reset();
    stopPsiWave?.();
    stopPsiWave = psiWave = undefined;
    blockedMove = undefined;
    inspection = undefined;
    mouseOrigin = undefined;
    resetHover();
    stopWalking();
    shift = false;
    camera = undefined;
    viewOrigin = undefined;
    aimFocus = undefined;
    pointer = undefined;
    playback = undefined;
    skipSingleShot = undefined;
    blastVersion += 1;
  }

  function updateNotice(): void {
    const notice = pendingNotices[0];
    if (animatedNotice === notice) {
      return;
    }
    cancelNoticePulse?.();
    animatedNotice = notice;
    noticeOpacity = 1;
    cancelNoticePulse = notice
      ? animateNotice?.((progress) => {
          noticeOpacity =
            progress === undefined ? 1 : 0.78 + 0.22 * Math.cos(progress * 2 * Math.PI);
          stack.requestRender();
        })
      : undefined;
  }

  function isThreat(id: number, location = game.state.location): boolean {
    const { core } = game.state;
    const hero = location.entities[core.playerId];
    const entity = location.entities[id];
    return (
      !!hero &&
      !!entity &&
      areHostile(
        content,
        entity,
        hero,
        playback ? { playerId: core.playerId, factions: playback.frame.factions } : core,
        location.entities,
      )
    );
  }

  function stopWalking(): void {
    cancelWalkStep?.();
    cancelWalkStep = undefined;
    walkTarget = undefined;
    walkBlocked.clear();
    walkPreview = undefined;
  }

  function walkStep(): void {
    cancelWalkStep = undefined;
    syncLog();
    const route = walkTarget;
    const { core, location } = game.state;
    const from = location.entities[core.playerId]?.position;
    if (!from || !route || covered || pendingNotices.length || playback || restDisplay || lying) {
      stopWalking();
      return;
    }
    const actor = core.playerId;
    const { point: destination, from: origin } = route;
    while (true) {
      const path = walkRoute(game, content, from, destination, walkBlocked, origin);
      if (!path?.length) {
        stopWalking();
        if (!path) {
          reject("ui.world.cannotWalk");
        }
        return;
      }
      const direction = path[0]!;
      const next = step(from, direction);
      const door = doorAt(location, next);
      const canOpen =
        door && !door.open && !door.locked && powered(location, door.powered, core.world);
      if (
        walkObstacle(game, content, next) ||
        (!canOpen && !tileAt(content, location, next)?.passable)
      ) {
        walkBlocked.add(cellIndex(next, location.width));
        continue;
      }
      const result = submit(
        canOpen ? { type: "openDoor", actor, target: next } : { type: "move", actor, direction },
      );
      if (
        result.ok &&
        walkTarget === route &&
        !result.events.some(({ type }) => type === "mineNoticed") &&
        (canOpen || distanceSquared(next, destination) !== 0)
      ) {
        cancelWalkStep = scheduleWalk?.(WALK_STEP_MS, walkStep);
      } else {
        stopWalking();
      }
      return;
    }
  }

  function drawWalkRoute(term: Terminal, area: Rect, origin: Point): void {
    if (
      (!shift && !walkTarget) ||
      playback ||
      covered ||
      aiming ||
      inspection ||
      pendingNotices.length
    ) {
      return;
    }
    const goal = walkTarget?.point ?? pointedCell(area, origin);
    const from = game.state.location.entities[game.state.core.playerId]?.position;
    if (
      !goal ||
      !from ||
      distanceSquared(from, goal) === 0 ||
      !isInBounds(game.state.location, goal)
    ) {
      return;
    }
    const { location, core } = game.state;
    const key = `${location.id}:${core.time}:${from.x},${from.y}:${goal.x},${goal.y}:${walkBlocked.size}`;
    if (walkPreview?.key !== key) {
      walkPreview = {
        key,
        route: walkRoute(game, content, from, goal, walkBlocked, walkTarget?.from),
      };
    }
    const { route } = walkPreview;
    let point = from;
    for (const direction of route ?? []) {
      point = step(point, direction);
      if (distanceSquared(point, goal) !== 0) {
        paint(point, "·", "dim");
      }
    }
    paint(goal, route ? "○" : "×", route ? "hero" : "warn");
    function paint(point: Point, ch: string, color: ColorId): void {
      const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
      if (contains(area, cell)) {
        markPath(term, cell.x, cell.y, ch, color, somethingAt(game, point));
      }
    }
  }

  /** The way to the place picked in the list, dotted as the path under Shift, and the place itself. */
  function drawPlaceRoute(term: Terminal, area: Rect, origin: Point): void {
    const goal = places.goal();
    const from = game.state.location.entities[game.state.core.playerId]?.position;
    if (!goal || !from || playback || covered || walkTarget) {
      return;
    }
    const cellOf = ({ x, y }: Point) => ({
      x: area.x + x - origin.x,
      y: area.y + y - origin.y,
    });
    let point = from;
    for (const direction of places.way()?.route.slice(0, -1) ?? []) {
      point = step(point, direction);
      const cell = cellOf(point);
      if (contains(area, cell)) {
        markPath(term, cell.x, cell.y, "·", "dim", somethingAt(game, point));
      }
    }
    const { x, y } = cellOf(goal);
    const known = siteAt(game.state.core.world, goal);
    for (const [cell, ch] of [
      [{ x: x - 1, y }, "("],
      [{ x: x + 1, y }, ")"],
      [{ x, y }, known && distanceSquared(from, goal) !== 0 ? siteGlyph[known.kind] : undefined],
    ] as const) {
      if (ch && contains(area, cell)) {
        term.put(cell.x, cell.y, ch, "hero", "selection");
      }
    }
  }

  function reject(reason: string): void {
    say(reason);
  }

  type OpenInteraction = {
    readonly kind: NonNullable<CoreState["interaction"]>["kind"];
    readonly screen: Screen;
  };
  let interactionScreen: OpenInteraction | undefined;
  let searching: OpenInteraction | undefined;

  function showDeath(): void {
    pendingNotices.length = 0;
    stack.replace(
      createDeathScreen(stack, text, game, content, {
        saves: deathActions,
        grave: digGrave(),
        ...(runClock && { run: moveScene }),
      }),
    );
  }

  /** The place where the hero has fallen below the ground, seen by the last light there was. */
  function digGrave(): DrawGrave | undefined {
    const { core, location } = game.state;
    const { fall } = core.statistics;
    if (!fall || core.world?.locations[location.id]?.kind !== "dungeon") {
      return;
    }
    const { place, lantern } = fall;
    const vision = locationVision(content, location, place, GRAVE_SIGHT, core.time);
    const view: SurveillanceView = {
      origin: place,
      distanceAt: vision.distanceAt,
      canSee: vision.canSee,
      // Memory ends here: what cannot be seen from this place is not shown.
      remembered: (point) =>
        vision.canSee(point) ? location.tiles[cellIndex(point, location.width)] : undefined,
    };
    const weather = localWeather(content, core, location);
    const lamps = lightField(content, location, core.time, undefined, undefined, weather);
    // The lantern rolls to where there is more room for its light.
    const room = (way: Point) => {
      let cells = 0;
      while (
        cells < GRAVE_SIGHT &&
        vision.canSee({ x: place.x + way.x * (cells + 1), y: place.y + way.y * (cells + 1) })
      ) {
        cells += 1;
      }
      return cells * (way.x ? 1 : 1.5);
    };
    const ways = DIRECTIONS.map((direction) => step({ x: 0, y: 0 }, direction)).filter(
      ({ x, y }) => x === 0 || y === 0,
    );
    const ahead = ways.reduce((best, way) => (room(way) > room(best) ? way : best));
    const light = lantern
      ? "lantern"
      : surfaceLight(location, lamps, place, place).level >= GRAVE_LIT
        ? "lamps"
        : "none";
    return (term, area, time) => {
      const origin = {
        x: place.x - Math.floor(area.width / 2),
        y: place.y - Math.floor(area.height / 2),
      };
      drawMap(term, area, origin, 1, view);
      const hero = { x: area.x + place.x - origin.x, y: area.y + place.y - origin.y };
      drawDark(term, area, {
        time,
        hero,
        light,
        ahead,
        reaches: ({ x, y }) =>
          vision.canSee({ x: x - area.x + origin.x, y: y - area.y + origin.y }),
      });
    };
  }

  const moveScene: RunClock = (paint, interval) =>
    runClock?.((ms) => {
      paint(ms);
      stack.requestRender();
    }, interval) ?? (() => {});

  const surveillanceDisplay: SurveillanceDisplay = {
    draw: (term, area, origin, feed) => drawMap(term, area, origin, 1, feed),
    describe: describeCameraCell,
    ...(runClock && { run: moveScene }),
  };

  function syncInteraction(): void {
    const { interaction } = game.state.core;
    const kind = interaction?.kind;
    if (interaction?.kind === "dialog" && interaction.device !== undefined) {
      return;
    }
    if (interactionScreen?.kind === kind) {
      return;
    }
    // The paper is put away, and the search goes on where it was.
    if (searching && kind === searching.kind && interactionScreen) {
      if (stack.isTop(interactionScreen.screen)) {
        interactionScreen = searching;
        searching = undefined;
        stack.pop();
      }
      return;
    }
    if (interaction?.kind === "readable" && interaction.from && interactionScreen) {
      searching = interactionScreen;
      interactionScreen = {
        kind: "readable",
        screen: createReadableScreen(game, content, text, submit),
      };
      stack.push(interactionScreen.screen);
      return;
    }
    if (interactionScreen) {
      if (!stack.isTop(interactionScreen.screen)) {
        return;
      }
      if (!kind) {
        interactionScreen = undefined;
        stack.pop();
        return;
      }
    }
    if (kind) {
      let screen: Screen;
      switch (kind) {
        case "readable":
          screen = createReadableScreen(game, content, text, submit);
          break;
        case "dialog":
          screen = createDialogScreen(game, content, text, submit);
          break;
        case "terminal":
          screen = createTerminalScreen(
            game,
            content,
            text,
            submit,
            animateTerminalText,
            blinkTerminalCursor,
            surveillanceDisplay,
          );
          break;
        case "trade":
        case "transfer":
          screen = createTradeScreen(stack, game, content, text, submit, animateName);
          break;
        case "keypad":
          screen = createKeypadScreen(game, content, text, submit, scheduleKeypad, keypadBlinks);
          break;
        case "hack": {
          screen = {
            ...createHackScreen(game, content, text, submit, scheduleKeypad),
            onReveal() {
              syncLog();
              syncInteraction();
              if (!game.state.location.entities[game.state.core.playerId]) {
                showDeath();
              }
            },
          };
          break;
        }
      }
      const replace = !!interactionScreen;
      interactionScreen = { kind, screen };
      if (replace) {
        stack.replace(screen);
      } else {
        stack.push(screen);
      }
    }
  }

  function userCommand(command: Command) {
    if (
      command.type === "openDoor" &&
      showBadgeLock(
        stack,
        game,
        content,
        text,
        command.target,
        submit,
        animateTerminalText,
        keypadBlinks,
      )
    ) {
      return;
    }
    submit(command);
  }

  function submit(command: Command, overlay?: "ground" | "inventory" | "aim" | "psi" | "rest") {
    const lastBlockedMove = blockedMove;
    blockedMove = undefined;
    // With the walkie in the hand there is nobody else to talk to; put away, it waits.
    if (command.type === "talk" && walkie.shown()) {
      reject("ui.walkie.inHand");
      return {
        ok: false,
        reason: "command.interactionActive",
        messageKey: "ui.walkie.inHand",
      } as const;
    }
    if (command.type === "cameraTurn") {
      const result = game.execute(command);
      syncLog();
      syncInteraction();
      if (!game.state.location.entities[game.state.core.playerId]) {
        showDeath();
      }
      return result;
    }
    const startTime = game.state.core.time;
    const frames: ActionFrame[] = [];
    const earlierSmoke = animateBlast ? structuredClone(game.state.location.smoke) : undefined;
    let blastStarted = false;
    let observer = game.state.location.entities[game.state.core.playerId];
    const result = game.execute(
      command,
      (animateBlast || animateShot || animateSpecial || animateThrow) &&
        ((location, visual, factions) => {
          blastStarted ||= visual?.kind === "blast";
          if (animateBlast && blastStarted) {
            location = { ...location, smoke: earlierSmoke };
          }
          observer = location.entities[game.state.core.playerId] ?? observer;
          const eye = observer?.position;
          const at = game.state.core.time;
          const weather = localWeather(content, game.state.core, location, at);
          const radius = observer
            ? weatherSight(content, sightRadius(content, observer), weather)
            : 0;
          const vision = eye && locationVision(content, location, eye, radius, at);
          frames.push({
            location,
            at,
            visual,
            observer,
            factions,
            visible: (point) => vision?.canSee(point) ?? false,
            hasLineOfSight: (point) => vision?.hasLineOfSight(point) ?? false,
            distanceAt: (point) => vision?.distanceAt(point) ?? 0,
          });
        }),
    );
    if (result.ok) {
      chatter.turn(result.events, !!seat);
      const place = game.state.location.entities[game.state.core.playerId]?.position;
      if (command.type === "usePsi" && place) {
        sendPsiWave(place, command.ability);
      }
    }
    syncLocation();
    if (!result.ok) {
      syncLog();
      if (
        command.type === "move" &&
        result.reason === "command.blockedTile" &&
        observer?.position
      ) {
        blockedMove = step(observer.position, command.direction);
        if (lastBlockedMove && distanceSquared(blockedMove, lastBlockedMove) === 0) {
          return result;
        }
      }
      reject(result.messageKey ?? result.reason);
      return result;
    }
    if (startTime > currentTurn) {
      previousTurn = currentTurn;
      currentTurn = startTime;
    }

    const died = result.events.some((event) => event.type === "playerDied");
    const thrown = result.events.find((event): event is Thrown => event.type === "itemThrown");
    const first = frames[0];
    const hasBlast = frames.some(({ visual }) => visual?.kind === "blast");
    const hasSpecial = frames.some(
      ({ visual }) => visual?.kind === "special" || visual?.kind === "discharge",
    );
    const animate = hasBlast
      ? animateBlast
      : hasSpecial
        ? (animateSpecial ?? animateShot)
        : animateShot;
    // A grenade that goes off where it lands is seen flying first.
    const animateFlight = thrown && animateThrow;
    const clips: { start: ActionFrame; rings: ActionFrame[] }[] = [];
    for (const frame of frames) {
      const visual = frame.visual;
      const current = clips.at(-1);
      if (visual?.kind === "blast") {
        if (
          current &&
          (visual.distance > 0 ||
            (current.start.visual?.kind === "shot" &&
              current.start.visual.detonates &&
              !current.rings.length))
        ) {
          current.rings.push(frame);
        } else {
          clips.push({ start: frame, rings: [frame] });
        }
      } else if (visual) {
        clips.push({ start: frame, rings: [] });
      }
    }
    const visibleClips = clips.filter(({ start, rings }) =>
      [start, ...rings].some((frame) => {
        const visual = frame.visual;
        const points =
          visual?.kind === "shot"
            ? visual.shot.trajectory
            : visual?.kind === "blast"
              ? visual.ring
              : visual?.kind === "discharge"
                ? [visual.center, ...visual.cells]
                : visual
                  ? [visual.subject.position, ...visual.cells]
                  : [];
        return (
          (visual?.kind === "blast" && frame.hasLineOfSight(visual.center)) ||
          points.some(frame.visible)
        );
      }),
    );
    if (first && ((animate && visibleClips.length) || animateFlight)) {
      const version = ++blastVersion;
      playback = { frame: first, progress: 0 };
      if (overlay) {
        stack.pop();
      }
      const finish = () => {
        blastVersion += 1;
        playback = undefined;
        skipSingleShot = undefined;
        syncLog();
        if (died) {
          showDeath();
        } else {
          syncInteraction();
        }
        stack.requestRender();
      };
      if (!hasBlast && !hasSpecial && !animateFlight && clips.length === 1) {
        skipSingleShot = finish;
      }
      if (animateFlight && thrown) {
        const effect = content.items?.[thrown.item]?.throwable?.effect;
        const flight =
          thrown.trajectory.length > 1
            ? Math.min(520, 70 + 50 * (thrown.trajectory.length - 1))
            : 0;
        const landing = effect?.kind === "flare" ? 260 : 90;
        const impact = frames[1] ?? first;
        const flightMs = flight + landing;
        const combatMs = !visibleClips.length
          ? 0
          : hasBlast
            ? 1100
            : Math.min(1200, 230 * visibleClips.length);
        animateFlight(flightMs + combatMs, (progress) => {
          if (version !== blastVersion) {
            return;
          }
          if (progress === undefined) {
            finish();
            return;
          }
          const elapsed = progress * (flightMs + combatMs);
          if (elapsed >= flightMs && combatMs) {
            paintCombat((elapsed - flightMs) / combatMs);
            return;
          }
          const flying = elapsed < flight;
          playback = {
            frame: flying ? first : impact,
            progress: flying ? elapsed / flight : (elapsed - flight) / landing,
            thrown: { event: thrown, flying },
          };
          stack.requestRender();
        });
        return result;
      }
      function paintCombat(progress: number): void {
        const index = Math.min(visibleClips.length - 1, Math.floor(progress * visibleClips.length));
        const clip = visibleClips[index]!;
        const local = progress * visibleClips.length - index;
        const lead = clip.start.visual?.kind === "shot" && clip.rings.length ? 0.2 : 0;
        if (!clip.rings.length || local < lead) {
          playback = { frame: clip.start, progress: lead ? local / lead : local };
        } else {
          const burning = (local - lead) / (1 - lead);
          const rings = clip.rings.flatMap(({ visual }) =>
            visual?.kind === "blast" ? [visual.ring] : [],
          );
          const ring = Math.min(
            clip.rings.length - 1,
            Math.floor(waveFront(rings.length, burning)),
          );
          const frame = clip.rings[ring]!;
          playback = {
            frame,
            progress: burning,
            ...(frame.visual?.kind === "blast" && {
              wave: {
                center: frame.visual.center,
                rings,
                progress: burning,
                ...(frame.visual.look && { look: frame.visual.look }),
              },
            }),
          };
        }
        stack.requestRender();
      }
      animate?.((progress) => {
        if (version !== blastVersion) {
          return;
        }
        if (progress === undefined) {
          finish();
        } else {
          paintCombat(progress);
        }
      }, visibleClips.length);
      return result;
    }

    syncLog();
    syncInteraction();
    answerWalkie(result.events);
    if (
      overlay &&
      ((overlay !== "inventory" && command.type !== "aim" && command.type !== "copyBadges") ||
        pendingNotices.length > 0 ||
        died)
    ) {
      stack.pop();
    }
    if (died) {
      showDeath();
    } else {
      const passed = result.events.find(
        (event): event is Extract<GameEvent, { type: "timePassed" }> => event.type === "timePassed",
      );
      if (passed && passed.elapsed > 0 && animateBreak) {
        const animation = ++restAnimation;
        const duration = REST_ANIMATION_MS + (lying ? LIE_MS : 0);
        restDisplay = { elapsed: passed.elapsed, progress: 0, duration };
        animateBreak((progress) => {
          if (animation === restAnimation) {
            if (progress === undefined) {
              restDisplay = lying = undefined;
            } else {
              restDisplay = { elapsed: passed.elapsed, progress, duration };
              lyingClock = LIE_MS + progress * duration;
            }
            stack.requestRender();
          }
        }, duration);
      }
    }
    return result;
  }

  function isFire(point: Point): boolean {
    const { location } = game.state;
    const tile = isInBounds(location, point) ? tileAt(content, location, point) : undefined;
    return tile?.light?.kind === "fire" && !tile.passable && game.isVisible(point);
  }

  /** A fire right over the head, where the words would lie. */
  function isFireRow({ x, y }: Point): boolean {
    return [-2, -1, 0, 1, 2].some((dx) => isFire({ x: x + dx, y: y - 1 }));
  }

  function threatInSight(): boolean {
    const { location, core } = game.state;
    return Object.values(location.entities).some(
      ({ id, position, actor }) =>
        id !== core.playerId && !!actor && !!position && game.isVisible(position) && isThreat(id),
    );
  }

  /** Sitting is only a way to look at the world: every second is an ordinary turn of waiting. */
  function sitDown(fire: Point): void {
    aiming = undefined;
    if (threatInSight()) {
      reject("ui.world.seatThreat");
      return;
    }
    const hero = game.state.location.entities[game.state.core.playerId];
    seat = { fire, hp: hero?.health?.hp ?? 0 };
    settle(fire, false);
    tickSeat();
  }

  /** The night comes in slowly round the fire, and as slowly it goes when the hero gets up. */
  function settle(fire: Point, rising: boolean): void {
    stopDusk?.();
    stopDusk = undefined;
    const start = dusk?.level ?? 0;
    const end = rising ? 0 : 1;
    const done = () => {
      dusk = rising ? undefined : { fire, level: 1, time: SEAT_SETTLED_MS };
    };
    if (!animateSeat || start === end) {
      done();
      return;
    }
    const length = rising ? DUSK_MS * start : SEAT_SETTLED_MS;
    dusk = { fire, level: start, time: 0 };
    stopDusk = animateSeat(length, (progress) => {
      if (progress === undefined) {
        stopDusk = undefined;
        done();
      } else {
        const time = progress * length;
        const share = smoothstep(time / (rising ? length : DUSK_MS));
        dusk = { fire, level: start + (end - start) * share, time };
      }
      stack.requestRender();
    });
  }

  function tickSeat(): void {
    cancelSeat = scheduleTalk?.(SECOND_MS, () => {
      if (!seat) {
        return;
      }
      if (!covered && !pendingNotices.length && !playback) {
        submit({ type: "wait", actor: game.state.core.playerId });
        const { location, core } = game.state;
        const hp = location.entities[core.playerId]?.health?.hp ?? 0;
        if (!seat || hp < seat.hp || threatInSight() || !isFire(seat.fire)) {
          standUp();
          return;
        }
        seat = { ...seat, hp };
      }
      tickSeat();
    });
  }

  /** Only a moment for the player: nothing changes in the world. */
  function holdOutHands(fire: Point): void {
    if (hands || !scheduleTalk) {
      return;
    }
    hands = { fire, location: game.state.location.id, ms: 0 };
    chatter.hush(true);
    let still = false;
    const showStills = () => {
      still = true;
      if (hands) {
        const next = nextStill(hands.ms);
        const wait = next - hands.ms;
        cancelStill = scheduleTalk(wait, () => {
          passHands(next);
          if (hands) {
            showStills();
          }
        });
      }
    };
    if (!runClock) {
      showStills();
      return;
    }
    stopHands = runClock((ms) => {
      if (still) {
        return;
      }
      if (ms === undefined) {
        showStills();
      } else {
        passHands(ms);
      }
    });
  }

  function passHands(ms: number): void {
    if (hands) {
      hands = { ...hands, ms };
      if (handsOver(hands)) {
        dropHands();
      }
      stack.requestRender();
    }
  }

  /** The warmth leaves as softly as it came. */
  function lowerHands(): void {
    if (hands && handsHeld(hands)) {
      hands = { ...hands, left: hands.ms };
      if (cancelStill) {
        dropHands();
      }
      stack.requestRender();
    }
  }

  function dropHands(): void {
    stopHands?.();
    cancelStill?.();
    stopHands = cancelStill = hands = undefined;
    chatter.hush(false);
  }

  function standUp(): void {
    lowerHands();
    cancelSeat?.();
    if (seat) {
      settle(seat.fire, true);
      chatter.rise();
    }
    cancelSeat = seat = undefined;
  }

  function checkEmptyGun(): boolean {
    const { location, core } = game.state;
    const hero = location.entities[core.playerId];
    const gun = hero && heldGun(content, hero);
    if (!gun || gun.item.loaded) {
      return false;
    }
    reject("command.emptyMagazine");
    cancelWeaponHint?.();
    cancelWeaponHint = animateTerminalText?.(1250, (progress) => {
      weaponHint = progress === undefined ? 0 : (1 - Math.cos(progress * Math.PI * 6)) * 0.3;
    });
    return true;
  }

  function showAim(psi?: PsiChoice, zones = false, thrown?: ThrowChoice, fromBelt = false): void {
    const hero = game.state.location.entities[game.state.core.playerId];
    if (!hero || (!psi && !zones && !thrown && !heldGun(content, hero))) {
      reject("command.noRangedWeapon");
      return;
    }
    if (!psi && !thrown && checkEmptyGun()) {
      return;
    }
    pointer = undefined;
    aiming = undefined;
    const screen = createAimScreen({
      stack,
      game,
      content,
      text,
      view: () =>
        viewport && viewOrigin
          ? {
              area: viewport,
              origin: viewOrigin,
              log: { x: viewport.x, y: VERTICAL_INSET, width: viewport.width, height: LOG_ROWS },
            }
          : undefined,
      setFocus: (point) => {
        aimFocus = point;
      },
      setPointer: (cell) => {
        pointer = cell;
      },
      submit: (command) => submit(command, "aim"),
      psi,
      thrown,
      zonesFirst: zones,
      melee: zones && !heldGun(content, hero),
    });
    if (psi) {
      // The dark and the reach stay while the target is being picked.
      let stop: (() => void) | undefined;
      stack.replace({
        ...screen,
        onEnter() {
          psiLook = { ability: psi.ability, now: 0 };
          stop = moveScene((ms) => {
            psiLook = { ability: psi.ability, now: ms ?? 0 };
          }, PSI_FRAME_MS);
          screen.onEnter?.();
        },
        onExit() {
          stop?.();
          psiLook = undefined;
          screen.onExit?.();
        },
      });
    } else if (thrown && !fromBelt) {
      stack.replace(screen);
    } else {
      stack.push(screen);
    }
  }

  /** What hangs on the belt is thrown at once, or laid under the feet if it is a mine. */
  function useBelt(alternate: boolean): void {
    const { core, location } = game.state;
    const hero = location.entities[core.playerId];
    const item = hero && slotItem(hero, "belt");
    const template = item && content.items?.[item.templateId];
    if (!hero?.position || !item || !template) {
      reject("ui.belt.empty");
      return;
    }
    const kind = ordnanceOf(template);
    if (kind === "mine" && !alternate) {
      aiming = undefined;
      userCommand({
        type: "throw",
        actor: core.playerId,
        item: item.id,
        target: hero.position,
        mode: "lay",
      });
      return;
    }
    showAim(
      undefined,
      false,
      {
        item,
        nameKey: template.nameKey,
        range: throwRange(content, hero, item),
        ...(kind === "grenade" && !alternate && { mode: "impact" as const }),
      },
      true,
    );
  }

  /** Whether a thought gets from the hero to the cell. */
  function thoughtReaches(from: Point, point: Point): boolean {
    const { location } = game.state;
    return (
      isInBounds(location, point) &&
      game.inSight(point) &&
      !!tileAt(content, location, point)?.passable &&
      hasLineOfSight(from, point, (cell) => !tileAt(content, location, cell)?.transparent)
    );
  }

  function drawPsi(term: Terminal, area: Rect, origin: Point): void {
    const { location, core } = game.state;
    const hero = location.entities[core.playerId]?.position;
    if (psiWave) {
      const { from } = psiWave;
      drawPsiWave(term, area, origin, psiWave, (point) => thoughtReaches(from, point));
    }
    if (!psiLook || !hero || playback) {
      return;
    }
    const { ability, now } = psiLook;
    const range = ability.aim.kind === "self" ? undefined : ability.aim.range;
    const others = Object.values(location.entities).flatMap(({ id, position, actor }) =>
      position && id !== core.playerId && game.isVisible(position)
        ? [{ position, alive: !!actor }]
        : [],
    );
    const bodies = Object.values(location.corpses ?? {}).map(({ position }) => position);
    const things = new Set(
      [...others.map(({ position }) => position), ...bodies.filter((at) => game.isVisible(at))].map(
        (point) => cellIndex(point, location.width),
      ),
    );
    drawPsiSight(term, area, origin, {
      hero,
      now,
      ...(range !== undefined && { range }),
      something: (point) =>
        isInBounds(location, point) && things.has(cellIndex(point, location.width)),
      open: (point) => thoughtReaches(hero, point),
      targets: others.flatMap(({ position, alive }) =>
        alive &&
        range !== undefined &&
        chebyshevDistance(hero, position) <= range &&
        thoughtReaches(hero, position)
          ? [position]
          : [],
      ),
    });
  }

  /** The wave runs on its own: the world has already answered, and nobody waits for it. */
  function sendPsiWave(from: Point, id: PsiAbilityId): void {
    const aim = content.psiAbilities?.[id]?.aim;
    if (!animatePsi || !aim) {
      return;
    }
    stopPsiWave?.();
    const wave = { from, ...(aim.kind !== "self" && { range: aim.range }) };
    psiWave = { ...wave, progress: 0 };
    stopPsiWave = animatePsi(aim.kind === "self" ? PSI_GATHER_MS : PSI_WAVE_MS, (progress) => {
      psiWave = progress === undefined ? undefined : { ...wave, progress };
      stack.requestRender();
    });
  }

  function showPsi(): void {
    const { core, location } = game.state;
    const hero = location.entities[core.playerId];
    const choices = (creatureTemplate(content, hero?.templateId)?.psiAbilities ?? []).flatMap(
      (id) => {
        const ability = content.psiAbilities?.[id];
        return ability && hero
          ? [{ id, ability: { ...ability, cost: psiCost(content, hero, ability.cost) } }]
          : [];
      },
    );
    if (!hero?.psi || choices.length === 0) {
      reject("command.noPsi");
      return;
    }
    aiming = undefined;
    pointer = undefined;
    stack.push(
      createPsiScreen({
        stack,
        text,
        choices,
        psi: () => ({
          points: hero.psi?.points ?? 0,
          maximum: psiMaximum(effectiveStats(content, hero).intelligence),
        }),
        view() {
          const { position } = hero;
          return viewport && viewOrigin && position
            ? {
                area: viewport,
                hero: {
                  x: viewport.x + position.x - viewOrigin.x,
                  y: viewport.y + position.y - viewOrigin.y,
                },
              }
            : undefined;
        },
        look(choice, now) {
          psiLook = choice && { ability: choice.ability, now };
        },
        select(choice) {
          if ((hero.psi?.points ?? 0) < choice.ability.cost) {
            return "command.lowPsi";
          }
          if (choice.ability.aim.kind === "self") {
            const result = submit({ type: "usePsi", actor: hero.id, ability: choice.id }, "psi");
            return result.ok ? undefined : result.reason;
          }
          showAim(choice);
          return undefined;
        },
        ...(runClock && { run: moveScene }),
      }),
    );
  }

  function showItems(ground: boolean): void {
    pointer = undefined;
    aiming = undefined;
    stack.push(
      createInventoryScreen({
        animateName,
        stack,
        game,
        content,
        text,
        ground,
        memo,
        aimThrow(id) {
          const { core, location } = game.state;
          const hero = location.entities[core.playerId];
          const item = hero?.inventory?.items.find((entry) => entry.id === id);
          const template = item && content.items?.[item.templateId];
          if (hero && item && template) {
            showAim(undefined, false, {
              item,
              nameKey: template.nameKey,
              range: throwRange(content, hero, item),
            });
          }
        },
        animate: animateTerminalText,
        openWalkie: (item) => openWalkie(item, true),
        openRadio(item) {
          stack.replace(
            createRadioScreen(stack, game, content, text, {
              item,
              submit: (command) => submit(command),
              ...(runClock && { run: moveScene }),
            }),
          );
        },
        submit: (command) => submit(command, ground ? "ground" : "inventory"),
      }),
    );
  }

  /** The radio or the walkie out of the bag by a key, when there is one in it. */
  function takeOut(device: "radio" | "walkie"): void {
    const item = carriedDevice(device);
    if (!item) {
      reject(device === "radio" ? "ui.radio.none" : "ui.walkie.none");
      return;
    }
    if (device === "walkie") {
      openWalkie(item);
      return;
    }
    stack.push(
      createRadioScreen(stack, game, content, text, {
        item,
        submit: (command) => submit(command),
        ...(runClock && { run: moveScene }),
      }),
    );
  }

  function carriedDevice(device: "radio" | "walkie"): ItemId | undefined {
    const { core, location } = game.state;
    return location.entities[core.playerId]?.inventory?.items.find(({ templateId }) => {
      const template = content.items?.[templateId];
      return (
        template?.kind === "misc" && (device === "radio" ? template.radio : !!template.frequency)
      );
    })?.id;
  }

  /** The walkie comes out over the map; a bag it was taken from closes. */
  function openWalkie(item: ItemId, fromBag = false): void {
    if (fromBag) {
      stack.pop();
    }
    walkie.show(item);
    stack.requestRender();
  }

  /** Whoever was calling from the floor hears the button at once. */
  function answerWalkie(events: readonly GameEvent[]): void {
    const { core, location } = game.state;
    const taken = events.find(
      (event) =>
        event.type === "itemPickedUp" &&
        event.actor === core.playerId &&
        !walkie.shown() &&
        !core.interaction,
    );
    if (taken?.type !== "itemPickedUp") {
      return;
    }
    const item = location.entities[core.playerId]?.inventory?.items
      .filter(({ templateId }) => templateId === taken.item)
      .at(-1);
    if (item && walkieCall(content, game.state, item)) {
      openWalkie(item.id);
    }
  }

  function pickUp(): void {
    aiming = undefined;
    const {
      core: { playerId: actor },
      location,
    } = game.state;
    const position = location.entities[actor]?.position;
    const floor = position ? itemsOnFloor(location, position) : [];
    if (floor.length > 1) {
      submit({ type: "interact", actor, target: floor[0]!.id });
    } else if (floor[0]) {
      submit({ type: "pickUp", actor, item: floor[0].id });
    } else {
      reject("ui.pickup.empty");
    }
  }

  /** The lantern in the bag is taken out first: that is a turn of its own. */
  function toggleLight(): void {
    const actor = game.state.core.playerId;
    const entity = game.state.location.entities[actor];
    if (entity && !slotItem(entity, "light")) {
      const lantern = entity.inventory?.items.find(
        ({ templateId }) => content.items?.[templateId]?.light,
      );
      if (lantern) {
        const taken = submit({ type: "equip", actor, item: lantern.id, slot: "light" });
        if (!taken.ok || lantern.lit || !game.state.location.entities[actor]) {
          return;
        }
      }
    }
    submit({ type: "toggleLight", actor });
  }

  function useProvision(choose: typeof foodToEat): void {
    const { core, location } = game.state;
    const entity = location.entities[core.playerId];
    if (!entity?.actor) {
      return;
    }
    const choice = choose(content, { ...entity, actor: entity.actor });
    if ("reason" in choice) {
      reject(choice.reason);
    } else {
      submit({ type: "use", actor: core.playerId, item: choice.item.id });
    }
  }

  /** The first badge on the floor under the hero that the copier has not read yet. */
  function badgeUnderfoot(): BadgeCopying | undefined {
    const { core, location } = game.state;
    const position = location.entities[core.playerId]?.position;
    if (!position) {
      return;
    }
    return itemsOnFloor(location, position)
      .filter(({ staff }) => staff)
      .map((item) => badgeCopying(game, content, text, item, submit))
      .find(({ state }) => state === "fresh");
  }

  function useDoor(target: Point, closeOnly: boolean): void {
    const {
      core: { playerId: actor },
      location,
    } = game.state;
    const door = doorAt(location, target);
    if (!door || (closeOnly && !door.open)) {
      reject(door ? "command.doorAlreadyClosed" : "command.noDoor");
      return;
    }
    aiming = undefined;
    const hero = location.entities[actor];
    const force = door.locked && !door.badgeLock && hero && hasPerk(content, hero, "forceDoor");
    userCommand({
      type: door.open
        ? "closeDoor"
        : force
          ? "forceDoor"
          : (door.interaction || door.codeLock) && door.locked
            ? "interact"
            : "openDoor",
      actor,
      target,
    });
  }

  function windUp(): void {
    const {
      core: { playerId: actor },
      location,
    } = game.state;
    const hero = location.entities[actor];
    if (!hero?.position) {
      return;
    }
    if (heldGun(content, hero)) {
      showAim();
      return;
    }
    const targets = neighbors(location, hero.position).flatMap((point) => {
      const id = game.actorAt(point);
      return id !== undefined && game.isVisible(point) && isThreat(id) ? [id] : [];
    });
    if (targets.length === 1) {
      submit({ type: "aim", actor, target: targets[0]! });
    } else if (targets.length > 1) {
      aiming = "windup";
    } else {
      reject("command.noTarget");
    }
  }

  function talkCommand(point: Point): Command | undefined {
    const { core, location } = game.state;
    const hero = location.entities[core.playerId];
    const id = game.actorAt(point);
    if (hero && id !== undefined && talkTarget(game.state, content, hero, id)) {
      return { type: "talk", actor: hero.id, target: id };
    }
  }

  function talk(): void {
    aiming = undefined;
    const { core, location } = game.state;
    const position = location.entities[core.playerId]?.position;
    if (!position) {
      return;
    }
    const adjacent = neighbors(location, position).flatMap((point) => talkCommand(point) ?? []);
    if (adjacent.length === 1) {
      submit(adjacent[0]!);
    } else if (adjacent.length > 1) {
      aiming = "talk";
    } else {
      reject("command.noTalker");
    }
  }

  /** A step into a breaker, a lever, a floor plan or a lock uses it, as E beside it would. */
  function wallSwitch(direction: Direction): Command | undefined {
    const { core, location } = game.state;
    const position = location.entities[core.playerId]?.position;
    const ahead = position && step(position, direction);
    if (!ahead || !isInBounds(location, ahead) || !game.isVisible(ahead)) {
      return;
    }
    const thing = hung.get(cellIndex(ahead, location.width));
    if (!thing) {
      // Without a wall to hang on, a lever or a plan stands in its own cell.
      const free =
        game.actorAt(ahead) === undefined && !wallBehind(content, location, ahead)
          ? handledByStep(content, location, ahead)
          : undefined;
      return free === undefined
        ? undefined
        : { type: "interact", actor: core.playerId, target: free };
    }
    const door = doorAt(location, thing);
    if (door?.locked && (door.codeLock || door.badgeLock)) {
      return {
        type: door.badgeLock ? "openDoor" : "interact",
        actor: core.playerId,
        target: thing,
      };
    }
    const fixture = objectAt(location, thing);
    const target = fixture?.controls ? fixture.id : handledByStep(content, location, thing);
    return target === undefined ? undefined : { type: "interact", actor: core.playerId, target };
  }

  function contextualAction(target: Point, includeLoot = true): Command | undefined {
    const {
      core: { playerId: actor },
      location,
    } = game.state;
    // Whoever reaches for the blinking light has noticed the mine, whatever the Courier thinks.
    if (location.mines && game.isVisible(target) && mineAt(location, target)) {
      return { type: "disarm", actor, target };
    }
    const door = doorAt(location, target);
    if (door?.open) {
      return { type: "closeDoor", actor, target };
    }
    if (door?.badgeLock) {
      return { type: "openDoor", actor, target };
    }
    if (door?.locked && (door.interaction || door.codeLock)) {
      return { type: "interact", actor, target };
    }
    // A closed door opens, or tells why it does not.
    if (door) {
      const hero = location.entities[actor];
      const force = door.locked && hero && hasPerk(content, hero, "forceDoor");
      return { type: force ? "forceDoor" : "openDoor", actor, target };
    }
    const fixture = objectAt(location, target);
    if (fixture?.object && fixture.object === content.traces?.materials.barricade) {
      return { type: "attack", actor, target };
    }
    const object = includeLoot
      ? (fixture ?? floorPile(location, target))
      : fixture?.object === content.traces?.materials.corpse
        ? undefined
        : fixture;
    if (object) {
      if (bedAt(content, location, target)) {
        return;
      }
      return { type: "interact", actor, target: object.id };
    }
    const talk = talkCommand(target);
    const remains = includeLoot && !talk && corpseAt(location, target);
    return talk ?? (remains ? { type: "interact", actor, target: remains.id } : undefined);
  }

  /** Whether a command does something: a barrel or a crate beside the hero is no target. */
  function meaningful(command: Command): boolean {
    if (command.type !== "interact" || typeof command.target !== "number") {
      return true;
    }
    const entity = game.state.location.entities[command.target];
    // Things lying around are taken by stepping onto them.
    if (entity?.item) {
      return false;
    }
    if (!entity?.object || entity.container || entity.readable || entity.controls) {
      return true;
    }
    if (entity.schematic || terminalAt(content, entity)) {
      return true;
    }
    const template = content.objects?.[entity.object];
    return !!template?.do?.length || !!template?.bed;
  }

  /** What the universal action does in the hero's own cell, if anything. */
  function hereAction(position: Point): (() => void) | undefined {
    const { core, location } = game.state;
    const actor = core.playerId;
    if (exitAt(location, position)) {
      return () => submit({ type: "travel", actor });
    }
    if (location.mines && mineAt(location, position)) {
      return () => submit({ type: "disarm", actor, target: position });
    }
    const items = itemsOnFloor(location, position);
    const remains = corpseAt(location, position);
    // A thing lying on remains is drawn over them, so it is taken first.
    if (remains && items.length) {
      return pickUp;
    }
    const here = objectAt(location, position);
    if (canSleepAt(content, location, position)) {
      return lieDown;
    }
    if (
      here &&
      !here.item &&
      here.object !== content.traces?.materials.corpse &&
      !bedAt(content, location, position)
    ) {
      return () => submit({ type: "interact", actor, target: here.id });
    }
    const item = items[0];
    if (item && items.length === 1) {
      const badge = badgeCard(game, content, text, item);
      if (badge) {
        return () =>
          stack.push(
            createBadgeScreen(stack, badge, text, badgeCopying(game, content, text, item, submit)),
          );
      }
      if (item.readable && content.traces?.documents[item.readable.template]) {
        return () => submit({ type: "read", actor, target: item.id });
      }
    }
    if (remains) {
      return () => submit({ type: "interact", actor, target: remains.id });
    }
    return items.length ? pickUp : undefined;
  }

  function openRest(): void {
    const { core, location } = game.state;
    const point = location.entities[core.playerId]?.position;
    stack.push(
      createRestScreen(
        stack,
        text,
        core.playerId,
        !!point && canSleepAt(content, location, point),
        (command) => {
          if (command.type === "sleep") {
            stack.pop();
            lieDown();
            return { ok: true, events: [] };
          }
          return submit(command, "rest");
        },
      ),
    );
  }

  /** The hero gets under the blanket first, and only then it becomes dark. */
  function lieDown(): void {
    const sleep = () => submit({ type: "sleep", actor: game.state.core.playerId });
    if (!animateBreak) {
      sleep();
      return;
    }
    const animation = ++restAnimation;
    lying = "down";
    animateBreak((progress) => {
      if (animation !== restAnimation) {
        return;
      }
      if (progress === undefined) {
        lying = "asleep";
        sleep();
        if (!restDisplay) {
          lying = undefined;
        }
      } else {
        lyingClock = progress * LIE_MS;
      }
      stack.requestRender();
    }, LIE_MS);
    stack.requestRender();
  }

  function interact(universal: boolean): void {
    aiming = undefined;
    const { core, location } = game.state;
    const actor = core.playerId;
    const position = location.entities[actor]?.position;
    if (!position) {
      return;
    }
    const adjacent = neighbors(location, position);
    if (universal) {
      actionHere = undefined;
      const here = hereAction(position);
      const fire = adjacent.find(isFire);
      const fixtures = adjacent
        .flatMap((point) => contextualAction(point, false) ?? [])
        .filter(meaningful)
        // A mine that has not been noticed does not give itself away among other things to do.
        .filter((command) => {
          const mine = command.type === "disarm" && mineAt(location, command.target)?.mine;
          return !mine || knowsMine(actor, mine);
        });
      // Several things can be done at once: the player points at one, Space means here.
      if ((here && (fixtures.length || fire)) || (fire && fixtures.length)) {
        actionHere = here;
        aiming = "interact";
        return;
      }
      if (here) {
        here();
        return;
      }
      if (fire) {
        sitDown(fire);
        return;
      }
      const commands = fixtures.length
        ? fixtures
        : adjacent.flatMap((point) => contextualAction(point) ?? []);
      if (commands.length === 1) {
        userCommand(commands[0]!);
      } else if (commands.length > 1) {
        aiming = commands.every(({ type }) => type === "closeDoor") ? "closeDoor" : "interact";
      } else {
        pickUp();
      }
      return;
    }
    const doors = adjacent.filter((point) => doorAt(location, point));
    if (doors.length === 1) {
      useDoor(doors[0]!, false);
    } else if (doors.length > 1) {
      aiming = "door";
    } else {
      reject("command.noDoor");
    }
  }

  function drawMap(
    term: Terminal,
    area: Rect,
    origin: Point,
    opacity: number,
    feed?: SurveillanceView,
  ): void {
    const { core } = game.state;
    const location = feed ? game.state.location : (playback?.frame.location ?? game.state.location);
    const onOverworld = location.id === core.world?.overworld;
    const distanceAt = feed?.distanceAt ?? playback?.frame.distanceAt ?? game.visionDistance;
    const at = playback?.frame.at ?? core.time;
    const weather = localWeather(content, core, location, at);
    const moving = !feed && !!weatherAnimation?.();
    const atlasRain = onOverworld && moving && isWet(weather?.kind);
    const open = weather && !feed && !onOverworld;
    const change =
      open &&
      skyChange.look(
        location.id,
        at,
        weatherClock,
        weather,
        moving,
        groundWetness(content, core, location, at),
      );
    // Several kinds of weather are in the air at once while one gives way to another.
    const skies: Sky[] = (change ? change.layers : []).map((layer) => ({
      ...layer,
      clock: moving ? weatherClock : 0,
    }));
    const inAir = (...kinds: WeatherKind[]) => skies.some(({ kind }) => kinds.includes(kind));
    const smoke = smokeField(content, location, at);
    const ignition = playback?.thrown;
    const illumination = lightField(
      content,
      location,
      at,
      ignition && !ignition.flying && ignition.event.device !== undefined
        ? { device: ignition.event.device, scale: playback?.progress ?? 1 }
        : undefined,
      undefined,
      change ? dimmestLayer(content, change.layers) : weather,
      (point, kind, ceiling) => {
        if (kind === lightTone.fire) {
          return { glowScale: campfireFlicker(point, lightPhase) };
        }
        const lamp = location.facility?.lamps[cellIndex(point, location.width)]?.roomCircuit;
        return (
          (lamp ? (lampStarts.get(lamp)?.scale ?? 1) : 1) *
          fixtureLight(point, kind, ceiling, lightPhase)
        );
      },
      !feed && playback?.wave ? blastLight(playback.wave) : undefined,
    );
    const flares = activeFlares(content, location, at).map((flare) => {
      if (ignition && !ignition.flying && ignition.event.device === flare.id) {
        const progress = playback?.progress ?? 1;
        return {
          ...flare,
          radius: Math.max(1, flare.radius * progress),
          glow: flare.glow * (0.5 + 0.5 * progress),
        };
      }
      return flare;
    });
    const hero = location.entities[core.playerId] ?? playback?.frame.observer;
    const eye = feed?.origin ?? hero?.position;
    const radius = feed
      ? CAMERA_RANGE
      : hero
        ? weatherSight(content, sightRadius(content, hero), weather)
        : 0;
    const geometry = playback?.frame.visible;
    const visibilityAt = feed
      ? (point: Point) => (feed.canSee(point) ? "visible" : "unseen")
      : geometry
        ? (point: Point) =>
            hero && geometry(point)
              ? lightVisibility(
                  content,
                  location,
                  illumination,
                  hero,
                  point,
                  radius,
                  core.fullbright,
                )
              : "unseen"
        : game.visibilityAt;
    const inView = (point: Point) => visibilityAt(point) !== "unseen";
    const visibleAt = (point: Point) => visibilityAt(point) === "visible";
    const surfaceAt = (point: Point) => surfaceLight(location, illumination, point, eye);
    const glowAt = (point: Point) => surfaceGlow(location, illumination, point, eye);
    const fadeWidth = Math.min(radius, VISION_FADE_WIDTH);
    const fadeStart = radius - fadeWidth;
    const silhouetteStart = Math.max(1, radius - VISION_SILHOUETTE_WIDTH);
    const warnings = new Set(
      Object.values(location.entities).flatMap((actor) =>
        !feed && actor.position && visibleAt(actor.position)
          ? (actor.combat?.preparation?.cells ?? []).map((point) =>
              cellIndex(point, location.width),
            )
          : [],
      ),
    );

    function lightAt(distance: number): number {
      const fade = fadeWidth > 0 ? Math.max(0, (distance - fadeStart) / fadeWidth) : 0;
      return 1 - VISION_EDGE_DIM * fade;
    }

    function terrainColors(point: Point): { fg: ColorId; bg?: ColorId; haze?: Tint } {
      const tile = tileAt(content, location, point);
      const index = cellIndex(point, location.width);
      const sooted = location.soot?.[index];
      const { glow, kind } = surfaceAt(point);
      let fg = glyphColor(tile?.glyph?.fg, "floor");
      if (sooted) {
        fg = "soot";
      } else if (glow >= 45 && (!tile?.light || tile.hiddenLight)) {
        if (kind === lightTone.white && (fg === "floor" || fg === "wall")) {
          fg = "whiteLight";
        } else if (
          fg === "floor" &&
          (kind === lightTone.ordinary || kind === lightTone.terminal || kind === lightTone.psi)
        ) {
          fg = "lit";
        }
      }
      const density = smoke?.[index] ?? 0;
      const haze: Tint | undefined =
        density > 0
          ? { color: "smoke", opacity: ((0.36 * density) / SMOKE_MAX_DENSITY) * opacity }
          : undefined;
      const stain = bloodFacing(location.blood?.[index], point, eye);
      const blood = stain && (bloodTones[stain.color] ?? bloodTones["blood.red"]);
      if (!stain || !blood || !tile?.stainSurface) {
        return { fg, ...(isColorId(tile?.pool) && { bg: tile.pool }), haze };
      }
      return tile.stainSurface === "floor" && stain.amount >= BLOOD_POOL_MIN
        ? { fg: blood.fg, bg: blood.bg, haze }
        : {
            fg: stain.scorched ? blood.residue : blood.fg,
            ...(isColorId(tile.pool) && { bg: tile.pool }),
            haze,
          };
    }

    function drawVisibleGlyph(
      cell: Point,
      position: Point,
      ch: string,
      tone: ColorId,
      share = 1,
      back?: ColorId,
    ): void {
      const distance = distanceAt(position);
      const ground = terrainColors(position);
      const bg = warnings.has(cellIndex(position, location.width))
        ? "selection"
        : (back ?? ground.bg);
      if (
        distance >= silhouetteStart &&
        surfaceAt(position).glow < (content.lighting?.minimum ?? 1)
      ) {
        term.put(cell.x, cell.y, ch, ground.fg, bg, lightAt(distance) * opacity, ground.haze);
      } else {
        const plainDistance = eye ? Math.sqrt(distanceSquared(eye, position)) : 0;
        const attenuation = lightAt(distance) / lightAt(plainDistance);
        term.put(
          cell.x,
          cell.y,
          ch,
          tone,
          bg,
          share * opacity * Math.min(1, attenuation),
          ground.haze,
        );
      }
    }

    const terrainInView = (point: Point) =>
      visibleAt(point) || (inView(point) && hasDarkOutline(content, location, point));
    const known = (point: Point) =>
      isInBounds(location, point) &&
      (terrainInView(point) ||
        (feed
          ? feed.remembered(point) !== undefined
          : !!location.explored[cellIndex(point, location.width)]));
    const observedTile = (point: Point) => {
      if (feed && !visibleAt(point)) {
        const previous = feed.remembered(point);
        return previous === undefined ? undefined : content.tiles[previous];
      }
      const index = cellIndex(point, location.width);
      const remembered =
        !feed &&
        isInBounds(location, point) &&
        location.explored[index] &&
        (!terrainInView(point) || (location.rememberedPower?.[index] && !visibleAt(point)))
          ? location.rememberedTiles?.[index]
          : undefined;
      return remembered === undefined
        ? tileAt(content, location, point)
        : content.tiles[remembered];
    };
    const roofed = (point: Point) => !open || underRoof(content, location, point);
    const place = hashString(location.id);
    const wetness = change ? change.wetness : 0;
    const puddleAt = (point: Point) => isPuddle(point, wetness, place);
    const bareFloor = (point: Point) =>
      isInBounds(location, point) && !!tileAt(content, location, point)?.passable;
    let signs = new Map<number, WeatherSign>();
    let signsMove = false;
    if (moving && !onOverworld) {
      for (const sky of skies) {
        const drops = fallingDrops(
          location,
          sky,
          (point) => bareFloor(point) && !roofed(point),
          puddleAt,
        );
        signs = signs.size ? new Map([...signs, ...drops]) : drops;
      }
      const period = content.dayCycle && dayPeriod(content, at);
      const dark = period === "evening" || period === "night";
      for (let y = 0; y < area.height; y += 1) {
        for (let x = 0; x < area.width; x += 1) {
          const point = { x: origin.x + x, y: origin.y + y };
          const source = isInBounds(location, point) && tileAt(content, location, point);
          if (!source || !source.light || source.hiddenLight || !visibleAt(point)) {
            continue;
          }
          const inside = roofed(point);
          if (source.light.kind === "fire") {
            const soaked = !inside && inAir("rain", "storm");
            fireSigns(signs, location, point, weatherClock, { soaked, windy: !inside }, bareFloor);
            signsMove = true;
          } else if (source.light.kind === "warm" && open && dark && !inAir("rain", "storm")) {
            mothSigns(signs, location, point, weatherClock, bareFloor);
            signsMove = true;
          }
        }
      }
    }
    const thunder = skies.find(({ kind, strength }) => kind === "storm" && strength > 0.5);
    const flash = thunder && moving ? lightningFlash(thunder) : 0;
    const sleeps = (entity: DeepReadonly<Entity>) =>
      activityOf(content, entity, at, location) === "sleep" ||
      (!!lying && !feed && entity.id === core.playerId);
    signsMove ||=
      moving &&
      Object.values(location.entities).some(
        (entity) =>
          entity.position &&
          inView(entity.position) &&
          visibleAt(entity.position) &&
          sleeps(entity),
      );
    if (!feed) {
      const interval = atlasRain
        ? 180
        : inAir("storm")
          ? 45
          : inAir("rain")
            ? 60
            : inAir("fog", "overcast")
              ? 120
              : signsMove || (change && change.changing)
                ? 90
                : undefined;
      updateWeather(moving && !restDisplay ? interval : undefined);
    }
    // Things on walls are drawn over the walls, so they wait until the walls are ready.
    const remembered: { mount: WallMount; device: RememberedPower; tone: ColorId }[] = [];
    const locks: { mount: WallMount; door: Point; tone: ColorId }[] = [];
    const taken = new Set<number>();
    const levered = feed ? undefined : leverDoorChanges(content, location);
    const ringing = new Set(
      ringingLocks(content, location, core.time).map((point) => cellIndex(point, location.width)),
    );
    for (const { position, object, controls } of Object.values(location.entities)) {
      const mount =
        position && (controls || (object && hangs(content.objects?.[object])))
          ? wallBehind(content, location, position)
          : undefined;
      if (mount) {
        taken.add(cellIndex(mount.point, location.width));
      }
    }
    if (!feed) {
      hung.clear();
    }
    const onWall = (device: RememberedPower) =>
      device.kind === "switch" ||
      (device.kind === "object" && !!content.objects?.[device.object]?.flat);
    const drawMount = (
      { point, side }: WallMount,
      thing: Point,
      look: "ledge" | "half",
      tone: ColorId,
      seen: boolean,
      oneSided = true,
    ): boolean => {
      const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
      if (!contains(area, cell) || !known(point)) {
        return false;
      }
      // The wall hides it from the other side, even when it is remembered.
      if (oneSided && eye && !(cellFaceMask(point, eye) & (1 << CELL_FACES.indexOf(side)))) {
        return true;
      }
      if (!feed) {
        hung.set(cellIndex(point, location.width), thing);
      }
      const ch = look === "half" ? halves[side] : ledges[side];
      const bg = look === "half" ? "fixtureBack" : undefined;
      if (seen) {
        drawVisibleGlyph(cell, point, ch, tone, 1, bg);
      } else {
        term.put(cell.x, cell.y, ch, tone, undefined, opacity);
      }
      return true;
    };
    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        const point = { x: origin.x + x, y: origin.y + y };
        if (!known(point)) {
          continue;
        }
        const tile = observedTile(point);
        const index = cellIndex(point, location.width);
        const visible = visibleAt(point);
        const memory = visible ? undefined : location.rememberedPower?.[index];
        const change =
          memory && !feed ? rememberedPowerChange(location, core.world, memory) : undefined;
        const mounted = memory && onWall(memory) ? wallBehind(content, location, point) : undefined;
        if (mounted && memory) {
          const tone = change === undefined ? "memory" : powerChangeColor(change);
          remembered.push({ mount: mounted, device: memory, tone });
        }
        const rememberedGlyph = memory && !mounted && powerDeviceGlyph(content, memory);
        const moved = visible ? undefined : levered?.get(index);
        const memoryColor =
          change !== undefined && !mounted
            ? powerChangeColor(change)
            : moved !== undefined
              ? powerChangeColor(moved)
              : rememberedGlyph
                ? "memory"
                : undefined;
        const leaning = tile?.flat ? wallSide(content, location, point) : undefined;
        const link = !feed || visible ? exitAt(location, point) : undefined;
        const transition = link?.kind === "site" ? undefined : link;
        const warning = visible && warnings.has(index);
        const glyph =
          warning && tile?.passable && !transition
            ? "!"
            : transition
              ? exitGlyph[transition.kind]
              : (rememberedGlyph ??
                (leaning && halves[leaning]) ??
                (tile && terrainGlyph(content, location, point, tile, known, observedTile)));
        const turning =
          glyph &&
          !rememberedGlyph &&
          tile?.spin?.length &&
          lightPhase !== undefined &&
          visibleAt(point) &&
          powered(location, location.facility?.lamps[index], core.world)
            ? fanFrame(tile.spin, point, lightPhase)
            : glyph;
        if (glyph) {
          const door = inView(point) ? doorAt(location, point) : undefined;
          const device = door?.powered ?? transition?.powered;
          const facing =
            !eye ||
            !(door?.codeLock || door?.badgeLock) ||
            facesLock(content, location, point, eye);
          const lockMount =
            eye && facing && (door?.codeLock || door?.badgeLock)
              ? wallByDoor(content, location, point, eye, (cell) => taken.has(cell))
              : undefined;
          const live = device
            ? visible && powered(location, device, core.world)
            : !!door?.codeLock && !lockMount && facing;
          if (door && lockMount) {
            const tone = !visible
              ? "memory"
              : ringing.has(index)
                ? alarmLit(lightPhase)
                  ? "alarmLight"
                  : "alarmGlow"
                : device && !live
                  ? "powerOff"
                  : !door.locked
                    ? "ok"
                    : door.badgeLock
                      ? "badgeLock"
                      : "terminalLight";
            locks.push({ mount: lockMount, door: point, tone });
          }
          const locked =
            visible && door?.locked && (!device || live)
              ? door.badgeLock
                ? "badgeLock"
                : "warn"
              : undefined;
          const light =
            visible && (!tile?.light || tile.hiddenLight) ? lightAt(distanceAt(point)) : 1;
          const brightness =
            visible &&
            location.lighting === "dark" &&
            location.facility &&
            (!tile?.light || tile.hiddenLight)
              ? 0.55 + 0.45 * Math.min(1, surfaceAt(point).level / 60)
              : 1;
          const lampPulse =
            visible && tile?.light?.kind === "warm" && !tile.hiddenLight
              ? fixtureLight(point, lightTone.warm, false, lightPhase)
              : 1;
          const running =
            visible &&
            tile?.running &&
            powered(location, location.facility?.lamps[index], core.world)
              ? glyphColor(tile.running, "tech")
              : undefined;
          const colors = visible
            ? { ...terrainColors(point), ...(running && { fg: running }) }
            : onOverworld
              ? { fg: glyphColor(tile?.glyph?.fg, "memory") }
              : {
                  fg:
                    inView(point) &&
                    (transition || !tile?.transparent || tile?.glyph?.fg === "door")
                      ? ("faint" as const)
                      : ("memory" as const),
                };
          term.put(
            area.x + x,
            area.y + y,
            turning || glyph,
            warning
              ? "warn"
              : (locked ??
                  memoryColor ??
                  (live
                    ? "tech"
                    : device && visible
                      ? "powerOff"
                      : transition && visible && !location.soot?.[index] && !location.blood?.[index]
                        ? "item"
                        : colors.fg)),
            warning ? "selection" : live ? "techBg" : colors.bg,
            light *
              brightness *
              (running ? machineBlink(point, lightPhase) : lampPulse) *
              opacity *
              (onOverworld && !visible ? 0.5 : 1),
            colors.haze,
          );
          if (visible && tile?.leak) {
            drawDrip(term, { x: area.x + x, y: area.y + y }, lightPhase, opacity);
          }
          if (atlasRain && visible && !transition && tile?.passable) {
            const frame = Math.floor(weatherClock / 180);
            const px = x - frame;
            const py = y - 2 * frame;
            const pattern = (Math.imul(px, 73_856_093) ^ Math.imul(py, 19_349_663)) >>> 0;
            if (pattern % 100 < (weather?.kind === "storm" ? 6 : 3)) {
              term.tint({ x: area.x + x, y: area.y + y, width: 1, height: 1 }, [
                { color: "regionWater", opacity: 0.32 * opacity, backgroundOnly: true },
              ]);
            }
          }
          const cell = { x: area.x + x, y: area.y + y };
          const sign =
            glyph === "." && !warning && !transition && !colors.haze ? signs.get(index) : undefined;
          if (sign) {
            // A light out of sight must not show through the rain it would color.
            const near = visible ? surfaceAt(point) : undefined;
            const tone = near && lightInRain[near.kind];
            drawWeatherSign(
              term,
              cell,
              sign,
              opacity *
                (sign.tone === "rain"
                  ? Math.max(REMEMBERED_WEATHER, visible ? lightAt(distanceAt(point)) : 0) *
                    (0.6 + (0.4 * (near?.level ?? illumination.ambient)) / MAX_LIGHT)
                  : 1),
              tone && near
                ? { tone, share: Math.min(1, (near.glow / MAX_LIGHT) ** 1.3 * near.glowScale) }
                : undefined,
              colors.bg,
            );
          } else if (flash > 0 && !roofed(point)) {
            term.overlayGlyph(cell.x, cell.y, glyph, "whiteLight", 0.5 * flash * opacity);
          }
        }
      }
    }

    // Light switches hang on the wall the same way as the breakers.
    for (const { mount, device, tone } of remembered) {
      const thing = step(mount.point, mount.side);
      drawMount(mount, thing, device.kind === "switch" ? "ledge" : "half", tone, false);
    }
    for (const { mount, door, tone } of locks) {
      // A lock turns to the one who looks: it has a panel on either side of its door.
      drawMount(mount, door, "ledge", tone, tone !== "memory", false);
    }

    if (!feed && location.id === core.world?.overworld) {
      for (const site of Object.values(core.world.sites ?? {})) {
        const { position, kind, known } = site;
        const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
        if (known && contains(area, cell)) {
          term.put(cell.x, cell.y, siteGlyph[kind], visibleAt(position) ? "hero" : "regionRoad");
        }
      }
    }

    const entities = Object.values(location.entities);
    const containers = new Map<number, (typeof entities)[number]>();
    for (const entity of entities) {
      if (
        entity.container &&
        entity.position &&
        (entity.templateId || entity.object === content.traces?.materials.corpse)
      ) {
        containers.set(cellIndex(entity.position, location.width), entity);
      }
    }
    for (const body of Object.values(location.corpses ?? {})) {
      const { position } = body;
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      if (contains(area, cell) && visibleAt(position)) {
        const glyph = remainsGlyph(
          content,
          body,
          containers.get(cellIndex(position, location.width)),
        );
        drawVisibleGlyph(cell, position, glyph.ch, glyph.fg);
      }
    }

    for (const entity of entities) {
      const {
        object,
        terminal,
        position,
        soot,
        powered: supply,
        controls,
        templateId,
        container,
        camera: fixtureCamera,
      } = entity;
      if (
        fixtureCamera ||
        !position ||
        !inView(position) ||
        (container && (templateId || object === content.traces?.materials.corpse))
      ) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      if (!contains(area, cell)) {
        continue;
      }
      if ((supply || controls) && !visibleAt(position)) {
        continue;
      }
      if (terminal) {
        const live = powered(location, supply, core.world);
        term.put(
          cell.x,
          cell.y,
          terminalGlyph,
          live ? "terminalLight" : "powerOff",
          live ? "techBg" : undefined,
          opacity,
        );
      } else if (object) {
        const glyph =
          object === content.traces?.materials.remains
            ? remainsGlyph(content, entity, entity)
            : controls
              ? facilitySwitchAppearance(
                  powered(location, controls, core.world),
                  isRoomLightCircuit(controls.circuit),
                )
              : content.objects?.[object]?.glyph;
        if (!glyph) {
          continue;
        }
        const mount =
          controls || hangs(content.objects?.[object])
            ? wallBehind(content, location, position)
            : undefined;
        if (mount) {
          const seen = visibleAt(position);
          const lamp = controls && isRoomLightCircuit(controls.circuit);
          const on = !!controls && powered(location, controls, core.world);
          const tone = !seen
            ? "faint"
            : lamp
              ? on
                ? "item"
                : "dim"
              : soot
                ? "soot"
                : glyphColor(glyph.fg, "item");
          const ledge = controls || content.objects?.[object]?.lever;
          if (drawMount(mount, position, ledge ? "ledge" : "half", tone, seen)) {
            continue;
          }
        }
        if (visibleAt(position)) {
          drawVisibleGlyph(cell, position, glyph.ch, soot ? "soot" : glyphColor(glyph.fg, "item"));
        } else {
          term.put(cell.x, cell.y, glyph.ch, "faint", undefined, opacity);
        }
      }
    }
    const topItems = new Map<number, number>();
    const drawnPiles = new Set<number>();
    const floorCounts = new Map<number, number>();
    for (const { item, position } of entities) {
      if (item && position) {
        const index = cellIndex(position, location.width);
        floorCounts.set(index, (floorCounts.get(index) ?? 0) + 1);
      }
    }
    for (const { item, position } of entities) {
      if (!item || !position || !visibleAt(position)) {
        continue;
      }
      const index = cellIndex(position, location.width);
      if (drawnPiles.has(index) || (topItems.get(index) ?? 0) >= item.id) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      const template = content.items?.[item.templateId];
      if (template && contains(area, cell)) {
        if ((floorCounts.get(index) ?? 0) > 1) {
          drawVisibleGlyph(cell, position, "≡", "item");
          drawnPiles.add(index);
          continue;
        }
        drawVisibleGlyph(
          cell,
          position,
          template.glyph.ch,
          template.tone ?? glyphColor(template.glyph.fg, "item"),
        );
        topItems.set(index, item.id);
      }
    }

    for (const { position, glow } of flares) {
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      if (contains(area, cell) && visibleAt(position)) {
        term.put(cell.x, cell.y, "*", "flareLight", undefined, glow * opacity);
      }
    }
    for (const { position } of Object.values(location.scheduled ?? {})) {
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      if (
        contains(area, cell) &&
        (feed ? feed.canSee(position) : geometry ? geometry(position) : game.inSight(position))
      ) {
        term.put(cell.x, cell.y, "!", "warn", "selection", opacity);
      }
    }
    for (const entity of entities) {
      const { id, position, templateId } = entity;
      if (!position || !templateId || !entity.actor || !inView(position)) {
        continue;
      }
      const attack = playback?.frame.visual;
      if (
        attack?.kind === "special" &&
        attack.shape === "leap" &&
        attack.subject.id === id &&
        visibleAt(position)
      ) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      const glyph = content.creatures[templateId]?.glyph;
      if (!contains(area, cell)) {
        continue;
      }
      if (!visibleAt(position)) {
        const shape = playback
          ? silhouetteGlyph(content, eye, entity)
          : game.silhouetteAt(position);
        if (shape) {
          term.put(cell.x, cell.y, shape, "lurk", undefined, opacity);
        }
      } else if (glyph) {
        const clothing = id === core.playerId ? slotItem(entity, "body") : undefined;
        const outfit = clothing && content.items?.[clothing.templateId];
        const role =
          id === core.playerId
            ? (outfit?.tone ?? glyphColor(outfit?.glyph.fg, "hero"))
            : entity.companion?.leaderId === core.playerId
              ? "ok"
              : glyphColor(glyph.fg, isThreat(id, location) ? "hostile" : "neutral");
        if (sleeps(entity)) {
          const covered =
            !!content.creatures[templateId]?.bedding || bedAt(content, location, position);
          const now = id === core.playerId ? lyingClock : moving ? weatherClock : undefined;
          drawVisibleGlyph(cell, position, glyph.ch, role, sleeperOpacity(cell, covered, now));
          drawSleep(term, cell, covered, now, opacity);
        } else {
          const ch = id === core.playerId && location.id === core.world?.overworld ? "◆" : glyph.ch;
          drawVisibleGlyph(cell, position, ch, role);
          if (startled.has(id)) {
            drawStartled(term, cell, opacity);
          }
        }
      }
    }
    for (const { camera, object, position } of entities) {
      const glyph = camera && object && content.objects?.[object]?.glyph;
      if (!glyph || !position || !visibleAt(position)) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      if (contains(area, cell)) {
        term.overlayGlyph(cell.x, cell.y, glyph.ch, glyphColor(glyph.fg, "tech"), 0.3 * opacity);
      }
    }
    let movingLightVisible = locks.some(
      ({ tone }) => tone === "alarmLight" || tone === "alarmGlow",
    );
    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        const point = { x: origin.x + x, y: origin.y + y };
        if (!inView(point)) {
          continue;
        }
        const tile = tileAt(content, location, point);
        movingLightVisible ||=
          (!!tile?.light && !tile.hiddenLight && tile.light.kind === "warm") ||
          !!tile?.leak ||
          (!!tile?.running &&
            powered(
              location,
              location.facility?.lamps[cellIndex(point, location.width)],
              core.world,
            ));
        const cell = { x: area.x + x, y: area.y + y, width: 1, height: 1 };
        for (const { glow, kind, glowScale, quarters } of glowAt(point)) {
          const color = lightBackground[kind];
          if (!color) {
            continue;
          }
          const fire = kind === lightTone.fire;
          const alarm = kind === lightTone.alarm;
          movingLightVisible ||= fire || alarm;
          const flash = alarm && !alarmLit(lightPhase) ? 0.2 : 1;
          term.tint(cell, [
            {
              color,
              opacity: (glow / MAX_LIGHT) * opacity * glowScale * flash * (fire ? 0.86 : 0.68),
              backgroundOnly: true,
              ...(quarters === undefined ? {} : { quarters }),
            },
          ]);
        }
        const shade = illumination.shadow?.[cellIndex(point, location.width)] ?? 0;
        if (shade > 0.01) {
          term.tint(cell, [{ color: "background", opacity: opacity * shade }]);
        }
      }
    }
    // A laid mine gives itself away by a short red blink every second and a half or so.
    for (const mine of Object.values(location.mines ?? {})) {
      const point = mine.position;
      const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
      if (!contains(area, cell)) {
        continue;
      }
      const known = knowsMine(core.playerId, mine);
      const visible = game.isVisible(point);
      const free = game.actorAt(point) === undefined && !itemsOnFloor(location, point).length;
      if (known && (visible ? free : location.explored[cellIndex(point, location.width)])) {
        const color = mine.owner === core.playerId ? "ok" : "danger";
        term.letter(cell.x, cell.y, "ø", visible ? color : "dim");
        if (visible) {
          term.tint({ ...cell, width: 1, height: 1 }, [
            { color, opacity: 0.16 * opacity, backgroundOnly: true },
          ]);
        }
      }
      if (!visible) {
        continue;
      }
      movingLightVisible = true;
      const ms =
        (lightPhase ?? 0) * FIRE_CYCLE_MS + ((point.x * 37 + point.y * 91) % MINE_BLINK_MS);
      const lit = lightPhase !== undefined && ms % MINE_BLINK_MS < MINE_FLASH_MS;
      if (lit && game.actorAt(point) === undefined) {
        term.tint({ ...cell, width: 1, height: 1 }, [
          { color: "danger", opacity: 0.35 * opacity, backgroundOnly: true },
        ]);
        if (known) {
          term.letter(cell.x, cell.y, "ø", "hero");
        } else {
          term.overlayGlyph(cell.x, cell.y, "•", "danger", opacity);
        }
      }
    }
    if (!feed) {
      updateFire(movingLightVisible || cardMoves || !!soundCue?.cry || walkie.moving());
    }
    if (open && (wetness > 0 || flash > 0 || skies.length)) {
      const standing = new Set(
        entities.flatMap(({ actor, position }) =>
          actor && position && visibleAt(position) ? [cellIndex(position, location.width)] : [],
        ),
      );
      const center = eye ?? { x: location.width / 2, y: location.height / 2 };
      // Whole steps keep most cells as they were, so the terminal repaints only a few of them.
      const stepped = (value: number) => Math.round(value * 40) / 40;
      for (let y = 0; y < area.height; y += 1) {
        for (let x = 0; x < area.width; x += 1) {
          const point = { x: origin.x + x, y: origin.y + y };
          if (!known(point) || roofed(point)) {
            continue;
          }
          const visible = visibleAt(point);
          const occupied = standing.has(cellIndex(point, location.width));
          const near = visible ? surfaceAt(point) : undefined;
          const glow = near && lightInRain[near.kind] ? near.glow / MAX_LIGHT : 0;
          const tone = near && lightInRain[near.kind];
          const level = (near?.level ?? illumination.ambient) / MAX_LIGHT;
          const layers: Tint[] = [];
          const add = (color: ColorId, amount: number, backgroundOnly?: true) => {
            const value = stepped(amount * opacity);
            if (value > 0) {
              layers.push({ color, opacity: value, ...(backgroundOnly ? { backgroundOnly } : {}) });
            }
          };
          if (bareFloor(point) && puddleAt(point)) {
            const water = 0.3 * (visible ? 1 : REMEMBERED_WEATHER) * (0.55 + 0.45 * level);
            const warm = Math.min(1, 1.6 * glow);
            add("regionWater", water * (1 - 0.85 * warm), true);
            if (tone) {
              add(tone, 0.7 * water * warm, true);
            }
          }
          if (flash > 0) {
            add("rain", 0.16 * flash, true);
          }
          if (!occupied) {
            const shade = skies.reduce((sum, sky) => sum + cloudShade(point, sky), 0);
            add("background", Math.min(0.72, shade) * (1 - 0.8 * glow));
          }
          const fog = skies.find(({ kind }) => kind === "fog");
          const mist = fog ? mistDensity(point, location, center, fog) * (0.4 + 0.6 * level) : 0;
          if (mist > 0) {
            const thickness = mist * (occupied ? 0.2 : 0.42);
            add("fog", thickness * (1 - 0.6 * glow), occupied || undefined);
            if (tone) {
              add(tone, 0.45 * thickness * glow, occupied || undefined);
            }
          }
          if (layers.length) {
            term.tint({ x: area.x + x, y: area.y + y, width: 1, height: 1 }, layers);
          }
        }
      }
    }
    if (flares.length) {
      for (let y = 0; y < area.height; y += 1) {
        for (let x = 0; x < area.width; x += 1) {
          const point = { x: origin.x + x, y: origin.y + y };
          const wall = visibleAt(point) && !tileAt(content, location, point)?.transparent;
          const lit = wall
            ? glowAt(point)
                .filter(({ kind }) => kind === lightTone.flare)
                .reduce((mask, { quarters = 0 }) => mask | quarters, 0)
            : undefined;
          if (!visibleAt(point) || lit === 0) {
            continue;
          }
          const intensity = Math.max(
            ...flares.map((flare) => flareLightAt(content, location, point, flare, smoke)),
          );
          if (intensity > 0) {
            term.tint({ x: area.x + x, y: area.y + y, width: 1, height: 1 }, [
              {
                color: "flareLight",
                opacity: 0.34 * intensity * opacity,
                backgroundOnly: true,
                ...(lit === undefined ? {} : { quarters: lit }),
              },
            ]);
          }
        }
      }
    }
    if (!playback && !feed) {
      const focus = tacticsActor?.();
      const tactics = focus === undefined ? undefined : game.tacticsOverlay(focus);
      const onScreen = (point: Point) => ({
        x: area.x + point.x - origin.x,
        y: area.y + point.y - origin.y,
      });
      for (const point of tactics?.danger ?? []) {
        const cell = onScreen(point);
        if (contains(area, cell)) {
          term.tint({ ...cell, width: 1, height: 1 }, [
            { color: "danger", opacity: 0.28, backgroundOnly: true },
          ]);
        }
      }
      if (tactics?.goal) {
        const cell = onScreen(tactics.goal);
        if (contains(area, cell)) {
          term.put(cell.x, cell.y, "×", "tech", "techBg");
        }
      }
      const diagnostic = showNoise?.() ? game.lastNoise() : undefined;
      if (diagnostic?.location === location.id) {
        for (let y = 0; y < area.height; y += 1) {
          for (let x = 0; x < area.width; x += 1) {
            const point = { x: origin.x + x, y: origin.y + y };
            if (isInBounds(location, point) && (!eye || distanceSquared(eye, point) !== 0)) {
              const level = diagnostic.levels[cellIndex(point, location.width)] ?? 0;
              if (level > 0) {
                const column = Math.min(9, Math.ceil(level / 10));
                term.put(area.x + x, area.y + y, String(column), "tech", "techBg");
              }
            }
          }
        }
      } else if (soundCue && (scheduleSoundCue || at - soundCue.at <= 2 * TICKS_PER_SECOND)) {
        const point = {
          x: area.x + soundCue.point.x - origin.x,
          y: area.y + soundCue.point.y - origin.y,
        };
        const caller = soundCue.caller && location.entities[soundCue.caller]?.position;
        if (soundCue.cry) {
          // Once the beast itself is seen, the sign has nothing more to tell.
          if (!caller || !visibleAt(caller)) {
            drawCry(term, area, point, cryTones[soundCue.cry], lightPhase, opacity);
          }
        } else if (contains(area, point) && (!eye || distanceSquared(eye, soundCue.point) !== 0)) {
          term.put(point.x, point.y, "?", "dim");
        }
      }
    }
  }

  function drawProjectiles(term: Terminal, area: Rect, origin: Point, opacity: number): void {
    if (!playback) {
      return;
    }
    const { frame, progress, thrown, wave } = playback;
    const { visual } = frame;
    const draw = (
      points: readonly Point[],
      glyph: string,
      color: ColorId = "warn",
      brightness = 1,
      visible = frame.visible,
    ) => {
      for (const point of points) {
        const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
        if (visible(point) && contains(area, cell)) {
          term.put(cell.x, cell.y, glyph, color, undefined, opacity * brightness);
        }
      }
    };
    if (thrown?.flying) {
      const { item, trajectory } = thrown.event;
      const template = content.items?.[item];
      const index = Math.min(trajectory.length - 1, Math.floor(progress * trajectory.length));
      if (index > 0) {
        const color = template?.tone ?? glyphColor(template?.glyph.fg, "item");
        draw([trajectory[index]!], template?.glyph.ch ?? "∙", color);
      }
    } else if (visual?.kind === "blast") {
      if (wave) {
        drawBlastWave(
          term,
          area,
          origin,
          wave,
          { lit: frame.visible, open: frame.hasLineOfSight },
          opacity,
        );
      }
    } else if (visual?.kind === "shot") {
      if (progress >= 0.88 && !visual.detonates) {
        return;
      }
      const { trajectory, impact } = visual.shot;
      const end = Math.max(
        1,
        Math.min(trajectory.length, 1 + Math.floor((progress * trajectory.length) / 0.83)),
      );
      draw(trajectory.slice(Math.max(0, end - 2), end), visual.detonates ? "•" : "∙");
      if (progress >= 0.75 && impact.kind !== "cell") {
        draw([impact.position], "*");
      }
    } else if (visual?.kind === "discharge") {
      const { center, cells } = visual;
      const beat = Math.floor(progress * 6);
      draw([center], beat % 2 ? "✦" : "ϟ", "hero", 1 - 0.5 * progress);
      for (const [index, point] of cells.entries()) {
        const spark = (index * 5 + beat * 3) % 4;
        draw(
          [point],
          spark === 3 ? "˙" : "ϟ",
          spark % 2 ? "regionWater" : "hero",
          1 - 0.6 * progress,
        );
      }
    } else if (visual?.kind === "special") {
      const { subject, shape, cells } = visual;
      if (shape === "leap") {
        const path = [subject.position, ...cells];
        const index = Math.min(path.length - 1, Math.floor(progress * path.length));
        const glyph = creatureTemplate(content, subject.templateId)?.glyph;
        if (index > 0) {
          draw([path[index - 1]!], "·", "warn", 0.48);
        }
        draw([path[index]!], glyph?.ch ?? "?", "hostile");
      } else if (shape === "line") {
        const index = Math.min(cells.length - 1, Math.floor(progress * cells.length));
        draw(cells.slice(Math.max(0, index - 2), index), "˙", "regionWater", 0.75);
        draw(cells.slice(index, index + 1), "ϟ", "neutral", 1 - 0.3 * progress);
      } else {
        draw(cells, progress < 0.5 ? "╱" : "·", "warn", 1 - 0.7 * progress);
      }
    }
  }

  /** Time stands still until the player has read it: the whole glass is given to one message. */
  function drawNotice(
    term: Terminal,
    { x, y, width }: Pick<Rect, "x" | "y" | "width">,
    notice: LogEntry,
  ): void {
    const { sign, tone } = logMark(notice);
    const pulse = (noticeOpacity - 0.56) / 0.44;
    for (let row = 0; row < LOG_ROWS; row += 1) {
      term.put(x, y + row, "▌", tone, glassColor);
    }
    term.put(x + 1, y, sign, tone, glassColor);
    wrapTextParts(text.parts(notice.key, notice.params), width - 4)
      .slice(0, LOG_ROWS - 1)
      .forEach((line, row) => {
        drawTextParts(term, x + 3, y + row, width - 4, line, "hero", glassColor);
      });
    const key = ` ${text.t("ui.keys.space")} `;
    const bottom = y + LOG_ROWS - 1;
    print(term, x + 3, bottom, key, "background", "item", width - 4);
    const keyEnd = x + 3 + [...key].length;
    const waiting = pendingNotices.length - 1;
    const label = waiting ? text.t("ui.notice.more", { count: waiting }) : text.t("ui.notice.next");
    print(term, keyEnd + 1, bottom, label, "dim", glassColor, x + width - keyEnd - 2);
    term.tint({ x, y, width, height: LOG_ROWS }, [
      { color: tone, opacity: 0.08 + 0.14 * pulse, backgroundOnly: true },
    ]);
  }

  function drawStatus(term: Terminal, area: Rect): void {
    const { x: left, y, width } = area;
    const right = left + width;
    const { core } = game.state;
    const location = playback?.frame.location ?? game.state.location;
    const hero = location.entities[core.playerId];
    hudActions = [];
    const clickable = (
      x: number,
      y: number,
      width: number,
      action: (typeof hudActions)[number]["action"],
    ) => hudActions.push({ area: { x, y, width, height: 1 }, action });
    fill(term, area, glassColor);
    const maxHealth = hero && maximumHealth(content, hero);
    if (hero?.health && maxHealth !== undefined) {
      const { hp } = hero.health;
      print(term, left + 1, y, text.t("ui.world.health"), "dim", glassColor);
      drawBar(term, left + 5, y, 7, hp, maxHealth, healthColor(hp, maxHealth), glassColor);
      print(
        term,
        left + 13,
        y,
        text.t("ui.world.healthValue", { health: hp, maximum: maxHealth }),
        "text",
        glassColor,
        7,
      );
    }
    if (hero) {
      if (hero.psi) {
        const { points } = hero.psi;
        const maximum = psiMaximum(effectiveStats(content, hero).intelligence);
        print(term, left + 20, y, text.t("ui.world.psi"), "dim", glassColor);
        drawBar(term, left + 24, y, 7, points, maximum, "psi", glassColor);
        print(
          term,
          left + 32,
          y,
          text.t("ui.world.psiValue", { points, maximum }),
          "text",
          glassColor,
          6,
        );
      }
      const item = slotItem(hero, "hand");
      const held = item && content.items?.[item.templateId];
      const name = text.t(held?.nameKey ?? "ui.world.emptyHand");
      const magazine =
        held?.kind === "ranged"
          ? text.t("ui.world.magazine", {
              loaded: item?.loaded ?? 0,
              capacity: fittedWeapon(content, held.weapon, item ?? {}).capacity,
            })
          : "";
      const label = text.t("ui.world.held");
      const load = text.t("ui.world.load");
      const weight = carriedLoad(content, hero);
      const loadValue = text.t("ui.world.loadValue", {
        weight: weight.weight / 1000,
        capacity: weight.capacity / 1000,
      });
      const loadTone = weight.level ? loadColor(weight.level) : "text";
      const loadX = right - [...`${load} ${loadValue}`].length - 1;
      const heldLabelX = left + (hero.psi ? 38 : 26);
      const heldText = magazine ? `${name} ${magazine}` : name;
      const afterLabel = heldLabelX + [...label].length + 1;
      const heldX =
        magazine && afterLabel + [...heldText].length >= loadX ? heldLabelX : afterLabel;
      if (heldX === afterLabel) {
        print(term, heldLabelX, y, label, "dim", glassColor);
      }
      const heldWidth = loadX - heldX - 1;
      const nameWidth = magazine ? Math.max(0, heldWidth - [...magazine].length - 1) : heldWidth;
      const shortName = [...name].slice(0, nameWidth).join("");
      const shown = magazine ? (shortName ? `${shortName} ${magazine}` : magazine) : shortName;
      print(term, heldX, y, shown, held?.tone ?? "text", glassColor, heldWidth);
      if (magazine && !(item?.loaded ?? 0)) {
        const emptyX = heldX + (shortName ? [...shortName].length + 1 : 0);
        print(term, emptyX, y, "0", "warn", glassColor, loadX - emptyX - 1);
      }
      const weaponEnd = Math.min(loadX - 1, heldX + [...shown].length);
      if (weaponHint > 0 && weaponEnd > heldLabelX) {
        term.tint({ x: heldLabelX, y, width: weaponEnd - heldLabelX, height: 1 }, [
          { color: "warn", opacity: weaponHint, backgroundOnly: true },
        ]);
      }
      clickable(loadX, y, right - loadX - 1, { type: "openInventory" });
      print(term, loadX, y, load, "dim", glassColor);
      printRight(term, right - 2, y, loadValue, loadTone, glassColor);
    }
    const hinted = !!hintedTopic();
    const help = text.t(hinted ? "ui.memo.caption" : "ui.help.caption");
    const helpX = right - [...`F1 — ${help}`].length - 1;
    const at = playback?.frame.at ?? core.time;
    const date = gameDateLabel(text, at, content.calendar);
    const clock = content.dayCycle
      ? `${date} · ${text.t(`ui.calendar.period.${dayPeriod(content, at)}`)}`
      : date;
    const sky = localWeather(content, core, location, at);
    const weatherLabel = sky ? ` · ${text.t(`weather.kind.${sky.kind}`)}` : "";
    const time = clock + weatherLabel;
    print(term, left + 1, y + 1, clock, "dim", glassColor);
    if (sky) {
      const colors: Record<WeatherKind, ColorId> = {
        clear: "dim",
        overcast: "text",
        rain: "regionWater",
        fog: "wall",
        storm: "warn",
      };
      print(term, left + 1 + [...clock].length, y + 1, weatherLabel, colors[sky.kind], glassColor);
    }
    const updates = Object.values(core.quests ?? {}).some(
      (quest) => quest && quest.read < quest.entries.length,
    );
    const hint = text.t("ui.journal.hint");
    const hintX = helpX - [...hint].length - 3;
    const hasRoom = updates && hintX >= left + 25;
    if (hasRoom) {
      print(term, hintX, y + 1, hint, "warn", glassColor);
    }
    shortcut(term, helpX, y + 1, "F1", help, glassColor);
    if (hinted) {
      print(term, helpX, y + 1, "F1", "item", glassColor);
    }
    clickable(helpX, y + 1, right - helpX - 1, { type: "openHelp" });
    let x = left + Math.max(15, [...time].length + 3);
    if (hero?.progression && content.progression) {
      const { unspent } = progressionSummary(content.progression, hero.progression);
      if (unspent > 0) {
        const label = text.t("ui.world.skillPoints", { points: unspent });
        const afterClock = left + time.length + 4;
        print(
          term,
          afterClock,
          y + 1,
          label,
          "warn",
          glassColor,
          (hasRoom ? hintX : helpX) - afterClock - 2,
        );
        x = afterClock + [...label].length + 2;
        clickable(
          afterClock,
          y + 1,
          Math.max(0, Math.min([...label].length, (hasRoom ? hintX : helpX) - afterClock - 2)),
          { type: "openCharacter" },
        );
      }
    }
    const needs: { label: string; color: ColorId }[] = [];
    const items: { label: string; color: ColorId; action?: InputAction }[] = (
      hero?.effects ?? []
    ).flatMap(({ effectId, expiresAt, stacks, wound }) => {
      const template = content.effects?.[effectId];
      if (!template || wound) {
        return [];
      }
      if (template.need) {
        needs.push({
          label: text.t(template.nameKey),
          color: (template.healthRecovery ?? template.psiRecovery ?? 100) <= 45 ? "danger" : "warn",
        });
        return [];
      }
      const seconds = Math.ceil((expiresAt - core.time) / TICKS_PER_SECOND);
      const label = text.t(stacks > 1 ? "ui.world.effectStack" : "ui.world.effect", {
        name: template.nameKey,
        seconds,
        stacks,
      });
      return [{ label, color: template.kind === "buff" ? "ok" : "warn" } as const];
    });
    if (hero?.combat?.aim) {
      items.unshift({
        label: text.t("ui.world.focus", { stacks: hero.combat.aim.stacks }),
        color: "ok",
      });
    }
    if (hero?.bleeding) {
      items.unshift({ label: text.t("ui.world.bleeding"), color: "warn" });
    }
    if (hero) {
      items.unshift(
        ...woundsOf(content, hero).map(({ wound, template }) => ({
          label: text.t(template.nameKey),
          color:
            wound.severity === "heavy" && !wound.treated ? ("danger" as const) : ("warn" as const),
        })),
      );
    }
    items.unshift(...needs);
    if (hero?.position && !playback && location.id !== core.world?.overworld) {
      const context = { game, content, isThreat };
      const shooters = shootersInSight(context);
      if (shooters.length) {
        const count = coverCount(context, shooters, hero.position);
        items.unshift({
          label: text.t(
            count === 0
              ? "ui.world.coverNone"
              : count === shooters.length
                ? "ui.world.cover"
                : "ui.world.coverSome",
            { count, total: shooters.length },
          ),
          color: count === 0 ? "danger" : count === shooters.length ? "ok" : "warn",
        });
      }
    }
    const lamp = hero && slotItem(hero, "light");
    if (lamp) {
      items.unshift({
        label: text.t(lamp.lit ? "ui.world.light" : "ui.world.lightOff"),
        color: lamp.lit ? "tech" : "dim",
        action: { type: "toggleLight" },
      });
    }
    const belt = hero && slotItem(hero, "belt");
    const charge = belt && content.items?.[belt.templateId];
    if (belt && charge) {
      const short = `${charge.nameKey}.short`;
      items.unshift({
        label: text.t("ui.world.belt", {
          name: text.has(short) ? text.t(short) : text.t(charge.nameKey),
          count: belt.count,
        }),
        color: "item",
        action: { type: "openInventory" },
      });
    }
    const required = items.reduce((width, { label }) => width + [...label].length + 1, -1);
    const end = (hasRoom ? hintX : helpX) - 2;
    const clipped = required > end - x;
    for (const { label, color, action } of items) {
      const width = [...label].length;
      if (x + width > end - (clipped ? 3 : 0)) {
        break;
      }
      print(term, x, y + 1, label, color, glassColor);
      if (action) {
        clickable(x, y + 1, width, action);
      }
      x += width + 1;
    }
    if (clipped && x < end) {
      print(term, x, y + 1, "…", "dim", glassColor);
    }
    let detailsRow = y + STATUS_ROWS;
    const equipped = hero && heldGun(content, hero);
    const traveling = location.id === core.world?.overworld;
    if (traveling && hero?.position) {
      const site = siteAt(core.world, hero.position);
      const label = site
        ? text.t("ui.region.here", {
            site: core.world?.locations[site.location]?.nameKey ?? `${site.location}.name`,
          })
        : text.t(tileAt(content, location, hero.position)?.nameKey ?? "ui.region.unknown");
      print(term, left + 1, detailsRow, label, "text", glassColor, width - 17);
      const sitesX = right - 13;
      const turn = places.focused() ? "ui.region.mapShort" : "ui.region.sitesShort";
      shortcut(term, sitesX, detailsRow, "Tab", text.t(turn), glassColor);
      clickable(sitesX, detailsRow, 12, { type: "switchPanel" });
      detailsRow += 1;
    } else if (hero && equipped) {
      const {
        item,
        template: { weapon },
      } = equipped;
      const mode = weapon.reloadMode ?? "magazine";
      const first = reloadTicks(content, hero, weapon) / TICKS_PER_SECOND;
      const second = reloadTicks(content, hero, weapon, true) / TICKS_PER_SECOND;
      const continuing = mode === "staged" && hero.combat?.reloadItem === item.id;
      const reload = continuing
        ? text.t("ui.weapon.reloadProgress", { seconds: second })
        : mode === "staged"
          ? text.t("ui.weapon.reloadTwoSteps", { first, second })
          : text.t("ui.weapon.reloadHint", { mode: `ui.weapon.reload.${mode}`, seconds: first });
      const reserve = text.t("ui.weapon.reserve", { count: ammoAvailable(hero, weapon.ammo) });
      const caption = ` — ${reload}`;
      const end = left + 2 + [...caption].length;
      print(term, left + 1, detailsRow, "R", "text", glassColor);
      print(
        term,
        left + 2,
        detailsRow,
        caption,
        continuing ? "warn" : "dim",
        glassColor,
        width - 3,
      );
      clickable(left + 1, detailsRow, Math.min(end - left - 1, width - 2), { type: "reload" });
      print(term, end + 2, detailsRow, reserve, "dim", glassColor, right - end - 3);
      detailsRow += 1;
    }
    if (detailsRow < y + area.height) {
      const prefix = text.t("ui.party.line", { members: "" });
      print(term, left + 1, detailsRow, prefix, "dim", glassColor);
      let next = left + 1 + [...prefix].length;
      for (const [index, companion] of companionsOf(location, core.playerId).entries()) {
        if (index > 0) {
          print(term, next, detailsRow, " · ", "dim", glassColor);
          next += 3;
        }
        const label = text.t("ui.party.health", {
          name: creatureTemplate(content, companion.templateId)?.nameKey ?? "creature.unknown.name",
          health: companion.health?.hp ?? 0,
          maximum: maximumHealth(content, companion) ?? 0,
        });
        const length = Math.max(0, Math.min([...label].length, right - next - 1));
        print(term, next, detailsRow, label, "ok", glassColor, length);
        clickable(next, detailsRow, length, { type: "partyTalk", target: companion.id });
        next += [...label].length;
      }
    }
    const cell = pointer;
    const hovered =
      cell && !covered && !playback && !pendingNotices.length
        ? hudActions.find(({ area }) => contains(area, cell))
        : undefined;
    if (hovered) {
      term.tint(hovered.area, [{ color: "wall", opacity: 0.2, backgroundOnly: true }]);
    }
  }

  function heroCell(): Point | undefined {
    const position = game.state.location.entities[game.state.core.playerId]?.position;
    return (
      position &&
      viewport &&
      viewOrigin && {
        x: viewport.x + position.x - viewOrigin.x,
        y: viewport.y + position.y - viewOrigin.y,
      }
    );
  }

  function pointedCell(area: Rect, origin: Point): Point | undefined {
    if (!pointer || !contains(area, pointer)) {
      return;
    }
    const point = { x: origin.x + pointer.x - area.x, y: origin.y + pointer.y - area.y };
    const { location } = game.state;
    // A thing on a wall is pointed at where it is drawn.
    return (isInBounds(location, point) && hung.get(cellIndex(point, location.width))) || point;
  }

  function preview(point: Point) {
    const seen = lookAt(
      {
        game,
        content,
        text,
        isThreat,
        inspecting: !!inspection,
        hovering: !!pointer,
        ...(lightPhase !== undefined && { phase: lightPhase }),
      },
      point,
    );
    if (!inspection || playback || !isInBounds(game.state.location, point)) {
      return seen;
    }
    const tile = tileAt(content, game.state.location, point);
    const shooters =
      tile?.passable && game.isVisible(point) ? shootersInSight({ game, content, isThreat }) : [];
    if (
      !shooters.length ||
      shooters.some(({ position }) => distanceSquared(position, point) === 0)
    ) {
      return seen;
    }
    const words = coverWords({ game, content, isThreat }, text, shooters, point);
    return {
      wait: seen?.wait ?? 0,
      card: {
        ...seen?.card,
        lines: [
          ...(seen?.card.lines ?? [{ text: text.t("look.cover.title"), tone: "text" as const }]),
          ...words,
        ],
      },
    };
  }

  /** Whoever sits has a log under them, and for the hero the dark comes closer. */
  function drawFireside(term: Terminal, area: Rect, origin: Point): void {
    const { location, core } = game.state;
    if (playback || location.id === core.world?.overworld) {
      return;
    }
    const cellOf = ({ x, y }: Point) => ({ x: area.x + x - origin.x, y: area.y + y - origin.y });
    const hero = location.entities[core.playerId]?.position;
    if (dusk && hero) {
      const from = cellOf(dusk.fire);
      for (let y = area.y; y < area.y + area.height; y += 1) {
        for (let x = area.x; x < area.x + area.width; x += 1) {
          // A cell is twice as high as it is wide. Past the firelight the world sinks into the night:
          // the houses and the trees barely show, as if nothing were there.
          const away = Math.hypot((x - from.x) * 0.62, y - from.y);
          const opacity = Math.min(0.9, Math.max(0, away - 3.5) * 0.16) * dusk.level;
          if (opacity > 0) {
            term.tint({ x, y, width: 1, height: 1 }, [{ color: "background", opacity }]);
          }
        }
      }
    }
    for (const entity of Object.values(location.entities)) {
      const sits =
        entity.id === core.playerId
          ? !!seat
          : activityOf(content, entity, core.time, location) === "sit";
      if (!sits || !entity.position || !game.isVisible(entity.position)) {
        continue;
      }
      const cell = cellOf(entity.position);
      if (contains(area, cell)) {
        term.tint({ ...cell, width: 1, height: 1 }, [
          { color: "portraitClay", opacity: 0.9, backgroundOnly: true, band: [0.84, 1] },
        ]);
      }
    }
    const { said } = chatter;
    const speaker = said && location.entities[said.speaker]?.position;
    if (said && speaker && game.isVisible(speaker)) {
      // The words must not put out the fire everybody looks at.
      const seen = Object.values(location.entities).flatMap(({ id, actor, position }) =>
        position &&
        (id === core.playerId || (actor && game.isVisible(position) && isThreat(id, location)))
          ? [cellOf(position)]
          : [],
      );
      drawSaid(term, area, cellOf(speaker), said.words, isFireRow(speaker), seen);
    }
    if (seat) {
      const caption = text.t("ui.world.seated");
      // The radio is offered only when there is one in the bag.
      const hints: [string, string][] = [
        ["Esc", text.t("ui.world.standUp")],
        [keysFor(text, "interact"), text.t("ui.world.seatHands")],
      ];
      if (carriedDevice("radio")) {
        hints.push([keysFor(text, "radio"), text.t("ui.world.seatRadio")]);
      }
      const length = (keys: string, hint: string) => [...keys].length + [...hint].length + 3;
      const width =
        [...caption].length +
        hints.reduce((sum, [keys, hint]) => sum + length(keys, hint) + 3, 0) +
        1;
      const x = area.x + Math.max(0, Math.floor((area.width - width) / 2));
      const y = area.y + area.height - 1;
      // The words and the keys come out of the dark in their places, one after another.
      const time = dusk?.time ?? SEAT_SETTLED_MS;
      const free = 1 - (hands ? handsLook(hands).busy : 0);
      const fadeIn = (from: number, length: number) => smoothstep((time - from) / length) * free;
      const hide = (left: number, right: number, shown: number) => {
        if (shown < 1) {
          term.tint({ x: left, y, width: right - left, height: 1 }, [
            { color: "background", opacity: 1 - shown },
          ]);
        }
      };
      fill(term, { x, y, width, height: 1 }, "panel");
      print(term, x + 1, y, caption, "dim", "panel");
      let left = x + [...caption].length + 3;
      hide(x, left, fadeIn(SEAT_CAPTION.from, SEAT_CAPTION.length));
      hints.forEach(([keys, hint], index) => {
        const end = shortcut(term, left, y, keys, hint, "panel") + 3;
        hide(
          left,
          Math.min(end, x + width),
          fadeIn(SEAT_HINTS.from + index * SEAT_HINTS.step, SEAT_HINTS.length),
        );
        left = end;
      });
    }
    const sentence = hands && handsLook(hands).sentence;
    if (sentence) {
      drawHandsWords(term, area, text.t(sentence.key), sentence.alpha);
    }
  }

  function drawHands(term: Terminal, area: Rect, origin: Point): void {
    const { location, core } = game.state;
    if (!hands || playback || location.id !== hands.location) {
      return;
    }
    const cellOf = ({ x, y }: Point) => ({ x: area.x + x - origin.x, y: area.y + y - origin.y });
    const { warm } = handsLook(hands);
    drawWarmth(term, cellOf(hands.fire), warm, hands.ms);
    // The Courier takes on the color of the coals.
    const hero = location.entities[core.playerId];
    const glyph = hero && creatureTemplate(content, hero.templateId)?.glyph?.ch;
    const cell = hero?.position && cellOf(hero.position);
    if (seat && glyph && cell && contains(area, cell)) {
      term.overlayGlyph(cell.x, cell.y, glyph, "routeOrange", 0.4 * warm);
    }
  }

  function drawCoverMarks(term: Terminal, area: Rect, origin: Point, examined?: Point): void {
    const { core, location } = game.state;
    if (playback || pendingNotices.length || location.id === core.world?.overworld) {
      return;
    }
    const context = { game, content, isThreat };
    const shooters = shootersInSight(context);
    const tint = (point: Point, color: ColorId, opacity: number) => {
      const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
      if (contains(area, cell)) {
        term.tint({ ...cell, width: 1, height: 1 }, [{ color, opacity, backgroundOnly: true }]);
      }
    };
    const hero = location.entities[core.playerId]?.position;
    if (!shooters.length || !hero) {
      return;
    }
    if (inspection && examined && distanceSquared(examined, hero) > 0) {
      if (!tileAt(content, location, examined)?.passable) {
        return;
      }
      for (const { cells, covered, by } of coverLines(context, shooters, examined)) {
        for (const point of cells) {
          tint(point, covered ? "ok" : "danger", 0.24);
        }
        if (by) {
          tint(by, "ok", 0.5);
        }
      }
      return;
    }
    for (const { point, kind } of coverMarks(context, shooters)) {
      tint(point, coverTone[kind], kind === "partly" ? 0.2 : 0.26);
    }
    for (const { position } of shooters) {
      if (coverFrom(content, location, position, hero).kind === "none") {
        tint(position, "danger", 0.4);
      }
    }
  }

  function regionHint(point: Point): string | undefined {
    const { location, core } = game.state;
    const world = core.world;
    if (!world || location.id !== world.overworld) {
      return;
    }
    const site = siteAt(world, point);
    if (site?.known) {
      return text.t(world.locations[site.location]?.nameKey ?? site.location + ".name");
    }
    const index = cellIndex(point, location.width);
    if (!game.isVisible(point) && !location.explored[index]) {
      return;
    }
    const tile = tileAt(content, location, point);
    if (tile?.nameKey) {
      return tile.travelMinutes
        ? text.t("ui.region.terrainCost", { name: tile.nameKey, minutes: tile.travelMinutes })
        : text.t(tile.nameKey);
    }
    return;
  }

  function describeCameraCell(point: Point, width: number, feed: SurveillanceView): string {
    const { location } = game.state;
    if (!isInBounds(location, point)) {
      return "";
    }
    if (!feed.canSee(point)) {
      const remembered = feed.remembered(point);
      const name = remembered === undefined ? undefined : content.tiles[remembered]?.nameKey;
      return name && name !== "tile.floor.name" ? text.t("ui.world.hover", { name }) : "";
    }
    const index = cellIndex(point, location.width);
    const tile = tileAt(content, location, point);
    const surface: string[] = [];
    let blood: string | undefined;
    const at = game.state.core.time;
    const fuse = Object.values(location.scheduled ?? {}).find(
      ({ position }) => distanceSquared(position, point) === 0,
    );
    if (fuse) {
      surface.push(
        text.t("ui.world.fuse", { seconds: Math.ceil((fuse.at - at) / TICKS_PER_SECOND) }),
      );
    }
    if (
      activeFlares(content, location, at).some(
        ({ position }) => position.x === point.x && position.y === point.y,
      )
    ) {
      surface.push(text.t("ui.world.surface.flare"));
    }
    if (smokeField(content, location, at)?.[index]) {
      surface.push(text.t("ui.world.surface.smoke"));
    } else if (
      location.soot?.[index] ||
      Object.values(location.entities).some(
        (entity) => entity.soot && entity.position && distanceSquared(entity.position, point) === 0,
      )
    ) {
      surface.push(text.t("ui.world.surface.soot"));
    }
    const stain = bloodFacing(location.blood?.[index], point, feed.origin);
    if (stain && tile?.stainSurface) {
      const key =
        tile.stainSurface === "floor" && stain.amount >= BLOOD_POOL_MIN
          ? "pool"
          : stain.scorched
            ? "residue"
            : tile.stainSurface === "wall"
              ? "stained"
              : stain.amount === 1
                ? "drop"
                : "drops";
      blood = key;
    }
    let badge: StaffRef | undefined;
    let attachedBadge = false;
    const lines = (hint?: string, details?: string) => {
      const identity = badge && staffLabel(text, content, game.state, badge);
      const withIdentity = (name: string | undefined) =>
        [
          hint && blood === "pool" ? text.t("ui.world.surface.inPool", { hint }) : hint,
          name && attachedBadge ? text.t("trace.badge.attached", { name }) : name,
          details,
          ...surface,
          blood && (!hint || (blood !== "drop" && blood !== "drops" && blood !== "pool"))
            ? text.t(`ui.world.surface.${blood}`)
            : undefined,
        ]
          .filter(Boolean)
          .join(" · ");
      const full = withIdentity(identity);
      return badge && full.length > width
        ? withIdentity(staffName(content, game.state, text, badge)?.forms.nom ?? identity)
        : full;
    };
    const id = game.actorAt(point);
    const fixture = objectAt(location, point);

    const entity =
      id === undefined || (inspection && id === game.state.core.playerId)
        ? undefined
        : location.entities[id];
    const duty = entity && scheduledAtTime(content, entity, game.state.core.time);
    if (duty && scheduleCells(location, duty).some(({ x, y }) => x === point.x && y === point.y)) {
      surface.push(text.t(`ui.schedule.activity.${duty.activity}`));
    }
    const items = itemsOnFloor(location, point);
    const top = items[0];
    const floorBadge = items.find(
      ({ templateId }) => templateId === content.traces?.materials.badge,
    );
    const label = floorBadge && badgeLabel(text, content, game.state, floorBadge);
    const badgeHint = label && text.t("ui.badge.inspect", { identity: label });
    const pile = floorPile(location, point);
    const transition = exitAt(location, point);
    const corpse = corpseAt(location, point)?.corpse;
    const owner = entity ?? fixture;
    const locker = !entity && lockerOwner(content, game.state, text, fixture);
    badge = locker ? undefined : owner?.staff;
    if (entity || corpse || (owner?.object && owner.object === content.traces?.materials.remains)) {
      attachedBadge = !!owner && !!attachedBadgeItem(content, owner);
      if (!attachedBadge) {
        badge = undefined;
      }
    }
    if (pile && !entity) {
      return lines(text.t("ui.pile.title"), badgeHint);
    }
    if (!entity && corpse) {
      const name = creatureTemplate(content, corpse.templateId)?.nameKey ?? "creature.unknown.name";
      const item = top && content.items?.[top.templateId]?.nameKey;
      const key = corpse.charred ? "charredCorpse" : "corpse";
      return lines(
        text.t(`ui.world.${key}${item ? "Loot" : ""}`, item ? { name, item } : { name }),
        badgeHint,
      );
    }
    if (!entity && badgeHint) {
      return lines(badgeHint);
    }
    if (!entity && !top && transition) {
      const name =
        game.state.core.world?.locations[transition.destination]?.nameKey ??
        `${transition.destination}.name`;
      return lines(
        text.t("ui.world.cursorLabel", {
          label: text.t("ui.world.exitHover", { kind: `ui.exit.${transition.kind}`, name }),
        }),
      );
    }
    const name =
      creatureTemplate(content, entity?.templateId)?.nameKey ??
      (top && content.items?.[top.templateId]?.nameKey) ??
      (() => {
        if (fixture?.controls) {
          return facilitySwitchAppearance(
            powered(location, fixture.controls, game.state.core.world),
            isRoomLightCircuit(fixture.controls.circuit),
          ).nameKey;
        }
        const door = doorAt(location, point);
        if (door?.badgeLock) {
          return "ui.reader.door";
        }
        const object = fixture?.object ?? (door?.locked && door.interaction);
        return (
          terminalAt(content, fixture)?.nameKey ??
          (object ? content.objects?.[object]?.nameKey : undefined)
        );
      })() ??
      tile?.nameKey;
    if (name === "tile.floor.name") {
      return lines();
    }
    if (name) {
      const hostile = id !== undefined && isThreat(id);
      const hp = entity?.health?.hp;
      const max = entity && maximumHealth(content, entity);
      let hint =
        !top && locker
          ? text.t("ui.locker.personal", { name: locker.name })
          : text.t(hostile ? "ui.world.hoverHostile" : "ui.world.hover", { name });
      if (hostile && hp !== undefined && max !== undefined) {
        const condition = text.t(conditionKey(hp, max), {
          actor: { kind: "nounKey", key: name },
        });
        hint = text.t("ui.world.hoverCondition", { hint, condition });
      }
      const intention = entity && intentionOf(content, location, entity, undefined);
      const intent = intention && text.t(`ui.world.intent.${intention}`);
      const activity = entity && activityOf(content, entity, game.state.core.time, location);
      const injuries = entity
        ? woundsOf(content, entity).map(({ profile }) => text.t(profile.hintKey))
        : [];
      const details = (value: string | undefined) =>
        [value, intent, activity && text.t(`ui.world.activity.${activity}`), ...injuries]
          .filter(Boolean)
          .join(" · ") || undefined;
      if (dev && id !== undefined) {
        return lines(
          hint,
          details(
            hp === undefined || max === undefined
              ? text.t("ui.world.cursorId", { id })
              : text.t("ui.world.cursorActor", { id, hp, max }),
          ),
        );
      }
      return lines(hint, details(undefined));
    }
    return lines();
  }

  function drawHealthTint(
    term: Terminal,
    area: Rect,
    location: DeepReadonly<LocationState>,
    at: number,
  ): void {
    const hero = location.entities[game.state.core.playerId];
    const max = hero && maximumHealth(content, hero);
    const ratio = max && hero.health ? hero.health.hp / max : 1;
    const critical = ratio <= 0.08;
    if (critical && !stopCriticalPulse) {
      stopCriticalPulse = animateCritical?.((progress) => {
        const next = progress === undefined ? 0 : (1 - Math.cos(progress * 2 * Math.PI)) / 2;
        if (next !== criticalPulse) {
          criticalPulse = next;
          stack.requestRender();
        }
      });
    } else if (!critical && stopCriticalPulse) {
      stopCriticalPulse();
      stopCriticalPulse = undefined;
      criticalPulse = 0;
    }
    const bleed = (hero?.bleeding?.until ?? 0) > at ? 0.08 : 0;
    const health = Math.max(0, (0.2 - ratio) * 1.1);
    const red = Math.min(0.32, bleed + health + 0.045 * criticalPulse);
    const poison = hero?.effects?.some(
      ({ effectId, expiresAt }) => effectId === "effect.poison" && expiresAt > at,
    );
    const tints: Tint[] = [];
    if (poison) {
      tints.push({ color: "poisonTint", opacity: 0.11 });
    }
    if (red > 0) {
      tints.push({ color: "bleedingTint", opacity: red });
    }
    if (tints.length) {
      term.tint(area, tints);
    }
  }

  return {
    surveillanceDisplay,
    still: {
      get health() {
        const hero = game.state.location.entities[game.state.core.playerId];
        const max = hero && maximumHealth(content, hero);
        return hero?.health && max ? { hp: hero.health.hp, max } : undefined;
      },
      draw(term, area) {
        const { core, location } = game.state;
        const at = location.entities[core.playerId]?.position;
        if (at) {
          const origin = followCamera(undefined, location, area, at, location.width);
          drawMap(term, area, origin, 1);
          stopColors(term, area, { x: area.x + at.x - origin.x, y: area.y + at.y - origin.y });
        }
      },
    },
    notify(key) {
      if (!playback) {
        syncLog();
      }
      // Saving and loading are told the way the journal tells its news.
      say(key, "quest");
      stack.requestRender();
    },
    // Over the map of the region it goes to the list of places; elsewhere it must not leave the game.
    acceptsTab: true,
    isAwaitingNotice() {
      return !!restDisplay || !!lying || !!playback || pendingNotices.length > 0;
    },
    actorUnderPointer() {
      const point = viewport && viewOrigin && pointedCell(viewport, viewOrigin);
      return point && game.isVisible(point) ? game.actorAt(point) : undefined;
    },
    pointUnderPointer() {
      const point = viewport && viewOrigin && pointedCell(viewport, viewOrigin);
      return point && isInBounds(game.state.location, point) ? point : undefined;
    },
    onExit() {
      stopWalking();
      stopPsiWave?.();
      stopPsiWave = psiWave = undefined;
      chatter.stop();
      standUp();
      stopDusk?.();
      stopDusk = dusk = undefined;
      dropHands();
      cancelWeaponHint?.();
      unsubscribeSounds?.();
      clearCue?.();
      forgetSleepers();
      updateFire(false);
      for (const start of lampStarts.values()) {
        start.cancel?.();
      }
      lampStarts.clear();
      updateWeather(undefined);
      restAnimation += 1;
      resetHover();
      pointer = undefined;
      viewport = undefined;
      cancelNoticePulse?.();
      cancelNoticePulse = undefined;
      animatedNotice = undefined;
      stopCriticalPulse?.();
      stopCriticalPulse = undefined;
      criticalPulse = 0;
      blastVersion += 1;
      playback = undefined;
      skipSingleShot = undefined;
    },
    isInteractionTop() {
      return !!interactionScreen && stack.isTop(interactionScreen.screen);
    },
    onCover() {
      inspection = undefined;
      mouseOrigin = undefined;
      resetHover();
      stopWalking();
      shift = false;
      covered = true;
      chatter.hold(true);
      updateFire(false);
      updateWeather(undefined);
    },
    onReveal() {
      covered = false;
      chatter.hold(false);
      syncInteraction();
    },
    onEnter() {
      asleep = sleepersInSight();
      unsubscribeSounds = game.subscribe((events) => {
        const opened = events.find((event) => event.type === "memoOpened");
        if (opened) {
          newTopic = memo?.sections
            .flatMap(({ topics }) => topics)
            .find(({ id }) => id === opened.topic);
        }
        if (events.some(({ type }) => type === "locationEntered")) {
          soundCue = undefined;
          clearCue?.();
          forgetSleepers();
          for (const start of lampStarts.values()) {
            start.cancel?.();
          }
          lampStarts.clear();
        }
        for (const event of events) {
          if (event.type !== "powerChanged" || !isRoomLightCircuit(event.circuit)) {
            continue;
          }
          const circuit = event.circuit;
          lampStarts.get(circuit)?.cancel?.();
          lampStarts.delete(circuit);
          if (event.on && animateTerminalText) {
            const start: { cancel?: () => void; scale: number } = { scale: 0 };
            lampStarts.set(circuit, start);
            start.cancel = animateTerminalText(920, (progress) => {
              if (lampStarts.get(circuit) !== start) {
                return;
              }
              if (progress === undefined) {
                lampStarts.delete(circuit);
              } else {
                start.scale = fluorescentStart(progress);
              }
              stack.requestRender();
            });
          }
        }
        watchSleepers();
        const sounds = events.flatMap((event) =>
          (event.type === "noiseHeard" || event.type === "creatureCried") && event.marker
            ? [
                {
                  // The beast may have moved in the same turn, right after its cry.
                  point:
                    (event.type === "creatureCried" &&
                      game.state.location.entities[event.actor]?.position) ||
                    event.marker,
                  at: event.at,
                  ...(event.type === "creatureCried" && { cry: event.cry, caller: event.actor }),
                },
              ]
            : [],
        );
        // A voice in the dark matters more than the sound it answers.
        const heard = sounds.filter(({ cry }) => cry).at(-1) ?? sounds.at(-1);
        if (heard) {
          clearCue?.();
          soundCue = heard;
          clearCue = scheduleSoundCue?.(heard.cry ? CRY_MS : 1400, () => {
            soundCue = undefined;
            clearCue = undefined;
          });
          stack.requestRender();
        }
      });
      if (!game.state.location.entities[game.state.core.playerId]) {
        syncLog();
        showDeath();
      } else {
        syncInteraction();
      }
    },
    onAction(action) {
      if (action.type === "devCoordinates" && dev) {
        coordinatesOpen = !coordinatesOpen;
        return;
      }
      if (action.type !== "pointer" && action.type !== "shift") {
        resetHover();
      }
      if (action.type !== "move" && action.type !== "pointer" && action.type !== "shift") {
        blockedMove = undefined;
      }
      if (action.type === "shift") {
        shift = action.pressed;
        return;
      }
      // Digits and Esc go to the walkie while it talks; the arrows still walk.
      if (!playback && !aiming && !inspection && walkie.onAction(action)) {
        stack.requestRender();
        return;
      }
      if (action.type !== "pointer" || action.kind === "click") {
        stopWalking();
      }
      if (seat && !inspection) {
        if (hands && handsHeld(hands) && (action.type !== "pointer" || action.kind === "click")) {
          lowerHands();
          return;
        }
        if (action.type === "interact") {
          holdOutHands(seat.fire);
          return;
        }
        if (["cancel", "wait"].includes(action.type)) {
          standUp();
          return;
        }
        if (
          !SEATED.has(action.type) ||
          (action.type === "pointer" && "shift" in action && action.shift)
        ) {
          return;
        }
      }
      if (restDisplay || lying) {
        if (action.type === "cancel" || (action.type === "wait" && !action.repeat)) {
          restDisplay = lying = undefined;
          restAnimation += 1;
          suppressRepeat = true;
        }
        return;
      }
      if (playback) {
        if (
          !skipSingleShot ||
          action.type === "pointer" ||
          (action.type === "move" && action.repeat)
        ) {
          return;
        }
        skipSingleShot();
        if (!game.state.location.entities[game.state.core.playerId]) {
          return;
        }
      }
      if (pendingNotices.length > 0) {
        if (action.type === "wait" && !action.repeat) {
          pendingNotices.shift();
          updateNotice();
          suppressRepeat = true;
        }
        return;
      }
      if (inspection) {
        if (action.type === "pointer" && action.kind === "leave") {
          movePointer(undefined, false);
        } else if (action.type === "cancel" || action.type === "inspect") {
          inspection = undefined;
          mouseOrigin = undefined;
          pointer = undefined;
        } else if (
          action.type === "pointer" &&
          (action.kind === "move" || action.kind === "click")
        ) {
          movePointer(action.cell, action.kind === "move");
          const point = viewport && viewOrigin && pointedCell(viewport, viewOrigin);
          if (
            point &&
            isInBounds(game.state.location, point) &&
            (game.inSight(point) ||
              game.state.location.explored[cellIndex(point, game.state.location.width)])
          ) {
            mouseOrigin = viewOrigin;
            inspection = point;
          }
        } else if (action.type === "move") {
          const next = step(inspection, action.direction);
          const { location } = game.state;
          if (
            isInBounds(location, next) &&
            (game.inSight(next) || location.explored[cellIndex(next, location.width)])
          ) {
            mouseOrigin = undefined;
            pointer = undefined;
            inspection = next;
          }
        }
        return;
      }
      if (!aiming && game.state.location.id === game.state.core.world?.overworld) {
        if (places.onAction(action)) {
          pointer = undefined;
          return;
        }
        if (action.type === "pointer" && action.kind === "move") {
          const point = viewport && viewOrigin && contains(viewport, action.cell);
          places.point(
            point && viewport && viewOrigin
              ? {
                  x: viewOrigin.x + action.cell.x - viewport.x,
                  y: viewOrigin.y + action.cell.y - viewport.y,
                }
              : undefined,
          );
        }
      }
      if (action.type === "inspect") {
        const copying = badgeUnderfoot();
        if (copying) {
          aiming = undefined;
          copying.copy();
          return;
        }
        pointer = undefined;
        inspection = game.state.location.entities[game.state.core.playerId]?.position;
        aiming = undefined;
        return;
      }
      if (suppressRepeat && (action.type === "move" || action.type === "wait")) {
        if (action.repeat) {
          return;
        }
        suppressRepeat = false;
      }
      if (action.type === "pointer" && action.kind === "click") {
        const cell = action.cell;
        const target = hudActions.find(({ area }) => contains(area, cell))?.action;
        if (target?.type === "partyTalk") {
          const { location, core } = game.state;
          const from = location.entities[core.playerId]?.position;
          const to = location.entities[target.target]?.position;
          if (from && to && chebyshevDistance(from, to) === 1) {
            submit({ type: "talk", actor: core.playerId, target: target.target });
          } else {
            reject("command.outOfReach");
          }
          return;
        }
        if (target) {
          action = target;
        } else if (
          action.shift &&
          !aiming &&
          scheduleWalk &&
          viewport &&
          viewOrigin &&
          contains(viewport, cell)
        ) {
          const { core, location } = game.state;
          const from = location.entities[core.playerId]?.position;
          if (from) {
            walkTarget = {
              from,
              point: {
                x: viewOrigin.x + cell.x - viewport.x,
                y: viewOrigin.y + cell.y - viewport.y,
              },
            };
            cancelWalkStep = scheduleWalk(WALK_STEP_MS, walkStep);
          }
          return;
        }
      }
      if (action.type === "cancel") {
        if (aiming) {
          aiming = undefined;
        } else if (onPause) {
          onPause(heroCell);
        } else {
          stack.pop();
        }
      } else if (action.type === "panCamera" && camera && viewport) {
        const { core, location } = game.state;
        const hero = location.entities[core.playerId];
        if (hero?.position) {
          const radius = weatherSight(
            content,
            sightRadius(content, hero),
            localWeather(content, core, location),
          );
          camera = followCamera(
            step(camera, action.direction),
            location,
            viewport,
            hero.position,
            radius + 1,
          );
        }
      } else if (action.type === "aimAttack") {
        aiming = "attack";
      } else if (action.type === "openMinimap") {
        stack.push(createMinimapScreen(stack, game, content, text));
      } else if (action.type === "openJournal") {
        stack.push(createJournalScreen(stack, game, content, text, animatePage));
      } else if (
        action.type === "talk" ||
        (action.type === "cycleTarget" && action.delta === 1 && !aiming)
      ) {
        talk();
      } else if (action.type === "aimDoor" || action.type === "interact") {
        interact(action.type === "interact");
      } else if (action.type === "confirm" && !aiming) {
        const { core, location } = game.state;
        const position = location.entities[core.playerId]?.position;
        if (position && exitAt(location, position)) {
          submit({ type: "travel", actor: core.playerId });
        }
      } else if (action.type === "aimShot") {
        showAim();
      } else if (action.type === "aimZone") {
        showAim(undefined, true);
      } else if (action.type === "rest") {
        aiming = undefined;
        submit({ type: "rest", actor: game.state.core.playerId });
      } else if (action.type === "toggleLight") {
        toggleLight();
      } else if (action.type === "eat" || action.type === "heal") {
        aiming = undefined;
        useProvision(action.type === "eat" ? foodToEat : cureToUse);
      } else if (action.type === "openRest") {
        openRest();
      } else if (action.type === "focusAttack") {
        if (!checkEmptyGun()) {
          windUp();
        }
      } else if (action.type === "reload" || action.type === "unload") {
        aiming = undefined;
        submit({ type: action.type, actor: game.state.core.playerId });
      } else if (action.type === "openCharacter" || action.type === "showWounds") {
        const actor = game.state.core.playerId;
        if (content.progression && game.state.location.entities[actor]?.progression) {
          aiming = undefined;
          pointer = undefined;
          stack.push(
            createCharacterScreen({
              stack,
              game,
              content,
              text,
              stateFirst: action.type === "showWounds",
              animatePage,
              spend: (attribute) => submit({ type: "spendSkillPoint", actor, attribute }),
            }),
          );
        }
      } else if (action.type === "openLog") {
        syncLog();
        pointer = undefined;
        aiming = undefined;
        stack.push(createLogScreen(stack, text, messages, content.calendar));
      } else if (action.type === "openHelp") {
        pointer = undefined;
        aiming = undefined;
        showHelp();
      } else if (action.type === "openInventory") {
        showItems(false);
      } else if (action.type === "openPsi") {
        showPsi();
      } else if (action.type === "pickUp") {
        pickUp();
      } else if (action.type === "useBelt" || action.type === "throwItem") {
        useBelt(action.type === "throwItem");
      } else if (action.type === "takeRadio" || action.type === "takeWalkie") {
        takeOut(action.type === "takeRadio" ? "radio" : "walkie");
      } else if (action.type === "pointer") {
        movePointer(action.kind === "leave" ? undefined : action.cell, action.kind === "move");
        if (action.kind === "move") {
          shift = action.shift === true;
        }
      } else if (action.type === "move" || action.type === "wait") {
        const actor = game.state.core.playerId;
        const manual = aiming;
        if (action.type === "move" && (manual === "door" || manual === "closeDoor")) {
          const position = game.state.location.entities[actor]?.position;
          if (position) {
            useDoor(step(position, action.direction), manual === "closeDoor");
          }
          return;
        }
        if (action.type === "wait" && manual === "interact" && actionHere) {
          const here = actionHere;
          aiming = undefined;
          actionHere = undefined;
          here();
          return;
        }
        if (action.type === "move" && (manual === "interact" || manual === "talk")) {
          const position = game.state.location.entities[actor]?.position;
          const point = position && step(position, action.direction);
          const command =
            point && (manual === "talk" ? talkCommand(point) : contextualAction(point));
          if (manual === "interact" && point && isFire(point)) {
            sitDown(point);
            return;
          }
          if (command) {
            aiming = undefined;
            userCommand(command);
          } else {
            reject(manual === "talk" ? "command.noTalker" : "command.noInteraction");
          }
          return;
        }
        aiming = undefined;
        let command: Command;
        if (action.type === "wait") {
          command = { type: "wait", actor };
        } else if (manual === "attack" || manual === "windup") {
          const { location } = game.state;
          const position = location.entities[actor]?.position;
          const point = position && step(position, action.direction);
          const target = point && game.actorAt(point);
          const breakable = point && tileAt(content, location, point)?.destructible;
          if (target !== undefined) {
            command = { type: manual === "windup" ? "aim" : "attack", actor, target };
          } else if (
            manual === "attack" &&
            point &&
            (breakable?.partition || breakable?.fragile || breakable?.blow)
          ) {
            command = { type: "attack", actor, target: point };
          } else {
            reject("command.noTarget");
            return;
          }
        } else {
          const from = game.state.location.entities[actor]?.position;
          const ahead = from && step(from, action.direction);
          if (ahead && isFire(ahead) && !action.repeat) {
            sitDown(ahead);
            return;
          }
          command =
            wallSwitch(action.direction) ??
            resolveBump(game.state, content, game.actorAt, actor, action.direction);
        }
        userCommand(command);
      }
    },
    render(term) {
      const { core } = game.state;
      const location = playback?.frame.location ?? game.state.location;
      const hero = location.entities[core.playerId];
      const statusRows =
        STATUS_ROWS +
        Number(location.id === core.world?.overworld || (!!hero && !!heldGun(content, hero))) +
        Number(companionsOf(location, core.playerId).length > 0);
      const statusY = term.rows - VERTICAL_INSET - statusRows - 1;
      const width = term.cols - 2 * HORIZONTAL_INSET;
      const mapY = VERTICAL_INSET + LOG_ROWS + 1;
      const mapRect = { x: HORIZONTAL_INSET, y: mapY, width, height: statusY - mapY };
      // The walkie takes the bottom of the map, and the camera keeps the hero above it.
      const stripRows =
        !playback && walkie.shown() && mapRect.height > WALKIE_ROWS + 6 ? WALKIE_ROWS : 0;
      const traveling = !playback && location.id === core.world?.overworld;
      const listWidth = traveling ? placesWidth(term.cols - 2) : 0;
      const area = {
        ...mapRect,
        width: width - Math.max(0, listWidth - 1),
        height: mapRect.height - stripRows,
      };
      if (area.width < 4 || area.height < 1) {
        viewport = undefined;
        return;
      }
      syncLocation();
      if (!playback) {
        syncLog();
      }
      const areaTitle = text.t(
        core.world?.locations[location.id]?.nameKey ?? `${location.id}.name`,
      );
      fill(term, { x: 1, y: VERTICAL_INSET, width: term.cols - 2, height: LOG_ROWS }, glassColor);
      if (hero?.position) {
        const radius = weatherSight(
          content,
          sightRadius(content, hero),
          localWeather(content, core, location),
        );
        camera = followCamera(camera, location, area, hero.position, radius + 1);
      }
      const focus = aimFocus ?? inspection;
      const place = listWidth ? places.shown() : undefined;
      const origin =
        inspection && mouseOrigin
          ? mouseOrigin
          : focus
            ? followCamera(camera, location, area, focus)
            : place
              ? followCamera(camera, location, area, place, 2)
              : (camera ?? { x: 0, y: 0 });
      const notice = pendingNotices[0];
      const examined = inspection ?? pointedCell(area, origin);
      const look =
        !playback &&
        !notice &&
        !aiming &&
        !aimFocus &&
        !restDisplay &&
        !walkTarget &&
        (inspection || !shift) &&
        examined
          ? preview(examined)
          : undefined;
      cardMoves = !!look?.card.picture?.moving && (!!inspection || hoverCard);
      viewport = area;
      viewOrigin = origin;
      const opacity = notice ? NOTICE_MAP_OPACITY : 1;
      drawMap(term, area, origin, opacity);
      drawCoverMarks(term, area, origin, examined);
      drawProjectiles(term, area, origin, opacity);
      drawPsi(term, area, origin);
      if (listWidth) {
        drawPlaceRoute(term, area, origin);
      }
      drawWalkRoute(term, area, origin);
      drawFireside(term, area, origin);
      drawHealthTint(
        term,
        { ...area, x: 1, width: term.cols - 2 },
        location,
        playback?.frame.at ?? core.time,
      );
      if (listWidth) {
        const x = term.cols - 1 - listWidth;
        places.draw(term, { x, y: area.y, width: listWidth, height: area.height });
      }

      const messageX = VERTICAL_INSET;
      const panelWidth = coordinatesOpen && width >= 48 ? 21 : 0;
      const messageWidth = term.cols - 2 - panelWidth;
      if (panelWidth) {
        const x = messageX + messageWidth;
        const showPoint = (row: number, label: string, point?: Point) => {
          const y = VERTICAL_INSET + row;
          print(term, x, y, "│ " + text.t(label), "dim", glassColor);
          const value =
            point && isInBounds(location, point)
              ? text.t("ui.world.cursor", { x: point.x, y: point.y })
              : "—";
          printRight(term, x + panelWidth - 2, y, value, "tech", glassColor);
        };
        showPoint(0, "ui.world.playerPosition", hero?.position);
        showPoint(
          1,
          "ui.world.cursorPosition",
          pointer ? pointedCell(area, origin) : mouseOrigin ? undefined : inspection,
        );
      }
      if (notice) {
        drawNotice(term, { x: messageX, y: VERTICAL_INSET, width: messageWidth }, notice);
      } else {
        const transition = hero?.position && exitAt(location, hero.position);
        const hints = aiming
          ? [
              text.t(
                aiming === "attack"
                  ? "ui.world.aimAttack"
                  : aiming === "windup"
                    ? "ui.world.aimWindup"
                    : aiming === "interact"
                      ? actionHere
                        ? "ui.world.aimInteractHere"
                        : "ui.world.aimInteract"
                      : aiming === "talk"
                        ? "ui.world.aimTalk"
                        : "ui.world.aimDoor",
              ),
            ]
          : [
              ...(transition
                ? [
                    text.t(
                      transition.kind === "overworld"
                        ? "ui.region.leave"
                        : transition.kind === "site"
                          ? "ui.region.enter"
                          : "ui.world.travel",
                    ),
                  ]
                : []),
              ...(badgeUnderfoot() ? [text.t("ui.world.copyBadge")] : []),
            ].slice(0, LOG_ROWS - 1);
        foldLog(messages)
          .slice(-(LOG_ROWS - hints.length))
          .forEach((line, row) => {
            drawMessage(
              term,
              { x: messageX, y: VERTICAL_INSET + row, width: messageWidth },
              text,
              line,
              logAge(line.entry.at),
              glassColor,
              fresh.has(line.entry) ? freshness : 0,
            );
          });
        hints.forEach((hint, row) => {
          const y = mapY - 1 - hints.length + row;
          print(term, messageX, y, "▌›", "hero", glassColor);
          print(term, messageX + 3, y, hint, "text", glassColor, messageWidth - 3);
        });
      }

      const roomHere =
        !playback && hero?.position && !doorAt(location, hero.position)
          ? facilityRoomAt(location, cellIndex(hero.position, location.width))
          : undefined;
      const role =
        roomHere && roomHere.role !== "empty" ? content.roomRoles?.[roomHere.role] : undefined;
      let showCard: (() => void) | undefined;
      if ((inspection || (look && hoverCard)) && examined) {
        const point = { x: area.x + examined.x - origin.x, y: area.y + examined.y - origin.y };
        if (contains(area, point)) {
          term.tint({ ...point, width: 1, height: 1 }, [
            { color: "hero", opacity: 0.5, backgroundOnly: true },
          ]);
          if (look && (inspection || hoverCard)) {
            const player = hero?.position && {
              x: area.x + hero.position.x - origin.x,
              y: area.y + hero.position.y - origin.y,
            };
            showCard = () => showLookCard(term, statusY, point, player, look.card);
          }
        }
      }
      let regionNote: string | undefined;
      if (!playback && examined && isInBounds(location, examined)) {
        const field = dev && showNoise?.() ? game.lastNoise() : undefined;
        regionNote =
          field?.location === location.id
            ? text.t("ui.world.noiseMeasure", {
                loudness: field.levels[cellIndex(examined, location.width)] ?? 0,
              })
            : regionHint(examined);
      }
      fill(term, { x: 1, y: statusY + 1, width: term.cols - 2, height: statusRows }, glassColor);
      drawStatus(term, { x: HORIZONTAL_INSET, y: statusY + 1, width, height: statusRows });
      const healthMaximum = hero && maximumHealth(content, hero);
      drawHudFrame(term, {
        title: areaTitle,
        room: role && text.t(role.nameKey),
        hint: regionNote,
        map: { y: mapY, height: mapRect.height },
        glassRows: { top: LOG_ROWS, bottom: statusRows },
        health: hero?.health && healthMaximum ? hero.health.hp / healthMaximum : 1,
      });
      if (!playback) {
        walkie.draw(term, mapRect, statusY, (lightPhase ?? 0) * FIRE_CYCLE_MS);
      }
      drawHands(term, area, origin);
      // A card lies over everything: the frame of the log, the walkie and the glass below.
      showCard?.();
      if (restDisplay) {
        const { elapsed, progress, duration } = restDisplay;
        const ms = progress * duration;
        const ease = (value: number) => {
          const ratio = Math.max(0, Math.min(1, value));
          return ratio * ratio * (3 - 2 * ratio);
        };
        const darkness = ease(Math.min(ms, REST_ANIMATION_MS - ms) / 600);
        const labelOpacity = ease(Math.min(ms - 600, REST_ANIMATION_MS - ms - 600) / 400);
        if (darkness > 0) {
          term.tint({ x: 0, y: 0, width: term.cols, height: term.rows }, [
            { color: "restDark", opacity: darkness },
          ]);
        }
        if (labelOpacity === 0) {
          return;
        }
        const seconds = Math.floor(elapsed / TICKS_PER_SECOND);
        const label = text.t("ui.rest.elapsed", {
          hours: Math.floor(seconds / 3600),
          minutes: Math.floor(seconds / 60) % 60,
          seconds: seconds % 60,
        });
        print(
          term,
          Math.floor((term.cols - [...label].length) / 2),
          area.y + Math.floor(area.height / 2),
          label,
          "hero",
          "restDark",
          area.width,
          labelOpacity,
        );
      }
    },
  };
}
