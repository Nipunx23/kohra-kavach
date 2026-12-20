// GET /voice/{lang}/{clip}.mp3: the phone's spoken warnings, made by Amazon Polly on the first
// request (voice Kajal, neural, hi-IN / en-IN) and then cached by the browser for a year.
// The deployed app needs no pre-generated audio files this way.
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { SPOKEN } from '../shared/texts.js';

const clients = {};
const polly = (region) => (clients[region] ||= new PollyClient({ region }));
const cache = new Map();

async function synth(text, lang) {
  const LanguageCode = lang === 'hi' ? 'hi-IN' : 'en-IN';
  const here = process.env.AWS_REGION || 'us-east-1';
  const attempts = [
    [here, { Engine: 'neural', VoiceId: 'Kajal' }],
    ['us-east-1', { Engine: 'neural', VoiceId: 'Kajal' }],
    [here, { Engine: 'standard', VoiceId: 'Aditi' }],
  ];
  let lastErr;
  for (const [region, voice] of attempts) {
    try {
      const r = await polly(region).send(
        new SynthesizeSpeechCommand({ ...voice, LanguageCode, OutputFormat: 'mp3', SampleRate: '24000', Text: text, TextType: 'text' })
      );
      return Buffer.from(await r.AudioStream.transformToByteArray());
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

export const handler = async (event) => {
  const { lang, clip } = event.pathParameters || {};
  const key = String(clip || '').replace(/\.mp3$/, '');
  const text = SPOKEN[lang]?.[key];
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
    },
    isBase64Encoded: true,
    body: cache.get(id).toString('base64'),
  };
};
