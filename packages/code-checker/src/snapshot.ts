/*
 * Captured at load, before learner code runs: a getter executes learner code in the
 * middle of the copy, so nothing here may look up a global by name at copy time.
 */
const nativeKeys = Object.keys;
const nativeIsArray = Array.isArray;
const nativeDefine = Object.defineProperty;
const nativeCreate = Object.create;
const nativeSetProto = Object.setPrototypeOf;
const nativeApply = Reflect.apply;
const NativeArray = Array;
const NativeDate = Date;
const nativeGetTime = Date.prototype.getTime;

/**
 * The learner's answer as plain data, each property read exactly once. A getter or Proxy
 * that answers differently on every read cannot show one value to describe() and another
 * to equal(). A throwing getter throws here, which fails the case. Uses only functions
 * captured at load, because a getter runs learner code in the middle of the copy.
 */
export function snapshot(
  value: unknown,
  from: unknown[] = [],
  to: unknown[] = [],
): unknown {
  if (typeof value !== "object" || value === null) return value;
  for (let i = 0; i < from.length; i++) if (from[i] === value) return to[i];
  // A brand check: instanceof and getTime on the value both answer to learner code.
  let time: number | undefined;
  try {
    time = nativeApply(nativeGetTime, value, []) as number;
  } catch {
    // not a Date
  }
  if (time !== undefined) return new NativeDate(time);
  from[from.length] = value;
  const input = value as Record<string, unknown>;
  if (nativeIsArray(value)) {
    // Every index below length, read once: own, non-enumerable or inherited alike.
    const length = (value as unknown[]).length;
    const copy = new NativeArray(length);
    // No prototype: describe() runs JSON.stringify on the copy, and an inherited toJSON
    // (a class method, or one added to Array.prototype) would run learner code on it.
    nativeSetProto(copy, null);
    to[to.length] = copy;
    for (let i = 0; i < length; i++)
      define(copy, i, snapshot(input[i], from, to));
    return copy;
  }
  const copy = nativeCreate(null);
  to[to.length] = copy;
  const keys = nativeKeys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    define(copy, key, snapshot(input[key], from, to));
  }
  return copy;
}

// defineProperty, not assignment: a "__proto__" key must stay an own property.
function define(target: object, key: PropertyKey, value: unknown) {
  nativeDefine(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}
