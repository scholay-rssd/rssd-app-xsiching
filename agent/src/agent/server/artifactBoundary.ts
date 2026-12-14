/**
 * Generic boundary rules for Agent-owned artifacts.
 *
 * The full artifact is a control-plane object: it contains the persisted chart,
 * public presentation and sometimes ritual-only client state.  The model does
 * not need those latter two copies.  This module keeps the HTTP boundary and
 * tool runtime on one projection/size policy without interpreting any
 * divination-system fields.
 */

import type { AgentArtifact } from "../tools/registry.ts";
import type { ModelContentBlock, ModelMessageParam } from "../model/types.ts";

const positiveEnv = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
};

export const ARTIFACT_MAX_COUNT = positiveEnv("EXECUTOR_ARTIFACT_MAX_COUNT", 8);
export const ARTIFACT_MAX_ITEM_BYTES = positiveEnv("EXECUTOR_ARTIFACT_MAX_ITEM_BYTES", 96 * 1024);
export const ARTIFACT_MAX_TOTAL_BYTES = positiveEnv("EXECUTOR_ARTIFACT_MAX_TOTAL_BYTES", 128 * 1024);

export interface ModelArtifactProjection {
  version: "agent-artifact.v1";
  artifactId: string;
  scopeId: string;
  system: string;
  chart: Record<string, unknown>;
}

/** The only artifact fields allowed into model context. */
export function projectArtifactForModel(artifact: AgentArtifact): ModelArtifactProjection {
  return {
    version: artifact.version,
    artifactId: artifact.artifactId,
    scopeId: artifact.scopeId,
    system: artifact.system,
    chart: artifact.chart,
  };
}

export function appendArtifactContext(
  messages: ModelMessageParam[],
  artifacts: AgentArtifact[],
): ModelMessageParam[] {
  if (!artifacts.length) return messages;
  const out = messages.map((message) => ({ ...message }));
  const projected = artifacts.map(projectArtifactForModel);
  const context =
    "【本卷已有的 Agent 工具产物】以下盘面已由确定性工具生成。继续据此处理；" +
    "是否沿用、是否另开新事由你结合用户原话判断，不要改写盘面。\n" +
    JSON.stringify(projected);
  for (let index = out.length - 1; index >= 0; index -= 1) {
    if (out[index].role !== "user") continue;
    if (typeof out[index].content === "string") {
      out[index].content = `${out[index].content}\n\n${context}`;
    } else if (Array.isArray(out[index].content)) {
      out[index].content = [
        ...(out[index].content as ModelContentBlock[]),
        { type: "text" as const, text: context },
      ];
    }
    return out;
  }
  return out;
}

export type ArtifactCollectionsResult =
  | { ok: true; artifacts: AgentArtifact[]; sealedArtifacts: AgentArtifact[] }
  | { ok: false; status: 400 | 413; error: string; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isAgentArtifact(value: unknown): value is AgentArtifact {
  if (!isRecord(value)) return false;
  return value.version === "agent-artifact.v1"
    && typeof value.artifactId === "string" && value.artifactId.length > 0
    && typeof value.scopeId === "string" && value.scopeId.length > 0
    && value.kind === "divination.chart"
    && typeof value.system === "string" && value.system.length > 0
    && isRecord(value.chart);
}

function byteLength(value: unknown): number | null {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  } catch {
    return null;
  }
}

/**
 * Validate both disclosed and sealed collections under one combined budget.
 * Rejecting is deliberate: silently dropping a sealed artifact can rerun a
 * random ritual, while silently dropping a disclosed artifact changes what the
 * Agent believes the existing reading contains.
 */
export function validateArtifactCollections(
  rawArtifacts: unknown,
  rawSealedArtifacts: unknown,
): ArtifactCollectionsResult {
  if (rawArtifacts !== undefined && !Array.isArray(rawArtifacts)) {
    return { ok: false, status: 400, error: "invalid_artifacts", message: "artifacts must be an array" };
  }
  if (rawSealedArtifacts !== undefined && !Array.isArray(rawSealedArtifacts)) {
    return {
      ok: false,
      status: 400,
      error: "invalid_artifacts",
      message: "sealedArtifacts must be an array",
    };
  }
  const artifacts = (rawArtifacts ?? []) as unknown[];
  const sealedArtifacts = (rawSealedArtifacts ?? []) as unknown[];
  const combined = [...artifacts, ...sealedArtifacts];
  if (combined.length > ARTIFACT_MAX_COUNT) {
    return {
      ok: false,
      status: 413,
      error: "artifacts_too_large",
      message: `too many artifacts (max ${ARTIFACT_MAX_COUNT})`,
    };
  }

  let totalBytes = 0;
  for (const artifact of combined) {
    if (!isAgentArtifact(artifact)) {
      return {
        ok: false,
        status: 400,
        error: "invalid_artifacts",
        message: "artifact envelope is invalid",
      };
    }
    const itemBytes = byteLength(artifact);
    if (itemBytes === null) {
      return {
        ok: false,
        status: 400,
        error: "invalid_artifacts",
        message: "artifact is not JSON serializable",
      };
    }
    if (itemBytes > ARTIFACT_MAX_ITEM_BYTES) {
      return {
        ok: false,
        status: 413,
        error: "artifacts_too_large",
        message: `artifact exceeds ${ARTIFACT_MAX_ITEM_BYTES} bytes`,
      };
    }
    totalBytes += itemBytes;
    if (totalBytes > ARTIFACT_MAX_TOTAL_BYTES) {
      return {
        ok: false,
        status: 413,
        error: "artifacts_too_large",
        message: `artifacts exceed ${ARTIFACT_MAX_TOTAL_BYTES} total bytes`,
      };
    }
  }

  return {
    ok: true,
    artifacts: artifacts as AgentArtifact[],
    sealedArtifacts: sealedArtifacts as AgentArtifact[],
  };
}
