/** Tokens one or more AI calls used, split the way providers bill them. */
export interface Usage {
  /** Input tokens at the full price (not read from the cache). */
  input: number;
  output: number;
  cacheRead: number;
  /** Claude only: input written to the cache, billed at 1.25× input. */
  cacheWrite: number;
}

export const NO_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
};

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
  };
}

/**
 * List prices in US dollars per million tokens: [input, output, cache read].
 * Copied from the VeoLMS AI catalogue (packages/contracts/src/ai.ts); keep
 * the two in step when prices change.
 */
const PRICES: Record<string, [number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
  "gpt-6.2-astra": [8, 40, 0.4],
  "gpt-6.2-sol": [2, 10, 0.1],
  "gpt-6.1-terra": [1, 5, 0.05],
  "gpt-6-luna": [0.1, 0.5, 0.01],
  "gemini-4-carbon": [4, 20, 0.2],
  "gemini-4-hydrogen": [1.5, 7.5, 0.075],
  "gemini-3.8-flash": [1.5, 7.5, 0.15],
  "gemini-3.1-flash-lite": [0.25, 1.5, 0.025],
  "grok-4.7": [2, 6, 0.5],
  "grok-4.3": [1.25, 2.5, 0.2],
};

/** Estimated cost in US dollars, or null for a model we have no price for. */
export function estimateUsd(model: string, usage: Usage): number | null {
  const price = PRICES[model];
  if (!price) return null;
  const [input, output, cacheRead] = price;
  return (
    (usage.input * input +
      usage.cacheWrite * input * 1.25 +
      usage.output * output +
      usage.cacheRead * cacheRead) /
    1_000_000
  );
}

/** One line for the creator: tokens used and roughly what they cost. */
export function usageLine(label: string, model: string, usage: Usage): string {
  const total = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
  if (total === 0) return "";
  const count = (value: number) => value.toLocaleString("en-US");
  const cached =
    usage.cacheRead > 0
      ? ` (${count(usage.cacheRead)} read from cache at a lower price)`
      : "";
  const usd = estimateUsd(model, usage);
  const cost =
    usd === null
      ? "Your AI provider's usage page shows the cost."
      : `About $${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)} at list price; your provider's usage page shows the exact amount.`;
  return `${label} used ${count(total)} tokens: ${count(usage.input + usage.cacheWrite + usage.cacheRead)} in${cached}, ${count(usage.output)} out. ${cost}`;
}
