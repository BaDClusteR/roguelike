// The same value from 0 to 1 for the same cell: scatter that needs neither state nor an order.
export function grain(seed: number, x: number, y: number): number {
  let hash = (seed ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x1_0000_0000;
}
