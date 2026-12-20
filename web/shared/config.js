// One place for the product name and every tunable threshold.
// Rename the product here (and regenerate the voice clips with `npm run audio`).

export const APP = {
  name: 'Kohra Kavach',
  nameHi: 'कोहरा कवच',
  tagline: 'The first vehicle that stops warns everyone behind it.',
  taglineHi: 'जो गाड़ी सबसे पहले रुकती है, वही पीछे वालों को सावधान करती है।',
};

// Server-side hazard engine (Lambda and local server use the same values).
export const ENGINE_DEFAULTS = {
  alertRangeM: 2000, // warn vehicles up to this far behind the end of the stopped queue
  pushRangeM: 2500, // send hazard state a little earlier so the phone can count down itself
  mergeM: 400, // reports closer than this on the same carriageway are one hazard
  bucketM: 500, // hazard id bucket (dedupes simultaneous reports from parallel Lambdas)
  staleMs: 20000, // a vehicle not heard from for this long is not warned
  connStaleMs: 180000, // forget vehicles silent for 3 minutes
  stopSpeedMs: 1.5, // <= 5.4 km/h counts as stopped
  movingSpeedMs: 11.1, // >= 40 km/h counts as "was moving at highway speed"
  wasMovingWindowMs: 120000,
  clearSpeedMs: 11.1, // vehicles moving >= 40 km/h through a hazard are evidence it has cleared
  clearVotes: 2,
  prolongedStopMs: 15000, // stopped this long in a live lane (in fog) becomes a hazard
  hazardTtlMs: 10 * 60 * 1000, // hazards nobody re-confirms expire after 10 minutes
  fogVisibilityM: 1000, // below this visibility, any stop/queue is broadcast; above it, only crash-like stops
  crowdFogSpeedMs: 12.5, // median speed below 45 km/h on an expressway suggests fog
  crowdFogMinVehicles: 4,
};

// Phone-side stop detector.
export const DETECTOR_DEFAULTS = {
  maxAccuracyM: 50, // ignore fixes worse than this
  hardStopFromMs: 13.9, // was doing >= 50 km/h ...
  hardStopToMs: 2.0, // ... and is now below 7 km/h ...
  hardStopWindowMs: 10000, // ... within 10 seconds ...
  hardStopMinDecel: 3.0, // ... at an average of >= 3 m/s² (normal braking is ~1.5-2.5)
  stoppedMs: 1.5,
  stoppedDurationMs: 15000,
  wasMovingMs: 11.1,
  wasMovingWindowMs: 120000,
  clearMs: 8.3, // moving again at >= 30 km/h ...
  clearDurationMs: 8000, // ... for 8 s clears this vehicle's report
  impactG: 2.5, // accelerometer spike that marks a likely impact (if motion sensors are available)
};

// Distances at which the phone speaks (metres to the end of the stopped queue).
export const ANNOUNCE_BANDS_M = [2000, 1000, 500, 200];
export const SAFE_FOG_SPEED_KMH = 30;
