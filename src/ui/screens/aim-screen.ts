import type { Translator } from "../../i18n";
import type { BodyCommand, ThrowCommand, UsePsiCommand } from "../../sim/commands/command";
import type { Direction, Point } from "../../sim/core/geometry";
import { bresenhamLine, chebyshevDistance, step } from "../../sim/core/geometry";
import { isInBounds } from "../../sim/core/grid";
import type { CommandResult, Game } from "../../sim/game";
import { blastRings } from "../../sim/rules/blast";
import { TICKS_PER_SECOND } from "../../sim/core/time";
import { throwPath } from "../../sim/rules/devices";
import {
  aimedRange,
  attackProfile,
  effectiveRange,
  effectiveStats,
  FAR_SHOT,
  farShotLimit,
  meleeWeapon,
  shotsPerAction,
} from "../../sim/rules/combat";
import { heldGun } from "../../sim/rules/items";
import { lineOfFire, shootsFromCover } from "../../sim/rules/line-of-fire";
import { areHostile } from "../../sim/rules/relations";
import { hasLineOfSight, tileAt } from "../../sim/rules/terrain";
import { bodyZones } from "../../sim/rules/wounds";
import type { PsiAbilityId } from "../../sim/state/effects";
import type { ItemInstance } from "../../sim/state/items";
import type { ContentRegistry, PsiAbility } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { print, shortcut } from "../widgets/text";
import type { ColorId, Terminal } from "../terminal";
import { markPath, somethingAt } from "../path-mark";
import type { Screen, ScreenStack } from "./screen-stack";

export interface ThrowChoice {
  readonly item: Readonly<ItemInstance>;
  readonly nameKey: string;
  readonly range: number;
  /** A grenade from the belt goes off where it lands. */
  readonly mode?: "impact";
}

const AROUND: readonly Point[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
];

interface AimOptions {
  readonly stack: ScreenStack;
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
  readonly setFocus: (point: Point | undefined) => void;
  readonly setPointer?: (point: Point | undefined) => void;
  readonly view: () =>
    { readonly area: Rect; readonly origin: Point; readonly log: Rect } | undefined;
  readonly submit: (command: BodyCommand | UsePsiCommand | ThrowCommand) => CommandResult;
  readonly psi?: { readonly id: PsiAbilityId; readonly ability: PsiAbility };
  readonly melee?: boolean;
  readonly thrown?: ThrowChoice;
  readonly zonesFirst?: boolean;
}

