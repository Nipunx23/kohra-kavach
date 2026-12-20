// Spoken and on-screen text. `npm run audio` turns the spoken lines into MP3s with
// Amazon Polly (voice: Kajal, neural, hi-IN / en-IN). The phone falls back to the
// browser's own speech engine if a clip is missing.

export const DISTANCE_CLIPS = [2000, 1500, 1000, 800, 600, 500, 400, 300, 200, 100];

// Never overstate the distance: use the largest clip that is <= the real distance.
export function clipForDistance(d) {
  for (const c of DISTANCE_CLIPS) if (d >= c) return `d${c}`;
  return 'd100';
}

export const SPOKEN = {
  hi: {
    d2000: 'सावधान! दो किलोमीटर आगे गाड़ियाँ रुकी हुई हैं। रफ़्तार कम करें।',
    d1500: 'सावधान! डेढ़ किलोमीटर आगे गाड़ियाँ रुकी हुई हैं। रफ़्तार कम करें।',
    d1000: 'सावधान! एक किलोमीटर आगे गाड़ियाँ रुकी हुई हैं। रफ़्तार कम करें।',
    d800: 'सावधान! आठ सौ मीटर आगे गाड़ियाँ रुकी हुई हैं। तुरंत धीमे हो जाइए।',
    d600: 'सावधान! छह सौ मीटर आगे गाड़ियाँ रुकी हुई हैं। तुरंत धीमे हो जाइए।',
    d500: 'सावधान! पाँच सौ मीटर आगे गाड़ियाँ रुकी हुई हैं। तुरंत धीमे हो जाइए।',
    d400: 'सावधान! चार सौ मीटर आगे गाड़ियाँ रुकी हुई हैं। तुरंत धीमे हो जाइए।',
    d300: 'सावधान! तीन सौ मीटर आगे गाड़ियाँ रुकी हुई हैं। रुकने के लिए तैयार रहें।',
    d200: 'सावधान! दो सौ मीटर आगे गाड़ियाँ रुकी हुई हैं। रुकने के लिए तैयार रहें।',
    d100: 'सावधान! ठीक आगे गाड़ियाँ रुकी हुई हैं। रुकिए।',
    active: 'कोहरा कवच चालू है। कोहरे में दूरी बनाकर, धीरे चलें।',
    clear: 'आगे का रास्ता अब साफ़ है।',
    test: 'नमस्ते! कोहरा कवच की आवाज़ ठीक से काम कर रही है।',
  },
  en: {
    d2000: 'Caution. Stopped vehicles two kilometres ahead. Slow down.',
    d1500: 'Caution. Stopped vehicles one and a half kilometres ahead. Slow down.',
    d1000: 'Caution. Stopped vehicles one kilometre ahead. Slow down.',
    d800: 'Caution. Stopped vehicles eight hundred metres ahead. Slow down now.',
    d600: 'Caution. Stopped vehicles six hundred metres ahead. Slow down now.',
    d500: 'Caution. Stopped vehicles five hundred metres ahead. Slow down now.',
    d400: 'Caution. Stopped vehicles four hundred metres ahead. Slow down now.',
    d300: 'Caution. Stopped vehicles three hundred metres ahead. Be ready to stop.',
    d200: 'Caution. Stopped vehicles two hundred metres ahead. Be ready to stop.',
    d100: 'Caution. Stopped vehicles just ahead. Stop now.',
    active: 'Kohra Kavach is on. Keep your distance and drive slowly in fog.',
    clear: 'The road ahead is clear now.',
    test: 'Hello! Kohra Kavach voice is working.',
  },
};

export const UI = {
  hi: {
    start: 'शुरू करें',
    stop: 'बंद करें',
    allClear: 'आगे रास्ता साफ़',
    watching: 'आगे की सड़क पर नज़र रखी जा रही है',
    stoppedAhead: 'आगे गाड़ियाँ रुकी हैं',
    slowDown: 'धीमे हो जाइए',
    approachSlowly: 'धीरे-धीरे आगे बढ़ें',
    offCorridor: 'आप अभी कवर किए गए एक्सप्रेसवे पर नहीं हैं',
    fog: 'कोहरा',
    connecting: 'कनेक्ट हो रहा है…',
    online: 'ऑनलाइन',
    offline: 'ऑफ़लाइन',
    alertIn: 'चेतावनी मिली',
  },
  en: {
    start: 'Start',
    stop: 'Stop',
    allClear: 'Road ahead clear',
    watching: 'Watching the road ahead for you',
    stoppedAhead: 'Stopped vehicles ahead',
    slowDown: 'Slow down',
    approachSlowly: 'Approach slowly',
    offCorridor: 'You are not on a covered expressway right now',
    fog: 'Fog',
    connecting: 'Connecting…',
    online: 'Online',
    offline: 'Offline',
    alertIn: 'Alert received in',
  },
};
