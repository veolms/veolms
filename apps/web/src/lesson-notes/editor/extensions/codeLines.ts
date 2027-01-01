/** Line arithmetic for a code block's text, shared by its colouring. */

/** Where each line starts in the text. */
export function lineStartsOf(lines: readonly string[]) {
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return starts;
}

/** The line holding a text offset, given where each line starts. */
export function lineAt(lineStarts: readonly number[], offset: number) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((lineStarts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** How many lines two versions share at the start, and then at the end. */
export function alignLines(
  before: readonly (string | undefined)[],
  after: readonly string[],
) {
  const shortest = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shortest && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++;
  }
  return { prefix, suffix };
}

/**
 * `after`-numbered copy of `values` (numbered as `before`), with the
 * changed middle left empty; `drop` gets the values left out. `before`
 * must hold every line of the old text, or lines would be matched wrongly.
 */
export function realign<T>(
  values: readonly (T | undefined)[],
  before: readonly (string | undefined)[],
  after: readonly string[],
  drop?: (value: T) => void,
) {
  const { prefix, suffix } = alignLines(before, after);
  const shift = after.length - before.length;
  const next: (T | undefined)[] = new Array<T | undefined>(after.length);
  for (let line = 0; line < prefix; line++) next[line] = values[line];
  for (let line = after.length - suffix; line < after.length; line++) {
    next[line] = values[line - shift];
  }
  if (drop) {
    for (let line = prefix; line < before.length - suffix; line++) {
      const value = values[line];
      if (value !== undefined) drop(value);
    }
  }
  return next;
}
