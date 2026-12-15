// Which analytics sources are AI assistants. Pure and client-safe.

export interface AiAssistant {
  name: string;
  /** Hostnames: a source matches the host itself or any subdomain. */
  hosts: string[];
  /** Bare utm_source values some assistants add to links. */
  tokens: string[];
}

export const AI_ASSISTANTS: readonly AiAssistant[] = [
  { name: "ChatGPT", hosts: ["chatgpt.com", "chat.openai.com"], tokens: ["chatgpt", "openai"] },
  { name: "Perplexity", hosts: ["perplexity.ai"], tokens: ["perplexity"] },
  { name: "Claude", hosts: ["claude.ai"], tokens: ["claude"] },
  { name: "Gemini", hosts: ["gemini.google.com", "bard.google.com"], tokens: ["gemini"] },
  { name: "Copilot", hosts: ["copilot.microsoft.com", "copilot.cloud.microsoft"], tokens: ["copilot"] },
  { name: "DeepSeek", hosts: ["deepseek.com"], tokens: ["deepseek"] },
  { name: "Meta AI", hosts: ["meta.ai"], tokens: [] },
  { name: "Grok", hosts: ["grok.com"], tokens: ["grok"] },
  { name: "You.com", hosts: ["you.com"], tokens: [] },
  { name: "Poe", hosts: ["poe.com"], tokens: [] },
  { name: "Mistral", hosts: ["chat.mistral.ai"], tokens: [] },
  { name: "Phind", hosts: ["phind.com"], tokens: [] },
  { name: "Duck.ai", hosts: ["duck.ai"], tokens: [] },
  { name: "Pi", hosts: ["pi.ai"], tokens: [] }
];

/** Every host counted as AI, for the page's footnote. */
export const AI_SOURCE_HOSTS = AI_ASSISTANTS.flatMap((a) => a.hosts);

/** The assistant behind a GA4 session source ("chatgpt.com", "www.perplexity.ai", "claude"), or null. */
export function aiAssistantFor(source: string): string | null {
  let s = source.trim().toLowerCase();
  if (!s || s === "(direct)" || s === "(not set)") return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const cut = s.search(/[/?#:\s]/);
  if (cut >= 0) s = s.slice(0, cut);
  s = s.replace(/^www\./, "").replace(/\.$/, "");
  for (const a of AI_ASSISTANTS) {
    if (a.hosts.some((h) => s === h || s.endsWith(`.${h}`))) return a.name;
    if (a.tokens.includes(s)) return a.name;
  }
  return null;
}
