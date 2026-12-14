import { createReadableScreen } from "./readable-screen";
import { badgeLabel, staffLabel, staffName } from "../script-text";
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
import type { Point } from "../../sim/core/geometry";
import { chebyshevDistance, distanceSquared, step } from "../../sim/core/geometry";
import { cellIndex, isInBounds, neighbors } from "../../sim/core/grid";
import type { EntityId } from "../../sim/core/ids";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import type { GameEvent } from "../../sim/events/event";
import type { LogEntry } from "../../sim/events/log";
import { appendLog } from "../../sim/events/log";
import type { Game } from "../../sim/game";
import { effectiveStats, hasPerk, maximumHealth, reloadTicks } from "../../sim/rules/combat";
import { remainsGlyph } from "../remains";
import { corpseAt } from "../../sim/rules/corpses";
import { specialArea } from "../../sim/rules/special-attack";
import { sightRadius, woundPenalties, woundsOf } from "../../sim/rules/wounds";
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
  surfaceLight,
} from "../../sim/rules/light";
import type { DeepReadonly } from "../../sim/state/readonly";
import type { CoreState, Entity, LocationState } from "../../sim/state/state";
import { ammoAvailable, floorPile, heldGun, itemsOnFloor, slotItem } from "../../sim/rules/items";
import { carriedLoad } from "../../sim/rules/carrying";
import { bedAt } from "../../sim/rules/rest";
import { dayPeriod, scheduleCells, scheduledAtTime } from "../../sim/world/schedule";
import { areHostile } from "../../sim/rules/relations";
import { progressionSummary } from "../../sim/rules/progression";
import { psiCost, psiMaximum } from "../../sim/rules/psi";
import { doorAt, exitAt, tileAt } from "../../sim/rules/terrain";
import { BLOOD_POOL_MIN, bloodFacing } from "../../sim/state/blood";
import { siteAt } from "../../sim/world/overworld";
import { createSitesScreen, siteGlyph } from "./sites-screen";
import { createMinimapScreen } from "./minimap-screen";
import {
  facilityRoomAt,
  isRoomLightCircuit,
  MAIN_CIRCUIT,
  powered,
} from "../../sim/world/facility";
import { rememberedPowerChange } from "../../sim/world/power-memory";
import type { ExitKind } from "../../sim/world/world";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { terminalAt } from "../../sim/terminal/terminal";
import { CAMERA_RANGE } from "../../sim/terminal/surveillance";
import type { SurveillanceView } from "../../sim/terminal/surveillance";
import { gameDateLabel } from "../game-time";
import type { ColorId, Terminal, Tint } from "../terminal";
import { facilitySwitchAppearance } from "../facility-switch";
import { campfireFlicker, fixtureLight, fluorescentStart } from "../fixture-light";
import {
  powerChangeColor,
  powerDescription,
  powerDeviceGlyph,
  powerDeviceName,
  terminalGlyph,
} from "../facility-power";
import { bloodTones, isColorId } from "../theme";
import { drawBar, healthColor, loadColor } from "../widgets/bar";
import type { Rect } from "../widgets/box";
import { contains, fill, titledFrame } from "../widgets/box";
import type { MarqueeAnimation } from "../widgets/marquee";
import { drawLogEntry } from "../widgets/log-entry";
import { print, printRight, shortcut } from "../widgets/text";
import { followCamera } from "./camera";
import { createAimScreen } from "./aim-screen";
import type { ThrowChoice } from "./aim-screen";
import { createDeathScreen } from "./death-screen";
import { createJournalScreen } from "./journal-screen";
import { createHelpScreen } from "./help-screen";
import { createCharacterScreen } from "./character-screen";
import { createInventoryScreen } from "./inventory-screen";
import { createLogScreen } from "./log-screen";
import { createPsiScreen } from "./psi-screen";
import { createTerminalScreen } from "./terminal-screen";
import type { SurveillanceDisplay } from "./terminal-screen";
import type { AnimateTerminalText, BlinkTerminalCursor } from "./terminal-screen";
import type { WeatherKind } from "../../sim/world/weather";
import { localWeather, weatherSight } from "../../sim/world/weather";
import { createKeypadScreen } from "./keypad-screen";
import { createRestScreen } from "./rest-screen";
import { createHackScreen } from "./hack-screen";
import type { PsiChoice } from "./psi-screen";
import type { Screen, ScreenStack } from "./screen-stack";
import { terrainGlyph } from "./terrain-glyph";
import { walkObstacle, walkRoute } from "./walk-route";
import type { ActionVisual } from "../../sim/commands/blast";

