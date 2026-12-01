import type { Translator } from "../../i18n";
import { talkTarget } from "../../sim/dialog/dialog";
import { createTradeScreen } from "./trade-screen";
import { createDialogScreen } from "./dialog-screen";
import type { Command } from "../../sim/commands/command";
import { objectAt } from "../../sim/commands/interact";
import { resolveBump } from "../../sim/commands/resolve-bump";
import type { Point } from "../../sim/core/geometry";
import { distanceSquared, step } from "../../sim/core/geometry";
import { cellIndex, isInBounds, neighbors } from "../../sim/core/grid";
import type { EntityId } from "../../sim/core/ids";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import type { GameEvent } from "../../sim/events/event";
import type { LogEntry } from "../../sim/events/log";
import { appendLog } from "../../sim/events/log";
import type { Game } from "../../sim/game";
import { carryingCapacity, effectiveStats, hasPerk, maximumHealth } from "../../sim/rules/combat";
import { specialArea } from "../../sim/rules/special-attack";
import { sightRadius, woundPenalties, woundsOf } from "../../sim/rules/wounds";
import { locationVision } from "../../sim/rules/vision";
import { SMOKE_MAX_DENSITY, smokeDensity } from "../../sim/rules/smoke";
import type { DeepReadonly } from "../../sim/state/readonly";
import type { LocationState } from "../../sim/state/state";
import { heldGun, inventoryWeight, itemsOnFloor, slotItem } from "../../sim/rules/items";
import { areHostile } from "../../sim/rules/relations";
import { progressionSummary } from "../../sim/rules/progression";
import { psiCost, psiMaximum } from "../../sim/rules/psi";
import { doorAt, exitAt, tileAt } from "../../sim/rules/terrain";
import { BLOOD_POOL_MIN } from "../../sim/state/blood";
import type { ExitKind } from "../../sim/world/world";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import { formatGameTime } from "../game-time";
import type { ColorId, Terminal, Tint } from "../terminal";
import { bloodTones, isColorId } from "../theme";
import { drawBar, healthColor } from "../widgets/bar";
import type { Rect } from "../widgets/box";
import { contains, fill, titledFrame } from "../widgets/box";
import { drawLogEntry } from "../widgets/log-entry";
import { print, printRight, shortcut } from "../widgets/text";
import { followCamera } from "./camera";
import { createAimScreen } from "./aim-screen";
import { createDeathScreen } from "./death-screen";
import { createJournalScreen } from "./journal-screen";
import { createHelpScreen } from "./help-screen";
import { createCharacterScreen } from "./character-screen";
import { createInventoryScreen } from "./inventory-screen";
import { createLogScreen } from "./log-screen";
import { createPsiScreen } from "./psi-screen";
import type { PsiChoice } from "./psi-screen";
import type { Screen, ScreenStack } from "./screen-stack";
import { terrainGlyph } from "./terrain-glyph";

const LOG_ROWS = 3;
const STATUS_ROWS = 2;
const HORIZONTAL_INSET = 2;
const VERTICAL_INSET = 1;
const VISION_FADE_WIDTH = 7;
const VISION_EDGE_DIM = 0.9;
const VISION_SILHOUETTE_WIDTH = 1;
const NOTICE_MAP_OPACITY = 0.6;
const exitGlyph: Readonly<Record<ExitKind, string>> = { exit: "→", up: "<", down: ">" };

type Shot = Extract<GameEvent, { type: "shotFired" }>;
interface BlastFrame {
  readonly location: DeepReadonly<LocationState>;
  readonly at: number;
  readonly ring?: readonly Point[];
  readonly visible: (point: Point) => boolean;
  readonly distanceAt: (point: Point) => number;
}
type Animate = (paint: (progress: number | undefined) => void) => void;

interface WorldScreenOptions {
  readonly animateShot?: Animate;
  readonly animateBlast?: Animate;
  readonly animateNotice?: (paint: (progress: number | undefined) => void) => () => void;
  readonly animateCritical?: (paint: (progress: number | undefined) => void) => () => void;
  readonly dev?: boolean;
  readonly onPause?: () => void;
  readonly onLoad?: () => void;
}

