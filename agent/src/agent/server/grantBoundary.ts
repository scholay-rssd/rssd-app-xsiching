import type { AgentGrant } from "../tools/registry.ts";

const MAX_GRANTS = 8;
const MAX_ALLOWED_TOOLS = 16;
const MAX_ID_LENGTH = 160;

type GrantValidation =
  | { ok: true; grants: AgentGrant[] }
  | { ok: false; status: number; error: string; message: string };

function fail(message: string, status = 400): GrantValidation {
  return { ok: false, status, error: "invalid_grants", message };
}

function boundedString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

/**
 * Validate grants at the HTTP trust boundary and rebuild them field by field.
 * The object is supplied by FastAPI, never by the model, but it still crosses a
 * process boundary and therefore must not become authority through a TS cast.
 */
export function validateAgentGrants(
  raw: unknown,
  expectedScope: string | null | undefined,
): GrantValidation {
  if (raw === undefined || raw === null) return { ok: true, grants: [] };
  if (!Array.isArray(raw)) return fail("grants must be an array");
  if (raw.length > MAX_GRANTS) return fail(`grants exceeds maximum count ${MAX_GRANTS}`);
  if (raw.length > 0 && !boundedString(expectedScope)) {
    return fail("sessionId is required when grants are present");
  }

  const grants: AgentGrant[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return fail("each grant must be an object");
    }
    const grant = item as Record<string, unknown>;
    if (!boundedString(grant.dataClass)) return fail("grant dataClass is required");
    if (!boundedString(grant.scopeId)) return fail("grant scopeId is required");
    if (grant.scopeId !== expectedScope) return fail("grant scope does not match session", 403);
    if (!boundedString(grant.askId)) return fail("grant askId is required");
    if (!Array.isArray(grant.allowedTools)
        || grant.allowedTools.length === 0
        || grant.allowedTools.length > MAX_ALLOWED_TOOLS
        || grant.allowedTools.some((name) => !boundedString(name))) {
      return fail("grant allowedTools must be a non-empty bounded string array");
    }
    grants.push({
      dataClass: grant.dataClass,
      scopeId: grant.scopeId,
      askId: grant.askId,
      allowedTools: [...new Set(grant.allowedTools as string[])],
    });
  }
  return { ok: true, grants };
}
