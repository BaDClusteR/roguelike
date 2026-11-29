import type { Translator } from "../../i18n";
import type { BodyCommand } from "../../sim/commands/command";
import type { Point } from "../../sim/core/geometry";
import { chebyshevDistance, step } from "../../sim/core/geometry";
import { isInBounds } from "../../sim/core/grid";
import type { CommandResult, Game } from "../../sim/game";
import { effectiveStats, rangedHitChance } from "../../sim/rules/combat";
import { heldGun } from "../../sim/rules/items";
import { lineOfFire } from "../../sim/rules/line-of-fire";
import { areHostile } from "../../sim/rules/relations";
import { tileAt } from "../../sim/rules/terrain";
import type { ContentRegistry } from "../../sim/templates";
import { creatureTemplate } from "../../sim/templates";
import type { Rect } from "../widgets/box";
import { contains, fill } from "../widgets/box";
import { print, shortcut } from "../widgets/text";
import type { Screen, ScreenStack } from "./screen-stack";

interface AimOptions {
  readonly stack: ScreenStack;
  readonly game: Game;
  readonly content: ContentRegistry;
  readonly text: Translator;
  readonly setFocus: (point: Point | undefined) => void;
  readonly view: () => { readonly area: Rect; readonly origin: Point } | undefined;
  readonly submit: (command: BodyCommand) => CommandResult;
}

export function createAimScreen({
  stack,
  game,
  content,
  text,
  setFocus,
  view,
  submit,
}: AimOptions): Screen {
  const player = game.state.core.playerId;
  let cursor: Point | undefined;
  let fireButton: Rect | undefined;
  let rejection: string | undefined;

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
          !game.isVisible(entity.position)
        ) {
          return [];
        }
        return [
          { id: entity.id, point: entity.position, hostile: areHostile(content, hero, entity) },
        ];
      })
      .sort(
        (a, b) =>
          Number(b.hostile) - Number(a.hostile) ||
          chebyshevDistance(from, a.point) - chebyshevDistance(from, b.point) ||
          a.id - b.id,
      );
  }

  function select(point: Point): void {
    if (isInBounds(game.state.location, point)) {
      cursor = point;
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

  function send(command: BodyCommand): void {
    const result = submit(command);
    rejection = result.ok ? undefined : result.reason;
  }

  function fire(): void {
    if (cursor) {
      send({ type: "fire", actor: player, target: cursor });
    }
  }

  return {
    transparent: true,
    onEnter() {
      const initial = targets()[0]?.point ?? game.state.location.entities[player]?.position;
      if (initial) {
        select(initial);
      }
    },
    onExit() {
      setFocus(undefined);
    },
    onAction(action) {
      if (action.type === "cancel") {
        stack.pop();
      } else if (action.type === "move" && cursor) {
        select(step(cursor, action.direction));
      } else if (action.type === "cycleTarget") {
        cycle(action.delta);
      } else if (action.type === "confirm") {
        fire();
      } else if (action.type === "reload") {
        send({ type: "reload", actor: player });
      } else if (action.type === "pointer" && action.kind === "click") {
        if (fireButton && contains(fireButton, action.cell)) {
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
      if (!camera || !cursor || !from || !hero || !equipped) {
        return;
      }
      const { area, origin } = camera;
      const { range } = equipped.template.weapon;
      const distance = chebyshevDistance(from, cursor);
      const paint = (point: Point, ch: string, end: boolean) => {
        const cell = { x: area.x + point.x - origin.x, y: area.y + point.y - origin.y };
        if (contains(area, cell)) {
          term.put(cell.x, cell.y, ch, end ? "hero" : "dim", "selection");
        }
      };

      let caption = text.t("ui.aim.distance", { distance, range });
      if (distance > range) {
        caption = text.t("command.outOfRange");
      } else if (distance > 0) {
        const trace = lineOfFire(content, location, game.actorAt, from, cursor);
        for (const point of trace.trajectory) {
          if (game.isVisible(point)) {
            paint(point, "·", false);
          }
        }
        const { impact } = trace;
        if (game.isVisible(impact.position)) {
          paint(impact.position, "×", true);
          if (impact.kind === "terrain") {
            const name = tileAt(content, location, impact.position)?.nameKey;
            caption = text.t("ui.aim.wall", { name: name ?? "ui.aim.obstacle" });
          } else if (impact.kind === "actor") {
            const defender = location.entities[impact.target];
            if (defender?.health) {
              const chance = rangedHitChance(
                effectiveStats(content, hero),
                effectiveStats(content, defender),
                equipped.template.weapon,
                chebyshevDistance(from, impact.position),
              );
              caption = text.t("ui.aim.chance", {
                name:
                  creatureTemplate(content, defender.templateId)?.nameKey ??
                  "creature.unknown.name",
                chance,
              });
            }
          }
        }
      }
      paint(cursor, "⌖", true);
      fill(term, { x: 0, y: 0, width: term.cols, height: area.y }, "panel");
      print(
        term,
        1,
        0,
        text.t("ui.aim.cell", { x: cursor.x, y: cursor.y }),
        "text",
        "panel",
        term.cols - 2,
      );
      const detail = rejection
        ? text.t(rejection)
        : equipped.item.loaded
          ? caption
          : text.t("command.emptyMagazine");
      print(term, 1, 1, detail, "text", "panel", term.cols - 2);
      let x = shortcut(term, 1, 2, "↑ ↓ ← →", text.t("ui.aim.move"), "panel") + 3;
      x = shortcut(term, x, 2, "T", text.t("ui.aim.cycle"), "panel") + 3;
      const fireStart = x;
      x = shortcut(term, x, 2, "Enter", text.t("ui.aim.fire"), "panel");
      fireButton = { x: fireStart, y: 2, width: x - fireStart, height: 1 };
      x = shortcut(term, x + 3, 2, "R", text.t("ui.aim.reload"), "panel") + 3;
      shortcut(term, x, 2, "Esc", text.t("ui.aim.cancel"), "panel");
    },
  };
}
