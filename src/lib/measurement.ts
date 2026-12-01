/** First-party event contract. No SDK, transport, persistent identifier, search
 * text, product/pet/user ID, health record, photo or auth token is sent. An
 * approved aggregate sink is required before business metrics can be measured. */
export type MeasurementName = 'search_submitted' | 'lookup_completed' | 'analysis_viewed' | 'product_saved' | 'comparison_completed' | 'diary_entry_saved' | 'auth_started' | 'auth_completed' | 'auth_failed' | 'affiliate_outbound_clicked';
export type MeasurementFields = {
  outcome?: 'found' | 'information_insufficient' | 'not_found' | 'error' | 'facts_only' | 'saved' | 'started' | 'completed' | 'failed';
  source?: 'search' | 'detail' | 'scan' | 'diary' | 'auth' | 'favorite';
  cache?: 'none' | 'stale'; durationMs?: number;
};
export function createMeasurementEmitter(send: (event: MeasurementFields & { name: MeasurementName; version: 1 }) => void) {
  const seen = new Set<string>();
  return (name: MeasurementName, fields: MeasurementFields, attempt: string, internal = false) => {
    if (internal || !attempt || seen.has(`${name}:${attempt}`)) return;
    seen.add(`${name}:${attempt}`);
    if (seen.size > 512) seen.delete(seen.values().next().value!);
    const event: MeasurementFields & { name: MeasurementName; version: 1 } = { name, version: 1 };
    if (fields.outcome) event.outcome = fields.outcome;
    if (fields.source) event.source = fields.source;
    if (fields.cache) event.cache = fields.cache;
    if (Number.isFinite(fields.durationMs) && fields.durationMs! >= 0) event.durationMs = Math.min(600000, Math.round(fields.durationMs!));
    try { send(event); } catch { /* Never change the product/save/auth result. */ }
  };
}
let internalAudience = false;
export function setMeasurementAudience(internal: boolean) { internalAudience = internal; }
const emit = createMeasurementEmitter(event => window.dispatchEvent(new CustomEvent('veroro:measurement', { detail: event })));
export function measure(name: MeasurementName, fields: MeasurementFields, attempt: string) {
  if (typeof window === 'undefined' || import.meta.env.DEV || import.meta.env.MODE === 'test') return;
  emit(name, fields, attempt, internalAudience);
}
