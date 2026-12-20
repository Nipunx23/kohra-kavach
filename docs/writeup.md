# Kohra Kavach (कोहरा कवच): the first vehicle that stops in fog warns everyone behind it

**Team:** El Psy Congroo · **Event:** WeMakeDevs × AWS Builder Center, Winter Hacks 2026
**Video:** https://youtu.be/G8dQgGLo5CQ · **Repo:** https://github.com/Nipunx23/kohra-kavach · **Live app:** https://main.d3ajycqy6r86gu.amplifyapp.com/drive.html (control room: https://main.d3ajycqy6r86gu.amplifyapp.com/dashboard.html)

## The problem

Every winter, dense fog turns India's expressways into pile-up zones. On 16 December 2025, near milestone 127 of the Yamuna Expressway near Mathura, seven buses and three cars crashed into each other in near-zero visibility, and 13 people died ([NewsBytes](https://www.newsbytesapp.com/news/india/buses-cars-crash-amid-fog-on-delhi-agra-expressway-4-killed/story)). A day earlier, about 20 vehicles piled up on the Delhi–Mumbai Expressway ([The Federal](https://thefederal.com/category/news/dense-fog-causes-highway-pile-ups-across-india-4-killed-in-delhi-mumbai-expressway-accident-220792)).

The mechanism is simple. In fog a driver sees about 30 m ahead but needs about 60 m to stop from 70 km/h. The first vehicle that stops is invisible to the next one until it's too late. Most of the damage comes from the vehicles that follow.

Existing tools warn about **places**. Navigation apps flag crash-prone roads, and NHAI has begun piloting phone alerts with Jio for accident-prone and fog-affected stretches ([Greater Kashmir](https://m.greaterkashmir.com/article/nhai-jio-partner-to-launch-mobile-safety-alerts-on-national-highways/456619)). None of them warns you about **the bus that stopped 20 seconds ago, 800 m ahead of you**.

## Who it is for

It's for the driver approaching a fog bank on an expressway at 4 AM: bus and truck drivers first, then everyone with a phone.

## What we built

- **Phone app (web, Hindi + English).** It detects a sudden stop from GPS (highway speed to a standstill in seconds) and reports it. When stopped traffic is ahead on your carriageway, the screen turns red and a voice counts down the distance: 2 km, 1 km, 500 m, 200 m. It needs no interaction while driving, and a replay mode drives a virtual car along the real expressway for testing.
- **Hazard engine.**
  - Map-matches every position to the exact carriageway and kilometre of the Yamuna Expressway, using real OpenStreetMap geometry for both carriageways (165 km each).
  - Ignores stops at toll plazas and service areas.
  - **Gates on fog:** in clear weather only crash-like stops are broadcast; in fog, any stop or queue is.
  - Moves the warning back as the queue grows, and clears itself when traffic moves again.
- **Control room.** A live map with vehicles, hazards, the 2 km warning zones, fog by 10 km stretch and an event log with alert latency.
- **Pile-up simulator.** A transparent fog car-following model that runs the same traffic with and without the app.

## Where AWS fits

- **API Gateway WebSocket API** carries positions (1 Hz) and stop reports from phones, and pushes warnings back over `PostToConnection`.
- **AWS Lambda (Node.js 22, arm64)** runs the hazard engine: map matching, filters, fog gating, queue tracking and fan-out.
- **Amazon DynamoDB** holds live vehicles (with a GSI on carriageway + chainage to find "everyone up to 2 km behind" in one query), hazards, fog and the event log, with TTL cleanup.
- **Amazon EventBridge Scheduler** runs two jobs:
  - every 30 minutes, it pulls hourly visibility forecasts (Open-Meteo) for each 10 km of expressway;
  - every minute, it expires unconfirmed hazards and infers fog from crawling traffic.
- **API Gateway HTTP API + Lambda** feed the control-room dashboard.
- **Amazon Polly** (Kajal, neural) generates the Hindi and English warning clips.
- **Amazon Location Service** provides the dashboard map, and **AWS Amplify Hosting** serves the app over HTTPS, which phones need for GPS.

On AWS (Mumbai region), a stop report reaches the phones behind it in **about 80–120 ms**: the control room measured 79 ms from report to warnings sent, and virtual vehicles received the warning about 120 ms after the stop was reported.

## Does it work?

In our model (300 random traffic patterns, 40 vehicles behind a stopped bus):
- at **30 m** visibility, **30%** adoption cuts the average pile-up from 18.7 to 12.8 vehicles (**−32%**), and 50% adoption cuts it to 9.5 (**−49%**);
- at **50 m** visibility, 30% adoption cuts it by **58%**;
- drivers **without** the app crash less often too, because warned drivers ahead of them slow the whole stream.

This is a comparison model with all of its assumptions listed in the repo. It isn't a crash predictor.

## What's next

- **Fleet-first rollout.** Bus and truck operators equip every vehicle; seven of the ten vehicles at Mathura were buses.
- **A live feed into NHAI's alert channel.**
- **A native Android app that switches itself on.** Activity recognition detects that you're driving, geofences arm it only on covered expressways, and a foreground service keeps it running with the screen off. It needs one permission prompt and no taps. The web version already starts by itself when opened.
- **More expressways**, exported from OpenStreetMap the same way.

## AI tools used

We used Claude (Anthropic) as a coding assistant for parts of the code and documentation. *(Describe your actual usage here.)*

## Credits

Road geometry © OpenStreetMap contributors (ODbL). Fog forecasts from Open-Meteo (CC BY 4.0). Map rendering with MapLibre GL JS.
