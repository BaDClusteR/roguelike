export function facilitySwitchAppearance(on: boolean) {
  return on
    ? ({ ch: "/", fg: "tech", nameKey: "facility.object.switchOn" } as const)
    : ({ ch: "\\", fg: "metal", nameKey: "facility.object.switchOff" } as const);
}
