import type { CalendarStart } from "../core/calendar";
import { createRngState, deriveSeed, Rng } from "../core/rng";
import { CARRIED_AGE, MAX_AGE } from "../rules/rust";
import { ordnanceOf } from "../rules/ordnance";
import type { ItemInstance } from "../state/items";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import type { FacilityTracesPlan } from "./traces";

const monthsOf = ({ year, month }: CalendarStart) => year * 12 + month;

/** How many years ago the place was left by its people, if it is known. */
export function yearsAbandoned(
  content: ContentRegistry,
  plan: DeepReadonly<Pick<FacilityTracesPlan, "incident">> | undefined,
): number | undefined {
  const start = plan?.incident?.start;
  return start && content.calendar
    ? Math.max(0, Math.floor((monthsOf(content.calendar) - monthsOf(start)) / 12))
    : undefined;
}

/** Wooden furniture stays in some rooms only, and the years turn it to wreckage, then to dust. */
export function ageFurniture(
  content: ContentRegistry,
  seed: string,
  location: Pick<LocationState, "id" | "tiles" | "facility">,
  years: number,
): void {
  const { facility, tiles } = location;
  if (!facility) {
    return;
  }
  const rng = new Rng(createRngState(deriveSeed(seed, "furniture", location.id)));
  const metal = new Set(facility.rooms.flatMap(({ cells }) => (rng.chance(45) ? cells : [])));
  const fallen = years < 1 ? 4 : years < 5 ? 5 + years * 6 : Math.min(95, 45 + years * 2);
  const dust = years < 5 ? 0 : Math.min(85, years * 3);
  const numberOf = (id: string) => content.tiles.findIndex((tile) => tile.id === id);
  for (const [cell, tile] of tiles.entries()) {
    const decay = content.tiles[tile]?.decay;
    if (!decay) {
      continue;
    }
    // The fate of a piece depends only on its place, not on the others.
    const fate = new Rng(createRngState(deriveSeed(seed, "furniture", location.id, String(cell))));
    const falls = fate.chance(fallen);
    const crumbles = fate.chance(dust);
    if (metal.has(cell)) {
      tiles[cell] = numberOf(decay.metal);
    } else if (falls) {
      tiles[cell] = numberOf(crumbles ? decay.dust : decay.wreck);
    }
  }
}

/** Gives the weapons of a new place their hidden age. Those with an age of their own keep it. */
export function ageWeapons(
  content: ContentRegistry,
  seed: string,
  location: LocationState,
  years: number | undefined,
  wild: boolean,
): void {
  const rng = new Rng(createRngState(deriveSeed(seed, "rust", location.id)));
  const set = (item: ItemInstance, from: number, to: number, most = MAX_AGE) => {
    const template = content.items?.[item.templateId];
    const age = Math.max(0, Math.min(most, rng.int(from, to)));
    if (
      item.age === undefined &&
      template &&
      ("weapon" in template || ordnanceOf(template)) &&
      age > 0
    ) {
      item.age = age;
    }
  };
  // In a few years the cold only starts its work, in twenty it has nearly done it.
  const base = years === undefined ? 40 : years < 5 ? 8 + years * 12 : 45 + years * 2;
  for (const entity of Object.values(location.entities).sort((a, b) => a.id - b.id)) {
    const carried = entity.inventory?.items ?? [];
    if (entity.item) {
      if (years !== undefined || wild) {
        set(entity.item, base - 20, base + 22);
      }
    } else if (!entity.actor) {
      carried.forEach((item) => set(item, base - 28, base + 12));
    } else if (entity.merchant || merchantOf(content, entity)) {
      carried.forEach((item) => set(item, 0, 30));
    } else if (!entity.tag) {
      carried.forEach((item) => set(item, 5, 50, CARRIED_AGE));
    }
  }
}

const merchantOf = (content: ContentRegistry, { templateId }: Entity) =>
  templateId !== undefined && !!content.creatures[templateId]?.merchant;

/**
 * Guards on the run sometimes left a mine behind them in a corridor: none to two on a floor, never
 * close to a way in or out.
 */
export function layForgottenMines(
  content: ContentRegistry,
  seed: string,
  location: LocationState,
  years: number,
  allocate: () => number,
): void {
  const facility = location.facility;
  const mine = Object.values(content.items ?? {}).find(
    (template) => template?.throwable?.effect.kind === "mine",
  );
  if (!facility || !mine) {
    return;
  }
  const rng = new Rng(createRngState(deriveSeed(seed, "mines", location.id)));
  const count = rng.pick([0, 0, 1, 1, 2]);
  if (!count) {
    return;
  }
  const exits = Object.values(location.exits ?? {}).map(({ position }) => position);
  const taken = new Set(
    Object.values(location.entities).flatMap(({ position }) =>
      position ? [position.y * location.width + position.x] : [],
    ),
  );
  const cells = [...location.tiles.keys()].filter((cell) => {
    const x = cell % location.width;
    const y = Math.floor(cell / location.width);
    return (
      facility.byCell[cell] === 0 &&
      content.tiles[location.tiles[cell]!]?.passable === true &&
      !location.doors?.[cell] &&
      !taken.has(cell) &&
      exits.every((exit) => Math.max(Math.abs(exit.x - x), Math.abs(exit.y - y)) > 4)
    );
  });
  const age = Math.max(1, Math.min(MAX_AGE - 1, 10 + years * 3));
  for (let index = 0; index < count && cells.length; index += 1) {
    const cell = cells.splice(rng.int(0, cells.length - 1), 1)[0]!;
    (location.mines ??= {})[allocate()] = {
      templateId: mine.id,
      position: { x: cell % location.width, y: Math.floor(cell / location.width) },
      age,
      laidAt: 0,
    };
  }
}
