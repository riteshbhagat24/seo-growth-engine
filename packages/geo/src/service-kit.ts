/**
 * Shared plumbing for the workspace-facing services: permission-checked transactions and error mapping.
 * AI visibility is a paid section: `run` refuses a workspace whose plan doesn't include it.
 */
import { ZodError, type z } from "zod";
import { AppError, assertId, inPaidWorkspace, isUniqueViolation, requireAction, type Action, type Actor, type Member, type WorkspaceAccess } from "@sge/core";
import type { Db } from "@sge/db";
import { AssistError } from "./assist";
import { PlanInputError } from "./plan";
import { ScanRefused } from "./scans";
import { NotFoundError, SqlTx } from "./sql";

export function toAppError(e: unknown): unknown {
  if (e instanceof AppError) return e;
  if (e instanceof ScanRefused) return new AppError("conflict", e.message);
  if (e instanceof PlanInputError) return new AppError("invalid_input", e.message);
  if (e instanceof AssistError) return new AppError("conflict", e.message);
  if (e instanceof NotFoundError) return new AppError("not_found", "Not found");
  if (e instanceof ZodError) return new AppError("invalid_input", e.issues[0]?.message ?? "Invalid input");
  if (isUniqueViolation(e, "geo_scans_one_running_uq")) return new AppError("conflict", "A scan is already running for this website.");
  if (isUniqueViolation(e)) return new AppError("conflict", "That already exists");
  return e;
}

/** Schema parse whose failures become user-facing AppErrors (the schemas carry the wording). */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  try {
    return schema.parse(value);
  } catch (e) {
    throw toAppError(e);
  }
}

export async function run<T>(db: Db, actor: Actor, access: WorkspaceAccess, action: Action, fn: (tx: SqlTx, member: Member) => Promise<T>): Promise<T> {
  try {
    return await inPaidWorkspace(db, actor, access, async (tx, member) => {
      requireAction(member.role, action);
      return fn(new SqlTx(tx, access.workspace.id), member);
    });
  } catch (e) {
    throw toAppError(e);
  }
}

export async function visibleWebsite(tx: SqlTx, websiteId: string) {
  assertId(websiteId, "Website");
  const w = await tx.maybe<{ id: string; domain: string; display_name: string | null }>(`select id, domain, display_name from websites where id = $1`, [websiteId]);
  if (!w) throw new AppError("not_found", "Website not found");
  return w;
}
