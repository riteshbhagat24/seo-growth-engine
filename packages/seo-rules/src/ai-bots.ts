// The crawlers AI assistants and search engines send, shared by the AI readiness
// audit (robots.txt verdicts) and the AI crawler log reader. No imports: this file
// is safe to bundle for the browser.

export type BotPurpose = "search" | "user" | "training";

export interface AiBot {
  id: string;
  /** The user-agent token, as written in robots.txt and in access logs. */
  name: string;
  company: string;
  purpose: BotPurpose;
  /** Checked against robots.txt by the AI readiness audit. */
  audit: boolean;
  /**
   * How the log reader counts it: "ai" for AI crawlers, "search" for classic
   * search engine bots, null for robots.txt switches that never crawl.
   */
  logs: "ai" | "search" | null;
}

export const PURPOSE_LABEL: Record<BotPurpose, string> = {
  search: "Search",
  user: "Fetches for a user",
  training: "Training"
};

const bot = (name: string, company: string, purpose: BotPurpose, audit: boolean, logs: AiBot["logs"]): AiBot => ({
  id: name.toLowerCase(),
  name,
  company,
  purpose,
  audit,
  logs
});

export const AI_BOTS: readonly AiBot[] = [
  // Search: decide whether a page can appear (and be cited) in AI search answers.
  bot("OAI-SearchBot", "OpenAI", "search", true, "ai"),
  bot("Claude-SearchBot", "Anthropic", "search", true, "ai"),
  bot("PerplexityBot", "Perplexity", "search", true, "ai"),
  bot("Googlebot", "Google", "search", true, "search"),
  bot("Bingbot", "Microsoft", "search", true, "search"),
  bot("Applebot", "Apple", "search", false, "search"),
  // Fetching a page because a person asked an assistant about it.
  bot("ChatGPT-User", "OpenAI", "user", true, "ai"),
  bot("Claude-User", "Anthropic", "user", true, "ai"),
  bot("Perplexity-User", "Perplexity", "user", true, "ai"),
  bot("Meta-ExternalFetcher", "Meta", "user", false, "ai"),
  bot("DuckAssistBot", "DuckDuckGo", "user", false, "ai"),
  bot("MistralAI-User", "Mistral", "user", false, "ai"),
  // Collecting pages to train models. Blocking these is a valid choice.
  bot("GPTBot", "OpenAI", "training", true, "ai"),
  bot("ClaudeBot", "Anthropic", "training", true, "ai"),
  bot("Google-Extended", "Google", "training", true, null),
  bot("Applebot-Extended", "Apple", "training", true, null),
  bot("CCBot", "Common Crawl", "training", true, "ai"),
  bot("Meta-ExternalAgent", "Meta", "training", true, "ai"),
  bot("Amazonbot", "Amazon", "training", true, "ai"),
  bot("Bytespider", "ByteDance", "training", true, "ai")
];

/** Bots the readiness audit checks in robots.txt (16). */
export const AUDITED_BOTS = AI_BOTS.filter((b) => b.audit);
