/** The fields of `next` that differ from `before`; values are compared as is. */
export function changedFields<T extends object>(
  next: T,
  before: T,
): Partial<T> {
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => value !== before[key as keyof T],
    ),
  ) as Partial<T>;
}
