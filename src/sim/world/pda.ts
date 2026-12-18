import { chebyshevDistance } from "../core/geometry";
import { cellIndex, cellPoint } from "../core/grid";
import { createRngState, deriveSeed, Rng } from "../core/rng";
import { PDA_BLOOD_BY_BODY, pdaWearOdds, wearPda } from "../rules/pda";
import type { LocationState } from "../state/state";
import type { ContentRegistry } from "../templates";
import { facilityTemplate } from "./facility";
import { pdaDevice } from "./traces";
import type { TraceDocument } from "./traces";
import type { LocationDefinition } from "./world";

type Site = Pick<LocationDefinition, "id" | "temporary">;

// Both pools contain only factors 2 and 5. A stride coprime to ten visits every
// number once, so the world seed and site index suffice even for unopened floors.
function prefix(seed: string, index: number, first: number, count: number): number {
  const rng = new Rng(createRngState(deriveSeed(seed, "pda registry", String(first))));
  const origin = rng.int(0, count - 1);
  const stride = 10 * rng.int(0, count / 10 - 1) + rng.pick([1, 3, 7, 9]);
  return first + ((origin + index * stride) % count);
}

// A future repeatable site only needs to persist its run counter.
export function repeatablePdaPrefix(seed: string, run: number): number {
  const cycle = Math.floor(run / 10_000);
  return prefix(deriveSeed(seed, String(cycle)), run % 10_000, 90_000, 10_000);
}

export function pdaSitePrefix(
  content: ContentRegistry,
  seed: string,
  location: string,
  sites: readonly Site[],
): number {
  const facilities = content.facilities ?? [];
  const facility = facilityTemplate(content, location);
  const index = facility
    ? facilities.indexOf(facility)
    : facilities.length +
      sites.filter(
        ({ id, temporary }) => !temporary && id < location && !facilityTemplate(content, id),
      ).length;
  if (index >= 80_000) {
    throw new RangeError("Story PDA registry exhausted.");
  }
  return prefix(seed, index, 10_000, 80_000);
}

// Saves predating device metadata used the shift ID or the sender's round-robin index.
function legacyOwner(document: TraceDocument) {
  const { id, dispatches } = document;
  if (id.startsWith("raid.")) {
    return dispatches?.[Number(id.split(".").at(-1))]?.senderKey;
  }
  const param = document.params?.["staff"];
  if (param?.kind === "staff") {
    return param.staff;
  }
  return dispatches
    ?.flatMap(({ sender, recipient }) => [sender, recipient])
    .find((ref) => ref && id === `incident.pda.${ref.id}`);
}

export function deviceFor(seed: string, document: TraceDocument) {
  return document.device ?? pdaDevice(seed, document.id, legacyOwner(document));
}

export function numberPdas(
  content: ContentRegistry,
  seed: string,
  location: Pick<LocationState, "id" | "entities">,
  sites: readonly Site[],
  opened?: TraceDocument,
): void {
  const devices: TraceDocument[] = [];
  function collect(document?: TraceDocument) {
    if (document && content.traces?.documents[document.template]?.media === "device") {
      devices.push(document);
    }
  }
  for (const entity of Object.values(location.entities)) {
    collect(entity.readable);
    collect(entity.item?.readable);
    for (const item of entity.inventory?.items ?? []) {
      collect(item.readable);
    }
  }
  if (opened) {
    // An open document is serialized separately from the physical item.
    const original = devices.find((document) => document.id === opened.id);
    if (!original) {
      collect(opened);
    }
  }
  if (!devices.length) {
    return;
  }
  const site = pdaSitePrefix(content, seed, location.id, sites);
  const levels = facilityTemplate(content, location.id)?.levels;
  const floor = levels?.findIndex(({ id }) => id === location.id) ?? 0;
  const rng = new Rng(createRngState(deriveSeed(seed, "pda serials", String(site))));
  // Each floor takes its own interleaved slice of the same shuffled serials.
  // Opening a different floor first cannot change a device's number.
  const serials = rng.shuffle(Array.from({ length: 10_000 }, (_, i) => i));
  devices.forEach((document, i) => {
    const serial = serials[floor + i * (levels?.length ?? 1)];
    if (serial === undefined) {
      throw new RangeError("PDA serials exhausted on this floor.");
    }
    document.device = { ...deviceFor(seed, document), inventoryNumber: site * 10_000 + serial };
    if (opened && opened.id === document.id) {
      opened.device = { ...document.device };
    }
  });
}

// Rolls the damage every device on a freshly built map arrives with. Each device has
// its own stream, so the rolls never disturb the generation that placed it.
export function wearPdas(
  content: ContentRegistry,
  seed: string,
  location: Pick<LocationState, "id" | "width" | "entities" | "blood" | "corpses" | "facility">,
): void {
  const documents = content.traces?.documents;
  if (!documents) {
    return;
  }
  const bodies = Object.values(location.corpses ?? {}).map(({ position }) => position);
  const routes = location.facility?.traces?.routes ?? [];
  for (const entity of Object.values(location.entities)) {
    const position = entity.position;
    const cell = position && cellIndex(position, location.width);
    const stain = cell === undefined ? undefined : location.blood?.[cell];
    const bloody =
      !entity.actor &&
      !!position &&
      !!stain &&
      !("faces" in stain) &&
      bodies.some((body) => chebyshevDistance(body, position) <= 1);
    const owner = entity.item?.staff?.id;
    // A lost device may have slid to a free neighbouring cell.
    const fallen =
      !!position &&
      owner !== undefined &&
      routes.some(
        (route) =>
          route.staff === owner &&
          route.events.some(
            (event) =>
              event.kind === "loss" &&
              event.cell !== route.end &&
              chebyshevDistance(cellPoint(event.cell, location.width), position) <= 1,
          ),
      );
    const held = entity.inventory?.items.map(({ readable }) => readable) ?? [];
    for (const document of [entity.readable, entity.item?.readable, ...held]) {
      if (!document?.device || document.device.wear) {
        continue;
      }
      if (documents[document.template]?.media !== "device") {
        continue;
      }
      const carried = !!entity.actor && document !== entity.readable;
      const base = carried
        ? pdaWearOdds.carried
        : fallen && document === entity.item?.readable
          ? pdaWearOdds.dropped
          : pdaWearOdds.stored;
      const rng = new Rng(createRngState(deriveSeed(seed, "pda wear", location.id, document.id)));
      const wear = wearPda(rng, { ...base, blood: bloody ? PDA_BLOOD_BY_BODY : 0 });
      if (wear) {
        document.device = { ...document.device, wear };
      }
    }
  }
}
