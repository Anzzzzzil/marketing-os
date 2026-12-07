/**
 * Demo provider: no network, no key. Returns clearly labelled sample output
 * so the app and its tests work offline. Usage is a small estimate so budget
 * enforcement behaves the same as in live mode.
 */
import { estimateInputTokens } from '@mos/shared';
import type { AiProvider, AiProviderRequest, AiProviderResult } from './provider.ts';

const SAMPLES: Record<string, (lang: 'en' | 'ml') => unknown> = {
  connection_test: (lang) => ({
    ok: true,
    message: lang === 'ml' ? 'ഡെമോ മോഡ്: സാമ്പിൾ മറുപടി (API വിളിച്ചിട്ടില്ല).' : 'Demo mode: sample response (no API call was made).',
  }),
};

export class DemoProvider implements AiProvider {
  readonly mode = 'demo' as const;

  async generate(req: AiProviderRequest): Promise<AiProviderResult> {
    const lang = /Malayalam script/.test(req.system) ? 'ml' : 'en';
    const make = SAMPLES[req.feature];
    const data = make ? make(lang) : { sample: true, note: 'Sample output (demo mode).' };
    const out = JSON.stringify(data);
    return {
      data,
      usage: { inputTokens: estimateInputTokens(req.system + req.prompt), outputTokens: Math.min(req.maxTokens, Math.ceil(out.length / 2)) },
      model: `demo:${req.model}`,
    };
  }
}
