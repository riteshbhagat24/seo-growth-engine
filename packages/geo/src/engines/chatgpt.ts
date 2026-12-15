// ChatGPT stand-in: OpenAI's Responses API with its web search tool turned on.
// API answers can differ from what people see in the ChatGPT app.
import { dedupe, mergeCitations } from "../util";
import { postJson } from "./http";
import type { Engine, EngineResult } from "./types";

export const chatgpt: Engine = {
  id: "chatgpt",
  label: "ChatGPT",
  provider: "OpenAI",
  keyProvider: "openai",
  defaultModel: "gpt-5-mini",
  async run({ prompt, country, apiKey, model, signal }) {
    const tool: Record<string, unknown> = { type: "web_search" };
    if (country) tool.user_location = { type: "approximate", country };
    const body: Record<string, unknown> = {
      model,
      input: prompt,
      tools: [tool],
      tool_choice: "auto",
      include: ["web_search_call.action.sources"]
    };
    if (/^(gpt-5|o\d)/.test(model)) body.reasoning = { effort: "low" };
    const data = await postJson("https://api.openai.com/v1/responses", { headers: { authorization: `Bearer ${apiKey}` }, body, signal });
    return parseOpenAI(data);
  }
};

export function parseOpenAI(data: any): EngineResult {
  let answer = "";
  const cited: { url: string; title: string }[] = [];
  const sources: { url: string; title: string }[] = [];
  const queries: string[] = [];
  let searches = 0;
  for (const item of data?.output ?? []) {
    if (item.type === "web_search_call") {
      const action = item.action ?? {};
      if (action.type === "search" || action.query || action.queries) searches++;
      if (action.query) queries.push(action.query);
      for (const q of action.queries ?? []) queries.push(q);
      for (const s of action.sources ?? []) if (s.url) sources.push({ url: s.url, title: s.title ?? "" });
      if (action.url) sources.push({ url: action.url, title: "" });
    } else if (item.type === "message") {
      for (const part of item.content ?? []) {
        if (part.type !== "output_text") continue;
        answer += (answer ? "\n\n" : "") + part.text;
        for (const a of part.annotations ?? []) if (a.type === "url_citation" && a.url) cited.push({ url: a.url, title: a.title ?? "" });
      }
    }
  }
  return {
    answer: answer.trim(),
    citations: mergeCitations(cited, sources),
    searchQueries: dedupe(queries),
    model: data?.model ?? "",
    inputTokens: data?.usage?.input_tokens ?? 0,
    outputTokens: data?.usage?.output_tokens ?? 0,
    searches
  };
}
