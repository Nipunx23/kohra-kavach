# Demo video: storyboard and voiceover (target 2:50, hard limit 3:00)

> **Final version:** the submitted video was recorded with `web/studio.html`, which plays every scene by itself against the live AWS stack. Its narration is `SPOKEN.narr` in `web/shared/texts.js`, read by an Amazon Polly generative voice (Arjun, Indian English, by default; Kajal and Matthew can be picked on the page) through `GET /voice/narr-{voice}/{clip}.mp3`. The storyboard below was the first plan.

**Format:** screen recording with a voiceover. The phone's real Hindi voice plays during the demo. Use no news footage, to avoid copyright claims. Show headlines as plain text with the source named.

| Time | On screen | Voiceover |
|---|---|---|
| 0:00–0:12 | Black. White text appears line by line: "16 Dec 2025 · 4:30 AM · Yamuna Expressway, 127 km" → "Visibility: almost zero" → "7 buses, 3 cars. 13 dead." (source in small text) | *"In December 2025, in dense fog near Mathura, one stopped vehicle turned into a pile-up of ten. Thirteen people died."* |
| 0:12–0:32 | Simulator, **Today** lane only, 30 m visibility, playing | *"In fog like that you can see about 30 metres. At 70 km/h you need about 60 to stop. Nobody behind the first vehicle knows it has stopped until it's too late. Most of these crashes aren't the first impact. They're the ones that follow."* |
| 0:32–0:45 | Title card: **Kohra Kavach · कोहरा कवच** with the line "The first vehicle that stops warns everyone behind it." Then the phone app start screen. | *"Kohra Kavach turns every phone into a warning light that reaches two kilometres back, in Hindi or English, in under a second."* |
| 0:45–1:40 | **Live demo on AWS.** Split screen: dashboard (left) and phone (right). Fog set to 50 m. Fleet running. At ~0:55 the bus stops at 127 km: red marker, amber 2 km zone, phone turns red. Let the Hindi clip play: "सावधान! दो किलोमीटर आगे…". Zoom on the KPI "report → warnings: ___ ms". The phone counts 1 km → 500 m, slows to 30 km/h and stops behind the queue. The queue tail moves back on the map. | *"A bus brakes hard at the 127 km mark. Its phone detects the sudden stop from GPS and reports it. A Lambda function puts it on the exact carriageway and kilometre, checks that it's foggy and not a toll plaza, and pushes a warning to every phone up to two kilometres behind. That took ___ milliseconds."* (pause for the Hindi voice) *"As more vehicles stop, the end of the queue moves back, and so does the warning. When traffic moves again, it clears itself."* |
| 1:40–2:15 | Simulator, both lanes, 30 m visibility, 30% of phones, playing at ×3 → then the chart | *"Does it matter if only some cars have it? We modelled it: the same fog, the same traffic, three hundred times. With just 30 percent of phones running Kohra Kavach, pile-ups are a third smaller. At 50 metres of visibility they're less than half the size. Drivers without the app are safer too, because warned drivers ahead of them slow the whole stream down."* |
| 2:15–2:40 | README architecture diagram (or a clean redraw); highlight each AWS box as it is named | *"It runs on AWS. Phones talk to an API Gateway WebSocket API. Lambda runs the hazard engine, and DynamoDB holds live vehicles, hazards and fog. EventBridge Scheduler pulls visibility forecasts every 30 minutes and sweeps old hazards. Amazon Polly gives it a Hindi voice, and Amazon Location and Amplify serve the control room and the app."* |
| 2:40–2:55 | Dashboard wide shot, then the title card | *"We'd start with bus and truck fleets. Seven of the ten vehicles at Mathura were buses, and every bus is both a sensor and a receiver. Kohra Kavach: the first vehicle that stops warns everyone behind it."* |

**Recording tips**
- Use 1920×1080. Zoom the browser to 110–125% so the text is readable.
- For the phone, use Chrome DevTools device mode (Pixel 7) next to the dashboard, or mirror a real Android phone with `scrcpy`.
- Do one dry run, then record. Run the fleet with `--stop-after 20` so you have 20 seconds to settle the shot.
- Fill the ___ with the real latency the dashboard shows.
