import type { Translator } from "../i18n";
import { step } from "../sim/core/geometry";
import type { Point } from "../sim/core/geometry";
import { cellIndex, cellPoint } from "../sim/core/grid";
import type { Game } from "../sim/game";
import type { ContentRegistry } from "../sim/templates";
import type { IncidentTimeline } from "../sim/world/generators/containment";
import type { DungeonPreviewFloor } from "../sim/world/generators/preview";
import type { Screen, ScreenStack } from "../ui/screens/screen-stack";
import { terrainGlyph } from "../ui/screens/terrain-glyph";
import { staffLabel } from "../ui/script-text";
import type { ColorId, PointerCell, Terminal } from "../ui/terminal";
import { isColorId } from "../ui/theme";
import { contains, titledFrame } from "../ui/widgets/box";
import type { Rect } from "../ui/widgets/box";
import { print } from "../ui/widgets/text";
import { dungeonProjection } from "./dungeon-projection";

export interface IncidentPlaybackClock {
  readonly now: () => number;
  readonly animate?: (
    duration: number,
    paint: (value: number | undefined) => void,
    loop?: boolean,
  ) => () => void;
}

const TURN_MS = 125;
const speeds = [1, 4, 12] as const;
const actorColors = {
  staff: "neutral",
  guard: "tech",
  intruder: "hostile",
  scavenger: "dim",
} as const;

