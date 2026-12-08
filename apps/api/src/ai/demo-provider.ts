/**
 * Demo provider: no network, no key. Returns clearly labelled sample output
 * so the app and its tests work offline. Usage is a small estimate so budget
 * enforcement behaves the same as in live mode. Every sample follows the
 * feature's schema; the count and target are read from the server-written
 * instructions ("Return exactly N", "Target platform: x y").
 */
import { estimateInputTokens } from '@mos/shared';
import type { AiProvider, AiProviderRequest, AiProviderResult } from './provider.ts';

type Lang = 'en' | 'ml';
interface Hints {
  lang: Lang;
  n: number;
  platform: string;
  format: string;
}

const T = {
  en: {
    tag: '(sample)',
    hooks: ['Monsoon is here. Is your home ready?', 'What makes a window last 20 monsoons?', 'Every home has a story. Ours starts at the window.', 'Slim steel, wide views.', 'Behind every frame is a team that cares.'],
    body: 'Slim steel frames that keep the rain out and let the light in. Made for Kerala homes.',
    cta: 'Message us to book a site visit',
    idea: ['Rain test in real weather', 'A day at the factory', 'Five window styles for Kerala homes', 'Before and after: a home makeover', 'Ask an architect', 'Monsoon care tips', 'Meet the installation team', 'Steel vs wood: what changes', 'Light-filled living rooms', 'Doors that welcome guests'],
    beat: ['Close-up of rain on glass', 'Wide shot of the family at home', 'Logo and brand line'],
    voice: ['Listen to the rain.', 'Inside, it stays dry and calm.', 'Every home has a story.'],
    screen: ['Rain test', 'Dry inside', 'Every home has a story'],
    title: 'Rain test: steel windows in a Kerala downpour',
    desc: 'We put our steel windows through a real Kerala downpour.\n\nSee how the frames and seals hold up, and what to look for when you choose windows for the monsoon.',
    tags: ['steel windows', 'kerala homes', 'monsoon ready'],
    hashtags: ['steelwindows', 'keralahomes'],
    adapt: 'A shorter version for this platform.',
  },
  ml: {
    tag: '(സാമ്പിൾ)',
    hooks: ['മഴക്കാലം എത്തി. നിങ്ങളുടെ വീട് തയ്യാറാണോ?', 'ഓരോ വീടിനും ഒരു കഥയുണ്ട്.', 'നേർത്ത സ്റ്റീൽ, വിശാലമായ കാഴ്ച.', 'ജനാലയിൽ തുടങ്ങുന്ന കഥ.', 'ഓരോ ഫ്രെയിമിനും പിന്നിൽ ഒരു ടീം.'],
    body: 'മഴയെ പുറത്തും വെളിച്ചത്തെ അകത്തും നിർത്തുന്ന സ്റ്റീൽ ഫ്രെയിമുകൾ. കേരളത്തിലെ വീടുകൾക്കായി.',
    cta: 'സൈറ്റ് സന്ദർശനത്തിന് ഞങ്ങൾക്ക് മെസേജ് ചെയ്യൂ',
    idea: ['യഥാർത്ഥ മഴയിൽ ഒരു പരീക്ഷണം', 'ഫാക്ടറിയിലെ ഒരു ദിവസം', 'കേരള വീടുകൾക്ക് അഞ്ച് ജനാല ശൈലികൾ', 'മുമ്പും ശേഷവും', 'ആർക്കിടെക്റ്റിനോട് ചോദിക്കൂ', 'മഴക്കാല പരിചരണം', 'ഇൻസ്റ്റലേഷൻ ടീമിനെ പരിചയപ്പെടാം', 'സ്റ്റീലും മരവും', 'വെളിച്ചം നിറഞ്ഞ മുറികൾ', 'അതിഥികളെ സ്വാഗതം ചെയ്യുന്ന വാതിലുകൾ'],
    beat: ['ഗ്ലാസിലെ മഴത്തുള്ളികൾ', 'വീട്ടിലെ കുടുംബം', 'ലോഗോയും ബ്രാൻഡ് വാചകവും'],
    voice: ['മഴയുടെ ശബ്ദം കേൾക്കൂ.', 'അകത്ത് എല്ലാം ശാന്തം.', 'ഓരോ വീടിനും ഒരു കഥയുണ്ട്.'],
    screen: ['മഴ പരീക്ഷണം', 'അകത്ത് ഉണക്കം', 'ഓരോ വീടിനും ഒരു കഥ'],
    title: 'മഴ പരീക്ഷണം: കേരള മഴയിൽ സ്റ്റീൽ ജനാലകൾ',
    desc: 'യഥാർത്ഥ കേരള മഴയിൽ ഞങ്ങളുടെ സ്റ്റീൽ ജനാലകൾ.\n\nഫ്രെയിമുകളും സീലുകളും എങ്ങനെ നിൽക്കുന്നു എന്ന് കാണൂ.',
    tags: ['സ്റ്റീൽ ജനാല', 'കേരള വീട്', 'steel windows'],
    hashtags: ['കേരളം', 'steelwindows'],
    adapt: 'ഈ പ്ലാറ്റ്‌ഫോമിനായി ചുരുക്കിയ പതിപ്പ്.',
  },
};

