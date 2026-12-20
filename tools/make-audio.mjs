// Generates the voice clips with Amazon Polly (needs AWS credentials: `aws configure`).
//   node tools/make-audio.mjs [--region us-east-1] [--voice Kajal]
// Writes web/audio/hi/*.mp3 and web/audio/en/*.mp3. The phone falls back to the
// browser's speech engine for any clip that is missing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { SPOKEN } from '../web/shared/texts.js';

const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const region = arg('region', 'us-east-1');
const voice = arg('voice', 'Kajal');
const polly = new PollyClient({ region });

async function synth(text, lang) {
  const attempts = [
    { Engine: 'neural', VoiceId: voice, LanguageCode: lang === 'hi' ? 'hi-IN' : 'en-IN' },
    { Engine: 'standard', VoiceId: 'Aditi', LanguageCode: lang === 'hi' ? 'hi-IN' : 'en-IN' },
  ];
  let lastErr;
  for (const a of attempts) {
    try {
      const r = await polly.send(new SynthesizeSpeechCommand({ ...a, OutputFormat: 'mp3', SampleRate: '24000', Text: text, TextType: 'text' }));
      return { bytes: await r.AudioStream.transformToByteArray(), used: `${a.VoiceId}/${a.Engine}` };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

for (const lang of Object.keys(SPOKEN).filter((l) => l !== 'narr')) {
  const dir = new URL(`../web/audio/${lang}/`, import.meta.url);
  mkdirSync(dir, { recursive: true });
  for (const [key, text] of Object.entries(SPOKEN[lang])) {
    const { bytes, used } = await synth(text, lang);
    writeFileSync(new URL(`${key}.mp3`, dir), bytes);
    console.log(`${lang}/${key}.mp3  (${used}, ${bytes.length} bytes)`);
  }
}
console.log('Done. Commit web/audio/ so the deployed app has the clips.');
