/*
 * Learner code runs in the harness's own process and may overwrite built-ins
 * (JSON.stringify, Object.keys, Array.isArray ...). Everything that decides or
 * reports a verdict runs inside pristine(), which puts the original built-ins
 * back for that call and the learner's versions back after it.
 * Import this module before any learner code runs: it takes the snapshot on load.
 */
const roots: unknown[] = [
  Object,
  Function,
  Array,
  JSON,
  Math,
  Number,
  String,
  Boolean,
  Symbol,
  BigInt,
  Date,
  RegExp,
  Error,
  TypeError,
  Map,
  Set,
  WeakMap,
  Promise,
  Reflect,
  ArrayBuffer,
  Uint8Array,
  Object.getPrototypeOf(Uint8Array),
  Buffer,
  Object.getPrototypeOf([][Symbol.iterator]()),
];

type Entry = [object, PropertyKey, PropertyDescriptor];
const entries: Entry[] = [];
for (const root of roots) {
  for (const target of [root, (root as { prototype?: object }).prototype]) {
    if (!target) continue;
    for (const key of Reflect.ownKeys(target)) {
      const descriptor = Object.getOwnPropertyDescriptor(target, key);
      if (descriptor) entries.push([target as object, key, descriptor]);
    }
  }
}

// A learner can also swap the global itself (globalThis.JSON = ...), which the
// harness and shared.js read by name on every call.
for (const name of [
  "Object",
  "Function",
  "Array",
  "JSON",
  "Math",
  "Number",
  "String",
  "Boolean",
  "Symbol",
  "BigInt",
  "Date",
  "RegExp",
  "Error",
  "TypeError",
  "Map",
  "Set",
  "WeakMap",
  "Promise",
  "Reflect",
  "ArrayBuffer",
  "Uint8Array",
]) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  if (descriptor) entries.push([globalThis, name, descriptor]);
}

const same = (a: PropertyDescriptor, b?: PropertyDescriptor) =>
  !!b && a.value === b.value && a.get === b.get && a.set === b.set;

// Own copies and index loops: this code must not call anything the learner can replace.
const getDescriptor = Object.getOwnPropertyDescriptor;
const define = Object.defineProperty;

export function pristine<T>(run: () => T): T {
  const swapped: Entry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const current = getDescriptor(entry[0], entry[1]);
    if (same(entry[2], current)) continue;
    try {
      define(entry[0], entry[1], entry[2]);
      if (current) swapped[swapped.length] = [entry[0], entry[1], current];
    } catch {
      // not configurable: the learner could not have changed it either
    }
  }
  try {
    return run();
  } finally {
    for (let i = 0; i < swapped.length; i++) {
      try {
        define(swapped[i]![0], swapped[i]![1], swapped[i]![2]);
      } catch {
        // keep the original
      }
    }
  }
}
