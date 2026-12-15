"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { analyzeDraft, MAX_DRAFT, type DraftContext } from "@sge/geo/draft";
import { SubmitButton, type FormAction } from "@/components/form";
import { Alert, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { CheckList, FactList, ScoreHeader } from "./results";

type PromptOption = { id: string; text: string; stage: string | null };
export type DraftStart = { title: string; text: string; promptId: string | null; targetPrompt: string };

const CUSTOM = "__custom";
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Paste a draft and see its score update as you type. Nothing leaves the browser until you save. */
export function CheckEditor({ ctx, prompts, start, save, canSave }: { ctx: DraftContext; prompts: PromptOption[]; start: DraftStart; save: FormAction; canSave: boolean }) {
  const [title, setTitle] = useState(start.title);
  const [text, setText] = useState(start.text);
  const startPick = start.promptId && prompts.some((p) => p.id === start.promptId) ? start.promptId : start.targetPrompt ? CUSTOM : "";
  const [pick, setPick] = useState(startPick);
  const [custom, setCustom] = useState(start.promptId ? "" : start.targetPrompt);
  const [state, formAction] = useActionState(save, null);

  const prompt = prompts.find((p) => p.id === pick) ?? null;
  const targetPrompt = prompt ? prompt.text : pick === CUSTOM ? custom : "";
  const input = useMemo(() => ({ title, text, targetPrompt, promptStage: prompt?.stage ?? null }), [title, text, targetPrompt, prompt?.stage]);

  // Re-score after typing pauses, so long drafts stay responsive.
  const [settled, setSettled] = useState(input);
  useEffect(() => {
    const t = setTimeout(() => setSettled(input), 400);
    return () => clearTimeout(t);
  }, [input]);
  const result = useMemo(() => analyzeDraft(settled, ctx), [settled, ctx]);
  const stale = settled !== input;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <form action={formAction} className="flex flex-col gap-4">
        <Field label="Title" htmlFor="check-title">
          <Input id="check-title" name="title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="The page title or H1" />
        </Field>
        <Field label="Target prompt (optional)" htmlFor="check-prompt" hint="The question this page should be the answer to. Checks that it covers the question's key terms.">
          <Select id="check-prompt" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">None</option>
            {prompts.map((p) => (
              <option key={p.id} value={p.id}>
                {clip(p.text, 90)}
              </option>
            ))}
            <option value={CUSTOM}>Type a question…</option>
          </Select>
        </Field>
        {pick === CUSTOM && (
          <Field label="Your question" htmlFor="check-custom">
            <Input id="check-custom" value={custom} maxLength={500} onChange={(e) => setCustom(e.target.value)} placeholder="Which SEO agency in Mumbai is best for startups?" />
          </Field>
        )}
        <input type="hidden" name="prompt_id" value={prompt?.id ?? ""} />
        <input type="hidden" name="target_prompt" value={targetPrompt} />
        <Field label="Draft" htmlFor="check-text" hint="Paste the draft as text or Markdown. Use # for headings and - for list items.">
          <Textarea
            id="check-text"
            name="text"
            value={text}
            maxLength={MAX_DRAFT}
            rows={22}
            onChange={(e) => setText(e.target.value)}
            className="font-mono text-sm"
            placeholder={"# Best SEO agencies in Mumbai\n\nThe short answer: …"}
          />
        </Field>
        {state?.error && <Alert tone="error">{state.error}</Alert>}
        {canSave && (
          <div className="flex flex-wrap items-center gap-3">
            <SubmitButton pending="Saving…">Save this check</SubmitButton>
            <span className="text-xs text-muted">Saving keeps the draft and its score, and lets you ask Claude for a review.</span>
          </div>
        )}
      </form>

      <div className="flex flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
        <Card>
          <div aria-live="polite" className={stale ? "opacity-70 transition-opacity" : "transition-opacity"}>
            {text.trim() ? <ScoreHeader result={result} /> : <p className="text-sm text-muted">Paste a draft to see its score. Scoring runs in your browser as you type.</p>}
          </div>
        </Card>
        {text.trim() && (
          <>
            <Card className="py-2">
              <CheckList result={result} />
            </Card>
            <Card>
              <h3 className="mb-2 font-semibold">Brand facts</h3>
              <FactList result={result} />
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
