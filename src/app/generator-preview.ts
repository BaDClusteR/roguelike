import { depotContent } from "../content/depot";
import { generatedDungeons } from "../content/dungeons";
import { createRngState, deriveSeed, Rng } from "../sim/core/rng";
import { generateMaze } from "../sim/world/generators/maze";
import { dungeonPreviews, previewDungeon } from "../sim/world/generators/preview";

export function renderGeneratorPreview(
  kind: string,
  seed: string,
  depth: number,
  overlay = false,
): string {
  if (kind === "maze" && depth === 1) {
    const width = 43;
    const height = 25;
    const rng = new Rng(createRngState(deriveSeed(seed, "preview", "maze")));
    const tiles = generateMaze(
      { width, height, floor: 0, wall: 1, passageWidth: 1, deadEndRemoval: 25 },
      [],
      rng,
    );
    const rows = Array.from({ length: height }, (_, row) =>
      Array.from(tiles.subarray(row * width, (row + 1) * width), (tile) => (tile ? "#" : ".")).join(
        "",
      ),
    );
    return [`maze | ${width}x${height} | seed ${seed}`, ...rows, ""].join("\n");
  }
  const generator = dungeonPreviews.find((name) => name === kind);
  const layout =
    generator && previewDungeon(depotContent, generatedDungeons, generator, seed, depth, overlay);
  if (!layout) {
    throw new RangeError("Choose maze, sewer, lab (floors 1–4), or ship.");
  }
  const heading = `${layout.id} | ${layout.width}x${layout.height} | ${layout.sections} sections | seed ${seed}`;
  const zoneLines = layout.zones.map(
    ({ id, label, power }) =>
      `${label} ${id}${power === undefined ? "" : power ? " · on" : " · off"}`,
  );
  const rooms = layout.rooms.map(
    ({ id, zone, role, score, relaxed }) =>
      `#${id} ${zone}/${role} · score ${score}${relaxed ? ` · relaxed ${relaxed.join(", ")}` : ""}`,
  );
  const legend = overlay
    ? [
        "",
        "G zone gate · H circuit door · M main circuit door · = lift · / switch · ? schematic",
        ...zoneLines,
        "",
        ...rooms,
      ]
    : [];
  const people = (layout.people ?? []).map(
    (member) =>
      `staff ${member.id} ${member.name} ${member.surname} · job ${member.job} · clearance ${member.clearance} · cabin ${member.cabin.level} #${member.cabin.room} · work ${member.work.level} #${member.work.room} · ${member.fate}`,
  );
  const assigned = Object.entries(layout.plan?.scenes ?? {}).flatMap(([id, scenes]) =>
    scenes.map((scene) => `scene ${scene.id} · ${id}`),
  );
  const stories = Object.entries(layout.plan?.stories ?? {}).map(
    ([id, levels]) => `story ${id} · ${levels.join(", ")}`,
  );
  const patterns = (layout.traces?.patterns ?? []).map(
    ({ id, variant, dependency }) =>
      `pattern ${id} · ${variant}${dependency ? ` · ${dependency.clue} → ${dependency.holder} → ${dependency.barrier}` : ""}`,
  );
  const events = (layout.traces?.events ?? []).map(({ kind, room }) => `event ${kind} · #${room}`);
  return [
    heading,
    ...layout.lines,
    ...legend,
    ...people,
    ...assigned,
    ...stories,
    ...patterns,
    ...events,
    "",
  ].join("\n");
}