const LOG_ROWS = 3;
const STATUS_ROWS = 2;
const HORIZONTAL_INSET = 2;
const VERTICAL_INSET = 1;
const lightBackground: Readonly<Partial<Record<number, ColorId>>> = {
  [lightTone.terminal]: "glow",
  [lightTone.ordinary]: "glow",
  [lightTone.psi]: "psiGlow",
  [lightTone.warm]: "warmGlow",
  [lightTone.fire]: "fireGlow",
};
const VISION_FADE_WIDTH = 7;
const VISION_EDGE_DIM = 0.9;
const VISION_SILHOUETTE_WIDTH = 1;
const NOTICE_MAP_OPACITY = 0.6;
export const REST_ANIMATION_MS = 5500;
export const WALK_STEP_MS = 185;
const exitGlyph: Readonly<Record<ExitKind, string>> = {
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
type Animate = (paint: (progress: number | undefined) => void) => void;

interface WorldScreenOptions {
  readonly animateName?: MarqueeAnimation;
  readonly animateShot?: (paint: Parameters<Animate>[0], clips: number) => void;
  readonly animateBlast?: (paint: Parameters<Animate>[0], clips: number) => void;
  readonly animateSpecial?: (paint: Parameters<Animate>[0], clips: number) => void;
  readonly animateThrow?: (milliseconds: number, paint: Parameters<Animate>[0]) => void;
  readonly animateBreak?: Animate;
  readonly animateFire?: (paint: (progress: number | undefined) => void) => () => void;
  readonly animateTerminalText?: AnimateTerminalText;
  readonly blinkTerminalCursor?: BlinkTerminalCursor;
  readonly weatherAnimation?: () => boolean;
  readonly scheduleWeather?: Parameters<typeof createKeypadScreen>[3];
  readonly scheduleKeypad?: Parameters<typeof createKeypadScreen>[3];
  readonly keypadBlinks?: () => boolean;
  readonly scheduleSoundCue?: Parameters<typeof createKeypadScreen>[3];
  readonly scheduleWalk?: Parameters<typeof createKeypadScreen>[3];
  readonly showNoise?: () => boolean;
  readonly tacticsActor?: () => EntityId | undefined;
  readonly animateNotice?: (paint: (progress: number | undefined) => void) => () => void;
  readonly animateCritical?: (paint: (progress: number | undefined) => void) => () => void;
  readonly dev?: boolean;
  readonly onPause?: () => void;
  readonly onLoad?: () => void;
}

export interface WorldScreen extends Screen {
  actorUnderPointer(): EntityId | undefined;
  pointUnderPointer(): Point | undefined;
  isAwaitingNotice(): boolean;
  isInteractionTop(): boolean;
  notify(key: string): void;
  readonly surveillanceDisplay: SurveillanceDisplay;
}

function glyphColor(color: string | undefined, fallback: ColorId): ColorId {
  return isColorId(color) ? color : fallback;
}

function conditionKey(hp: number, maximum: number): string {
  if (hp >= maximum) {
    return "ui.world.condition.healthy";
  }
  if (hp * 4 >= maximum * 3) {
    return "ui.world.condition.light";
  }
  if (hp * 2 >= maximum) {
    return "ui.world.condition.wounded";
  }
  return hp * 4 >= maximum ? "ui.world.condition.heavy" : "ui.world.condition.critical";
}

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
    animateBreak,
    animateFire,
    scheduleKeypad,
    animateTerminalText,
    blinkTerminalCursor,
    weatherAnimation,
    scheduleWeather,
    keypadBlinks,
    scheduleSoundCue,
    scheduleWalk,
    showNoise,
    tacticsActor,
    animateNotice,
    animateCritical,
    dev = false,
    onPause,
    onLoad,
  }: WorldScreenOptions = {},
): WorldScreen {
  const messages: LogEntry[] = [...game.state.core.log];
  const pendingNotices: LogEntry[] = [];
  let animatedNotice: LogEntry | undefined;
  let cancelNoticePulse: (() => void) | undefined;
  let noticeOpacity = 1;
  let lastRead = messages.at(-1);
  let pointer: Point | undefined;
  let shift = false;
  let inspection: Point | undefined;
  let walkTarget: { point: Point; from: Point } | undefined;
  let cancelWalkStep: (() => void) | undefined;
  const walkBlocked = new Set<number>();
  let walkPreview: { key: string; route: ReturnType<typeof walkRoute> } | undefined;
  let weaponHint = 0;
  let cancelWeaponHint: (() => void) | undefined;
  let hudActions: { area: Rect; action: InputAction | { type: "partyTalk"; target: EntityId } }[] =
    [];
  let camera: Point | undefined;
  let viewport: Rect | undefined;
  let viewOrigin: Point | undefined;
  let aimFocus: Point | undefined;
  let blastVersion = 0;
  let playback:
    | {
        frame: ActionFrame;
        progress: number;
        embers?: readonly Point[];
        thrown?: { readonly event: Thrown; readonly flying: boolean };
      }
    | undefined;
  let skipSingleShot: (() => void) | undefined;
  let aiming: "attack" | "door" | "closeDoor" | "interact" | "talk" | "windup" | undefined;
  let renderedLocation = game.state.location;
  let suppressRepeat = false;
  let blockedMove: Point | undefined;
  let currentTurn = game.state.core.time;
  let previousTurn = Infinity;
  let stopCriticalPulse: (() => void) | undefined;
  let criticalPulse = 0;
  let restDisplay: { elapsed: number; progress: number } | undefined;
  let restAnimation = 0;
  let covered = false;
  let lightPhase: number | undefined;
  const lampStarts = new Map<string, { cancel?: () => void; scale: number }>();
  let stopFire: (() => void) | undefined;
  let soundCue: { point: Point; at: number } | undefined;
  let clearCue: (() => void) | undefined;
  let unsubscribeSounds: (() => void) | undefined;
  let rainFrame = Math.floor(Math.random() * 1024);
  let stopRain: (() => void) | undefined;

  function updateRain(visible: boolean): void {
    if (visible && scheduleWeather) {
      stopRain ??= scheduleWeather(180, () => {
        stopRain = undefined;
        rainFrame += 1;
      });
    } else {
      stopRain?.();
      stopRain = undefined;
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

  function logColor(time: number): ColorId {
    if (time >= currentTurn) {
      return "text";
    }
    return time >= previousTurn ? "dim" : "faint";
  }

  function syncLog(): void {
    const log = game.state.core.log;
    const first = lastRead ? log.indexOf(lastRead) + 1 : 0;
    for (const entry of log.slice(first)) {
      appendLog(messages, entry);
      if (entry.priority === "important") {
        stopWalking();
        pendingNotices.push(entry);
      }
    }
    lastRead = log.at(-1);
    updateNotice();
  }

  function syncLocation(): void {
    const { location } = game.state;
    if (renderedLocation === location) {
      return;
    }
    renderedLocation = location;
    blockedMove = undefined;
    inspection = undefined;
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
    if (!from || !route || covered || pendingNotices.length || playback || restDisplay) {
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
        term.put(cell.x, cell.y, ch, color, "selection");
      }
    }
  }

  function reject(reason: string): void {
    appendLog(messages, { key: reason, at: game.state.core.time, params: {} });
  }

  let interactionScreen:
    { kind: NonNullable<CoreState["interaction"]>["kind"]; screen: Screen } | undefined;

  function showDeath(): void {
    pendingNotices.length = 0;
    stack.replace(createDeathScreen(stack, text, messages, game, content, onLoad));
  }

  const surveillanceDisplay: SurveillanceDisplay = {
    draw: (term, area, origin, feed) => drawMap(term, area, origin, 1, feed),
    describe: (point, width, feed) => describeCell(point, width, feed),
  };

  function syncInteraction(): void {
    const kind = game.state.core.interaction?.kind;
    if (interactionScreen?.kind === kind) {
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
          screen = createKeypadScreen(game, text, submit, scheduleKeypad, keypadBlinks);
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

  function submit(command: Command, overlay?: "ground" | "inventory" | "aim" | "psi" | "rest") {
    const lastBlockedMove = blockedMove;
    blockedMove = undefined;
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
    const hasSpecial = frames.some(({ visual }) => visual?.kind === "special");
    const animate = hasBlast
      ? animateBlast
      : hasSpecial
        ? (animateSpecial ?? animateShot)
        : animateShot;
    const animateFlight = !hasBlast && thrown && animateThrow;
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
        const combatMs = visibleClips.length ? Math.min(1200, 230 * visibleClips.length) : 0;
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
          const wave = (local - lead) / (1 - lead);
          const ring = Math.min(clip.rings.length - 1, Math.floor(wave * clip.rings.length));
          const previous = clip.rings[ring - 1]?.visual;
          playback = {
            frame: clip.rings[ring]!,
            progress: wave,
            embers: previous?.kind === "blast" ? previous.ring : undefined,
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
    if (
      overlay &&
      ((overlay !== "inventory" && command.type !== "aim") || pendingNotices.length > 0 || died)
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
        restDisplay = { elapsed: passed.elapsed, progress: 0 };
        animateBreak((progress) => {
          if (animation === restAnimation) {
            restDisplay =
              progress === undefined ? undefined : { elapsed: passed.elapsed, progress };
            stack.requestRender();
          }
        });
      }
    }
    return result;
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

  function showAim(psi?: PsiChoice, zones = false, thrown?: ThrowChoice): void {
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
    if (psi || thrown) {
      stack.replace(screen);
    } else {
      stack.push(screen);
    }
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
      createPsiScreen(stack, text, choices, (choice) => {
        if ((hero.psi?.points ?? 0) < choice.ability.cost) {
          return "command.lowPsi";
        }
        if (choice.ability.aim.kind === "self") {
          const result = submit({ type: "usePsi", actor: hero.id, ability: choice.id }, "psi");
          return result.ok ? undefined : result.reason;
        }
        showAim(choice);
        return undefined;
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
        dev,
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
        submit: (command) => submit(command, ground ? "ground" : "inventory"),
      }),
    );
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
    const force = door.locked && hero && hasPerk(content, hero, "forceDoor");
    submit({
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

  function contextualAction(target: Point, includeLoot = true): Command | undefined {
    const {
      core: { playerId: actor },
      location,
    } = game.state;
    const door = doorAt(location, target);
    if (door?.open) {
      return { type: "closeDoor", actor, target };
    }
    if (door?.locked && (door.interaction || door.codeLock)) {
      return { type: "interact", actor, target };
    }
    const fixture = objectAt(location, target);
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
      if (exitAt(location, position)) {
        submit({ type: "travel", actor });
        return;
      }
      const here = objectAt(location, position);
      if (here && !here.item && here.object !== content.traces?.materials.corpse) {
        submit(
          bedAt(content, location, position)
            ? { type: "sleep", actor }
            : { type: "interact", actor, target: here.id },
        );
        return;
      }
      const fixtures = adjacent.flatMap((point) => contextualAction(point, false) ?? []);
      const items = itemsOnFloor(location, position);
      const doorFirst = fixtures.some(
        (command) =>
          command.type === "closeDoor" ||
          (command.type === "interact" && typeof command.target !== "number"),
      );
      const item = items[0];
      if (item && !doorFirst) {
        if (items.length > 1) {
          pickUp();
          return;
        }
        const badge = badgeLabel(text, content, game.state, item);
        if (badge) {
          appendLog(messages, {
            key: "log.badgeRead",
            at: core.time,
            params: { identity: badge },
          });
          return;
        }
        if (
          item.readable &&
          content.traces?.documents[item.readable.template]?.media === "device"
        ) {
          submit({ type: "read", actor, target: item.id });
          return;
        }
      }
      const remains = !doorFirst && corpseAt(location, position);
      if (remains) {
        submit({ type: "interact", actor, target: remains.id });
        return;
      }
      if (!fixtures.length && items.length) {
        pickUp();
        return;
      }
      const commands = fixtures.length
        ? fixtures
        : adjacent.flatMap((point) => contextualAction(point) ?? []);
      if (commands.length === 1) {
        submit(commands[0]!);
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
    const wet = weather?.kind === "rain" || weather?.kind === "storm";
    const rain = wet && !feed && !covered && !restDisplay && !playback && !!weatherAnimation?.();
    if (!feed) {
      updateRain(rain);
    }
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
      weather,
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
        return { fg, haze };
      }
      return tile.stainSurface === "floor" && stain.amount >= BLOOD_POOL_MIN
        ? { fg: blood.fg, bg: blood.bg, haze }
        : { fg: stain.scorched ? blood.residue : blood.fg, haze };
    }

    function drawVisibleGlyph(cell: Point, position: Point, ch: string, tone: ColorId): void {
      const distance = distanceAt(position);
      const ground = terrainColors(position);
      const bg = warnings.has(cellIndex(position, location.width)) ? "selection" : ground.bg;
      if (
        distance >= silhouetteStart &&
        surfaceAt(position).glow < (content.lighting?.minimum ?? 1)
      ) {
        term.put(cell.x, cell.y, ch, ground.fg, bg, lightAt(distance) * opacity, ground.haze);
      } else {
        const plainDistance = eye ? Math.sqrt(distanceSquared(eye, position)) : 0;
        const attenuation = lightAt(distance) / lightAt(plainDistance);
        term.put(cell.x, cell.y, ch, tone, bg, opacity * Math.min(1, attenuation), ground.haze);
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
        const change = memory && rememberedPowerChange(location, core.world, memory);
        const rememberedGlyph = memory && powerDeviceGlyph(content, memory);
        const memoryColor =
          change !== undefined ? powerChangeColor(change) : rememberedGlyph ? "memory" : undefined;
        const link = !feed || visible ? exitAt(location, point) : undefined;
        const transition = link?.kind === "site" ? undefined : link;
        const warning = visible && warnings.has(index);
        const glyph =
          warning && tile?.passable && !transition
            ? "!"
            : transition
              ? exitGlyph[transition.kind]
              : (rememberedGlyph ??
                (tile && terrainGlyph(content, location, point, tile, known, observedTile)));
        if (glyph) {
          const door = inView(point) ? doorAt(location, point) : undefined;
          const device = door?.powered ?? transition?.powered;
          const live = device ? visible && powered(location, device, core.world) : !!door?.codeLock;
          const light =
            visible && (!tile?.light || tile.hiddenLight) ? lightAt(distanceAt(point)) : 1;
          const lampPulse =
            visible && tile?.light?.kind === "warm" && !tile.hiddenLight
              ? fixtureLight(point, lightTone.warm, false, lightPhase)
              : 1;
          const colors = visible
            ? terrainColors(point)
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
            glyph,
            warning
              ? "warn"
              : (memoryColor ??
                  (live
                    ? "tech"
                    : device && visible
                      ? "powerOff"
                      : transition && visible && !location.soot?.[index] && !location.blood?.[index]
                        ? "item"
                        : colors.fg)),
            warning ? "selection" : live ? "techBg" : colors.bg,
            light * lampPulse * opacity * (onOverworld && !visible ? 0.5 : 1),
            colors.haze,
          );
          if (rain && visible && !warning && !transition && tile?.passable) {
            const px = x - rainFrame;
            const py = y - 2 * rainFrame;
            const pattern = (Math.imul(px, 73_856_093) ^ Math.imul(py, 19_349_663)) >>> 0;
            if (pattern % 100 < (weather.kind === "storm" ? 6 : 3)) {
              if (glyph === "." && colors.fg === "floor" && !colors.haze) {
                term.put(area.x + x, area.y + y, "/", "regionWater", colors.bg, 0.55 * opacity);
              } else {
                term.tint({ x: area.x + x, y: area.y + y, width: 1, height: 1 }, [
                  { color: "regionWater", opacity: 0.32 * opacity, backgroundOnly: true },
                ]);
              }
            }
          }
        }
      }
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
        const sleeping = activityOf(content, entity, at, location) === "sleep";
        const ch =
          id === core.playerId && location.id === core.world?.overworld
            ? "◆"
            : sleeping
              ? "z"
              : glyph.ch;
        drawVisibleGlyph(cell, position, ch, sleeping ? "dim" : role);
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
    let movingLightVisible = false;
    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        const point = { x: origin.x + x, y: origin.y + y };
        if (!inView(point)) {
          continue;
        }
        const { glow, kind, glowScale } = surfaceAt(point);
        const color = lightBackground[kind];
        const tile = tileAt(content, location, point);
        movingLightVisible ||= !!tile?.light && !tile.hiddenLight && tile.light.kind === "warm";
        const cell = { x: area.x + x, y: area.y + y, width: 1, height: 1 };
        if (glow > 0 && color) {
          const fire = kind === lightTone.fire;
          movingLightVisible ||= fire;
          term.tint(cell, [
            {
              color,
              opacity: (glow / MAX_LIGHT) * opacity * glowScale * (fire ? 0.86 : 0.68),
              backgroundOnly: true,
            },
          ]);
        }
        const shade = illumination.shadow?.[cellIndex(point, location.width)] ?? 0;
        if (shade > 0.01) {
          term.tint(cell, [{ color: "background", opacity: opacity * shade }]);
        }
      }
    }
    if (!feed) {
      updateFire(movingLightVisible);
    }
    if (flares.length) {
      for (let y = 0; y < area.height; y += 1) {
        for (let x = 0; x < area.width; x += 1) {
          const point = { x: origin.x + x, y: origin.y + y };
          if (
            !visibleAt(point) ||
            (!tileAt(content, location, point)?.transparent &&
              surfaceAt(point).kind !== lightTone.flare)
          ) {
            continue;
          }
          const intensity = Math.max(
            ...flares.map((flare) => flareLightAt(content, location, point, flare, smoke)),
          );
          if (intensity > 0) {
            term.tint({ x: area.x + x, y: area.y + y, width: 1, height: 1 }, [
              { color: "flareLight", opacity: 0.34 * intensity * opacity, backgroundOnly: true },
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
        if (contains(area, point) && (!eye || distanceSquared(eye, soundCue.point) !== 0)) {
          term.put(point.x, point.y, "?", "dim");
        }
      }
    }
  }

  function drawProjectiles(term: Terminal, area: Rect, origin: Point, opacity: number): void {
    if (!playback) {
      return;
    }
    const { frame, progress, thrown, embers } = playback;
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
      if (embers && visual.distance > 1) {
        for (const [index, point] of embers.entries()) {
          if ((index + visual.distance) % 3 === 0) {
            draw([point], "·", "fireLight", 0.65 * (1 - progress));
          }
        }
      }
      if (visual.distance > 0) {
        draw(visual.ring, visual.distance > 2 ? "∙" : "*", "warn", 1 - 0.55 * progress);
      }
      if (progress < 0.72) {
        const glyph = progress < 0.2 ? "✹" : progress < 0.45 ? "✦" : "·";
        const flash = progress < 0.2;
        const intensity = (1 - progress) * (frame.visible(visual.center) ? 1 : 0.48);
        draw(
          [visual.center],
          glyph,
          flash ? "hero" : "fireLight",
          intensity,
          flash ? frame.hasLineOfSight : frame.visible,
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
    fill(term, area, "panel");
    const maxHealth = hero && maximumHealth(content, hero);
    if (hero?.health && maxHealth !== undefined) {
      const { hp } = hero.health;
      print(term, left + 1, y, text.t("ui.world.health"), "dim", "panel");
      drawBar(term, left + 5, y, 7, hp, maxHealth, healthColor(hp, maxHealth), "panel");
      print(
        term,
        left + 13,
        y,
        text.t("ui.world.healthValue", { health: hp, maximum: maxHealth }),
        "text",
        "panel",
        7,
      );
    }
    if (hero) {
      if (hero.psi) {
        const { points } = hero.psi;
        const maximum = psiMaximum(effectiveStats(content, hero).intelligence);
        print(term, left + 20, y, text.t("ui.world.psi"), "dim", "panel");
        drawBar(term, left + 24, y, 7, points, maximum, "psi", "panel");
        print(
          term,
          left + 32,
          y,
          text.t("ui.world.psiValue", { points, maximum }),
          "text",
          "panel",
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
              capacity: held.weapon.capacity,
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
        print(term, heldLabelX, y, label, "dim", "panel");
      }
      const heldWidth = loadX - heldX - 1;
      const nameWidth = magazine ? Math.max(0, heldWidth - [...magazine].length - 1) : heldWidth;
      const shortName = [...name].slice(0, nameWidth).join("");
      const shown = magazine ? (shortName ? `${shortName} ${magazine}` : magazine) : shortName;
      print(term, heldX, y, shown, held?.tone ?? "text", "panel", heldWidth);
      if (magazine && !(item?.loaded ?? 0)) {
        const emptyX = heldX + (shortName ? [...shortName].length + 1 : 0);
        print(term, emptyX, y, "0", "warn", "panel", loadX - emptyX - 1);
      }
      const weaponEnd = Math.min(loadX - 1, heldX + [...shown].length);
      if (weaponHint > 0 && weaponEnd > heldLabelX) {
        term.tint({ x: heldLabelX, y, width: weaponEnd - heldLabelX, height: 1 }, [
          { color: "warn", opacity: weaponHint, backgroundOnly: true },
        ]);
      }
      clickable(loadX, y, right - loadX - 1, { type: "openInventory" });
      print(term, loadX, y, load, "dim", "panel");
      printRight(term, right - 2, y, loadValue, loadTone, "panel");
    }
    const help = text.t("ui.help.caption");
    const helpX = right - [...`F1 — ${help}`].length - 1;
    const at = playback?.frame.at ?? core.time;
    const date = gameDateLabel(text, at, content.calendar);
    const clock = content.dayCycle
      ? `${date} · ${text.t(`ui.calendar.period.${dayPeriod(content, at)}`)}`
      : date;
    const sky = localWeather(content, core, location, at);
    const weatherLabel = sky ? ` · ${text.t(`weather.kind.${sky.kind}`)}` : "";
    const time = clock + weatherLabel;
    print(term, left + 1, y + 1, clock, "dim", "panel");
    if (sky) {
      const colors: Record<WeatherKind, ColorId> = {
        clear: "dim",
        overcast: "text",
        rain: "regionWater",
        fog: "wall",
        storm: "warn",
      };
      print(term, left + 1 + [...clock].length, y + 1, weatherLabel, colors[sky.kind], "panel");
    }
    const updates = Object.values(core.quests ?? {}).some(
      (quest) => quest && quest.read < quest.entries.length,
    );
    const hint = text.t("ui.journal.hint");
    const hintX = helpX - [...hint].length - 3;
    const hasRoom = updates && hintX >= left + 25;
    if (hasRoom) {
      print(term, hintX, y + 1, hint, "warn", "panel");
    }
    shortcut(term, helpX, y + 1, "F1", help, "panel");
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
          "panel",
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
    const lamp = hero && slotItem(hero, "light");
    if (lamp) {
      items.unshift({
        label: text.t(lamp.lit ? "ui.world.light" : "ui.world.lightOff"),
        color: lamp.lit ? "tech" : "dim",
        action: { type: "toggleLight" },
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
      print(term, x, y + 1, label, color, "panel");
      if (action) {
        clickable(x, y + 1, width, action);
      }
      x += width + 1;
    }
    if (clipped && x < end) {
      print(term, x, y + 1, "…", "dim", "panel");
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
      print(term, left + 1, detailsRow, label, "text", "panel", width - 17);
      const sitesX = right - 13;
      shortcut(term, sitesX, detailsRow, "F7", text.t("ui.region.sitesShort"), "panel");
      clickable(sitesX, detailsRow, 12, { type: "openSites" });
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
      print(term, left + 1, detailsRow, "R", "text", "panel");
      print(term, left + 2, detailsRow, caption, continuing ? "warn" : "dim", "panel", width - 3);
      clickable(left + 1, detailsRow, Math.min(end - left - 1, width - 2), { type: "reload" });
      print(term, end + 2, detailsRow, reserve, "dim", "panel", right - end - 3);
      detailsRow += 1;
    }
    if (detailsRow < y + area.height) {
      const prefix = text.t("ui.party.line", { members: "" });
      print(term, left + 1, detailsRow, prefix, "dim", "panel");
      let next = left + 1 + [...prefix].length;
      for (const [index, companion] of companionsOf(location, core.playerId).entries()) {
        if (index > 0) {
          print(term, next, detailsRow, " · ", "dim", "panel");
          next += 3;
        }
        const label = text.t("ui.party.health", {
          name: creatureTemplate(content, companion.templateId)?.nameKey ?? "creature.unknown.name",
          health: companion.health?.hp ?? 0,
          maximum: maximumHealth(content, companion) ?? 0,
        });
        const length = Math.max(0, Math.min([...label].length, right - next - 1));
        print(term, next, detailsRow, label, "ok", "panel", length);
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

  function pointedCell(area: Rect, origin: Point): Point | undefined {
    if (!pointer || !contains(area, pointer)) {
      return;
    }
    return { x: origin.x + pointer.x - area.x, y: origin.y + pointer.y - area.y };
  }

  function hoverMessage(area: Rect, origin: Point, width: number): string {
    return describeCell(inspection ?? pointedCell(area, origin), width);
  }

  function describeCell(point: Point | undefined, width: number, feed?: SurveillanceView): string {
    const { location, core } = game.state;
    if (!point || !isInBounds(location, point)) {
      return "";
    }
    const index = cellIndex(point, location.width);
    const field = !feed && showNoise?.() ? game.lastNoise() : undefined;
    const coordinates = dev ? text.t("ui.world.cursor", { x: point.x, y: point.y }) : undefined;
    const noise =
      dev && field?.location === location.id
        ? text.t("ui.world.noiseMeasure", { loudness: field.levels[index] ?? 0 })
        : undefined;
    const prefix = (hint?: string) => [coordinates, hint].filter(Boolean).join(" ");
    if (feed && !feed.canSee(point)) {
      const remembered = feed.remembered(point);
      const name = remembered === undefined ? undefined : content.tiles[remembered]?.nameKey;
      return name && name !== "tile.floor.name" ? prefix(text.t("ui.world.hover", { name })) : "";
    }
    const visible = !!feed || game.isVisible(point);
    const grade = feed ? "visible" : game.visibilityAt(point);
    const memory = feed ? undefined : location.rememberedPower?.[index];
    const tile =
      (grade === "unseen" || (memory && !visible)) && location.rememberedTiles
        ? content.tiles[location.rememberedTiles[index]!]
        : tileAt(content, location, point);
    if (location.id === game.state.core.world?.overworld) {
      const site = siteAt(game.state.core.world, point);
      if (site?.known) {
        const label = text.t(
          game.state.core.world.locations[site.location]?.nameKey ?? `${site.location}.name`,
        );
        return prefix(text.t("ui.world.cursorLabel", { label }));
      }
      if ((visible || location.explored[index]) && tile?.nameKey) {
        const label = tile.travelMinutes
          ? text.t("ui.region.terrainCost", { name: tile.nameKey, minutes: tile.travelMinutes })
          : text.t(tile.nameKey);
        return prefix(text.t("ui.world.cursorLabel", { label }));
      }
      return prefix();
    }
    const surface: string[] = [];
    let blood: string | undefined;
    const at = game.state.core.time;
    if (feed || game.inSight(point)) {
      const fuse = Object.values(location.scheduled ?? {}).find(
        ({ position }) => distanceSquared(position, point) === 0,
      );
      if (fuse) {
        surface.push(
          text.t("ui.world.fuse", { seconds: Math.ceil((fuse.at - at) / TICKS_PER_SECOND) }),
        );
      }
    }
    if (visible) {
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
          (entity) =>
            entity.soot && entity.position && distanceSquared(entity.position, point) === 0,
        )
      ) {
        surface.push(text.t("ui.world.surface.soot"));
      }
      const eye = feed?.origin ?? location.entities[game.state.core.playerId]?.position;
      const stain = bloodFacing(location.blood?.[index], point, eye);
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
    }
    let badge: StaffRef | undefined;
    let attachedBadge = false;
    const lines = (hint?: string, details?: string) => {
      const identity = badge && staffLabel(text, content, game.state, badge);
      const withIdentity = (name: string | undefined) =>
        prefix(
          [
            hint && blood === "pool" ? text.t("ui.world.surface.inPool", { hint }) : hint,
            name && attachedBadge ? text.t("trace.badge.attached", { name }) : name,
            details,
            ...surface,
            blood && (!hint || (blood !== "drop" && blood !== "drops" && blood !== "pool"))
              ? text.t(`ui.world.surface.${blood}`)
              : undefined,
            noise,
          ]
            .filter(Boolean)
            .join(" · "),
        );
      const full = withIdentity(identity);
      return badge && full.length > width
        ? withIdentity(staffName(content, game.state, text, badge)?.forms.nom ?? identity)
        : full;
    };
    if (grade === "outline" && game.silhouetteAt(point)) {
      return lines(text.t("ui.world.silhouette"));
    }
    if (!feed && !location.explored[index]) {
      return lines();
    }
    if (memory) {
      const change = visible ? undefined : rememberedPowerChange(location, core.world, memory);
      const needsMainPower =
        change === undefined &&
        memory.circuit === MAIN_CIRCUIT &&
        !memory.on &&
        (memory.kind === "door" || memory.kind === "exit");
      surface.unshift(
        needsMainPower
          ? text.t("command.noMainPower")
          : powerDescription(text, memory.circuit, change),
      );
      if (!visible) {
        const exit = exitAt(location, point);
        const name =
          powerDeviceName(content, memory) ??
          (memory.kind === "exit" && exit ? `ui.exit.${exit.kind}` : tile?.nameKey);
        return lines(name && text.t("ui.world.hover", { name }));
      }
    }
    if (grade === "outline" || (grade === "unseen" && location.explored[index] === 2)) {
      if (game.silhouetteAt(point)) {
        return lines(text.t("ui.world.silhouette"));
      }
      const key = tile?.glyph?.fg === "door" ? "door" : tile?.transparent ? "floor" : "wall";
      return lines(key === "floor" ? undefined : text.t(`ui.world.outline.${key}`));
    }
    if (visible) {
      const id = game.actorAt(point);
      const fixture = objectAt(location, point);

      const entity =
        id === undefined || (inspection && id === game.state.core.playerId)
          ? undefined
          : location.entities[id];
      const duty = entity && scheduledAtTime(content, entity, game.state.core.time);
      if (
        duty &&
        scheduleCells(location, duty).some(({ x, y }) => x === point.x && y === point.y)
      ) {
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
      const lockerOwner =
        !entity && fixture?.object && fixture.object === content.traces?.materials.locker
          ? fixture.staff
          : undefined;
      badge = lockerOwner ? undefined : owner?.staff;
      if (entity || corpse) {
        const badgeTemplate = content.traces?.materials.badge;
        attachedBadge =
          !!badge &&
          !!badgeTemplate &&
          owner?.inventory?.items.some(
            (item) =>
              item.templateId === badgeTemplate &&
              item.staff?.id === badge?.id &&
              item.staff?.facility === badge?.facility,
          ) === true;
        if (!attachedBadge) {
          badge = undefined;
        }
      }
      if (pile && !entity) {
        return lines(text.t("ui.pile.title"), badgeHint);
      }
      if (!entity && corpse) {
        const name =
          creatureTemplate(content, corpse.templateId)?.nameKey ?? "creature.unknown.name";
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
        const lockerName =
          !top && lockerOwner && staffName(content, game.state, text, lockerOwner)?.forms.nom;
        let hint = lockerName
          ? text.t("ui.locker.personal", { name: lockerName })
          : text.t(hostile ? "ui.world.hoverHostile" : "ui.world.hover", { name });
        const hero = location.entities[game.state.core.playerId];
        const trained = !feed && hero && hasPerk(content, hero, "trainedEye");
        if (hostile && hp !== undefined && max !== undefined) {
          const condition = text.t(conditionKey(hp, max), {
            actor: { kind: "nounKey", key: name },
          });
          hint = text.t("ui.world.hoverCondition", { hint, condition });
          if (trained && !dev) {
            hint = text.t("ui.world.exact", { hint, hp, max });
          }
        }
        const posture = entity?.combat;
        const special = creatureTemplate(content, entity?.templateId)?.specialAttack;
        const predicted =
          trained &&
          hostile &&
          special &&
          !posture?.exposed &&
          hero?.position &&
          entity?.position &&
          !(
            special.shape === "leap" &&
            woundPenalties(content, entity).some(({ blockedLeap }) => blockedLeap)
          ) &&
          specialArea(content, location, entity.position, hero.position, special).some(
            (cell) => cell.x === hero.position?.x && cell.y === hero.position?.y,
          );
        const intention =
          posture?.morale === "surrender" || posture?.morale === "flee"
            ? posture.morale
            : posture?.preparation
              ? "preparing"
              : posture?.aim
                ? "aiming"
                : predicted
                  ? "ready"
                  : posture?.morale === "enrage"
                    ? "enrage"
                    : undefined;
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
    }
    const name = tile?.nameKey;
    return lines(
      name && name !== "tile.floor.name" ? text.t("ui.world.hoverExplored", { name }) : undefined,
    );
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
    notify(key) {
      if (!playback) {
        syncLog();
      }
      appendLog(messages, { key, at: game.state.core.time, params: {} });
      stack.requestRender();
    },
    isAwaitingNotice() {
      return !!restDisplay || !!playback || pendingNotices.length > 0;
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
      cancelWeaponHint?.();
      unsubscribeSounds?.();
      clearCue?.();
      updateFire(false);
      for (const start of lampStarts.values()) {
        start.cancel?.();
      }
      lampStarts.clear();
      updateRain(false);
      restAnimation += 1;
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
      stopWalking();
      shift = false;
      covered = true;
      updateFire(false);
      updateRain(false);
    },
    onReveal() {
      covered = false;
      syncInteraction();
    },
    onEnter() {
      unsubscribeSounds = game.subscribe((events) => {
        if (events.some(({ type }) => type === "locationEntered")) {
          soundCue = undefined;
          clearCue?.();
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
        const heard = events.filter((event) => event.type === "noiseHeard" && event.marker).at(-1);
        if (heard?.type === "noiseHeard" && heard.marker) {
          clearCue?.();
          soundCue = { point: heard.marker, at: heard.at };
          clearCue = scheduleSoundCue?.(1400, () => {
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
      if (action.type !== "move" && action.type !== "pointer" && action.type !== "shift") {
        blockedMove = undefined;
      }
      if (action.type === "shift") {
        shift = action.pressed;
        return;
      }
      if (action.type !== "pointer" || action.kind === "click") {
        stopWalking();
      }
      if (restDisplay) {
        if (action.type === "cancel" || (action.type === "wait" && !action.repeat)) {
          restDisplay = undefined;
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
        if (action.type === "cancel" || action.type === "inspect") {
          inspection = undefined;
        } else if (
          action.type === "pointer" &&
          (action.kind === "move" || action.kind === "click")
        ) {
          pointer = action.cell;
          const point = viewport && viewOrigin && pointedCell(viewport, viewOrigin);
          if (
            point &&
            isInBounds(game.state.location, point) &&
            (game.inSight(point) ||
              game.state.location.explored[cellIndex(point, game.state.location.width)])
          ) {
            inspection = point;
          }
        } else if (action.type === "move") {
          const next = step(inspection, action.direction);
          const { location } = game.state;
          if (
            isInBounds(location, next) &&
            (game.inSight(next) || location.explored[cellIndex(next, location.width)])
          ) {
            inspection = next;
          }
        }
        return;
      }
      if (action.type === "inspect") {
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
          onPause();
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
      } else if (action.type === "openSites") {
        stack.push(createSitesScreen(stack, game, text));
      } else if (action.type === "openMinimap") {
        stack.push(createMinimapScreen(stack, game, content, text));
      } else if (action.type === "openJournal") {
        stack.push(createJournalScreen(stack, game, content, text));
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
        submit({ type: "toggleLight", actor: game.state.core.playerId });
      } else if (action.type === "openRest") {
        const { core, location } = game.state;
        const point = location.entities[core.playerId]?.position;
        stack.push(
          createRestScreen(
            stack,
            text,
            core.playerId,
            !!point && bedAt(content, location, point),
            (command) => submit(command, "rest"),
          ),
        );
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
              woundsFirst: action.type === "showWounds",
              spend: (attribute) => submit({ type: "spendSkillPoint", actor, attribute }),
            }),
          );
        }
      } else if (action.type === "openLog") {
        syncLog();
        pointer = undefined;
        aiming = undefined;
        stack.push(createLogScreen(stack, text, messages, logColor, content.calendar));
      } else if (action.type === "openHelp") {
        pointer = undefined;
        aiming = undefined;
        stack.push(createHelpScreen(stack, text));
      } else if (action.type === "openInventory") {
        showItems(false);
      } else if (action.type === "openPsi") {
        showPsi();
      } else if (action.type === "pickUp") {
        pickUp();
      } else if (action.type === "pointer") {
        pointer = action.kind === "leave" ? undefined : action.cell;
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
        if (action.type === "move" && (manual === "interact" || manual === "talk")) {
          const position = game.state.location.entities[actor]?.position;
          const point = position && step(position, action.direction);
          const command =
            point && (manual === "talk" ? talkCommand(point) : contextualAction(point));
          if (command) {
            aiming = undefined;
            submit(command);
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
          if (target !== undefined) {
            command = { type: manual === "windup" ? "aim" : "attack", actor, target };
          } else if (
            manual === "attack" &&
            point &&
            tileAt(content, location, point)?.destructible?.partition
          ) {
            command = { type: "attack", actor, target: point };
          } else {
            reject("command.noTarget");
            return;
          }
        } else {
          command = resolveBump(game.state, content, game.actorAt, actor, action.direction);
        }
        submit(command);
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
      const area = { x: HORIZONTAL_INSET, y: mapY, width, height: statusY - mapY };
      if (area.width < 4 || area.height < 1) {
        viewport = undefined;
        return;
      }
      viewport = area;

      syncLocation();
      if (!playback) {
        syncLog();
      }
      const areaTitle = text.t(
        core.world?.locations[location.id]?.nameKey ?? `${location.id}.name`,
      );
      titledFrame(term, { x: 0, y: 0, width: term.cols, height: term.rows }, areaTitle, "", "hero");
      fill(term, { x: HORIZONTAL_INSET, y: VERTICAL_INSET, width, height: LOG_ROWS }, "panel");
      if (hero?.position) {
        const radius = weatherSight(
          content,
          sightRadius(content, hero),
          localWeather(content, core, location),
        );
        camera = followCamera(camera, location, area, hero.position, radius + 1);
      }
      const focus = aimFocus ?? inspection;
      const origin = focus
        ? followCamera(camera, location, area, focus)
        : (camera ?? { x: 0, y: 0 });
      viewOrigin = origin;
      const notice = pendingNotices[0];
      const opacity = notice ? NOTICE_MAP_OPACITY : 1;
      drawMap(term, area, origin, opacity);
      drawProjectiles(term, area, origin, opacity);
      drawWalkRoute(term, area, origin);
      drawHealthTint(term, area, location, playback?.frame.at ?? core.time);

      const messageX = HORIZONTAL_INSET + 1;
      const messageWidth = width - 2;
      if (notice) {
        drawLogEntry(term, messageX, VERTICAL_INSET, messageWidth, text, notice, "text", "panel");
        print(
          term,
          messageX,
          VERTICAL_INSET + 1,
          text.t("ui.notice.prompt", { key: "ui.keys.space" }),
          "warn",
          "panel",
          messageWidth,
          noticeOpacity,
        );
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
                      ? "ui.world.aimInteract"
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
            ].slice(0, LOG_ROWS - 1);
        messages.slice(-(LOG_ROWS - hints.length)).forEach((entry, row) => {
          drawLogEntry(
            term,
            messageX,
            VERTICAL_INSET + row,
            messageWidth,
            text,
            entry,
            logColor(entry.at),
            "panel",
          );
        });
        hints.forEach((hint, row) => {
          print(
            term,
            messageX,
            mapY - 1 - hints.length + row,
            hint,
            aiming || (transition && row === 0) ? "text" : "dim",
            "panel",
            messageWidth,
          );
        });
      }

      if (inspection) {
        const point = { x: area.x + inspection.x - origin.x, y: area.y + inspection.y - origin.y };
        if (contains(area, point)) {
          term.tint({ ...point, width: 1, height: 1 }, [
            { color: "hero", opacity: 0.5, backgroundOnly: true },
          ]);
        }
      }
      if (!playback) {
        const room =
          hero?.position &&
          !doorAt(location, hero.position) &&
          facilityRoomAt(location, cellIndex(hero.position, location.width));
        const role = room && room.role !== "empty" ? content.roomRoles?.[room.role] : undefined;
        const description = room && (room.remark ?? role?.descriptionKey);
        const roomName = role ? text.t(role.nameKey) : "";
        const roomText =
          roomName && [roomName, description && text.t(description)].filter(Boolean).join(". ");
        const roomCharacters = [...roomText];
        const hover = hoverMessage(area, origin, messageWidth);
        const hoverLength = [...hover].length;
        const gap = roomCharacters.length && hoverLength ? 2 : 0;
        const roomWidth = gap
          ? Math.min(
              roomCharacters.length,
              Math.max(
                Math.min([...roomName].length, Math.floor(messageWidth / 2)),
                messageWidth - gap - hoverLength,
              ),
            )
          : messageWidth;
        const hoverWidth = gap ? messageWidth - roomWidth - gap : messageWidth;
        if (roomText) {
          const label =
            roomCharacters.length <= roomWidth
              ? roomText
              : [...roomName].length === roomWidth
                ? roomName
                : `${roomCharacters.slice(0, roomWidth - 1).join("")}…`;
          print(term, messageX, statusY, label, "dim", "background", roomWidth);
        }
        const characters = [
          ...(hoverLength > hoverWidth ? hoverMessage(area, origin, hoverWidth) : hover),
        ];
        const shown = characters.slice(0, hoverWidth - 1).join("");
        const separator = shown.lastIndexOf(" · ");
        const hint =
          characters.length > hoverWidth
            ? `${separator > hoverWidth / 2 ? shown.slice(0, separator) : shown}…`
            : characters.join("");
        printRight(term, area.x + area.width - 1, statusY, hint, "dim", "background");
      }
      drawStatus(term, { x: HORIZONTAL_INSET, y: statusY + 1, width, height: statusRows });
      if (restDisplay) {
        const { elapsed, progress } = restDisplay;
        const ms = progress * REST_ANIMATION_MS;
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
