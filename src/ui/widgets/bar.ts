import type { ColorId, Terminal } from "../terminal";

const HEALTH_WARN = 0.6;
const HEALTH_DANGER = 0.3;

export function loadColor(level: 0 | 1 | 2 | 3): ColorId {
  return (["ok", "warn", "hostile", "danger"] as const)[level];
}

export function healthColor(value: number, maximum: number): ColorId {
  const ratio = maximum > 0 ? value / maximum : 0;
  return ratio >= HEALTH_WARN ? "ok" : ratio >= HEALTH_DANGER ? "warn" : "danger";
}

export function drawBar(
  term: Terminal,
  x: number,
  y: number,
  width: number,
  value: number,
  maximum: number,
  color: ColorId,
  bg?: ColorId,
): void {
  const amount =
    maximum > 0 && value > 0
      ? Math.min(width, Math.max(1, Math.round((width * value) / maximum)))
      : 0;
  for (let i = 0; i < width; i += 1) {
    term.put(x + i, y, "━", i < amount ? color : "faint", bg);
  }
}
