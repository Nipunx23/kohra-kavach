# Kohra Kavach · कोहरा कवच

**The first vehicle that stops in fog warns everyone behind it.**

In dense fog, drivers can see 30 metres ahead but need 60 or more to stop from expressway speed. One vehicle stops, the next one can't see it in time, and a single stop becomes a pile-up. Kohra Kavach turns every phone into a warning light that reaches up to **2 km back**, in **Hindi or English**, **within a second**.

- 📱 **Phone app** (`web/drive.html`): mount it and drive. It detects a sudden stop from GPS and reports it. When stopped traffic is ahead, the screen turns red and a voice counts down the distance: 2 km, 1 km, 500 m, 200 m.
- 🗺️ **Control room** (`web/dashboard.html`): a live map of the Yamuna Expressway with vehicles, hazards, 2 km warning zones and fog.
- 📊 **Pile-up simulator** (`web/sim.html`): the same fog and the same traffic, run with and without the app.

Built on AWS: API Gateway (WebSocket + HTTP), Lambda, DynamoDB, EventBridge Scheduler, Amazon Polly, Amazon Location Service and Amplify Hosting.

**Live on AWS (Mumbai, ap-south-1):** [Phone app](https://main.d3ajycqy6r86gu.amplifyapp.com/drive.html) · [Control room](https://main.d3ajycqy6r86gu.amplifyapp.com/dashboard.html) · [Pile-up simulator](https://main.d3ajycqy6r86gu.amplifyapp.com/sim.html) · [Demo traffic](https://main.d3ajycqy6r86gu.amplifyapp.com/fleet.html)

On the live stack, a stop report reaches the vehicles behind it in about **80–120 ms** (the control room measured 79 ms from report to warnings sent).

**Demo video:** [youtu.be/G8dQgGLo5CQ](https://youtu.be/G8dQgGLo5CQ) (recorded with `web/studio.html`, which plays the whole demo against the live AWS stack with an Amazon Polly voiceover).

---

## Architecture

```mermaid
flowchart LR
  P1["Phone that stops<br/>GPS + stop detector"] -- "report (WebSocket)" --> WS["API Gateway<br/>WebSocket API"]
  P2["Phones up to 2 km behind<br/>voice countdown"] -- "position every 1 s" --> WS
  WS --> ENG["Lambda<br/>hazard engine"]
  ENG <--> DDB[("DynamoDB<br/>vehicles · hazards · fog")]
  ENG -- "PostToConnection" --> WS
  WS -- "warning" --> P2
  SCH["EventBridge Scheduler"] --> FOG["Lambda<br/>fog forecast"] --> OM["Open-Meteo<br/>visibility forecast"]
  FOG --> DDB
  SCH --> SWP["Lambda<br/>sweeper + crowd fog"] --> DDB
  DASH["Control-room dashboard<br/>Amazon Location map"] -- "GET /state" --> HTTP["API Gateway<br/>HTTP API"] --> HL["Lambda"] --> DDB
  AMP["Amplify Hosting"] -. "serves" .-> P1
  AMP -. "serves" .-> DASH
  POL["Amazon Polly<br/>Hindi + English voice"] -. "voice clips" .-> AMP
```

**What happens when a vehicle stops**

1. **Detect** (`web/shared/detector.js`, on the phone). Highway speed (≥ 50 km/h) to a standstill at ≥ 3 m/s² is a `HARD_STOP`. Standing still for 15 s after moving at speed is `STOPPED`. Moving again is `CLEAR`.
2. **Locate** (`web/shared/corridor.js`). Every position becomes *(carriageway, metres along it)* on the real OpenStreetMap geometry of both carriageways (165.2 km each). Heading tells the two carriageways apart, even though they are only ~20 m apart.
3. **Filter** (`web/shared/engine.js`).
   - Stops inside toll plazas and service areas are ignored.
   - **Fog gating:** in clear weather only crash-like hard stops are broadcast. In fog (visibility < 1 km, from the Open-Meteo forecast, the crowd signal or the manual override), any stop or queue is broadcast.
4. **Warn.** Every phone on the same carriageway up to 2 km behind gets the hazard over the WebSocket, and its phone counts down the distance by itself.
5. **Track the queue.** Vehicles stopping behind the hazard move its tail back, and the warning moves with it. When two vehicles drive through at ≥ 40 km/h, or nobody confirms it for 10 minutes, the hazard clears and phones are told.

---

## Run it locally (no AWS needed, about 5 minutes)

Needs Node.js 20 or newer.

```bash
npm install
npm test                    # 9 tests: map matching, detector, engine, DynamoDB store, simulator
npm run local               # http://localhost:8080
```

Then, in a second terminal:

```bash
npm run fleet -- --fog 50   # 24 virtual vehicles; a bus brakes hard near 127 km after ~20 s
```

- Open `http://localhost:8080/dashboard.html` to watch the hazard appear, the amber 2 km zone and the vehicles slowing down.
- Open `http://localhost:8080/drive.html?mode=replay&km=124.6` and press **Start** at the same time as the fleet. Your "phone" drives towards 127 km and gets the warning (in Chrome it speaks with the browser voice until the Polly clips exist).
- Open `http://localhost:8080/sim.html` for the simulator.

---

## Deploy to AWS (about 20–30 minutes)

**Quickest:** in AWS CloudShell run `git clone https://github.com/Nipunx23/kohra-kavach.git && cd kohra-kavach && bash tools/cloudshell-deploy.sh`. It deploys the stack, creates the map key, publishes `web/` to Amplify and prints the links. (Brand-new accounts may not get CloudShell until AWS finishes verifying them; the console steps below work without it.)

**Before you start**
- An AWS account, region **ap-south-1 (Mumbai)**.
- AWS CLI v2, configured with `aws configure`.
- AWS SAM CLI.
- Node.js 22.

### 1. Backend (WebSocket API, Lambda, DynamoDB, Scheduler)

```bash
npm install
npm run deploy -- --parameter-overrides DemoKey=PICK-A-SECRET
```

This copies the engine into `backend/dist` and runs `sam deploy` with `backend/samconfig.toml` (stack `kohra-kavach`, region `ap-south-1`). The first deploy takes 3–5 minutes. **Don't commit your demo key.**

Get the outputs:

```bash
aws cloudformation describe-stacks --stack-name kohra-kavach --region ap-south-1 \
  --query "Stacks[0].Outputs" --output table
```

Put `WebSocketUrl` and `HttpApiUrl` into `web/js/config.js` (`wsUrl`, `apiBase`).

Smoke test the deployment:

```bash
curl <HttpApiUrl>/health
npm run fleet -- --ws <WebSocketUrl> --api <HttpApiUrl> --key PICK-A-SECRET --fog 50
```

You should see `✓ server: hazard created, N vehicles warned`, with latencies of a few hundred ms. New AWS accounts can have a low Lambda concurrency limit, so keep `--vehicles` at 30 or fewer.

### 2. Voice clips (Amazon Polly)

On AWS this step is optional: the phone gets each clip straight from Polly through the HTTP API (`GET /voice/{lang}/{clip}.mp3`, made on first request and cached by the browser). The files below are for running locally.

```bash
npm run audio               # Polly, voice Kajal (neural), hi-IN + en-IN → web/audio/
```

Commit `web/audio/`. If neural voices aren't available, the script falls back to Aditi (standard). If any clip is missing, the phone uses the browser's voice.

### 3. Map (Amazon Location Service), optional but nicer

Amazon Location console (Mumbai) → **API keys** → **Create**:
- Name: `kohra-kavach-maps`
- Allow: **Maps**
- Referrers: your Amplify URL (`https://*.amplifyapp.com/*`) and `http://localhost:8080/*`
- No expiry

Copy the key into `web/js/config.js` → `locationApiKey`. If the Amazon map style fails for any reason, the dashboard falls back to OpenStreetMap tiles on its own.

### 4. Host the web app (Amplify Hosting)

Phones need **HTTPS** for GPS, so host `web/` on Amplify.

- **Fastest:** zip the *contents* of `web/` (so `index.html` is at the top of the zip). Then go to Amplify console → **Create new app** → **Deploy without Git** → drop the zip.
- **With GitHub:** connect the repo. `amplify.yml` is included and simply publishes `web/`.

Open `https://<your-app>.amplifyapp.com/drive.html` on your phone.

---

## Demo runbook (what we record for the video)

The quickest way is `studio.html`. It runs the whole demo by itself against the live stack (control room, phone in replay mode, 20 virtual vehicles, simulator) with an Amazon Polly voiceover, and records the tab to a video file. It asks for the demo key once, to reset the demo and set the fog. The steps below do the same by hand:

1. Dashboard on the laptop: **Reset demo** → **Dense fog · 50 m** → **Mathura · 115–130 km**.
2. Phone: open `drive.html?mode=replay&km=124.6&lang=hi`. On the laptop, open `fleet.html` (demo traffic) in another tab.
3. Start both together:
   - press **Start** on the phone
   - press **Start demo traffic** on `fleet.html` (or run `npm run fleet -- --ws … --api … --key … --fog 50 --stop-after 20`)
4. At ~20 s the bus stops at 127 km and the red marker appears. The amber zone draws 2 km back, and the phone turns red and speaks *"सावधान! दो किलोमीटर आगे गाड़ियाँ रुकी हुई हैं…"*.
5. Watch the phone count down 1 km → 500 m → 200 m, slow to 30 km/h and stop safely behind the queue. The KPI shows report → warnings in a few hundred ms.
6. Cut to `sim.html` (30 m visibility, 30%): play the side-by-side, then show the chart.

---

## Does it keep running by itself?

**This web version:**
- After the first **Start** in Live GPS mode, it starts by itself every time the app is opened. Install it with Chrome → *Add to Home screen*, so it's one tap on the icon.
- It runs while it is open with the screen on, mounted in the car like a navigation app.
- While it runs, the phone sends a position heartbeat every 2 s, so a phone standing still in a queue stays visible to the server.
- Browsers do not give a web page GPS once it is in the background or the screen is off. That's a platform limit, not a bug.

**Native Android app (production design, same backend):**
1. **One-time permissions:** location *Allow all the time*, physical activity, and notifications.
2. **Knows when you start driving.** Android's Activity Recognition Transition API reports `IN_VEHICLE`. No GPS is used before that.
3. **Only on covered expressways.** Geofences along each covered expressway switch on high-accuracy GPS and the WebSocket, and switch them off again when you leave.
4. **Keeps running with the screen off.** A foreground service with a visible notification ("Kohra Kavach is watching the road ahead") keeps it alive. Warnings play through the phone or car speakers.
5. **Store approval.** Google Play requires declaring and justifying background location. Warning drivers while the screen is off is the app's core function.

On iOS the equivalent is *Always* location, region monitoring to wake up near the expressway, and Core Motion's automotive activity.

---

## Testing safely

**Never test by braking hard on a real road.** Use **Demo replay** and the **Simulate a hard stop** button, or the fleet script. You can test real GPS as a passenger: off the expressway the app says you're not on a covered road, which is expected.

---

## The numbers (from the simulator)

300 random traffic patterns, 40 vehicles approaching a stopped bus (`npm run montecarlo` regenerates `web/data/montecarlo.json`):

| Visibility | Vehicles crashing, no app | With 30% of phones | With 50% of phones |
|---|---|---|---|
| 30 m | 18.7 | 12.8 (−32%) | 9.5 (−49%) |
| 50 m | 3.8 | 1.6 (−58%) | 1.2 (−67%) |
| 100 m | 0.56 | 0.13 (−77%) | 0.09 (−84%) |

Drivers **without** the app crash less too: at 30 m visibility and 30% adoption, 38% of them crash instead of 47%. That's because warned drivers ahead of them slow the whole stream.

This is a simple, transparent comparison model, not a crash predictor. All assumptions are in `web/shared/sim-core.js`: one lane plus overtaking, speeds N(72, 10) km/h, 30% heavy vehicles, reaction 1.3 ± 0.3 s, 3 s system delay and 85% compliance.

---

## Repo layout

```
web/                  static app (deployed to Amplify)
  drive.html          phone app            js/drive.js
  dashboard.html      control room         js/dashboard.js
  sim.html            pile-up simulator    js/sim.js
  fleet.html          demo traffic (20 virtual vehicles)   js/fleet.js
  studio.html         self-running demo + video recorder   js/studio.js
  shared/             code shared by the phone, Lambda and tools
    corridor.js       map matching on the expressway (carriageway + chainage)
    detector.js       sudden-stop detector (runs on the phone)
    engine.js         hazard engine: filters, fog gating, queue tracking, fan-out
    sim-core.js       fog pile-up model
    virtual-vehicle.js, store-memory.js, texts.js, config.js
  data/corridor-yex.json   both carriageways from OpenStreetMap, toll plazas, service areas
backend/              AWS SAM: template.yaml, Lambda handlers, DynamoDB store
local/server.mjs      same engine in memory, for development
tools/                fleet.mjs (virtual vehicles), make-audio.mjs (Polly), montecarlo.mjs, build-corridor.mjs
tests/                node --test
docs/                 plan, demo video script, submission writeup
```

---

## Limitations and next steps

- **Adoption** is the hard part. The plan is fleet-first: bus and truck operators equip every vehicle, so each one is both a sensor and a receiver. NHAI's phone alert channel with Jio could carry these live hazards to everyone.
- The native Android app in the section above, so nobody has to remember to open it.
- In dense fog, a warned driver who slows down can be rear-ended by an unwarned one. The simulator includes this effect, and the net result is still fewer crashes. The real fix is higher adoption.
- Visibility forecasts are coarse. Next: blend in IMD fog bulletins and NHAI ATMS cameras where they exist.
- More expressways: export them from OpenStreetMap the same way (`tools/build-corridor.mjs`).

## Data, licences and AI tools

- Road geometry © OpenStreetMap contributors (ODbL).
- Fog forecast: Open-Meteo (CC BY 4.0).
- Map rendering: MapLibre GL JS (BSD-3).
- WebSocket server for local dev: `ws` (MIT).
- AWS SDK for JavaScript v3 (Apache-2.0).
- **AI tools used:** Claude (Anthropic) as a coding assistant for parts of the code and documentation. *(Edit this line to describe exactly how your team used it, as the rules require.)*
