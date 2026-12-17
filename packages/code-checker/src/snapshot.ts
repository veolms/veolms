/*
 * Captured at load, before learner code runs: a getter executes learner code in the
 * middle of the copy, so nothing here may look up a global by name at copy time.
 */
const nativeKeys = Object.keys;
const nativeIsArray = Array.isArray;
const nativeGetProto = Object.getPrototypeOf;
const nativeDefine = Object.defineProperty;
const nativeCreate = Object.create;
const nativeApply = Reflect.apply;
const nativeObjectProto = Object.prototype;
const NativeDate = Date;
const nativeGetTime = Date.prototype.getTime;
const nativeIsView = ArrayBuffer.isView;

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
  const isArray = nativeIsArray(value);
  const copy: Record<PropertyKey, unknown> = isArray
    ? new Array((value as unknown[]).length)
    : nativeCreate(
        nativeIsView(value) ? nativeObjectProto : nativeGetProto(value),
      );
  from[from.length] = value;
  to[to.length] = copy;
  const keys = nativeKeys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    // defineProperty, not assignment: a "__proto__" key must stay an own property.
    nativeDefine(copy, key, {
      value: snapshot((value as Record<string, unknown>)[key], from, to),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return copy;
}
