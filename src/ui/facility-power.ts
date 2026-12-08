import type { Translator } from "../i18n";
import type { ContentRegistry } from "../sim/templates";
import type { RememberedPower } from "../sim/world/power-memory";
import { facilitySwitchAppearance } from "./facility-switch";

export const terminalGlyph = "¤";

export const powerChangeColor = (on: boolean) => (on ? "ok" : "warn");

export function powerDescription(text: Translator, circuit: string, change?: boolean): string {
  const key =
    change === undefined
      ? "ui.power.circuit"
      : change
        ? "ui.power.changedOn"
        : "ui.power.changedOff";
  return text.t(key, { circuit: `facility.zone.${circuit}` });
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
      return "facility.object.switch";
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
