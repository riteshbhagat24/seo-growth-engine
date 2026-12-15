import { estimateCost, TYPICAL_ANSWER } from "../pricing";
import { chatgpt } from "./chatgpt";
import { claude } from "./claude";
import { gemini } from "./gemini";
import { perplexity } from "./perplexity";
import type { Engine, EngineId } from "./types";

export * from "./types";
export { parseOpenAI } from "./chatgpt";
export { parseClaude, CLAUDE_MODELS } from "./claude";
export { parseGemini } from "./gemini";
export { parsePerplexity } from "./perplexity";
export { simulate } from "./simulator";

export const ENGINES: Record<EngineId, Engine> = { chatgpt, claude, gemini, perplexity };

/** The model an engine uses for this website (Claude's is chosen in settings). */
export const modelFor = (engine: EngineId, claudeModel: string) => (engine === "claude" ? claudeModel : ENGINES[engine].defaultModel);

/** Ballpark cost of one answer from this engine. */
export const typicalAnswerCost = (engine: EngineId, claudeModel: string) => estimateCost(modelFor(engine, claudeModel), TYPICAL_ANSWER[engine]);

export const ENGINE_COLORS: Record<EngineId, string> = { chatgpt: "#00a888", claude: "#e76624", gemini: "#257de0", perplexity: "#d28e05" };
