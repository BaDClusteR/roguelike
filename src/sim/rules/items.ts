import type { Point } from "../core/geometry";
import type { EquipSlot, ItemInstance, ItemStack } from "../state/items";
import type { DeepReadonly } from "../state/readonly";
import type { Entity, LocationState } from "../state/state";
import type { ContentRegistry, ItemTemplate } from "../templates";
import { creatureTemplate } from "../templates";
import { canGrip } from "./wounds";

interface CarriedItems<T extends Readonly<ItemInstance>> {
  readonly inventory?: { readonly items: readonly T[] };
  readonly equipment?: DeepReadonly<Entity["equipment"]>;
}

export function itemSlot(template: ItemTemplate): EquipSlot | undefined {
  if (template.light) {
    return "light";
  }
  if (template.kind === "melee" || template.kind === "ranged") {
    return "hand";
  }
  if (template.kind === "armor") {
    return "body";
  }
}

export function slotItem<T extends Readonly<ItemInstance>>(
  entity: CarriedItems<T>,
  slot: EquipSlot,
): T | undefined {
  const id = entity.equipment?.[slot];
  return entity.inventory?.items.find((item) => item.id === id);
}

export function heldGun<T extends Readonly<ItemInstance>>(
  content: ContentRegistry,
  entity: CarriedItems<T> & Pick<DeepReadonly<Entity>, "effects" | "templateId">,
) {
  const item = slotItem(entity, "hand");
  const template = item && content.items?.[item.templateId];
  if (item && template?.kind === "ranged" && canGrip(content, entity, template.weapon)) {
    return { item, template };
  }
}

export function ammoAvailable(
  entity: CarriedItems<Readonly<ItemInstance>>,
  ammo: ItemStack["templateId"],
): number {
  return (entity.inventory?.items ?? []).reduce(
    (amount, item) => amount + (item.templateId === ammo ? item.count : 0),
    0,
  );
}

export function inventoryWeight(
  content: ContentRegistry,
  entity: CarriedItems<Readonly<ItemInstance>>,
): number {
  return (entity.inventory?.items ?? []).reduce(
    (weight, item) => weight + itemWeight(content, item),
    0,
  );
}

export function itemWeight(content: ContentRegistry, item: Readonly<ItemInstance>): number {
  const template = content.items?.[item.templateId];
  const ammoWeight =
    template?.kind === "ranged"
      ? (content.items?.[template.weapon.ammo]?.weight ?? 0) * (item.loaded ?? 0)
      : 0;
  return (template?.weight ?? 0) * item.count + ammoWeight;
}

export function itemsOnFloor(
  location: DeepReadonly<Pick<LocationState, "entities">>,
  point: Point,
) {
  return Object.values(location.entities)
    .flatMap(({ item, position }) =>
      item && position?.x === point.x && position.y === point.y ? [item] : [],
    )
    .sort((a, b) => b.id - a.id);
}

export function floorPile(location: DeepReadonly<LocationState>, position: Point) {
  const items = itemsOnFloor(location, position);
  return items.length > 1
    ? { id: items[0]!.id, position, container: true as const, inventory: { items } }
    : undefined;
}

export function stashItem(
  content: ContentRegistry,
  inventory: ItemInstance[],
  incoming: ItemInstance,
): void {
  const stack =
    content.items?.[incoming.templateId]?.stackable &&
    inventory.find((item) => item.templateId === incoming.templateId);
  if (stack) {
    stack.count += incoming.count;
  } else {
    inventory.push(incoming);
  }
}

export function placeItem(
  content: ContentRegistry,
  location: LocationState,
  point: Point,
  incoming: ItemInstance,
): void {
  const match =
    content.items?.[incoming.templateId]?.stackable &&
    itemsOnFloor(location, point).find((item) => item.templateId === incoming.templateId);
  const stack = match ? location.entities[match.id]?.item : undefined;
  if (stack) {
    stack.count += incoming.count;
  } else {
    location.entities[incoming.id] = { id: incoming.id, position: { ...point }, item: incoming };
  }
}

export function itemsNeeded(
  content: ContentRegistry,
  { templateId, count, loaded }: ItemStack,
): number {
  const template = content.items?.[templateId];
  if (!template || !Number.isSafeInteger(count) || count < 1) {
    throw new Error(`Invalid item stack ${templateId}.`);
  }
  if (template.kind === "ranged") {
    const { weapon } = template;
    const ammo = content.items?.[weapon.ammo];
    if (
      (weapon.reloadMode === "staged" && weapon.reloadCost < 2) ||
      ammo?.kind !== "misc" ||
      !ammo.stackable ||
      (weapon.burst !== undefined &&
        (!Number.isSafeInteger(weapon.burst) ||
          weapon.burst < 1 ||
          weapon.burst > weapon.capacity)) ||
      ![weapon.capacity, weapon.range, weapon.fireCost, weapon.reloadCost].every(
        (n) => Number.isSafeInteger(n) && n > 0,
      )
    ) {
      throw new Error(`Invalid ranged weapon template ${templateId}.`);
    }
  }
  if (
    loaded !== undefined &&
    (template.kind !== "ranged" ||
      !Number.isSafeInteger(loaded) ||
      loaded < 0 ||
      loaded > template.weapon.capacity)
  ) {
    throw new Error(`Invalid magazine in item stack ${templateId}.`);
  }
  return template.stackable ? 1 : count;
}

export function addStack(
  content: ContentRegistry,
  inventory: ItemInstance[],
  spec: ItemStack,
  nextId: () => number,
): void {
  const size = itemsNeeded(content, spec);
  for (let i = 0; i < size; i += 1) {
    const item: ItemInstance = {
      id: nextId(),
      templateId: spec.templateId,
      count: size === 1 ? spec.count : 1,
    };
    if (spec.loaded !== undefined) {
      item.loaded = spec.loaded;
    }
    stashItem(content, inventory, item);
  }
}

export function initializeInventory(
  content: ContentRegistry,
  entity: Entity,
  nextId: () => number,
): void {
  const starting = creatureTemplate(content, entity.templateId)?.startingItems;
  if (!entity.inventory && starting) {
    const items: ItemInstance[] = [];
    for (const spec of starting) {
      addStack(content, items, spec, nextId);
    }
    entity.inventory = { items };
  }
}
