// Spoken and on-screen text. `npm run audio` turns the spoken lines into MP3s with
// Amazon Polly (voice: Kajal, neural, hi-IN / en-IN; the demo narration `narr` is voiced by the
// HTTP API's /voice route, see backend/src/handlers/voice.mjs). The phone falls back to the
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

// Voiceover for the self-recording demo (studio.html), served by the same Polly route as the
// warnings (GET /voice/narr/<key>.mp3). {KK} is the product name: the server turns it into a
// phonetic spelling so the narrator says it the Indian way; captions show "Kohra Kavach".
SPOKEN.narr = {
  title: "This is {KK}, which means fog shield: an early warning for fog pile-ups on India's expressways.",
  fog: 'In dense fog, drivers can see about thirty metres, but at expressway speed they need sixty or more to stop.',
  news: 'Last December, on the Yamuna Expressway near Mathura, at the one hundred and twenty-seven kilometre mark, buses and cars collided in dense fog and caught fire. Thirteen people died. In 2022 alone, India recorded over thirty-four thousand crashes in fog and mist.',
  idea: '{KK} turns every phone into a warning light. When a vehicle stops suddenly, its phone tells AWS, and within a second, every phone up to two kilometres behind it starts counting down the distance, in Hindi or English.',
  intro: "Now, the live demo. You'll see two separate apps, side by side only for this demo: the control room a highway authority would use, and the app on a driver's phone, in replay mode so nobody brakes on a real road. Both talk live to AWS in Mumbai.",
  demo: 'Twenty test vehicles are driving the real Yamuna Expressway in fifty-metre fog. Keep an eye on the one hundred and twenty-seven kilometre mark.',
  stop: "A bus has just braked hard at the one hundred and twenty-seven kilometre mark, the same stretch as last December's crash. Its phone reported the stop, a Lambda function placed it on the right carriageway, checked the fog, and warned the vehicles behind it in about a tenth of a second.",
  queue: 'The phone keeps counting down as it closes in, and the warning zone follows the end of the queue.',
  sim: 'Does it help? Our simulator runs forty vehicles in thirty-metre fog, with and without the app. Over three hundred runs, crashes fell by a third with thirty percent of phones running {KK}, and by half with fifty percent.',
  aws: 'It all runs on AWS: API Gateway WebSockets and Lambda for the real-time engine, DynamoDB for live state, EventBridge Scheduler for fog forecasts, Polly for the voice, Location Service for the map, and Amplify for hosting.',
  future: "What's next: a native app that turns on by itself when you drive, in-car screens through Android Auto, the same warnings on roadside message signs, and every expressway in India.",
  end: '{KK}. The first vehicle that stops in fog warns everyone behind it.',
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
