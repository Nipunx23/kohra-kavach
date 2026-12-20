// EventBridge Scheduler, every minute: expire unconfirmed hazards, forget silent phones,
// and infer fog from crawling traffic.
import { getEngine } from '../lib/runtime.mjs';

export const handler = async () => getEngine().sweep();
