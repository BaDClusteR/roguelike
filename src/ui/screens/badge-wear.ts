import { BADGE_SIZE, badgeBurn } from "../../sim/rules/badge";
import type { Terminal } from "../terminal";
import { splat, stream, type BloodDot } from "./blood-dots";

export { BADGE_SIZE };

export interface BadgeWear {
  readonly stains: readonly { x: number; y: number; opacity: number }[];
  readonly burns: readonly { x: number; y: number; depth: number }[];
}

// Dot height is half a cell. Merge both halves so that ink remains visible
// through the translucent rim and the last drops of a streak.
export function badgeWear(
  code: string,
  bloodyOwner: boolean,
  charred: boolean,
  important: boolean,
): BadgeWear {
  const { width, height } = BADGE_SIZE;
  const stains = [];
  const burns = [];
  const blood = stream(code, "badge blood");
  if (bloodyOwner && blood() < 0.46) {
    const dots = new Map<string, BloodDot>();
    const x = 3 + blood() * (width - 6);
    const y = 2 + blood() * (height * 2 - 5);
    splat(dots, blood, x, y);
    if (blood() < 0.22) {
      splat(dots, blood, x + 8 * (blood() - 0.5), y + 5 * (blood() - 0.5));
    }
    const density = new Uint8Array(width * height);
    for (const dot of dots.values()) {
      const row = Math.floor(dot.y / 2);
      if (dot.x < 0 || dot.x >= width || row < 0 || row >= height) {
        continue;
      }
      const i = row * width + dot.x;
      density[i] = density[i]! + dot.thick;
    }
    for (const [i, value] of density.entries()) {
      if (!value) {
        continue;
      }
      const x = i % width;
      const y = Math.floor(i / width);
      const protectedInk = important && (y === 7 || (x >= 11 && (y === 2 || y === 3)));
      const opacity = protectedInk ? value * 0.055 : value * 0.22;
      stains.push({ x, y, opacity });
    }
  }

  if (charred) {
    const { left, cuts } = badgeBurn(code, important);
    for (const [y, cut] of cuts.entries()) {
      for (let d = 0; d < cut + 4; d++) {
        const x = left ? d : width - 1 - d;
        if (important && (y === 7 || (x >= 11 && (y === 2 || y === 3)))) {
          continue;
        }
        burns.push({ x, y, depth: cut - d });
      }
    }
  }
  return { stains, burns };
}

// Whatever the fire took is never drawn, so the screen behind the badge shows through.
function burntAway({ burns }: BadgeWear): (x: number, y: number) => boolean {
  const holes = new Set(
    burns.filter(({ depth }) => depth > 0).map(({ x, y }) => y * BADGE_SIZE.width + x),
  );
  return (x, y) => holes.has(y * BADGE_SIZE.width + x);
}

export function survivingBadge(
  term: Terminal,
  left: number,
  top: number,
  wear: BadgeWear,
): Terminal {
  const gone = burntAway(wear);
  const put: Terminal["put"] = (x, y, ...cell) => {
    if (!gone(x - left, y - top)) {
      term.put(x, y, ...cell);
    }
  };
  return Object.create(term, { put: { value: put } }) as Terminal;
}

export function drawBadgeWear(term: Terminal, left: number, top: number, wear: BadgeWear): void {
  const gone = burntAway(wear);
  for (const { x, y, opacity } of wear.stains) {
    if (!gone(x, y)) {
      term.tint({ x: left + x, y: top + y, width: 1, height: 1 }, [{ color: "pdaBlood", opacity }]);
    }
  }
  for (const { x, y, depth } of wear.burns) {
    if (depth <= 0) {
      term.fade(left + x, top + y, 1 + depth * 0.25);
    }
  }
}
