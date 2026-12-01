import type { Translator } from "../i18n";
import type { Game } from "../sim/game";
import type { Terminal } from "../ui/terminal";
import { fill, frame } from "../ui/widgets/box";
import { print } from "../ui/widgets/text";
import type { RollingProfiler } from "./diagnostics";
import { displayMicros } from "./diagnostics";

const labels = [
  "game.execute",
  "game.fieldOfView",
  "game.ai",
  "game.generateLocation",
  "ui.render",
] as const;

export function renderMetrics(
  term: Terminal,
  game: Game | undefined,
  profiler: RollingProfiler,
  text: Translator,
  save?: { bytes: number; snapshots: number; ms: number },
): void {
  if (term.cols < 42 || term.rows < 13) {
    return;
  }
  const box = { x: term.cols - 41, y: 1, width: 40, height: save ? 12 : 11 };
  fill(term, box, "panel");
  frame(term, box, "faint", "panel");
  const x = box.x + 2;
  const width = box.width - 4;
  print(term, x, box.y + 1, text.t("dev.metrics.title"), "hero", "panel", width);
  for (const [index, label] of labels.entries()) {
    const sample = profiler.stats(label);
    const row = text.t("dev.metrics.row", {
      label: text.t(`dev.metrics.${label}`),
      average: sample ? displayMicros(sample.average) : "—",
      max: sample ? displayMicros(sample.max) : "—",
    });
    print(term, x, box.y + 2 + index, row, "text", "panel", width);
  }
  print(
    term,
    x,
    box.y + 7,
    text.t("dev.metrics.grid", { cols: term.cols, rows: term.rows }),
    "dim",
    "panel",
    width,
  );
  if (game) {
    const entities = Object.values(game.state.location.entities);
    print(
      term,
      x,
      box.y + 8,
      text.t("dev.metrics.entities", {
        entities: entities.length,
        actors: entities.filter((entity) => entity.actor).length,
      }),
      "dim",
      "panel",
      width,
    );
    print(
      term,
      x,
      box.y + 9,
      text.t("dev.metrics.time", { ticks: game.state.core.time }),
      "dim",
      "panel",
      width,
    );
  }
  if (save) {
    print(
      term,
      x,
      box.y + 10,
      text.t("dev.metrics.save", { ...save, ms: Math.round(save.ms) }),
      "dim",
      "panel",
      width,
    );
  }
}
