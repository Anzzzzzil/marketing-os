/**
 * Scripted provider for tests: returns queued results or errors, optionally
 * after a delay, and records every request. Never used outside tests.
 */
import { AiProviderError, type AiProvider, type AiProviderRequest, type AiProviderResult } from './provider.ts';

type Step = { result: AiProviderResult } | { error: AiProviderError } | { hang: true };

export class FakeProvider implements AiProvider {
  readonly mode = 'live' as const;
  calls: AiProviderRequest[] = [];
  private queue: Step[] = [];
  constructor(public delayMs = 0, private fallback: AiProviderResult = { data: { ok: true, message: 'fake' }, usage: { inputTokens: 40, outputTokens: 10 }, model: 'fake-model' }) {}

  willReturn(result: Partial<AiProviderResult>) {
    this.queue.push({ result: { ...this.fallback, ...result } });
    return this;
  }
  willFail(error: AiProviderError) {
    this.queue.push({ error });
    return this;
  }
  /** Never answers: lets the service's own timeout fire. */
  willHang() {
    this.queue.push({ hang: true });
    return this;
  }

  async generate(req: AiProviderRequest): Promise<AiProviderResult> {
    this.calls.push(req);
    const step = this.queue.shift() ?? { result: this.fallback };
    if ('hang' in step) return new Promise(() => {});
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if ('error' in step) throw step.error;
    return step.result;
  }
}