export function createAimScreen({
  stack,
  game,
  content,
  text,
  setFocus,
  setPointer,
  view,
  submit,
  psi,
  thrown,
  melee = false,
  zonesFirst = false,
}: AimOptions): Screen {
  const player = game.state.core.playerId;
  let cursor: Point | undefined;
  let fireButton: Rect | undefined;
  let rejection: string | undefined;
  let zonesOpen = zonesFirst;
  let zoneIndex = 0;
  let zoneLabels: { readonly index: number; readonly rect: Rect }[] = [];

  function targets() {
    const { entities } = game.state.location;
    const hero = entities[player];
    const from = hero?.position;
    if (!hero || !from) {
      return [];
    }
    return Object.values(entities)
      .flatMap((entity) => {
        if (
          entity.id === player ||
          !entity.actor ||
          !entity.health ||
          !entity.position ||
          (melee && chebyshevDistance(from, entity.position) !== 1) ||
          !game.isVisible(entity.position) ||
          !areHostile(content, hero, entity, game.state.core, game.state.location.entities)
        ) {
          return [];
        }
        return [
          {
            id: entity.id,
            point: entity.position,
          },
        ];
      })
      .sort(
        (a, b) =>
          chebyshevDistance(from, a.point) - chebyshevDistance(from, b.point) || a.id - b.id,
      );
  }

  /**
   * A charge that bursts starts aimed at the nearest enemy in reach, or else just past its own
   * blast, so that Enter pressed at once never throws it at the feet.
   */
  function clearLanding(): Point | undefined {
    const from = game.state.location.entities[player]?.position;
    const radius = thrown && content.items?.[thrown.item.templateId]?.explosion?.radius;
    if (!thrown || !from || !radius) {
      return;
    }
    const enemy = targets().find(
      ({ point }) =>
        chebyshevDistance(from, point) > radius && chebyshevDistance(from, point) <= thrown.range,
    );
    if (enemy) {
      return enemy.point;
    }
    const location = game.state.location;
    // In the dark the cell may be unseen: a throw can still go there.
    const open = (point: Point) =>
      isInBounds(location, point) && !!tileAt(content, location, point)?.passable;
    const reach = Math.min(thrown.range, radius + 1);
    for (let distance = reach; distance > radius; distance -= 1) {
      for (const direction of AROUND) {
        const point = { x: from.x + direction.x * distance, y: from.y + direction.y * distance };
        const landing =
          open(point) && throwPath(content, location, from, point, thrown.item).at(-1);
        if (landing && chebyshevDistance(from, landing) === distance) {
          return landing;
        }
      }
    }
    return;
  }

  function select(point: Point): void {
    if (isInBounds(game.state.location, point)) {
      cursor = point;
      zoneIndex = 0;
      rejection = undefined;
      setFocus(point);
    }
  }

  function cycle(delta: -1 | 1): void {
    const choices = targets();
    const selected = cursor;
    const index = selected
      ? choices.findIndex(({ point }) => chebyshevDistance(point, selected) === 0)
      : -1;
    const next =
      index < 0
        ? delta > 0
          ? 0
          : choices.length - 1
        : (index + delta + choices.length) % choices.length;
    const target = choices[next];
    if (target) {
      select(target.point);
    }
  }

  function send(command: BodyCommand | UsePsiCommand | ThrowCommand): void {
    const result = submit(command);
    rejection = result.ok ? undefined : result.reason;
  }

  function woundTarget() {
    const { location } = game.state;
    const hero = location.entities[player];
    const from = hero?.position;
    const id = cursor && game.actorAt(cursor);
    const target = id === undefined ? undefined : location.entities[id];
    if (
      !hero ||
      !from ||
      !target?.position ||
      target.id === player ||
      !game.isVisible(target.position)
    ) {
      return;
    }
    const distance = chebyshevDistance(from, target.position);
    if (melee && distance === 1) {
      return { hero, target, distance, weapon: meleeWeapon(content, hero) };
    }
    const gun = !melee && heldGun(content, hero);
    if (!gun || distance > aimedRange(gun.template.weapon)) {
      return;
    }
    const weapon = gun.template.weapon;
    const { impact } = lineOfFire(content, location, game.actorAt, from, target.position);
    if (
      !content.items?.[weapon.ammo]?.explosion &&
      impact.kind === "actor" &&
      impact.target === id
    ) {
      return { hero, target, distance, weapon };
    }
  }

  /** Whether Enter will aim and not shoot yet. */
  function steadies(): boolean {
    const selection = zonesOpen && !melee ? woundTarget() : undefined;
    const from = selection?.hero.position;
    return (
      !!selection &&
      !!from &&
      selection.hero.combat?.aim?.target !== selection.target.id &&
      !shootsFromCover(content, game.state.location, from, selection.target.position!)
    );
  }

  function fire(): void {
    if (!cursor) {
      return;
    }
    if (psi) {
      send({ type: "usePsi", actor: player, ability: psi.id, target: cursor });
    } else if (thrown) {
      send({
        type: "throw",
        actor: player,
        item: thrown.item.id,
        target: cursor,
        ...(thrown.mode && { mode: thrown.mode }),
      });
    } else if (zonesOpen || melee) {
      const selection = woundTarget();
      const zones = selection ? bodyZones(content, selection.target) : [];
      const zone = zones.length > 1 ? zones[zoneIndex]?.id : undefined;
      if (!selection || !zone) {
        rejection = "command.invalidZone";
        return;
      }
      if (steadies()) {
        // A called shot needs a steady hand first: one turn to aim, the next one to shoot.
        send({ type: "aim", actor: player, target: selection.target.id });
        return;
      }
      send({ type: melee ? "attack" : "fire", actor: player, target: selection.target.id, zone });
    } else {
      send({ type: "fire", actor: player, target: cursor });
    }
  }

  return {
    transparent: true,
    onEnter() {
      const initial =
        (thrown ? clearLanding() : targets()[0]?.point) ??
        game.state.location.entities[player]?.position;
      if (initial) {
        select(initial);
      }
    },
    onExit() {
      setFocus(undefined);
    },
    onAction(action) {
      if (action.type === "pointer") {
        setPointer?.(action.kind === "leave" ? undefined : action.cell);
      }
      if (action.type === "cancel") {
        if (zonesOpen && !melee) {
          zonesOpen = false;
          rejection = undefined;
        } else {
          stack.pop();
        }
      } else if (action.type === "aimZone" && !psi && !melee && !thrown) {
        zonesOpen = !zonesOpen;
        rejection = undefined;
      } else if (action.type === "move" && zonesOpen) {
        // Each part of the body stands on its own side of the target and is picked by that key.
        const selection = woundTarget();
        const zones = selection ? bodyZones(content, selection.target) : [];
        const index = zones.findIndex(({ side }) => side === action.direction);
        if (index >= 0) {
          zoneIndex = index;
          rejection = undefined;
        }
      } else if (action.type === "move" && cursor) {
        select(step(cursor, action.direction));
      } else if (action.type === "cycleTarget") {
        cycle(action.delta);
      } else if (action.type === "confirm") {
        fire();
      } else if (action.type === "focusAttack" && cursor && !psi && !thrown) {
        const target = game.actorAt(cursor);
        if (target !== undefined && target !== player && game.isVisible(cursor)) {
          send({ type: "aim", actor: player, target });
        } else {
          rejection = "command.noTarget";
        }
      } else if (action.type === "reload" && !psi && !melee && !thrown) {
        send({ type: "reload", actor: player });
      } else if (
        action.type === "pointer" &&
        (action.kind === "click" || (action.kind === "move" && action.shift && !action.dragFrom))
      ) {
        const label =
          action.kind === "click"
            ? zoneLabels.find(({ rect }) => contains(rect, action.cell))
            : undefined;
        if (label) {
          zoneIndex = label.index;
          rejection = undefined;
          return;
        }
        if (action.kind === "click" && fireButton && contains(fireButton, action.cell)) {
          fire();
          return;
        }
        const camera = view();
        if (camera && contains(camera.area, action.cell)) {
          select({
            x: camera.origin.x + action.cell.x - camera.area.x,
            y: camera.origin.y + action.cell.y - camera.area.y,
          });
        }
      }
    },
    render(term) {
      const camera = view();
      const { location } = game.state;
      const hero = location.entities[player];
      const equipped = hero && heldGun(content, hero);
      const from = hero?.position;
      fireButton = undefined;
      zoneLabels = [];
      if (!camera || !cursor || !from || !hero) {
        return;
      }
      const { area, origin, log } = camera;
      const range =
        thrown?.range ??
        (psi && psi.ability.aim.kind !== "self"
          ? psi.ability.aim.range
          : melee
            ? 1
            : equipped && farShotLimit(equipped.template.weapon));
      if (range === undefined) {
        return;
      }
      const distance = chebyshevDistance(from, cursor);
      // The reticle tells what kind of shot there is: white for a called one, gray for a plain
      // one, dark gray where a hit is a matter of luck.
      let reticle: ColorId = "hero";
      const paint = (point: Point, ch: string, end: boolean, boundary = false) => {
        const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
        if (contains(area, cell)) {
          markPath(
            term,
            cell.x,
            cell.y,
            ch,
            psi ? "psi" : boundary ? "warn" : end ? reticle : "dim",
            somethingAt(game, point),
          );
        }
      };

      const plainRange = !psi && !thrown && !melee ? equipped?.template.weapon.range : undefined;
      let caption = text.t("ui.aim.distance", { distance, range: plainRange ?? range });
      if (distance > range) {
        caption = text.t("command.outOfRange");
      } else if (thrown) {
        const path = throwPath(content, location, from, cursor, thrown.item);
        const template = content.items?.[thrown.item.templateId];
        const effect = template?.throwable?.effect;
        if ((effect?.kind === "blast" || effect?.kind === "mine") && template?.explosion) {
          const radius = template.explosion.radius;
          const rings = blastRings(content, location, path.at(-1)!, radius);
          caption =
            effect.kind === "mine"
              ? text.t("ui.aim.throwMine", { radius })
              : thrown.mode
                ? text.t("ui.aim.throwImpact", { radius })
                : text.t("ui.aim.throwBlast", {
                    radius,
                    seconds: effect.duration / TICKS_PER_SECOND,
                  });
          for (const point of rings.flat()) {
            const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
            if (contains(area, cell) && game.isVisible(point)) {
              term.tint({ ...cell, width: 1, height: 1 }, [
                { color: "warn", opacity: 0.24, backgroundOnly: true },
              ]);
            }
          }
          if (rings.some((ring) => ring.some(({ x, y }) => x === from.x && y === from.y))) {
            caption += text.t("ui.aim.blastRisk");
          }
        }
        for (const [index, point] of path.slice(1).entries()) {
          if (game.isVisible(point)) {
            const landing = index === path.length - 2;
            paint(point, landing ? "×" : "·", landing);
          }
        }
        if (path.length === 1) {
          paint(from, "×", true);
        }
      } else if (distance > 0 && psi) {
        if (
          hasLineOfSight(from, cursor, (point) => !tileAt(content, location, point)?.transparent)
        ) {
          for (const point of bresenhamLine(from, cursor).slice(1, -1)) {
            if (game.isVisible(point)) {
              paint(point, "·", false);
            }
          }
        } else {
          caption = text.t("command.psiBlocked");
        }
      } else if (distance > 0 && equipped && !melee) {
        const trace = lineOfFire(content, location, game.actorAt, from, cursor);
        const weapon = equipped.template.weapon;
        const focus = hero.combat?.aim;
        const target = trace.impact.kind === "actor" ? trace.impact.target : undefined;
        const reach = effectiveRange(
          effectiveStats(content, hero),
          weapon,
          focus && focus.target === target ? focus.stacks : 0,
        );
        const far = distance > weapon.range;
        const called =
          target !== undefined &&
          distance <= aimedRange(weapon) &&
          !content.items?.[weapon.ammo]?.explosion;
        reticle = far ? "faint" : called ? "hero" : "dim";
        // Past the range there is no line: the bullet goes where it goes.
        for (const point of far ? [] : trace.trajectory) {
          if (game.isVisible(point)) {
            const boundary = chebyshevDistance(from, point) === reach;
            paint(point, boundary ? "|" : "·", false, boundary);
          }
        }
        const { impact } = trace;
        if (impact.kind === "actor" && game.silhouetteAt(impact.position)) {
          paint(impact.position, "×", true);
          caption = text.t("ui.aim.silhouette");
        } else if (far && impact.kind === "cell") {
          caption = text.t("ui.aim.tooFarCell");
        } else if (game.isVisible(impact.position)) {
          paint(impact.position, "×", true);
          const explosion = content.items?.[equipped.template.weapon.ammo]?.explosion;
          if (explosion) {
            const { radius } = explosion;
            const tile = tileAt(content, location, impact.position)?.nameKey;
            caption =
              impact.kind === "terrain"
                ? text.t("ui.aim.blastWall", { name: tile ?? "ui.aim.obstacle", radius })
                : text.t("ui.aim.blast", { radius });
            if (
              blastRings(content, location, impact.position, radius).some((ring) =>
                ring.some(({ x, y }) => x === from.x && y === from.y),
              )
            ) {
              caption += text.t("ui.aim.blastRisk");
            }
          } else if (impact.kind === "terrain") {
            const name = tileAt(content, location, impact.position)?.nameKey;
            caption = text.t("ui.aim.wall", { name: name ?? "ui.aim.obstacle" });
          } else if (impact.kind === "object") {
            const entity = location.entities[impact.target];
            const object = entity?.object && content.objects?.[entity.object];
            if (object) {
              caption = text.t("ui.aim.explosive", {
                name: object.nameKey,
                hp: entity?.health?.hp ?? 0,
              });
            }
          } else if (impact.kind === "actor" && far) {
            const defender = location.entities[impact.target];
            caption = text.t("ui.aim.tooFar", {
              name:
                creatureTemplate(content, defender?.templateId)?.nameKey ?? "creature.unknown.name",
              clean: FAR_SHOT.clean,
            });
          } else if (impact.kind === "actor") {
            const defender = location.entities[impact.target];
            if (defender?.health) {
              const { clean, graze, miss } = attackProfile(
                content,
                hero,
                defender,
                weapon,
                chebyshevDistance(from, impact.position),
              );
              caption = text.t("ui.aim.chance", {
                name:
                  creatureTemplate(content, defender.templateId)?.nameKey ??
                  "creature.unknown.name",
                clean,
                graze,
                miss,
              });
            }
          }
        }
      }
      paint(cursor, "⌖", true);
      fill(term, log, "panel");
      const left = log.x + 1;
      const row = log.y + 2;
      const shotWeapon = !psi && !thrown && !melee ? equipped?.template.weapon : undefined;
      const rounds =
        shotWeapon && equipped ? shotsPerAction(shotWeapon, equipped.item.loaded ?? 0) : undefined;
      const mode =
        shotWeapon && rounds !== undefined
          ? " · " +
            text.t((shotWeapon.burst ?? 1) > 1 ? "ui.aim.burst" : "ui.aim.singleShot", {
              size: shotWeapon.burst ?? 1,
              count: rounds,
            })
          : "";
      print(
        term,
        left,
        log.y,
        psi
          ? text.t("ui.aim.psi", { ability: psi.ability.nameKey, x: cursor.x, y: cursor.y })
          : thrown
            ? text.t("ui.aim.thrownItem", { item: thrown.nameKey })
            : text.t(melee ? "ui.aim.melee" : "ui.aim.zoneCell", { x: cursor.x, y: cursor.y }) +
              mode,
        psi ? "psi" : "text",
        "panel",
        log.width - 2,
      );
      const detail = rejection
        ? text.t(rejection)
        : psi || melee || thrown || equipped?.item.loaded
          ? caption
          : text.t("command.emptyMagazine");
      if (!zonesOpen) {
        print(term, left, log.y + 1, detail, "text", "panel", log.width - 2);
      }
      const shortcutGap = 1;
      let x =
        shortcut(
          term,
          left,
          row,
          "↑ ↓ ← →",
          text.t(zonesOpen ? "ui.aim.zoneSelect" : "ui.aim.move"),
          "panel",
        ) + shortcutGap;
      x = shortcut(term, x, row, "T", text.t("ui.aim.cycle"), "panel") + shortcutGap;
      const fireStart = x;
      x = shortcut(
        term,
        x,
        row,
        "Enter",
        text.t(
          thrown
            ? "ui.aim.throw"
            : psi
              ? "ui.aim.cast"
              : melee
                ? "ui.aim.strike"
                : steadies()
                  ? "ui.aim.steady"
                  : "ui.aim.fire",
        ),
        "panel",
      );
      fireButton = { x: fireStart, y: row, width: x - fireStart, height: 1 };
      if (!psi && !melee && !thrown) {
        x = shortcut(term, x + shortcutGap, row, "R", text.t("ui.aim.reload"), "panel");
        if (!steadies()) {
          x = shortcut(term, x + shortcutGap, row, "B", text.t("ui.aim.focus"), "panel");
        }
      }
      shortcut(term, x + shortcutGap, row, "Esc", text.t("ui.aim.cancel"), "panel");
      if (zonesOpen) {
        const selection = woundTarget();
        const zones = selection ? bodyZones(content, selection.target) : [];
        if (!selection || zones.length === 0) {
          const gun = !melee && hero && heldGun(content, hero);
          print(
            term,
            left,
            log.y + 1,
            text.t(
              gun && distance > aimedRange(gun.template.weapon)
                ? "command.tooFarToAim"
                : "command.invalidZone",
            ),
            "text",
            "panel",
            log.width - 2,
          );
          return;
        }
        const { hero: shooter, target, weapon, distance: reach } = selection;
        const known = target.templateId && game.state.core.knownZones?.[target.templateId];
        const picked = zones[Math.min(zoneIndex, zones.length - 1)]!;
        const odds = attackProfile(content, shooter, target, weapon, reach, picked);
        print(
          term,
          left,
          log.y + 1,
          rejection
            ? text.t(rejection)
            : text.t("ui.aim.zoneOdds", { name: text.t(picked.nameKey), ...odds }),
          "text",
          "panel",
          log.width - 2,
        );
        zoneLabels = drawCompass(
          term,
          area,
          {
            x: area.x + target.position!.x - origin.x,
            y: area.y + target.position!.y - origin.y,
          },
          zones.map((zone, index) => {
            const weakness = zone.weakness && known?.includes(zone.id) ? zone.weakness : undefined;
            const { clean, graze } = attackProfile(content, shooter, target, weapon, reach, zone);
            return {
              index,
              side: zone.side ?? "east",
              label:
                zones.length === 1
                  ? text.t("ui.aim.zoneFixed", { name: text.t(zone.nameKey) })
                  : text.t("ui.aim.zoneLabel", { name: text.t(zone.nameKey), clean }),
              hint: [
                weakness && text.t(`ui.aim.trait.${weakness}`),
                zone.injury && text.t(`ui.aim.does.${zone.injury}`),
              ]
                .filter(Boolean)
                .join(" · "),
              weakness,
              picked: zone === picked,
              ...(zones.length > 1 && { odds: { clean, graze } }),
            };
          }),
          (x, y) => {
            const point = { x: origin.x + x - area.x, y: origin.y + y - area.y };
            return game.isVisible(point) && game.actorAt(point) !== undefined;
          },
        );
      }
    },
  };
}

