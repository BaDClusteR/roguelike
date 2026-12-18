import { expect, it } from "vitest";
import { encodeBadge, decodeBadge } from "./staff-badges";

it("preserves leading zeros and rejects a single flipped stripe anywhere in a badge", () => {
  const data = { site: 10000, employee: 999, level: 31, room: 4095, job: 255 };
  const code = encodeBadge(data);
  expect(code).toHaveLength(68);
  expect(decodeBadge(code)).toEqual(data);
  for (let i = 0; i < code.length; i++) {
    expect(
      decodeBadge(code.slice(0, i) + (code[i] === "0" ? "1" : "0") + code.slice(i + 1)),
    ).toBeUndefined();
  }
  expect(() => encodeBadge({ ...data, room: 4096 })).toThrow(RangeError);
});
