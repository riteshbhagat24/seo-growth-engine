import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { assistUnavailableMessage, type AssistAvailability } from "@sge/geo";
import { ActionForm, SubmitButton, type FormAction } from "@/components/form";
import { Card, CardHeader } from "@/components/ui";
import { usd } from "./ui";

/** A box offering one optional Claude request: what it does, what it costs, and why it can't run when it can't. */
export function ClaudeBox({
  title,
  description,
  what,
  availability,
  action,
  button,
  pending,
  canRun,
  children
}: {
  title: string;
  description: ReactNode;
  /** Names the feature in "… needs live mode" messages. */
  what: string;
  availability: AssistAvailability;
  action: FormAction;
  button: string;
  pending: string;
  canRun: boolean;
  children?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader icon={<Sparkles className="size-4" />} title={title} description={description} />
      {availability.available ? (
        canRun ? (
          <ActionForm action={action} className="mt-3 flex flex-wrap items-center gap-3">
            <SubmitButton variant="secondary" pending={pending}>
              {button}
            </SubmitButton>
            <span className="text-xs text-muted">
              Uses Claude Haiku. About {usd(availability.estCostUsd)} a run, counted toward this month&apos;s AI spending cap.
            </span>
          </ActionForm>
        ) : (
          <p className="mt-2 text-sm text-muted">Your role can view results but not run Claude requests.</p>
        )
      ) : (
        <p className="mt-2 text-sm text-muted">{assistUnavailableMessage(availability.reason, what)}</p>
      )}
      {children}
    </Card>
  );
}