interface CompassZone {
  readonly index: number;
  readonly side: Direction;
  readonly label: string;
  readonly hint: string;
  readonly weakness?: "armored" | "weak";
  readonly picked: boolean;
  /** Shares of a clean hit and of a graze, in percent; the rest is a miss. */
  readonly odds?: { readonly clean: number; readonly graze: number };
}

const arrows: Readonly<Record<Direction, string>> = {
  north: "↑",
  south: "↓",
  east: "→",
  west: "←",
  northEast: "↗",
  northWest: "↖",
  southEast: "↘",
  southWest: "↙",
};

/** Lines from the target to a name: [dx, dy, character]. */
const links: Readonly<Record<Direction, readonly (readonly [number, number, string])[]>> = {
  north: [
    [0, -1, "│"],
    [0, -2, "│"],
    [0, -3, "│"],
  ],
  south: [
    [0, 1, "│"],
    [0, 2, "│"],
    [0, 3, "│"],
  ],
  east: [
    [2, 0, "─"],
    [3, 0, "─"],
  ],
  west: [
    [-2, 0, "─"],
    [-3, 0, "─"],
  ],
  northEast: [
    [1, -1, "╱"],
    [2, -2, "─"],
  ],
  northWest: [
    [-1, -1, "╲"],
    [-2, -2, "─"],
  ],
  southEast: [
    [1, 1, "╲"],
    [2, 2, "─"],
  ],
  southWest: [
    [-1, 1, "╱"],
    [-2, 2, "─"],
  ],
};

