# Plan to submission (deadline: Sunday 20 Dec, midnight IST)

Aim to **submit by 18:00 Sunday**. Don't plan on using the last six hours.

**Who does what:**
- **A** owns the backend, AWS and the fleet runs.
- **B** owns hosting, the phone, the video and the writeup.

## Saturday night

**21:30–22:15 · Both: get it running locally**
- Unzip into your repo.
- Run `npm install`, `npm test` and `npm run local`.
- Run `npm run fleet -- --fog 50`.
- Watch the dashboard and the phone replay (see the README).
- Make your first commit and push.

**22:15–23:30 · A: backend on AWS**
- Run `npm run deploy -- --parameter-overrides DemoKey=…`.
- Copy the stack outputs into `web/js/config.js`.
- Smoke test with `curl /health`, then run the fleet against AWS.
- Run `npm run audio` (Polly) and commit `web/audio/`.

**22:15–23:30 · B: hosting and phone**
- Amplify **Deploy without Git**, using a zip of `web/`. Re-upload it once A has filled in `config.js`.
- Create the Amazon Location API key and put it in `config.js`.
- Open `drive.html` on an Android phone and check the replay.

**23:30–00:30 · Both: full run on AWS**
- Run the fleet, the phone replay and the dashboard together.
- Note anything odd.
- Decide the final name. To rename, change `APP` in `web/shared/config.js` and the `active` lines in `web/shared/texts.js`, then run `npm run audio` again.

**00:30–07:30 · Sleep.** The video needs clear heads.

## Sunday

**08:00–10:00 · Polish**
- **A:** look through the dashboard event log and the latency KPI, and run the fleet 2–3 times to pick the cleanest take.
- **B:** do a real-GPS sanity check as a passenger (it should say "not on a covered expressway"), and try the voice on the phone speaker.

**10:00–12:30 · Record**
- Screen-record the dashboard and the phone side by side, following the runbook in the README.
- Record the simulator at 30 m visibility with 30% adoption, plus the chart.
- Take screenshots for the README.

**12:30–15:30 · Edit the video** (`docs/demo-video.md`)
- Keep it **under 3:00**, with voiceover.
- Upload it to YouTube as **unlisted** and open the link in a signed-out browser to check it plays.

**15:30–17:00 · Writeup and repo** (`docs/writeup.md`)
- Fill in the team details and the AI-tools line.
- Make sure the repo is public and the README has the video link and screenshots.

**17:00–18:00 · Submit**
- Use the WeMakeDevs submission form once, as the team leader.
- The team locks after you submit, so add any teammates before that.

**Buffer until 23:59** for anything that breaks.

## If something breaks

- **Deploy fails on Lambda concurrency or throttling:** run the fleet with `--vehicles 15`.
- **The map is blank:** the dashboard falls back to OpenStreetMap by itself. Check `locationApiKey` and the key's referrers.
- **No voice:** tap **Test voice** once; browsers need a tap first. Check that `web/audio/hi/*.mp3` exists on Amplify.
- **The phone shows "offline":** `wsUrl` in `config.js` must start with `wss://` and end with `/prod`.
- **Worst case:** record the whole demo on `npm run local`. It is the same engine.
