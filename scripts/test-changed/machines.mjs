// Shares the chosen tests out over GitHub's machines. Pure: no git, no file reads.

/**
 * `target`: seconds of tests a machine gets before another one is worth its
 * start (about four minutes for a browser machine). `most`: all of them
 * together stay under the 20 jobs GitHub runs at a time, with room for the
 * other checks.
 */
export const LIMITS = {
  unit: { target: Infinity, most: 1 },
  flows: { target: 180, most: 3 },
  browser: { target: 360, most: 12 },
};

const average = (numbers) =>
  numbers.reduce((sum, n) => sum + n, 0) / (numbers.length || 1);

/** The longest files first, each on the machine that has the least to do. */
export function fillMachines(files, seconds, { target, most }) {
  if (files.length === 0) return [];
  // A file not timed yet counts as an average one.
  const usual = average(
    files.map((file) => seconds[file]).filter((s) => s !== undefined),
  );
  const timed = files
    .map((file) => ({ file, takes: seconds[file] ?? (usual || 1) }))
    .sort((a, b) => b.takes - a.takes || (a.file < b.file ? -1 : 1));
  const total = timed.reduce((sum, { takes }) => sum + takes, 0);
  const count = Math.min(most, files.length, Math.ceil(total / target) || 1);
  const machines = Array.from({ length: count }, () => ({
    files: [],
    takes: 0,
  }));
  for (const { file, takes } of timed) {
    const next = machines.reduce((a, b) => (b.takes < a.takes ? b : a));
    next.files.push(file);
    next.takes += takes;
  }
  return machines.map((machine) => machine.files.sort());
}

/** What the "Tests" workflow starts: one entry for each machine. */
export function planMachines(selection, seconds) {
  const kinds = {
    unit: [...selection.apiUnit, ...selection.packageUnit],
    flows: selection.flows,
    browser: selection.journeys,
  };
  return Object.entries(kinds).flatMap(([kind, files]) => {
    const parts = fillMachines(files, seconds, LIMITS[kind]);
    return parts.map((part, i) => ({
      name: parts.length > 1 ? `${kind} ${i + 1}` : kind,
      browser: kind === "browser",
      files: part,
    }));
  });
}
