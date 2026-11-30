import { config } from '../config.js';

/**
 * Forward a payment event to the college SIS (if SIS_API_URL is set).
 * Throws on failure so the webhook returns 500 and Stripe retries the delivery.
 * The Stripe event ID is sent as the idempotency key so the SIS can ignore repeats.
 */
export async function notifySis(eventId, type, data) {
  if (!config.sis.apiUrl) return;
  const res = await fetch(config.sis.apiUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.sis.apiKey ?? ''}`,
      'idempotency-key': eventId,
    },
    body: JSON.stringify({ type, data }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`SIS responded ${res.status}`);
}
