import type { Translator } from "../i18n";
import type { ContentRegistry } from "../sim/templates";
import type { RememberedPower } from "../sim/world/power-memory";
import { isRoomLightCircuit } from "../sim/world/facility";
import { facilitySwitchAppearance } from "./facility-switch";

export const terminalGlyph = "¤";

export const powerChangeColor = (on: boolean) => (on ? "ok" : "warn");
export const leverChangeKey = (open: boolean) => `ui.lever.${open ? "opened" : "closed"}`;
export const powerCircuitLabel = (circuit: string) =>
  isRoomLightCircuit(circuit) ? "facility.zone.roomLight" : `facility.zone.${circuit}`;

export function powerDescription(text: Translator, circuit: string, change?: boolean): string {
  const key =
    change === undefined
      ? "ui.power.circuit"
      : change
        ? "ui.power.changedOn"
        : "ui.power.changedOff";
  return text.t(key, { circuit: powerCircuitLabel(circuit) });
}

export function powerDeviceName(
  content: ContentRegistry,
  device: RememberedPower,
): string | undefined {
  switch (device.kind) {
    case "terminal":
      return content.terminals?.[device.terminal]?.nameKey;
    case "object":
      return content.objects?.[device.object]?.nameKey;
    case "switch":
      return isRoomLightCircuit(device.circuit)
        ? "facility.object.roomLightSwitch"
        : "facility.object.switch";
    case "door":
    case "exit":
      return undefined;
  }
}

export function powerDeviceGlyph(
  content: ContentRegistry,
  device: RememberedPower,
): string | undefined {
  switch (device.kind) {
    case "terminal":
      return terminalGlyph;
    case "object":
      return content.objects?.[device.object]?.glyph?.ch;
    case "switch":
      return facilitySwitchAppearance(device.on).ch;
    case "door":
    case "exit":
      return undefined;
  }
}
