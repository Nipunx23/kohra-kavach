// EventBridge Scheduler, every 30 minutes: hourly visibility forecast from Open-Meteo,
// one point per 10 km of expressway.
import { getEngine } from '../lib/runtime.mjs';

export const handler = async () => {
  const r = await getEngine().refreshFogForecast();
  console.log('fog refreshed', r);
  return r;
};