export interface WorldScreen extends Screen {
  actorUnderPointer(): EntityId | undefined;
  isAwaitingNotice(): boolean;
  isInteractionTop(): boolean;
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
    animateShot,
    animateBlast,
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
  let camera: Point | undefined;
  let viewport: Rect | undefined;
  let viewOrigin: Point | undefined;
  let aimFocus: Point | undefined;
  let shotVersion = 0;
  let tracer: { readonly shots: readonly Shot[]; readonly progress: number } | undefined;
  let blastVersion = 0;
  let playback: { frame: BlastFrame; progress: number; shots: readonly Shot[] } | undefined;
  let aiming: "attack" | "door" | "closeDoor" | "interact" | "talk" | "windup" | undefined;
  let renderedLocation = game.state.location;
  let suppressRepeat = false;
  let currentTurn = game.state.core.time;
  let previousTurn = Infinity;
  let stopCriticalPulse: (() => void) | undefined;
  let criticalPulse = 0;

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
    camera = undefined;
    viewOrigin = undefined;
    aimFocus = undefined;
    pointer = undefined;
    tracer = undefined;
    playback = undefined;
    shotVersion += 1;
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
    return !!hero && !!entity && areHostile(content, entity, hero, core);
  }

  function reject(reason: string): void {
    appendLog(messages, { key: reason, at: game.state.core.time, params: {} });
  }

  let interactionScreen: { kind: "dialog" | "trade"; screen: Screen } | undefined;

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
      const screen =
        kind === "dialog"
          ? createDialogScreen(game, content, text, submit)
          : createTradeScreen(game, content, text, submit);
      const replace = !!interactionScreen;
      interactionScreen = { kind, screen };
      if (replace) {
        stack.replace(screen);
      } else {
        stack.push(screen);
      }
    }
  }

  function submit(command: Command, overlay?: "ground" | "inventory" | "aim" | "psi") {
    const startTime = game.state.core.time;
    const frames: BlastFrame[] = [];
    let eye = game.state.location.entities[game.state.core.playerId]?.position;
    const result = game.execute(
      command,
      animateBlast &&
        ((location, ring) => {
          eye = location.entities[game.state.core.playerId]?.position ?? eye;
          const at = game.state.core.time;
          const player = location.entities[game.state.core.playerId];
          const radius = player ? sightRadius(content, player) : 0;
          const vision = eye && locationVision(content, location, eye, radius, at);
          frames.push({
            location,
            at,
            ring,
            visible: (point) => vision?.canSee(point) ?? false,
            distanceAt: (point) => vision?.distanceAt(point) ?? 0,
          });
        }),
    );
    syncLocation();
    if (!result.ok) {
      syncLog();
      reject(result.messageKey ?? result.reason);
      return result;
    }
    if (startTime > currentTurn) {
      previousTurn = currentTurn;
      currentTurn = startTime;
    }

    const died = result.events.some((event) => event.type === "playerDied");
    const shots = result.events.filter((event) => event.type === "shotFired");
    const showDeath = () => {
      pendingNotices.length = 0;
      stack.replace(createDeathScreen(stack, text, messages, onLoad));
    };
    const first = frames[0];
    if (first && animateBlast) {
      const version = ++blastVersion;
      playback = { frame: first, progress: 0, shots };
      if (overlay) {
        stack.pop();
      }
      animateBlast((progress) => {
        if (version !== blastVersion) {
          return;
        }
        if (progress === undefined) {
          playback = undefined;
          syncLog();
          if (died) {
            showDeath();
          }
        } else {
          const phase =
            progress < 0.2 ? 0 : 1 + Math.floor(((progress - 0.2) / 0.8) * (frames.length - 1));
          playback = { frame: frames[Math.min(phase, frames.length - 1)]!, progress, shots };
        }
        stack.requestRender();
      });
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
    } else if (shots.length > 0 && animateShot) {
      const version = ++shotVersion;
      animateShot((progress) => {
        if (version === shotVersion) {
          tracer = progress === undefined ? undefined : { shots, progress };
          stack.requestRender();
        }
      });
    }
    return result;
  }

  function showAim(psi?: PsiChoice, zones = false): void {
    const hero = game.state.location.entities[game.state.core.playerId];
    if (!hero || (!psi && !zones && !heldGun(content, hero))) {
      reject("command.noRangedWeapon");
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
      submit: (command) => submit(command, "aim"),
      psi,
      zonesFirst: zones,
      melee: zones && !heldGun(content, hero),
    });
    if (psi) {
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
        stack,
        game,
        content,
        text,
        ground,
        dev,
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
      showItems(true);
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
          : door.interaction && door.locked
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
      return id !== undefined && game.isVisible(point) ? [id] : [];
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

  function contextualAction(target: Point): Command | undefined {
    const {
      core: { playerId: actor },
      location,
    } = game.state;
    const door = doorAt(location, target);
    if (door?.open) {
      return { type: "closeDoor", actor, target };
    }
    if (door?.locked && door.interaction) {
      return { type: "interact", actor, target };
    }
    const object = objectAt(location, target);
    if (object) {
      return { type: "interact", actor, target: object.id };
    }
    return talkCommand(target);
  }

  function interact(universal: boolean): void {
    aiming = undefined;
    const {
      core: { playerId: actor },
      location,
    } = game.state;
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
      const commands = adjacent.flatMap((point) => contextualAction(point) ?? []);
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

  function drawMap(term: Terminal, area: Rect, origin: Point, opacity: number): void {
    const { core } = game.state;
    const location = playback?.frame.location ?? game.state.location;
    const visibleAt = playback?.frame.visible ?? game.isVisible;
    const distanceAt = playback?.frame.distanceAt ?? game.visionDistance;
    const at = playback?.frame.at ?? core.time;
    const hero = location.entities[core.playerId];
    const eye = hero?.position;
    const radius = hero ? sightRadius(content, hero) : 0;
    const fadeWidth = Math.min(radius, VISION_FADE_WIDTH);
    const fadeStart = radius - fadeWidth;
    const silhouetteStart = Math.max(1, radius - VISION_SILHOUETTE_WIDTH);
    const warnings = new Set(
      Object.values(location.entities).flatMap((actor) =>
        actor.position && visibleAt(actor.position)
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
      const fg = sooted ? "soot" : glyphColor(tile?.glyph?.fg, "floor");
      const density = smokeDensity(location.smoke?.[index], at);
      const haze: Tint | undefined =
        density > 0
          ? { color: "smoke", opacity: ((0.26 * density) / SMOKE_MAX_DENSITY) * opacity }
          : undefined;
      const stain = location.blood?.[index];
      const blood = stain && (bloodTones[stain.color] ?? bloodTones["blood.red"]);
      if (!stain || !blood || !tile?.stainSurface) {
        return { fg, haze };
      }
      return tile.stainSurface === "floor" && stain.amount >= BLOOD_POOL_MIN
        ? { fg: blood.fg, bg: blood.bg, haze }
        : { fg: blood.fg, haze };
    }

    function drawVisibleGlyph(cell: Point, position: Point, ch: string, tone: ColorId): void {
      const distance = distanceAt(position);
      const ground = terrainColors(position);
      const bg = warnings.has(cellIndex(position, location.width)) ? "selection" : ground.bg;
      if (distance >= silhouetteStart) {
        term.put(cell.x, cell.y, ch, ground.fg, bg, lightAt(distance) * opacity, ground.haze);
      } else {
        const plainDistance = eye ? Math.sqrt(distanceSquared(eye, position)) : 0;
        const attenuation = lightAt(distance) / lightAt(plainDistance);
        term.put(cell.x, cell.y, ch, tone, bg, opacity * Math.min(1, attenuation), ground.haze);
      }
    }

    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        const point = { x: origin.x + x, y: origin.y + y };
        if (
          !isInBounds(location, point) ||
          (location.explored[cellIndex(point, location.width)] !== 1 && !visibleAt(point))
        ) {
          continue;
        }
        const tile = tileAt(content, location, point);
        const transition = exitAt(location, point);
        const warning = visibleAt(point) && warnings.has(cellIndex(point, location.width));
        const glyph =
          warning && tile?.passable && !transition
            ? "!"
            : transition
              ? exitGlyph[transition.kind]
              : tile && terrainGlyph(content, location, point, tile);
        if (glyph) {
          const visible = visibleAt(point);
          const light = visible ? lightAt(distanceAt(point)) : 1;
          const colors = visible ? terrainColors(point) : { fg: "memory" as const };
          term.put(
            area.x + x,
            area.y + y,
            glyph,
            warning ? "warn" : transition && visible ? "item" : colors.fg,
            warning ? "selection" : colors.bg,
            light * opacity,
            colors.haze,
          );
        }
      }
    }

    for (const { position, charred } of Object.values(location.corpses ?? {})) {
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      if (contains(area, cell) && visibleAt(position)) {
        drawVisibleGlyph(cell, position, "†", charred ? "soot" : "dim");
      }
    }

    const entities = Object.values(location.entities);
    for (const { object, position } of entities) {
      const glyph = object && content.objects?.[object]?.glyph;
      if (!glyph || !position || !visibleAt(position)) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      if (contains(area, cell)) {
        drawVisibleGlyph(cell, position, glyph.ch, glyphColor(glyph.fg, "item"));
      }
    }
    const topItems = new Map<number, number>();
    for (const { item, position } of entities) {
      if (!item || !position || !visibleAt(position)) {
        continue;
      }
      const index = cellIndex(position, location.width);
      if ((topItems.get(index) ?? 0) >= item.id) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      const template = content.items?.[item.templateId];
      if (template && contains(area, cell)) {
        drawVisibleGlyph(
          cell,
          position,
          template.glyph.ch,
          template.tone ?? glyphColor(template.glyph.fg, "item"),
        );
        topItems.set(index, item.id);
      }
    }

    for (const { id, position, templateId } of entities) {
      if (!position || !templateId || !visibleAt(position)) {
        continue;
      }
      const cell = { x: area.x + position.x - origin.x, y: area.y + position.y - origin.y };
      const glyph = content.creatures[templateId]?.glyph;
      if (glyph && contains(area, cell)) {
        const role =
          id === core.playerId
            ? "hero"
            : glyphColor(glyph.fg, isThreat(id, location) ? "hostile" : "neutral");
        drawVisibleGlyph(cell, position, glyph.ch, role);
      }
    }
  }

  function drawShockwave(term: Terminal, area: Rect, origin: Point, opacity: number): void {
    if (!playback) {
      return;
    }
    const { frame, progress, shots } = playback;
    const draw = (points: readonly Point[], glyph: string) => {
      for (const point of points) {
        const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
        if (frame.visible(point) && contains(area, cell)) {
          term.put(cell.x, cell.y, glyph, "warn", undefined, opacity);
        }
      }
    };
    if (frame.ring) {
      draw(frame.ring, "*");
    } else {
      for (const { trajectory } of shots) {
        const end = Math.max(
          1,
          Math.min(trajectory.length, 1 + Math.floor(progress * 5 * trajectory.length)),
        );
        draw(trajectory.slice(Math.max(0, end - 2), end), "∙");
      }
    }
  }

  function drawStatus(term: Terminal, area: Rect): void {
    const { x: left, y, width } = area;
    const right = left + width;
    const { core } = game.state;
    const location = playback?.frame.location ?? game.state.location;
    const hero = location.entities[core.playerId];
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
      const loadValue = text.t("ui.world.loadValue", {
        weight: inventoryWeight(content, hero) / 1000,
        capacity: carryingCapacity(content, hero) / 1000,
      });
      const loadX = right - [...`${load} ${loadValue}`].length - 1;
      const heldLabelX = left + (hero.psi ? 38 : 26);
      const heldX = heldLabelX + [...label].length + 1;
      print(term, heldLabelX, y, label, "dim", "panel");
      print(
        term,
        heldX,
        y,
        magazine ? `${name} ${magazine}` : name,
        held?.tone ?? "text",
        "panel",
        loadX - heldX - 1,
      );
      print(term, loadX, y, load, "dim", "panel");
      printRight(term, right - 2, y, loadValue, "text", "panel");
    }
    const help = text.t("ui.help.caption");
    const helpX = right - [...`F1 — ${help}`].length - 1;
    const time = formatGameTime(core.time);
    print(term, left + 1, y + 1, time, "dim", "panel");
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
    let x = left + Math.max(15, time.length + 4);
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
      }
    }
    const items: { label: string; color: ColorId }[] = (hero?.effects ?? []).flatMap(
      ({ effectId, expiresAt, stacks, wound }) => {
        const template = content.effects?.[effectId];
        if (!template || wound) {
          return [];
        }
        const seconds = Math.ceil((expiresAt - core.time) / TICKS_PER_SECOND);
        const label = text.t(stacks > 1 ? "ui.world.effectStack" : "ui.world.effect", {
          name: template.nameKey,
          seconds,
          stacks,
        });
        return [{ label, color: template.kind === "buff" ? "ok" : "warn" } as const];
      },
    );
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
    const end = (hasRoom ? hintX : helpX) - 2;
    const required = items.reduce((width, { label }) => width + [...label].length + 2, -2);
    const clipped = required > end - x;
    for (const { label, color } of items) {
      const width = [...label].length;
      if (x + width > end - (clipped ? 3 : 0)) {
        break;
      }
      print(term, x, y + 1, label, color, "panel");
      x += width + 2;
    }
    if (clipped && x < end) {
      print(term, x, y + 1, "…", "dim", "panel");
    }
  }

  function pointedCell(area: Rect, origin: Point): Point | undefined {
    if (!pointer || !contains(area, pointer)) {
      return;
    }
    return { x: origin.x + pointer.x - area.x, y: origin.y + pointer.y - area.y };
  }

  function hoverMessages(area: Rect, origin: Point): string[] {
    const point = pointedCell(area, origin);
    const { location } = game.state;
    if (!point || !isInBounds(location, point)) {
      return [];
    }
    const coordinates = dev ? text.t("ui.world.cursor", { x: point.x, y: point.y }) : undefined;
    const index = cellIndex(point, location.width);
    const visible = game.isVisible(point);
    const tile = tileAt(content, location, point);
    const surface: string[] = [];
    if (visible) {
      if (smokeDensity(location.smoke?.[index], game.state.core.time) > 0) {
        surface.push(text.t("ui.world.surface.smoke"));
      } else if (location.soot?.[index]) {
        surface.push(text.t("ui.world.surface.soot"));
      }
      const stain = location.blood?.[index];
      if (stain && tile?.stainSurface) {
        const key =
          tile.stainSurface === "wall"
            ? "stained"
            : stain.amount >= BLOOD_POOL_MIN
              ? "pool"
              : stain.amount === 1
                ? "drop"
                : "drops";
        surface.push(text.t(`ui.world.surface.${key}`));
      }
    }
    const lines = (hint?: string, details = coordinates) =>
      [[hint, ...surface].filter(Boolean).join(" · ") || undefined, details].filter(
        (line): line is string => line !== undefined,
      );
    if (location.explored[cellIndex(point, location.width)] !== 1) {
      return lines();
    }
    if (visible) {
      const id = game.actorAt(point);
      const entity = id === undefined ? undefined : location.entities[id];
      const top = itemsOnFloor(location, point)[0];
      const transition = exitAt(location, point);
      const corpse = Object.values(location.corpses ?? {})
        .reverse()
        .find(({ position }) => position.x === point.x && position.y === point.y);
      if (!entity && corpse) {
        const name =
          creatureTemplate(content, corpse.templateId)?.nameKey ?? "creature.unknown.name";
        const item = top && content.items?.[top.templateId]?.nameKey;
        const key = corpse.charred ? "charredCorpse" : "corpse";
        return lines(
          text.t(`ui.world.${key}${item ? "Loot" : ""}`, item ? { name, item } : { name }),
        );
      }
      if (!entity && !top && transition) {
        const name =
          game.state.core.world?.locations[transition.destination]?.nameKey ??
          `${transition.destination}.name`;
        return lines(text.t("ui.world.exitHover", { kind: `ui.exit.${transition.kind}`, name }));
      }
      const name =
        creatureTemplate(content, entity?.templateId)?.nameKey ??
        (top && content.items?.[top.templateId]?.nameKey) ??
        (() => {
          const door = doorAt(location, point);
          const object = objectAt(location, point)?.object ?? (door?.locked && door.interaction);
          return object ? content.objects?.[object]?.nameKey : undefined;
        })() ??
        tile?.nameKey;
      if (name) {
        const hostile = id !== undefined && isThreat(id);
        const hp = entity?.health?.hp;
        const max = entity && maximumHealth(content, entity);
        let hint = text.t(hostile ? "ui.world.hoverHostile" : "ui.world.hover", { name });
        const hero = location.entities[game.state.core.playerId];
        const trained = hero && hasPerk(content, hero, "trainedEye");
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
        const injuries = entity
          ? woundsOf(content, entity).map(({ profile }) => text.t(profile.hintKey))
          : [];
        const details = (value: string | undefined) =>
          [intent, ...injuries, value].filter(Boolean).join(" · ") || undefined;
        if (dev && id !== undefined) {
          const { x, y } = point;
          return lines(
            hint,
            details(
              hp === undefined || max === undefined
                ? text.t("ui.world.cursorId", { x, y, id })
                : text.t("ui.world.cursorActor", { x, y, id, hp, max }),
            ),
          );
        }
        return lines(hint, details(coordinates));
      }
    }
    const name = tile?.nameKey;
    return lines(name && text.t("ui.world.hoverExplored", { name }));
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
    isAwaitingNotice() {
      return !!playback || pendingNotices.length > 0;
    },
    actorUnderPointer() {
      const point = viewport && viewOrigin && pointedCell(viewport, viewOrigin);
      return point && game.actorAt(point);
    },
    onExit() {
      pointer = undefined;
      viewport = undefined;
      cancelNoticePulse?.();
      cancelNoticePulse = undefined;
      animatedNotice = undefined;
      stopCriticalPulse?.();
      stopCriticalPulse = undefined;
      criticalPulse = 0;
      shotVersion += 1;
      tracer = undefined;
      blastVersion += 1;
      playback = undefined;
    },
    isInteractionTop() {
      return !!interactionScreen && stack.isTop(interactionScreen.screen);
    },
    onReveal: syncInteraction,
    onEnter() {
      if (!game.state.location.entities[game.state.core.playerId]) {
        syncLog();
        stack.replace(createDeathScreen(stack, text, messages, onLoad));
      } else {
        syncInteraction();
      }
    },
    onAction(action) {
      if (playback) {
        return;
      }
      if (pendingNotices.length > 0) {
        if (action.type === "wait" && !action.repeat) {
          pendingNotices.shift();
          updateNotice();
          suppressRepeat = true;
        }
        return;
      }
      if (suppressRepeat && (action.type === "move" || action.type === "wait")) {
        if (action.repeat) {
          return;
        }
        suppressRepeat = false;
      }
      if (action.type === "cancel") {
        if (aiming) {
          aiming = undefined;
        } else if (onPause) {
          onPause();
        } else {
          stack.pop();
        }
      } else if (action.type === "aimAttack") {
        aiming = "attack";
      } else if (action.type === "openJournal") {
        stack.push(createJournalScreen(stack, game, content, text));
      } else if (action.type === "talk") {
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
      } else if (action.type === "focusAttack") {
        windUp();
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
        stack.push(createLogScreen(stack, text, messages, logColor));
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
          const position = game.state.location.entities[actor]?.position;
          const target = position ? game.actorAt(step(position, action.direction)) : undefined;
          if (target === undefined) {
            reject("command.noTarget");
            return;
          }
          command = { type: manual === "windup" ? "aim" : "attack", actor, target };
        } else {
          command = resolveBump(game.state, content, game.actorAt, actor, action.direction);
        }
        submit(command);
      }
    },
    render(term) {
      const statusY = term.rows - VERTICAL_INSET - STATUS_ROWS;
      const width = term.cols - 2 * HORIZONTAL_INSET;
      const mapY = VERTICAL_INSET + LOG_ROWS;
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
      const { core } = game.state;
      const location = playback?.frame.location ?? game.state.location;
      const areaTitle = text.t(
        core.world?.locations[location.id]?.nameKey ?? `${location.id}.name`,
      );
      titledFrame(term, { x: 0, y: 0, width: term.cols, height: term.rows }, areaTitle, "", "hero");
      fill(term, { x: HORIZONTAL_INSET, y: VERTICAL_INSET, width, height: LOG_ROWS }, "panel");
      const hero = location.entities[core.playerId];
      if (hero?.position) {
        camera = followCamera(camera, location, area, hero.position);
      }
      const origin = aimFocus
        ? followCamera(camera, location, area, aimFocus)
        : (camera ?? { x: 0, y: 0 });
      viewOrigin = origin;
      const notice = pendingNotices[0];
      const opacity = notice ? NOTICE_MAP_OPACITY : 1;
      drawMap(term, area, origin, opacity);
      if (tracer) {
        for (const shot of tracer.shots) {
          const index = Math.min(
            shot.trajectory.length - 1,
            Math.floor(shot.trajectory.length * tracer.progress),
          );
          for (const point of shot.trajectory.slice(Math.max(0, index - 1), index + 1)) {
            const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
            if (game.isVisible(point) && contains(area, cell)) {
              term.put(cell.x, cell.y, "∙", "warn", undefined, opacity);
            }
          }
        }
      }
      drawShockwave(term, area, origin, opacity);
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
              ...(transition ? [text.t("ui.world.travel")] : []),
              ...(playback ? [] : hoverMessages(area, origin)),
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
            mapY - hints.length + row,
            hint,
            aiming || (transition && row === 0) ? "text" : "dim",
            "panel",
            messageWidth,
          );
        });
      }

      drawStatus(term, { x: HORIZONTAL_INSET, y: statusY, width, height: STATUS_ROWS });
    },
  };
}
