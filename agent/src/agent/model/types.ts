/**
 * Provider-neutral model IR used by the Agent runtime.
 *
 * These shapes describe the block/message/tool loop that the application owns. The
 * OpenAI-compatible adapter is responsible for translating them to Qwen's wire format;
 * no vendor SDK type is allowed to leak back into orchestration, context management,
 * tools, or vision.
 */

export type ModelRole = "user" | "assistant";

export interface ModelCacheControl {
  type: "ephemeral";
}

export interface ModelTextBlock {
  type: "text";
  text: string;
  cache_control?: ModelCacheControl;
}

export interface ModelThinkingBlock {
  type: "thinking";
  thinking: string;
  signature?: string;
}

export interface ModelToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: unknown;
}

export interface ModelToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string | ModelTextBlock[];
  is_error?: boolean;
}

export interface ModelImageBlock {
  type: "image";
  source: { type: "base64"; media_type: string; data: string };
  cache_control?: ModelCacheControl;
}

export type ModelOutputBlock =
  | ModelTextBlock
  | ModelThinkingBlock
  | ModelToolUseBlock;

export type ModelContentBlock =
  | ModelOutputBlock
  | ModelToolResultBlock
  | ModelImageBlock;

export interface ModelMessageParam {
  role: ModelRole;
  content: string | ModelContentBlock[];
}

/** Normalized final provider usage; every counter is present even when it is zero. */
export interface ModelUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  reasoning_output_tokens: number;
  text_input_tokens: number;
  text_output_tokens: number;
  image_input_tokens: number;
  video_input_tokens: number;
}

export type ModelUsageDelta = Partial<ModelUsage>;

export interface ModelMessage {
  id: string;
  type: "message";
  role: "assistant";
  model: string;
  content: ModelOutputBlock[];
  stop_reason: string | null;
  stop_sequence: string | null;
  usage: ModelUsage;
}

export interface ModelTool {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
}

export type ModelToolChoice =
  | { type: "auto" | "any" | "none" }
  | { type: "tool"; name: string };

export type ModelThinkingConfig =
  | { type: "disabled" }
  | { type: "enabled"; budget_tokens: number };

export interface ModelRequest {
  model: string;
  max_tokens: number;
  system?: string | ModelTextBlock[];
  messages: ModelMessageParam[];
  tools?: ModelTool[];
  tool_choice?: ModelToolChoice;
  temperature?: number;
  thinking?: ModelThinkingConfig;
}

export type ModelBlockStart =
  | { type: "text" }
  | { type: "thinking" }
  | { type: "tool_use"; id: string; name: string };

export type ModelBlockDelta =
  | { type: "text_delta"; text: string }
  | { type: "thinking_delta"; thinking: string }
  | { type: "input_json_delta"; partial_json: string };

export type ModelStreamEvent =
  | { type: "message_start"; message: ModelMessage }
  | { type: "message_delta"; usage: ModelUsageDelta }
  | { type: "content_block_start"; index: number; content_block: ModelBlockStart }
  | { type: "content_block_delta"; index: number; delta: ModelBlockDelta }
  | { type: "content_block_stop"; index: number }
  | { type: "message_stop" };

export interface ModelMessageStream extends AsyncIterable<ModelStreamEvent> {
  finalMessage(): Promise<ModelMessage>;
  abort?(): void;
}

export interface ModelClient {
  messages: {
    stream(
      params: ModelRequest,
      options?: { signal?: AbortSignal },
    ): ModelMessageStream;
  };
}
