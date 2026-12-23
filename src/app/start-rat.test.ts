import { expect, it } from "vitest";
import { createDepotGame } from "./new-game";

it("keeps the rat of the first room alive on seed E18B-0AA9: it never freezes for long", () => {
  const game = createDepotGame("E18B-0AA9");
  const rat = () => game.state.location.entities[2]?.position;
  let still = 0;
  let longest = 0;
  let previous = rat();
  for (let turn = 0; turn < 40; turn += 1) {
    expect(game.execute({ type: "wait", actor: 1 }).ok).toBe(true);
    const now = rat();
    if (!now) {
      break;
    }
    still = now?.x === previous?.x && now?.y === previous?.y ? still + 1 : 0;
    longest = Math.max(longest, still);
    previous = now;
  }
  expect(longest).toBeLessThan(8);
});
