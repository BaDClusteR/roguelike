import { expect, it } from "vitest";
import { CELL_FACES, step } from "../../core/geometry";
import { cellIndex, cellPoint, isInBounds } from "../../core/grid";
import { createRngState, Rng } from "../../core/rng";
import { generateMaze } from "./maze";

const floor = 0;
const wall = 1;

it("connects every passage and the fixed transitions on 300 seeds with varied widths", () => {
  for (let index = 0; index < 300; index += 1) {
    const params = {
      width: 25 + (index % 29),
      height: 25 + (index % 19),
      floor,
      wall,
      passageWidth: 1 + (index % 4),
      deadEndRemoval: index % 101,
    };
    const { width, height } = params;
    const entry = { x: 1, y: 1 };
    const exit = { x: width - 2, y: height - 2 };
    const anchors = [entry, exit];
    const seed = `maze-${index}`;
    const make = () => generateMaze(params, anchors, new Rng(createRngState(seed)));
    const tiles = make();
    const visited = new Set([cellIndex(entry, width)]);
    visited.forEach((cell) => {
      const point = cellPoint(cell, width);
      for (const direction of CELL_FACES) {
        const neighbor = step(point, direction);
        const id = cellIndex(neighbor, width);
        if (isInBounds(params, neighbor) && tiles[id] === floor) {
          visited.add(id);
        }
      }
    });
    expect(tiles.length).toBe(width * height);
    expect(visited.has(cellIndex(exit, width))).toBe(true);
    expect(visited.size).toBe(tiles.filter((tile) => tile === floor).length);
    expect(tiles).toEqual(make());
  }
});

it("makes a tree with no braiding and creates loops by opening extra walls", () => {
  const params = { width: 25, height: 27, floor, wall, passageWidth: 1, deadEndRemoval: 0 };
  const make = (deadEndRemoval: number) =>
    generateMaze({ ...params, deadEndRemoval }, [], new Rng(createRngState("maze-loops")));
  const count = (map: Uint16Array) => map.filter((tile) => tile === floor).length;
  const nodes = 12 * 13;
  const tree = make(0);
  const loops = make(100);
  expect(count(tree)).toBe(nodes + nodes - 1);
  expect(count(loops)).toBeGreaterThan(count(tree));
  expect(tree.every((tile, index) => tile === wall || loops[index] === floor)).toBe(true);
});
