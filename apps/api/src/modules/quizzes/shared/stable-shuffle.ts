export function stableHash(value: string) {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

export function stableShuffle<T extends { id: string }>(
  items: T[],
  seed: string,
) {
  return [...items].sort((left, right) => {
    const hashDifference =
      stableHash(`${seed}:${left.id}`) - stableHash(`${seed}:${right.id}`);
    return hashDifference || left.id.localeCompare(right.id);
  });
}
