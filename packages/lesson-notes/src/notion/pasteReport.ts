export interface NotionPasteOutcome {
  blockCount: number;
  picturesAdded: number;
  picturesFailed: number;
  lost: readonly { kind: string; count: number }[];
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function article(kind: string): string {
  return /^[aeiou]/i.test(kind) ? `an ${kind}` : `a ${kind}`;
}

/**
 * What a Notion paste brought, in plain words for the owner, for example
 * "Pasted 84 blocks. 17 pictures added. 1 picture could not be fetched.
 * 1 block could not be read: a sub-page."
 */
export function notionPasteReport(outcome: NotionPasteOutcome): string {
  const parts = [`Pasted ${count(outcome.blockCount, "block", "blocks")}.`];
  if (outcome.picturesAdded > 0) {
    parts.push(`${count(outcome.picturesAdded, "picture", "pictures")} added.`);
  }
  if (outcome.picturesFailed > 0) {
    parts.push(
      `${count(outcome.picturesFailed, "picture", "pictures")} could not be fetched.`,
    );
  }
  const lost = outcome.lost.reduce((sum, entry) => sum + entry.count, 0);
  if (lost > 0) {
    const kinds = outcome.lost
      .map((entry) =>
        entry.count === 1
          ? article(entry.kind)
          : `${entry.count} × ${entry.kind}`,
      )
      .join(", ");
    parts.push(
      `${count(lost, "block", "blocks")} could not be read: ${kinds}.`,
    );
  }
  return parts.join(" ");
}
