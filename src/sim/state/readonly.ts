type ReadableTypedArray = number | "length" | "at" | "slice" | typeof Symbol.iterator;

export type DeepReadonly<T> = T extends Uint8Array | Uint16Array
  ? Readonly<Pick<T, ReadableTypedArray>>
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;