export function createContainmentReplayScreen(
  stack: ScreenStack,
  content: ContentRegistry,
  text: Translator,
  game: Game,
  floor: DungeonPreviewFloor,
  timeline: IncidentTimeline,
  clock: IncidentPlaybackClock,
): Screen {
  const { frames, breaches } = timeline;
  const grid = floor.definition.source;
  const terrainGrid = { ...grid, tiles: timeline.tiles };
  const at = (point: Point) => cellIndex(point, grid.width);
  const toPoint = (cell: number) => cellPoint(cell, grid.width);
  const chapters = frames.flatMap(({ phase }, index) =>
    phase !== frames[index - 1]?.phase ? [index] : [],
  );
  let center = toPoint(breaches[0]!);
  let fit = false;
  let index = 0;
  let speed = 0;
  let elapsed = 0;
  let last = 0;
  let playing = false;
  let cancelAnimation: (() => void) | undefined;
  let slider: Rect | undefined;
  let button: Rect | undefined;
  let pointer: PointerCell | undefined;

  function pause(): void {
    playing = false;
    cancelAnimation?.();
    cancelAnimation = undefined;
  }

  function seek(target: number): void {
    pause();
    elapsed = 0;
    index = Math.max(0, Math.min(target, frames.length - 1));
  }

  function duration(): number {
    const acceleration = frames[index]?.phase === "aftermath" ? 4 : 1;
    return TURN_MS / (speeds[speed]! * acceleration);
  }

  function toggle(): void {
    if (playing) {
      pause();
      return;
    }
    if (index === frames.length - 1) {
      seek(0);
    }
    if (!clock.animate) {
      seek(index + 1);
      return;
    }
    playing = true;
    last = clock.now();
    const cancel = clock.animate(
      1000,
      (value) => {
        if (!playing) {
          return;
        }
        if (value === undefined) {
          pause();
          stack.requestRender();
          return;
        }
        const now = clock.now();
        elapsed += Math.min(250, now - last);
        last = now;
        while (index < frames.length - 1 && elapsed >= duration()) {
          elapsed -= duration();
          index += 1;
        }
        if (index === frames.length - 1) {
          pause();
        }
        stack.requestRender();
      },
      true,
    );
    if (playing) {
      cancelAnimation = cancel;
    } else {
      cancel();
    }
  }

  function chapter(direction: number): void {
    const target =
      direction < 0
        ? chapters.filter((position) => position < index).at(-1)
        : chapters.find((position) => position > index);
    seek(target ?? (direction < 0 ? 0 : frames.length - 1));
  }

  function drawMap(term: Terminal, viewport: Rect): void {
    const frame = frames[index]!;
    const progress = playing ? Math.min(0.999, elapsed / duration()) : 0.999;
    const animation = progress * frame.visuals.length;
    const action = playing ? frame.visuals[Math.floor(animation)] : undefined;
    const actors = action?.actors ?? frame.actors;
    const scorched = new Set(action?.soot ?? frame.soot);
    const view = dungeonProjection(viewport, grid, fit, center, false);
    if (!fit) {
      center = view.center;
    }
    const doors = new Set(frame.openDoors);
    const tile = (point: Point) => {
      const cell = at(point);
      const door = doors.has(cell) && floor.doors[cell];
      const id = door ? door.openTile : (floor.doors[cell]?.closedTile ?? timeline.tiles[cell]);
      return id === undefined ? undefined : content.tiles[id];
    };
    const plotted = new Map<number, { ch: string; color: ColorId }>();
    const plot = (point: Point, ch: string, color: ColorId) => {
      const pixel = view.toPixel(point);
      if (pixel.x >= 0 && pixel.y >= 0 && pixel.x < view.area.width && pixel.y < view.area.height) {
        plotted.set(pixel.y * view.area.width + pixel.x, { ch, color });
      }
    };
    for (const body of action?.bodies ?? frame.bodies) {
      plot(toPoint(body), "†", "danger");
    }
    for (const actor of actors) {
      plot(
        toPoint(actor.cell),
        content.creatures[actor.template]?.glyph?.ch ?? "?",
        actorColors[actor.side],
      );
    }
    for (const front of frame.activeFronts) {
      if (!frames[index - 1]?.activeFronts.includes(front)) {
        plot(toPoint(breaches[front]!), "!", "warn");
      }
    }
    const visual = action?.visual;
    const phase = animation - Math.floor(animation);
    if (visual?.kind === "shot") {
      const trajectory = visual.shot.trajectory;
      const shot = trajectory[Math.floor(phase * trajectory.length)];
      if (shot) {
        plot(shot, "•", "warn");
      }
    } else if (visual?.kind === "blast") {
      for (const point of visual.ring) {
        plot(point, "✹", "warn");
      }
    } else if (visual?.kind === "special") {
      for (const point of visual.cells) {
        plot(point, "✦", "danger");
      }
    }
    for (let y = 0; y < view.area.height; y += 1) {
      for (let x = 0; x < view.area.width; x += 1) {
        const overlay = plotted.get(y * view.area.width + x);
        if (overlay) {
          term.put(view.area.x + x, view.area.y + y, overlay.ch, overlay.color);
          continue;
        }
        const { left, top } = view.bounds({ x, y });
        const point = { x: left, y: top };
        const terrain = tile(point);
        if (terrain) {
          const color = scorched.has(at(point)) ? "soot" : terrain.glyph?.fg;
          const glyph = terrainGlyph(content, terrainGrid, point, terrain, () => true, tile);
          term.put(
            view.area.x + x,
            view.area.y + y,
            glyph ?? " ",
            isColorId(color) ? color : "floor",
          );
        }
      }
    }
    const pixel = pointer && view.toPixelUnder(pointer);
    if (pixel) {
      const { left, right, top, bottom } = view.bounds(pixel);
      const actor = actors.find(({ cell }) => {
        const { x, y } = toPoint(cell);
        return x >= left && x < right && y >= top && y < bottom;
      });
      const nameKey = actor && content.creatures[actor.template]?.nameKey;
      const name = actor?.staff
        ? staffLabel(text, content, game.state, actor.staff)
        : nameKey && text.t(nameKey);
      if (name) {
        print(term, 2, 4, name, "text", undefined, term.cols - 4);
      }
    }
  }

  return {
    acceptsTab: true,
    onCover: pause,
    onExit: pause,
    onAction(action) {
      if (action.type === "cancel") {
        stack.pop();
      } else if (action.type === "wait") {
        toggle();
      } else if (action.type === "move") {
        if (action.direction === "west" || action.direction === "east") {
          seek(index + (action.direction === "east" ? 1 : -1));
        }
      } else if (action.type === "scrollText") {
        chapter(action.delta);
      } else if (action.type === "switchPanel") {
        speed = (speed + 1) % speeds.length;
        elapsed = 0;
      } else if (action.type === "confirm") {
        fit = !fit;
      } else if (action.type === "panCamera") {
        fit = false;
        center = step(center, action.direction);
      } else if (action.type === "pointer") {
        pointer = action.kind === "leave" ? undefined : action.cell;
        if (action.kind === "click" && button && contains(button, action.cell)) {
          toggle();
        } else if (
          slider &&
          ((action.kind === "click" && contains(slider, action.cell)) ||
            (action.kind === "move" && action.dragFrom && contains(slider, action.dragFrom)))
        ) {
          const offset = (action.cell.x - slider.x) / Math.max(1, slider.width - 1);
          seek(Math.round(offset * (frames.length - 1)));
        }
      }
    },
    render(term) {
      if (term.cols < 40 || term.rows < 13) {
        slider = button = undefined;
        return;
      }
      const frame = frames[index]!;
      const lastFrame = frames.at(-1)!;
      titledFrame(
        term,
        { x: 0, y: 0, width: term.cols, height: term.rows },
        text.t("dev.incident.title"),
      );
      print(
        term,
        2,
        1,
        text.t("dev.incident.status", {
          phase: `dev.incident.phase.${frame.phase}`,
          turn: frame.turn,
          end: lastFrame.turn,
        }),
        "hero",
        undefined,
        term.cols - 4,
      );
      print(
        term,
        2,
        2,
        text.t("dev.incident.tally", {
          aboard: frame.actors.filter(({ side }) => side === "staff" || side === "guard").length,
          rescued: frame.evacuated,
          fallen: frame.fallen,
        }),
        "dim",
        undefined,
        term.cols - 4,
      );
      const control = text.t(playing ? "dev.incident.pause" : "dev.incident.play");
      button = { x: 2, y: 3, width: control.length, height: 1 };
      print(term, button.x, button.y, control, "hero", "selection", term.cols - 4);
      print(
        term,
        button.x + button.width + 2,
        3,
        text.t("dev.incident.speed", { speed: speeds[speed]! }),
        "tech",
      );
      if (frame.wave) {
        print(
          term,
          button.x + button.width + 8,
          3,
          text.t("dev.incident.wave", {
            wave: frame.wave,
            waves: frame.waves,
            total: frame.spawnedIntruders,
          }),
          "dim",
        );
      }
      drawMap(term, { x: 2, y: 5, width: term.cols - 4, height: term.rows - 9 });
      slider = { x: 2, y: term.rows - 4, width: term.cols - 4, height: 1 };
      const offset = (position: number) =>
        Math.round((position * (slider!.width - 1)) / Math.max(1, frames.length - 1));
      const milestones = new Set(chapters.map(offset));
      const thumb = offset(index);
      for (let x = 0; x < slider.width; x += 1) {
        term.put(
          slider.x + x,
          slider.y,
          x === thumb ? "█" : milestones.has(x) ? "◆" : "─",
          x <= thumb ? "tech" : "dim",
        );
      }
      print(
        term,
        2,
        term.rows - 3,
        text.t("dev.incident.controls.time"),
        "dim",
        undefined,
        term.cols - 4,
      );
      print(
        term,
        2,
        term.rows - 2,
        text.t("dev.incident.controls.map"),
        "dim",
        undefined,
        term.cols - 4,
      );
    },
  };
}