const pick = <X>(list: X[], i: number) => list[i % list.length]!;

const SAMPLES: Record<string, (h: Hints) => unknown> = {
  connection_test: ({ lang }) => ({
    ok: true,
    message: lang === 'ml' ? 'ഡെമോ മോഡ്: സാമ്പിൾ മറുപടി (API വിളിച്ചിട്ടില്ല).' : 'Demo mode: sample response (no API call was made).',
  }),
  ideas: ({ lang, n }) => {
    const t = T[lang];
    const targets = [['instagram', 'reel'], ['instagram', 'carousel'], ['youtube', 'short'], ['facebook', 'post'], ['instagram', 'story']];
    return {
      ideas: Array.from({ length: n }, (_, i) => ({
        title: `${pick(t.idea, i)} ${t.tag}`,
        angle: t.body,
        platform: pick(targets, i)[0],
        format: pick(targets, i)[1],
        hook: pick(t.hooks, i),
        whyItFits: lang === 'ml' ? 'ബ്രാൻഡിന്റെ കരുത്തും വിശ്വാസവും കാണിക്കുന്നു.' : 'Shows the strength and trust the brand stands for.',
      })),
    };
  },
  caption: ({ lang, n }) => {
    const t = T[lang];
    return {
      variations: Array.from({ length: n }, (_, i) => ({
        angle: `${lang === 'ml' ? 'സമീപനം' : 'Angle'} ${i + 1} ${t.tag}`,
        hook: `${pick(t.hooks, i)} ${t.tag}`,
        body: t.body,
        cta: i === 1 ? 'DM us for a free site visit' : t.cta,
        hashtags: t.hashtags,
      })),
    };
  },
  reel_script: ({ lang, n }) => {
    const t = T[lang];
    return {
      variations: Array.from({ length: n }, (_, i) => ({
        concept: `${pick(t.idea, i)} ${t.tag}`,
        durationSeconds: 20 + i * 10,
        hook: pick(t.hooks, i),
        beats: t.beat.map((visual, j) => ({ atSeconds: j * 6, visual, voiceover: t.voice[j]!, onScreenText: t.screen[j]! })),
        cta: t.cta,
        caption: `${t.body} ${t.tag}`,
        hashtags: t.hashtags,
      })),
    };
  },
  youtube_description: ({ lang, n }) => {
    const t = T[lang];
    return {
      variations: Array.from({ length: n }, (_, i) => ({
        title: `${t.title}${i ? ` (${i + 1})` : ''} ${t.tag}`,
        description: t.desc,
        tags: t.tags,
        hashtags: t.hashtags,
      })),
    };
  },
  adapt: ({ lang, n, platform }) => {
    const t = T[lang];
    return {
      variations: Array.from({ length: n }, (_, i) => ({
        angle: `${lang === 'ml' ? 'പതിപ്പ്' : 'Version'} ${i + 1} ${t.tag}`,
        title: platform === 'youtube' ? `${t.title} ${t.tag}` : '',
        caption: `${pick(t.hooks, i)}\n\n${t.adapt} ${t.tag}`,
        hashtags: platform === 'facebook' ? [] : t.hashtags,
      })),
    };
  },
};

function hints(req: AiProviderRequest): Hints {
  const target = /Target platform: (\w+)(?: (\w+))?/.exec(req.system);
  return {
    lang: /Malayalam script/.test(req.system) ? 'ml' : 'en',
    n: Math.max(1, Math.min(10, Number(/Return exactly (\d+)/.exec(req.system)?.[1] ?? 3))),
    platform: target?.[1] ?? 'instagram',
    format: target?.[2] ?? 'post',
  };
}

export class DemoProvider implements AiProvider {
  readonly mode = 'demo' as const;

  async generate(req: AiProviderRequest): Promise<AiProviderResult> {
    const make = SAMPLES[req.feature];
    const data = make ? make(hints(req)) : { sample: true, note: 'Sample output (demo mode).' };
    const out = JSON.stringify(data);
    return {
      data,
      usage: { inputTokens: estimateInputTokens(req.system + req.prompt), outputTokens: Math.min(req.maxTokens, Math.ceil(out.length / 2)) },
      model: `demo:${req.model}`,
    };
  }
}
