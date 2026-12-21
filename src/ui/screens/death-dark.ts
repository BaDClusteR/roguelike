import type { Point } from "../../sim/core/geometry";
import { grain } from "../grain";
import { clamp01, rise, smoothNoise } from "../half-cells";
import type { ColorId, Terminal, Tint } from "../terminal";
import type { Rect } from "../widgets/box";
import { contains } from "../widgets/box";

/*
 * The end of the way below the ground: the very map the Courier has died on. The light that was
 * there gives up, the folds of the dark go over the floor, and then it looks back.
 */

export type LastLight = "lantern" | "lamps" | "none";

export interface DarkEnd {
  /** Since the scene began, in milliseconds. */
  readonly time: number;
  /** The place of the hero on the screen. */
  readonly hero: Point;
  readonly light: LastLight;
  /** Where the lantern shines from the hand. */
  readonly ahead: Point;
  /** Whether a cell of the screen is seen from the place of the hero. The others stay dark. */
  reaches(cell: Point): boolean;
}

const EYES = 9;
const EYE_TURN = 9000;

/** The light shrinks until then, and the lantern still holds on for a while after it. */
const FADED = 13600;
const LAST_GASP = 7000;

/** When there is no light left. Nothing may become brighter then: only the color goes away. */
export const lightsOut = (light: LastLight): number =>
  light === "none" ? 0 : light === "lamps" ? FADED : FADED + LAST_GASP;

/** Without light the colors leave the place slowly, and it never gets brighter than it was. */
const GREY = 0.85;
const DRAIN = 3500;

const stepped = (value: number) => Math.round(clamp01(value) * 32) / 32;

/** How much is still seen in a cell: light of the lantern or of the lamps, then faint folds. */
function seen({ time, hero, light, ahead }: DarkEnd, x: number, y: number) {
  const dx = x - hero.x;
  const dy = (y - hero.y) * 2;
  const away = Math.sqrt(dx * dx + dy * dy);
  const fade = light === "none" ? 1 : rise(time, 600, FADED);
  const out = time >= lightsOut(light);
  // In its last second the lantern blinks more and more.
  const dying = rise(time, lightsOut(light) - 1400, lightsOut(light));
  const flicker = grain(51, Math.floor(time / 110), 2) > 0.1 + fade * 0.35 + dying * 0.4 ? 1 : 0.35;
  let power = 0;
  if (out) {
    power = 0;
  } else if (light === "lantern") {
    const reach = (17 * (1 - fade) ** 1.4 + 2.2) * (0.85 + 0.15 * flicker);
    const along = dx * ahead.x + dy * ahead.y;
    const aside = Math.abs(dx * ahead.y - dy * ahead.x);
    const cone = along > 0 && aside < 2 + along * 0.55;
    power = clamp01(1 - away / (cone ? reach * 1.35 : reach * 0.6)) * flicker;
  } else if (light === "lamps") {
    // Lamps do not shrink: they tremble and go out all at once.
    power = clamp01(1.25 - away / 34) * (1 - fade) ** 0.8 * (0.6 + 0.4 * flicker);
  }
  const fold = smoothNoise(54, (x + time / 900) / 7, (y * 2 - time / 1500) / 5);
  const memory = clamp01(1 - away / 26) * (1 - fade * 0.45) * clamp01(fold * 2 - 0.4) * 0.5;
  return { power, memory, fade, flicker, out };
}

/** Covers a drawn map with the dark. The map itself stays as the world screen draws it. */
export function drawDark(term: Terminal, area: Rect, end: DarkEnd): void {
  const last = lightsOut(end.light);
  const grey = end.light === "none" ? GREY : GREY * stepped(rise(end.time, last, last + DRAIN));
  for (let y = area.y; y < area.y + area.height; y += 1) {
    for (let x = area.x; x < area.x + area.width; x += 1) {
      const { power, memory } = end.reaches({ x, y }) ? seen(end, x, y) : { power: 0, memory: 0 };
      if (grey > 0) {
        term.fade(x, y, grey);
      }
      const layers: Tint[] = [];
      const glow = end.light === "lantern" ? stepped(power * 0.6) : 0;
      if (glow > 0) {
        layers.push({ color: "lanternGlow", opacity: glow, backgroundOnly: true });
      }
      const dark = stepped(1 - Math.max(power ** 0.7, memory));
      if (dark > 0) {
        layers.push({ color: "background", opacity: dark });
      }
      if (layers.length) {
        term.tint({ x, y, width: 1, height: 1 }, layers);
      }
    }
  }
  drawFallen(term, area, end);
  drawEyes(term, area, end);
}

function drawFallen(term: Terminal, area: Rect, end: DarkEnd): void {
  const { hero, ahead, light, time } = end;
  const { fade, flicker, out } = seen(end, hero.x, hero.y);
  if (!contains(area, hero)) {
    return;
  }
  if (out) {
    term.put(hero.x, hero.y, "@", "faint", "background");
  } else {
    term.put(hero.x, hero.y, "@", "hero", "background", stepped(0.35 + 0.6 * (1 - fade)));
    term.tint({ ...hero, width: 1, height: 1 }, [
      {
        color: "bloodPool",
        opacity: stepped(0.6 + 0.3 * Math.sin(Math.floor(time / 120) / 5)),
        backgroundOnly: true,
      },
      { color: "corpse", opacity: stepped(0.25 + 0.45 * fade) },
    ]);
  }
  const lamp = { x: hero.x + Math.sign(ahead.x), y: hero.y + (ahead.x ? 0 : Math.sign(ahead.y)) };
  if (light === "lantern" && contains(area, lamp)) {
    const glyph = ahead.x < 0 ? "⌐" : "¬";
    term.put(
      lamp.x,
      lamp.y,
      glyph,
      out ? "faint" : "warmLight",
      "background",
      out ? 1 : stepped(flicker * (1 - fade * 0.75)),
    );
  }
}

/** Pairs of eyes. While nobody looks at them they open a little nearer. */
function drawEyes(term: Terminal, area: Rect, { time, hero, light }: DarkEnd): void {
  for (let index = 0; index < EYES; index += 1) {
    const opens = light === "none" ? 700 + index * 900 : 8600 + index * 700;
    const clock = time + index * 2700;
    const turn = Math.floor(clock / EYE_TURN);
    const phase = clock % EYE_TURN;
    const blink =
      phase < 500 || phase > 8600 || Math.floor(time / 170 + index * 13) % 31 < 2 || time < opens;
    if (blink) {
      continue;
    }
    const near = 0.7 * rise(time, opens + 5000, opens + 65000);
    const home = {
      x: area.x + 2 + grain(57, index, 1) * (area.width - 5),
      y: area.y + 1 + grain(58, index, 1) * (area.height - 2),
    };
    const x = Math.round(home.x + (hero.x - home.x) * near + (grain(55, index, turn) - 0.5) * 6);
    const y = Math.round(home.y + (hero.y - home.y) * near + (grain(56, index, turn) - 0.5) * 3);
    if (Math.abs(x - hero.x) + 2 * Math.abs(y - hero.y) < 6) {
      continue;
    }
    const tone: ColorId = index % 3 === 1 ? "sceneEyeRed" : "sceneEye";
    for (const eye of [x, x + 2]) {
      if (contains(area, { x: eye, y })) {
        term.put(eye, y, "∙", tone);
      }
    }
  }
}
