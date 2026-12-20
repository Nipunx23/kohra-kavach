// GET /voice/{lang}/{clip}.mp3: speech made by Amazon Polly on the first request and then cached
// by the browser for a year, so the deployed app needs no pre-generated audio files.
//   hi, en          the phone's spoken warnings (Kajal, neural, hi-IN / en-IN)
//   narr[-<voice>]  the demo video's narration, in one of the NARRATORS below (default: arjun)
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { SPOKEN } from '../shared/texts.js';

const clients = {};
const polly = (region) => (clients[region] ||= new PollyClient({ region }));
const cache = new Map();

// Generative voices are served from us-east-1 (not Mumbai). The product name is written in
// Devanagari for the Indian voices, which read it the Indian way; Matthew gets it spelled in IPA.
const GEN = 'us-east-1';
const KK_HI = 'कोहरा कवच';
const KK_IPA = 'ˈkoʊ.ɹɑ ˈkʌ.vʌtʃ';
const escapeXml = (t) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const hindiName = (t) => t.replaceAll('{KK}', KK_HI);
const ipaSsml = (t) => `<speak>${escapeXml(t).replaceAll('{KK}', `<phoneme alphabet="ipa" ph="${KK_IPA}">Kohra Kavach</phoneme>`)}</speak>`;

const kajal = (t) => [
  [GEN, { Engine: 'generative', VoiceId: 'Kajal', LanguageCode: 'en-IN', Text: hindiName(t), TextType: 'text' }],
  [GEN, { Engine: 'neural', VoiceId: 'Kajal', LanguageCode: 'en-IN', Text: hindiName(t), TextType: 'text' }],
];
export const NARRATORS = {
  // Indian English, male (Polly generative, added Oct 2026). Falls back to Kajal if unavailable.
  arjun: (t) => [
    [GEN, { Engine: 'generative', VoiceId: 'Arjun', LanguageCode: 'en-IN', Text: hindiName(t), TextType: 'text' }],
    [GEN, { Engine: 'generative', VoiceId: 'Arjun', Text: hindiName(t), TextType: 'text' }],
    ...kajal(t),
  ],
  // Indian English, female.
  kajal,
  // US English, male.
  matthew: (t) => [
    [GEN, { Engine: 'generative', VoiceId: 'Matthew', LanguageCode: 'en-US', Text: ipaSsml(t), TextType: 'ssml' }],
    [GEN, { Engine: 'generative', VoiceId: 'Matthew', LanguageCode: 'en-US', Text: t.replaceAll('{KK}', 'Kohra Kavach'), TextType: 'text' }],
    [GEN, { Engine: 'neural', VoiceId: 'Matthew', LanguageCode: 'en-US', Text: ipaSsml(t), TextType: 'ssml' }],
  ],
};
export const DEFAULT_NARRATOR = 'arjun';

// 'narr' -> arjun, 'narr-kajal' -> kajal; null if the lang isn't narration or the voice is unknown.
export function narratorOf(lang) {
  const m = /^narr(?:-([a-z]+))?$/.exec(String(lang || ''));
  if (!m) return null;
  const name = m[1] || DEFAULT_NARRATOR;
  return NARRATORS[name] ? name : null;
}

function attemptsFor(text, lang) {
  const here = process.env.AWS_REGION || 'us-east-1';
  const narrator = narratorOf(lang);
  if (narrator) return NARRATORS[narrator](text);
  const LanguageCode = lang === 'hi' ? 'hi-IN' : 'en-IN';
  return [
    [here, { Engine: 'neural', VoiceId: 'Kajal', LanguageCode, Text: text, TextType: 'text' }],
    [GEN, { Engine: 'neural', VoiceId: 'Kajal', LanguageCode, Text: text, TextType: 'text' }],
    [here, { Engine: 'standard', VoiceId: 'Aditi', LanguageCode, Text: text, TextType: 'text' }],
  ];
}

async function synth(text, lang) {
  let lastErr;
  for (const [region, input] of attemptsFor(text, lang)) {
    // Retry the same voice when Polly is only busy, so one video never mixes two voices.
    for (let tries = 0; tries < 4; tries++) {
      try {
        const r = await polly(region).send(new SynthesizeSpeechCommand({ ...input, OutputFormat: 'mp3', SampleRate: '24000' }));
        const voice = `${input.VoiceId}/${input.Engine}/${input.LanguageCode || 'default'}/${input.TextType}`;
        return { bytes: Buffer.from(await r.AudioStream.transformToByteArray()), voice };
      } catch (e) {
        console.warn('polly attempt failed', input.VoiceId, input.Engine, input.LanguageCode, e.name, e.message);
        lastErr = e;
        const busy = e.name === 'ThrottlingException' || e.$metadata?.httpStatusCode === 429;
        if (!busy) break;
        await new Promise((r) => setTimeout(r, 700 * (tries + 1)));
      }
    }
  }
  throw lastErr;
}

export const handler = async (event) => {
  const { lang, clip } = event.pathParameters || {};
  const key = String(clip || '').replace(/\.mp3$/, '');
  const isNarr = String(lang || '').startsWith('narr');
  const text = isNarr ? (narratorOf(lang) ? SPOKEN.narr?.[key] : null) : SPOKEN[lang]?.[key];
  if (!text) return { statusCode: 404, headers: { 'access-control-allow-origin': '*' }, body: 'unknown clip' };
  const id = `${lang}/${key}`;
  try {
    if (!cache.has(id)) cache.set(id, await synth(text, lang));
  } catch (e) {
    console.error('polly failed', id, e);
    return { statusCode: 502, headers: { 'access-control-allow-origin': '*' }, body: 'speech synthesis failed' };
  }
  return {
    statusCode: 200,
    headers: {
      'content-type': 'audio/mpeg',
      'cache-control': 'public, max-age=31536000, immutable',
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'x-voice',
      'x-voice': cache.get(id).voice,
    },
    isBase64Encoded: true,
    body: cache.get(id).bytes.toString('base64'),
  };
};
