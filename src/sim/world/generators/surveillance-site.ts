import { cellIndex, cellPoint } from "../../core/grid";
import { createRngState, deriveSeed, Rng } from "../../core/rng";
import type { Entity } from "../../state/state";
import type { GenerationTheme } from "./dungeon";
import type { IncidentSite } from "./containment";
import { cardinalCells } from "./sections";
import { isRoomLightCircuit } from "../facility";

type Amenities = NonNullable<GenerationTheme["laboratoryAmenities"]>;

export function furnishSurveillance(
  { location, map, occupied, content, graph, plan }: IncidentSite,
  amenities: Amenities,
  lever: GenerationTheme["lever"],
  spawn: (cell: number, entity: Omit<Entity, "id" | "position">) => void,
): void {
  const shift = amenities.shift;
  const security = shift?.security;
  if (!security) {
    return;
  }
  const point = (cell: number) => cellPoint(cell, location.width);
  const at = ({ position }: Entity) => cellIndex(position!, location.width);
  const passableTile = (cell: number) => content.tiles[location.tiles[cell]!]?.passable === true;
  const wall = (cell: number) =>
    cardinalCells(location, cell).some(
      (next) =>
        content.tiles[location.tiles[next]!]?.stainSurface === "wall" && !location.doors?.[next],
    );
  const controls = Object.values(location.entities).filter(
    (entity) =>
      !!entity.position &&
      ((entity.controls && !isRoomLightCircuit(entity.controls.circuit)) ||
        (lever && entity.object === lever.id)),
  );
  const privateRoles = [
    amenities.staffRoom,
    shift?.support?.room,
    amenities.toilets?.men,
    amenities.toilets?.women,
    amenities.toilets?.stall,
    amenities.toilets?.generic,
  ];
  const privateRooms = new Set(
    map.rooms
      .filter(
        ({ role, cells }) =>
          privateRoles.includes(role) ||
          cells.some((cell) => location.tiles[cell] === amenities.lockerTile),
      )
      .map(({ id }) => id),
  );
  const usable = (cell: number) =>
    passableTile(cell) &&
    !occupied.has(cell) &&
    !location.doors?.[cell] &&
    !privateRooms.has(graph.byCell[cell]!);
  let channel = 1;
  function mount(cell: number, to: ReturnType<typeof point>): void {
    const from = point(cell);
    const angle = to.x > from.x ? 90 : to.x < from.x ? 270 : to.y > from.y ? 180 : 0;
    spawn(cell, { object: security!.camera, camera: { angle, channel: channel++ } });
  }
  for (const switchboard of controls) {
    const options = cardinalCells(location, at(switchboard)).filter(usable);
    const cell = options.find(wall) ?? options[0];
    if (cell === undefined) {
      continue;
    }
    mount(cell, switchboard.position!);
  }
  const rng = new Rng(
    createRngState(deriveSeed(plan.levels[location.id]!.seed, "warehouse cameras")),
  );
  const storage = map.rooms.filter(
    ({ id, role }) => role === amenities.storageRole && !privateRooms.has(id),
  );
  for (const room of rng.shuffle(storage).slice(0, 4)) {
    if (!rng.chance(45)) {
      continue;
    }
    const cell = room.cells.find((cell) => wall(cell) && usable(cell));
    const inward =
      cell === undefined
        ? undefined
        : cardinalCells(location, cell).find(
            (near) => graph.byCell[near] === room.id && passableTile(near) && !wall(near),
          );
    if (cell !== undefined && inward !== undefined) {
      mount(cell, point(inward));
    }
  }
  if (channel === 1) {
    const cell = [...location.tiles.keys()].find((cell) => wall(cell) && usable(cell));
    const inward =
      cell === undefined ? undefined : cardinalCells(location, cell).find(passableTile);
    if (cell !== undefined && inward !== undefined) {
      mount(cell, point(inward));
    }
  }
}
