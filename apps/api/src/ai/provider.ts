/**
 * The AI provider boundary. The service talks only to this interface, so the
 * Anthropic API, the demo generator and the test fake are interchangeable.
 */
export interface AiProviderRequest {
  model: string;
  /** Fixed, server-written instructions. */
  system: string;
  /** User and workspace data, wrapped in <data> blocks by the caller. */
  prompt: string;
  /** JSON schema the answer must follow (structured output). */
  jsonSchema: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
  /** Feature name, used by the demo and fake providers to shape output. */
  feature: string;
}

export interface AiProviderResult {
  data: unknown;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
}

export type AiProviderErrorKind =
  | 'timeout'
  | 'network'
  | 'rate_limited'
  | 'overloaded'
  | 'not_configured'
  | 'bad_request'
  | 'refused'
  | 'invalid_output';

/**
 * `sent` = the request may have reached the provider and been billed.
 * Unsent failures release the budget reservation; sent ones without known
 * usage keep it (usage uncertain).
 */
export class AiProviderError extends Error {
  constructor(
    public kind: AiProviderErrorKind,
    message: string,
    public sent: boolean,
    public usage?: { inputTokens: number; outputTokens: number },
  ) {
    super(message);
  }
}

export interface AiProvider {
  readonly mode: 'live' | 'demo';
  generate(req: AiProviderRequest): Promise<AiProviderResult>;
}
