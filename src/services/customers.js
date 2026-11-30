import { stripe } from '../stripe.js';

// Stripe is the store: each student is a Stripe Customer with metadata.student_id.
const cache = new Map(); // studentId -> customerId

export async function findCustomerId(studentId) {
  if (cache.has(studentId)) return cache.get(studentId);
  const res = await stripe.customers.search({ query: `metadata['student_id']:'${studentId.replace(/'/g, "\\'")}'`, limit: 1 });
  const id = res.data[0]?.id ?? null;
  if (id) cache.set(studentId, id);
  return id;
}

export async function findOrCreateCustomerId({ id: studentId, email, name }) {
  const existing = await findCustomerId(studentId);
  if (existing) return existing;
  // Search results can lag ~1 minute behind creates; the idempotency key stops
  // a second customer being created for the same student in that window.
  const customer = await stripe.customers.create(
    { email: email || undefined, name: name || undefined, metadata: { student_id: studentId } },
    { idempotencyKey: `mynmc-customer-${studentId}` },
  );
  cache.set(studentId, customer.id);
  return customer.id;
}
