import type { Condition } from "../script/types";
import type { BadgeCopy, ItemId, ItemInstance } from "../state/items";
import type { Entity, GameView } from "../state/state";
import { itemsOnFloor } from "./items";
import type { DeepReadonly } from "../state/readonly";
import type { ContentRegistry } from "../templates";
import { createRngState, deriveSeed, Rng } from "../core/rng";
import { decodeBadge, staffBadges } from "../world/staff-badges";
import type { FacilityTemplate } from "../world/facility";
import type { StaffMember, StaffRef } from "../world/traces";

export function jobAllowsBadge(site: FacilityTemplate, job: string, role: string): boolean {
  return site.traces?.staff?.[Number(job)]?.badgeRoles?.includes(role) ?? false;
}

export function badgeHolders(
  { core, location }: DeepReadonly<GameView>,
  content: ContentRegistry,
  room: number,
): readonly StaffMember[] {
  const map = location.facility;
  const role = map?.rooms[room]?.role;
  const site = content.facilities?.find((entry) => entry.id === map?.id);
  const plan = site && core.world?.facilities?.[site.id]?.traces;
  if (!site || !role || !plan) {
    return [];
  }
  const assigned = plan.staff.filter((p) => p.work.level === location.id && p.work.room === room);
  const allowed = assigned.filter((p) => jobAllowsBadge(site, p.job, role));
  if (allowed.length === assigned.length) {
    return allowed;
  }
  // Older floors could guarantee a key for a job that no longer receives access.
  for (const entity of Object.values(location.entities)) {
    for (const item of entity.item ? [entity.item] : (entity.inventory?.items ?? [])) {
      if (item.protectedBadge && item.staff?.facility === site.id) {
        const owner = assigned.find((p) => p.id === item.staff!.id);
        if (owner && !allowed.includes(owner)) {
          allowed.push(owner);
        }
      }
    }
  }
  return allowed;
}

export function importantBadge(content: ContentRegistry, item: Readonly<ItemInstance>): boolean {
  if (item.protectedBadge || item.access || item.readable?.fragment) {
    return true;
  }
  const needsBadge = (condition: Condition): boolean => {
    if (condition.type === "all" || condition.type === "any") {
      return condition.of.some(needsBadge);
    }
    return condition.type === "hasItem" && condition.item === item.templateId;
  };
  return Object.values(content.quests ?? {}).some((quest) =>
    quest?.triggers.some(
      (trigger) =>
        (trigger.on.type === "itemPickedUp" && trigger.on.item === item.templateId) ||
        (trigger.if && needsBadge(trigger.if)) ||
        trigger.do.some((effect) => effect.type === "takeItem" && effect.item === item.templateId),
    ),
  );
}

// Physical dimensions in print columns. The code occupies columns 2..35 on row 7.
export const BADGE_SIZE = { width: 38, height: 9 } as const;
export function badgeBurn(code: string, important: boolean) {
  const { width, height } = BADGE_SIZE;
  const cuts: number[] = [];
  const rng = new Rng(createRngState(deriveSeed(code, "badge fire")));
  const fire = () => rng.uint32() / 0x1_0000_0000;
  const left = important || fire() < 0.5;
  const max = Math.floor(width * 0.75);
  const reach = important ? 4 + fire() * 6 : 4 + fire() * (max - 4);
  const slope = (fire() - 0.5) * 2;
  let edge = reach;
  for (let y = 0; y < height; y++) {
    // A wandering burn front with a dark lip and a band of smoke on the surviving card.
    edge = 0.65 * edge + 0.35 * (reach + slope * (y - 4)) + (fire() - 0.5) * 4;
    const limit = important ? Math.min(9, Math.max(0, (7 - y) * 3)) : max;
    const cut = Math.min(limit, Math.max(1, Math.round(edge)));

    cuts.push(cut);
  }
  return { left, cuts };
}

export function issuedBadge(
  { core }: DeepReadonly<GameView>,
  content: ContentRegistry,
  ref: StaffRef,
) {
  const plan = core.world?.facilities?.[ref.facility]?.traces;
  const site = content.facilities?.find((entry) => entry.id === ref.facility);
  const person = plan?.staff.find((p) => p.id === ref.id);
  if (!site || !plan || !person) {
    return;
  }
  const badge = staffBadges(plan, content, core.meta.worldSeed, site).get(person.id);
  const revision = core.world?.locations[person.work.level]?.revision;
  if (badge && revision !== undefined) {
    return { badge, person, plan, revision };
  }
}

export function isOwnBadge(
  content: ContentRegistry,
  owner: DeepReadonly<Entity> | undefined,
  item: Readonly<ItemInstance>,
): boolean {
  return (
    !!owner?.staff &&
    item.templateId === content.traces?.materials.badge &&
    item.staff?.id === owner.staff.id &&
    item.staff.facility === owner.staff.facility
  );
}

