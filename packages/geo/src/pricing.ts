/**
 * Rough list prices in US dollars, used to estimate scan cost and to enforce the
 * monthly spending cap. Providers change these often: check each pricing page
 * before quoting costs. Matched by model-name prefix (longest prefix wins).
 *   in / out    dollars per million input / output tokens
 *   perSearch   dollars per web search the model runs
 *   perRequest  flat dollars per request (search-grounding fees)
 */
export interface Price {
  in: number;
  out: number;
  perSearch?: number;
  perRequest?: number;
}

export const PRICES: Record<string, Price> = {
  "gpt-5-mini": { in: 0.25, out: 2.0, perSearch: 0.01 },
  "gpt-5": { in: 1.25, out: 10.0, perSearch: 0.01 },
  "claude-opus-5-5": { in: 4.0, out: 20.0, perSearch: 0.01 },
  "claude-sonnet-5-5": { in: 2.0, out: 10.0, perSearch: 0.01 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, perSearch: 0.01 },
  gemini: { in: 0.3, out: 2.5, perRequest: 0.035 },
  sonar: { in: 1.0, out: 1.0, perRequest: 0.005 }
};

const DEFAULT_PRICE: Price = { in: 2.0, out: 8.0, perSearch: 0.01 };

export function priceFor(model = ""): Price {
  const key = Object.keys(PRICES)
    .filter((prefix) => model.startsWith(prefix))
    .sort((a, b) => b.length - a.length)[0];
  return key ? PRICES[key]! : DEFAULT_PRICE;
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  searches?: number;
  requests?: number;
}

export function estimateCost(model: string, { inputTokens = 0, outputTokens = 0, searches = 0, requests = 1 }: Usage = {}): number {
  const p = priceFor(model);
  return (inputTokens / 1e6) * p.in + (outputTokens / 1e6) * p.out + searches * (p.perSearch ?? 0) + requests * (p.perRequest ?? 0);
}

/** Ballpark usage of one answer, for the "what will a scan cost" estimate. */
export const TYPICAL_ANSWER: Record<string, Usage> = {
  chatgpt: { inputTokens: 9000, outputTokens: 1200, searches: 2 },
  claude: { inputTokens: 18000, outputTokens: 1200, searches: 2 },
  gemini: { inputTokens: 300, outputTokens: 1500, requests: 1 },
  perplexity: { inputTokens: 300, outputTokens: 900, requests: 1 }
};

/** Ballpark cost of Claude Haiku scoring one answer. */
export const TYPICAL_SCORING: Usage = { inputTokens: 2500, outputTokens: 400, requests: 0 };
