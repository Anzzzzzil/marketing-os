/**
 * Anthropic Claude provider. Server-side only: the key comes from the API's
 * environment and is never sent to the browser or written to logs.
 * Structured output: the request carries a JSON schema in output_config.format;
 * the answer is parsed here and validated again by the service with zod.
 */
import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  AuthenticationError,
  BadRequestError,
  PermissionDeniedError,
  RateLimitError,
} from '@anthropic-ai/sdk';
import { AiProviderError, type AiProvider, type AiProviderRequest, type AiProviderResult } from './provider.ts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const RETRIES = 2;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class AnthropicProvider implements AiProvider {
  readonly mode = 'live' as const;
  private client: Anthropic;

  constructor(apiKey: string, opts: { fetch?: FetchLike; backoffMs?: number } = {}) {
    // maxRetries 0: the SDK would otherwise retry timeouts, which could bill twice.
    // We retry only errors that are never billed (rate limited / overloaded).
    this.client = new Anthropic({ apiKey, maxRetries: 0, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
    this.backoffMs = opts.backoffMs ?? 1500;
  }
  private backoffMs: number;

  async generate(req: AiProviderRequest): Promise<AiProviderResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(req);
      } catch (err) {
        const e = err instanceof AiProviderError ? err : toProviderError(err);
        const retryable = (e.kind === 'rate_limited' || e.kind === 'overloaded') && !e.sent;
        if (retryable && attempt < RETRIES) {
          await sleep(this.backoffMs * 2 ** attempt);
          continue;
        }
        throw e;
      }
    }
  }

  private async once(req: AiProviderRequest): Promise<AiProviderResult> {
    const res = await this.client.messages.create(
      {
        model: req.model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: [{ role: 'user', content: req.prompt }],
        output_config: { format: { type: 'json_schema', schema: req.jsonSchema } },
      },
      { timeout: req.timeoutMs, maxRetries: 0 },
    );
    const usage = {
      inputTokens: (res.usage.input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0),
      outputTokens: res.usage.output_tokens ?? 0,
    };
    if (res.stop_reason === 'refusal') throw new AiProviderError('refused', 'Claude declined this request.', true, usage);
    if (res.stop_reason === 'max_tokens') throw new AiProviderError('invalid_output', 'The answer was cut off at the length limit.', true, usage);
    const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new AiProviderError('invalid_output', 'Claude returned an answer that was not valid JSON.', true, usage);
    }
    return { data, usage, model: res.model };
  }
}

/** Map SDK errors to provider errors without ever echoing request details. */
export function toProviderError(err: unknown): AiProviderError {
  if (err instanceof APIConnectionTimeoutError) return new AiProviderError('timeout', 'Claude took too long to answer.', true);
  if (err instanceof APIConnectionError) return new AiProviderError('network', 'Could not reach Claude.', true);
  if (err instanceof RateLimitError) return new AiProviderError('rate_limited', 'Claude is rate limiting requests.', false);
  if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) {
    return new AiProviderError('not_configured', 'The Anthropic API key was rejected.', false);
  }
  if (err instanceof BadRequestError) return new AiProviderError('bad_request', 'Claude could not accept this request.', false);
  if (err instanceof APIError && typeof err.status === 'number' && err.status >= 500) {
    return new AiProviderError('overloaded', 'Claude is temporarily unavailable.', false);
  }
  if (err instanceof APIError) return new AiProviderError('bad_request', 'Claude could not accept this request.', false);
  return new AiProviderError('network', 'Claude could not be reached.', true);
}
