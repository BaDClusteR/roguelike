import type { Point } from "../core/geometry";
import { cellIndex, cellPoint } from "../core/grid";
import type { ObjectId } from "../script/types";
import type { DeepReadonly } from "../state/readonly";
import type { LocationState } from "../state/state";
import type { TerminalId } from "../terminal/types";
import { powered } from "./facility";
import type { Powered } from "./facility";
import type { WorldIndex } from "./world";

type PowerDevice =
  | { readonly kind: "door" | "exit" | "switch" }
  | { readonly kind: "terminal"; readonly terminal: TerminalId }
  | { readonly kind: "object"; readonly object: ObjectId };

export type RememberedPower = PowerDevice & Powered & { readonly on: boolean };

export function rememberPower(
  location: LocationState,
  world: DeepReadonly<WorldIndex> | undefined,
  visible: (point: Point) => boolean,
): boolean {
  if (!location.power && !location.facility && !location.rememberedPower) {
    return false;
  }
  const observed: Record<number, RememberedPower> = {};
  const observe = (cell: number, ref: Powered, device: PowerDevice) => {
    if (visible(cellPoint(cell, location.width))) {
      observed[cell] = { ...device, circuit: ref.circuit, on: powered(location, ref, world) };
    }
  };
  for (const [cell, door] of Object.entries(location.doors ?? {})) {
    if (door.powered) {
      observe(Number(cell), door.powered, { kind: "door" });
    }
  }
  for (const [cell, exit] of Object.entries(location.exits ?? {})) {
    if (exit.powered) {
      observe(Number(cell), exit.powered, { kind: "exit" });
    }
  }
  for (const { position, terminal, object, powered: supply, controls } of Object.values(
    location.entities,
  )) {
    if (!position || (!supply && !controls)) {
      continue;
    }
    const cell = cellIndex(position, location.width);
    if (terminal && supply) {
      observe(cell, supply, { kind: "terminal", terminal });
    } else if (controls) {
      observe(cell, controls, { kind: "switch" });
    } else if (object && supply) {
      observe(cell, supply, { kind: "object", object });
    }
  }

  const memory = location.rememberedPower ?? {};
  let changed = false;
  for (const key of Object.keys(memory)) {
    const cell = Number(key);
    if (!observed[cell] && visible(cellPoint(cell, location.width))) {
      delete memory[cell];
      changed = true;
    }
  }
  for (const [key, next] of Object.entries(observed)) {
    const cell = Number(key);
    const previous = memory[cell];
    if (
      previous?.kind === next.kind &&
      previous.circuit === next.circuit &&
      previous.on === next.on &&
      (next.kind !== "terminal" ||
        (previous.kind === "terminal" && previous.terminal === next.terminal)) &&
      (next.kind !== "object" || (previous.kind === "object" && previous.object === next.object))
    ) {
      continue;
    }
    memory[cell] = next;
    changed = true;
  }
  if (changed) {
    if (Object.keys(memory).length) {
      location.rememberedPower = memory;
    } else {
      delete location.rememberedPower;
    }
  }
  return changed;
}

export function rememberedPowerChange(
  location: DeepReadonly<LocationState>,
  world: DeepReadonly<WorldIndex> | undefined,
  remembered: RememberedPower,
): boolean | undefined {
  const on = powered(location, remembered, world);
  return on === remembered.on ? undefined : on;
}
