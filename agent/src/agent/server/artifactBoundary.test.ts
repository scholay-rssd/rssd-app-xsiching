import { describe, expect, test } from "bun:test";

import type { AgentArtifact } from "../tools/registry.ts";
import {
  ARTIFACT_MAX_COUNT,
  ARTIFACT_MAX_ITEM_BYTES,
  ARTIFACT_MAX_TOTAL_BYTES,
  appendArtifactContext,
  projectArtifactForModel,
  validateArtifactCollections,
} from "./artifactBoundary.ts";

function artifact(id: string, filler = ""): AgentArtifact {
  return {
    version: "agent-artifact.v1",
    artifactId: id,
    scopeId: "conversation-1",
    kind: "divination.chart",
    system: "meihua",
    chart: { primary: "乾", filler },
    presentation: {
      card_type: "chart",
      payload: { privatePresentationMarker: "must-not-reach-model" },
    },
    client: { privateClientMarker: "must-not-reach-model" },
  };
}

describe("Agent artifact HTTP boundary", () => {
  test("model projection keeps identity/scope/chart and strips presentation/client", () => {
    const full = artifact("artifact-1");
    expect(projectArtifactForModel(full)).toEqual({
      version: "agent-artifact.v1",
      artifactId: "artifact-1",
      scopeId: "conversation-1",
      system: "meihua",
      chart: full.chart,
    });

    const input = [{ role: "user" as const, content: "继续看" }];
    const output = appendArtifactContext(input, [full]);
    expect(input[0].content).toBe("继续看"); // caller history is not mutated
    expect(String(output[0].content)).toContain('"scopeId":"conversation-1"');
    expect(String(output[0].content)).toContain('"primary":"乾"');
    expect(String(output[0].content)).not.toContain("privatePresentationMarker");
    expect(String(output[0].content)).not.toContain("privateClientMarker");
    expect(String(output[0].content)).not.toContain('"presentation"');
    expect(String(output[0].content)).not.toContain('"client"');
  });

  test("disclosed and sealed artifacts share one count/byte budget", () => {
    const valid = validateArtifactCollections([artifact("open")], [artifact("sealed")]);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.artifacts).toHaveLength(1);
      expect(valid.sealedArtifacts).toHaveLength(1);
    }

    const tooMany = validateArtifactCollections(
      Array.from({ length: ARTIFACT_MAX_COUNT }, (_, index) => artifact(`a-${index}`)),
      [artifact("one-too-many")],
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.status).toBe(413);

    const tooLarge = validateArtifactCollections(
      [artifact("oversized", "x".repeat(ARTIFACT_MAX_ITEM_BYTES))],
      [],
    );
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.status).toBe(413);

    const each = Math.min(
      ARTIFACT_MAX_ITEM_BYTES - 2_000,
      Math.floor(ARTIFACT_MAX_TOTAL_BYTES * 0.6),
    );
    const tooLargeTogether = validateArtifactCollections(
      [artifact("open-heavy", "x".repeat(each))],
      [artifact("sealed-heavy", "x".repeat(each))],
    );
    expect(tooLargeTogether.ok).toBe(false);
    if (!tooLargeTogether.ok) expect(tooLargeTogether.status).toBe(413);
  });

  test("invalid envelopes fail closed instead of silently disappearing", () => {
    expect(validateArtifactCollections("bad", []).ok).toBe(false);
    expect(validateArtifactCollections([], { bad: true }).ok).toBe(false);
    const missingScope = { ...artifact("legacy") } as Record<string, unknown>;
    delete missingScope.scopeId;
    const result = validateArtifactCollections([missingScope], []);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(400);
  });
});

