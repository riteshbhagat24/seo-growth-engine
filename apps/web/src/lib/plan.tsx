import "server-only";
import { cache, type ReactElement } from "react";
import { planAccess, salesEmail, type PlanAccess } from "@sge/core";
import { UpgradeNotice, type PaidSection } from "@/components/upgrade";
import { db } from "./db";
import { currentActor, requireWorkspace } from "./session";

/** What the workspace's plan opens, for this request (memoised per render). */
export const workspacePlan = cache(
  async (slug: string): Promise<PlanAccess> => {
    const [actor, access] = await Promise.all([
      currentActor(),
      requireWorkspace(slug),
    ]);
    return planAccess(db(), actor, access);
  },
);

/**
 * For a page in a paid section: the contact-sales screen when the workspace's plan doesn't include the section,
 * else null. The page returns it before loading anything. The services refuse on their own (`inPaidWorkspace`);
 * this is the friendly screen in front of them, and it has to sit in the page, not in a layout: a layout that
 * leaves its children out doesn't stop the page from rendering.
 */
export async function lockedSection(
  slug: string,
  section: PaidSection,
): Promise<ReactElement | null> {
  const plan = await workspacePlan(slug);
  return plan.fullAccess ? null : (
    <UpgradeNotice
      section={section}
      planName={plan.planName}
      email={salesEmail()}
    />
  );
}