/** A thin line under the name: how much of it is a clean hit, a graze and a miss. */
function drawOdds(
  term: Terminal,
  { x, y, width }: Rect,
  { clean, graze }: { readonly clean: number; readonly graze: number },
  bright: boolean,
): void {
  for (let col = 0; col < width; col += 1) {
    const share = ((col + 0.5) / width) * 100;
    const color = share < clean ? "ok" : share < clean + graze ? "warn" : "faint";
    term.tint({ x: x + col, y, width: 1, height: 1 }, [
      { color, opacity: bright ? 0.95 : 0.55, backgroundOnly: true, band: [0.88, 1] },
    ]);
  }
}

/**
 * Names of the parts of the body around the target, each on its own side. The lines are drawn
 * first: the words lie over them and are never cut.
 */
function drawCompass(
  term: Terminal,
  area: Rect,
  at: Point,
  zones: readonly CompassZone[],
  occupied: (x: number, y: number) => boolean,
): { readonly index: number; readonly rect: Rect }[] {
  const inside = (x: number, y: number) => contains(area, { x, y });
  const ordered = [...zones].sort((a, b) => Number(a.picked) - Number(b.picked));
  for (const zone of ordered) {
    for (const [dx, dy, ch] of links[zone.side]) {
      // A line never hides anyone who stands in its way.
      if (inside(at.x + dx, at.y + dy) && !occupied(at.x + dx, at.y + dy)) {
        term.letter(at.x + dx, at.y + dy, ch, zone.picked ? "warn" : "faint");
      }
    }
  }
  const clampX = (x: number, width: number) =>
    Math.max(area.x, Math.min(area.x + area.width - width, x));
  const clampY = (y: number) => Math.max(area.y, Math.min(area.y + area.height - 1, y));
  const rects: { index: number; rect: Rect }[] = [];
  for (const zone of ordered) {
    const text = ` ${zone.label} ${arrows[zone.side]}`;
    const width = [...text].length + 1;
    const east = zone.side === "east" || zone.side === "northEast" || zone.side === "southEast";
    const west = zone.side === "west" || zone.side === "northWest" || zone.side === "southWest";
    const dy =
      { north: -4, south: 4, northEast: -2, northWest: -2, southEast: 2, southWest: 2 }[
        zone.side as string
      ] ?? 0;
    const near = zone.side === "east" || zone.side === "west" ? 4 : 3;
    const x = clampX(
      east ? at.x + near : west ? at.x - near - width + 1 : at.x - Math.floor(width / 2),
      width,
    );
    const y = clampY(at.y + dy);
    const edge =
      zone.weakness === "weak"
        ? "danger"
        : zone.weakness === "armored"
          ? "dim"
          : zone.picked
            ? "hero"
            : "faint";
    const back = zone.picked ? "selection" : "panel";
    term.put(x, y, "▌", edge, back);
    print(term, x + 1, y, text, zone.picked ? "hero" : "dim", back);
    if (zone.odds) {
      drawOdds(term, { x: x + 1, y, width: width - 1, height: 1 }, zone.odds, zone.picked);
    }
    rects.push({ index: zone.index, rect: { x, y, width, height: 1 } });
    if (zone.picked && zone.hint) {
      // Above the name at the top, under it everywhere else.
      const row = clampY(zone.side === "north" ? y - 1 : y + 1);
      const words = [...zone.hint].length;
      const from = west
        ? x + width - words
        : zone.side === "north" || zone.side === "south"
          ? x + Math.floor((width - words) / 2)
          : x + 1;
      const start = clampX(from, words);
      for (const [index, ch] of [...zone.hint].entries()) {
        term.put(start + index, row, ch, zone.weakness === "weak" ? "danger" : "text", "panel");
      }
    }
  }
  return rects;
}