export function isBadgeCopier(content: ContentRegistry, item: Readonly<ItemInstance>) {
  const template = content.items?.[item.templateId];
  return template?.kind === "misc" && template.badgeCopier === true && !template.stackable;
}

function physicalBadge(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  item: Readonly<ItemInstance>,
) {
  if (item.staff && item.templateId === content.traces?.materials.badge) {
    return issuedBadge(state, content, item.staff);
  }
}

export function localBadge(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  item: Readonly<ItemInstance>,
) {
  if (item.staff?.facility !== state.location.facility?.id) {
    return;
  }
  const record = physicalBadge(state, content, item);
  return record?.person.work.level === state.location.id ? record.badge : undefined;
}

function readableCode(content: ContentRegistry, item: Readonly<ItemInstance>, barcode: string) {
  const lost = item.charred && badgeBurn(barcode, importantBadge(content, item)).cuts[7]! > 2;
  return lost ? undefined : decodeBadge(barcode);
}

export function resolveBadgeCopy(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  copy: BadgeCopy,
) {
  const record = issuedBadge(state, content, copy);
  if (record && record.revision === copy.revision && record.badge.barcode === copy.barcode) {
    return record;
  }
}

/** Everything whose badges the Courier can hold up to the copier at the moment. */
export function itemsWithinReach(
  { core, location }: DeepReadonly<GameView>,
  actor: DeepReadonly<Entity>,
): readonly Readonly<ItemInstance>[] {
  const { interaction } = core;
  const other =
    interaction?.kind === "trade"
      ? interaction.merchantId
      : interaction?.kind === "transfer"
        ? interaction.npcId
        : undefined;
  const target = other === undefined ? undefined : location.entities[other];
  return [
    ...(actor.inventory?.items ?? []),
    ...(target?.inventory?.items ?? []),
    ...(actor.position ? itemsOnFloor(location, actor.position) : []),
    ...(target?.position && interaction?.kind === "transfer" && interaction.pile
      ? itemsOnFloor(location, target.position)
      : []),
  ];
}

export type CopyState = "fresh" | "recorded" | "unreadable";

/** What the copier in the bag can do with a badge, or nothing when there is no copier. */
export function badgeCopyState(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  badge: Readonly<ItemInstance>,
): { readonly device: ItemId; readonly state: CopyState } | undefined {
  const hero = state.location.entities[state.core.playerId];
  const devices = (hero?.inventory?.items ?? []).filter((item) => isBadgeCopier(content, item));
  const [device] = devices;
  if (!device || !physicalBadge(state, content, badge)) {
    return;
  }
  const plans = devices.map((entry) => planBadgeCopies(state, content, entry, [badge]));
  return {
    device: device.id,
    state: plans.some(({ duplicates }) => duplicates)
      ? "recorded"
      : plans[0]!.unreadable
        ? "unreadable"
        : "fresh",
  };
}

export function planBadgeCopies(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  device: Readonly<ItemInstance>,
  items: readonly Readonly<ItemInstance>[],
) {
  const copies: BadgeCopy[] = [];
  const known = new Set(device.badgeCopies?.map((copy) => copy.revision + ":" + copy.barcode));
  let unreadable = 0;
  let duplicates = 0;
  for (const item of items) {
    const record = physicalBadge(state, content, item);
    if (!record || !item.staff) {
      continue;
    }
    const {
      badge: { barcode },
      revision,
    } = record;
    const key = revision + ":" + barcode;
    if (known.has(key)) {
      duplicates++;
    } else if (!readableCode(content, item, barcode)) {
      unreadable++;
    } else {
      known.add(key);
      copies.push({ facility: item.staff.facility, id: item.staff.id, barcode, revision });
    }
  }
  return { copies, unreadable, duplicates };
}

export function scanBadge(
  state: DeepReadonly<GameView>,
  content: ContentRegistry,
  item: Readonly<ItemInstance>,
  room: number,
  index?: number,
) {
  const copy =
    index !== undefined && isBadgeCopier(content, item) ? item.badgeCopies?.[index] : undefined;
  const record =
    index === undefined
      ? physicalBadge(state, content, item)
      : copy && resolveBadgeCopy(state, content, copy);
  const ref = copy ?? item.staff;
  if (
    !record ||
    ref?.facility !== state.location.facility?.id ||
    record.person.work.level !== state.location.id
  ) {
    return;
  }
  const { badge, person } = record;
  const data = copy ? decodeBadge(copy.barcode) : readableCode(content, item, badge.barcode);
  return {
    number: badge.number,
    verdict: !data
      ? ("unreadable" as const)
      : data.room === room && badgeHolders(state, content, room).some((p) => p.id === person.id)
        ? ("granted" as const)
        : ("denied" as const),
  };
}
