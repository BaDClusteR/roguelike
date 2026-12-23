import { expect, it } from "vitest";
import { photoScale } from "./journal-pages";
import type { Photo } from "./journal-topics";

const photo = (width: number, height: number, portrait: boolean): Photo => ({
  rows: Array.from({ length: height }, () => "a".repeat(width)),
  tones: {},
  portrait,
});

it("enlarges a photo only while it leaves a good part of the page free", () => {
  const creature = photo(12, 10, false);
  const face = photo(8, 10, true);
  const scale = (item: Photo, width: number, height: number, pictures = true) =>
    photoScale(item, { width, height, pictures });
  expect(scale(creature, 44, 31)).toBe(2);
  expect(scale(face, 44, 31)).toBe(2);
  // Too wide for the first page, too tall for the second one.
  expect(scale(creature, 37, 31)).toBe(1);
  expect(scale(creature, 44, 15)).toBe(1);
  expect(scale(creature, 14, 31)).toBeUndefined();
  expect(scale(creature, 44, 31, false)).toBeUndefined();
});
