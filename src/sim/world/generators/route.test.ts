import { expect, it } from "vitest";
import { measureRoute, RETURN_VISIT } from "./route";

function plan(rows: string[], gates: Record<string, string>, power: Record<string, string> = {}) {
  const layout = rows.join("");
  const at = (ch: string) => layout.indexOf(ch);
  const rules = (dependencies: Record<string, string>) =>
    new Map(
      Object.entries(dependencies).map(([gate, keys]) => [
        at(gate),
        [...keys].map((key) => (key === "!" ? RETURN_VISIT : at(key))),
      ]),
    );
  const route = measureRoute(
    { width: rows[0]!.length, height: rows.length },
    Uint8Array.from(layout, (c) => Number(c !== "#" && c !== "T")),
    at("@"),
    at(">") < 0 ? undefined : at(">"),
    rules(gates),
    rules(power),
  );
  const distance = (ch: string) => route.distance[at(ch)];
  return { route, distance, at };
}

it("counts the walk to a switch and back even when the side door touches the route", () => {
  const { route, distance } = plan(["@..>", "##.#", "##.#", "##a#"], {});
  expect(route.path).toEqual([0, 1, 2, 3]);
  expect(distance("a")).toBe(3);
  const side = plan(["##x#", "##A#", "@..>", "##.#", "##.#", "##a#"], { A: "a" });
  expect(side.distance("x")).toBe(9);
  expect(side.distance("a")).toBe(3);
});

it("visits the prerequisites of a powered terminal and reuses them for other doors", () => {
  const { route, at, distance } = plan(
    ["@...A.>", "#.###B#", "Tb###x#"],
    { A: "T", B: "b" },
    { T: "b" },
  );
  expect(route.controls).toEqual([at("b"), at("T")]);
  expect(route.path).toContain(at("b"));
  expect(route.path).not.toContain(at("T"));
  expect(distance("T")).toBe(0);
  expect(distance("x")).toBe(2);
});

it("prefers an open bypass, distinguishes return visits and does not unlock circular dependencies", () => {
  const { route, distance, at } = plan(["@.A.>", ".....", "a#B#C", "##x#c"], {
    A: "a",
    B: "!",
    C: "c",
  });
  expect(route.path).not.toContain(at("A"));
  expect(route.controls).toEqual([]);
  expect(distance("x")).toBe(RETURN_VISIT);
  expect(distance("c")).toBe(-1);
});

it("finds a finish for a one-way exploration without a descent", () => {
  const { route, at } = plan(["@.a.A.x"], { A: "a" });
  expect(route.path.at(-1)).toBe(at("x"));
});

it("lets the route cross a dormant lift, activate its switch and come back", () => {
  const route = measureRoute(
    { width: 5, height: 1 },
    new Uint8Array(5).fill(1),
    0,
    2,
    new Map(),
    new Map(),
    [4],
  );
  expect(route.path).toEqual([0, 1, 2, 3, 4, 3, 2]);
  expect(route.controls).toEqual([4]);
});
