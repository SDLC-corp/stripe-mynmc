import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { stripe } from '../stripe.js';
import { HttpError } from '../errors.js';
import { identifyStudent, requireAdminKey } from '../auth.js';
import { findCustomerId, findOrCreateCustomerId } from '../services/customers.js';

export const paymentsRouter = Router();

const idempotencyKey = z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/);
const paymentIntentId = z.string().regex(/^pi_[A-Za-z0-9]+$/);

function describeMethod(charge) {
  const d = charge?.payment_method_details;
  if (!d) return null;
  if (d.card) {
    const base = `${d.card.brand} •••• ${d.card.last4}`;
    return d.card.wallet?.type ? `${d.card.wallet.type.replace('_', ' ')} (${base})` : base;
  }
  return d.type;
}

/** PaymentIntent (with latest_charge expanded) -> app-facing payment object. */
function toPayment(pi) {
  const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const refunded = charge?.amount_refunded ?? 0;
  return {
    id: pi.id,
    amountCents: pi.amount,
    currency: pi.currency,
    status: pi.status,
    description: pi.description,
    invoiceId: pi.metadata?.invoice_id || null,
    term: pi.metadata?.term || null,
    paymentMethod: describeMethod(charge),
    receiptUrl: charge?.receipt_url ?? null,
    failureCode: pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? null,
    failureMessage: pi.last_payment_error?.message ?? null,
    amountRefundedCents: refunded,
    refundStatus: refunded === 0 ? 'none' : refunded >= pi.amount ? 'full' : 'partial',
    disputed: charge?.disputed ?? false,
    createdAt: new Date(pi.created * 1000).toISOString(),
  };
}

async function getOwnedPaymentIntent(id, studentId) {
  let pi;
  try {
    pi = await stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] });
  } catch (err) {
    if (err?.code === 'resource_missing') throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
    throw err;
  }
  if (pi.metadata?.student_id !== studentId) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
  return pi;
}

// ---------------------------------------------------------------------------
// POST /api/payments/create-intent
// ---------------------------------------------------------------------------
const createIntentBody = z.object({
  amountCents: z.number().int(),
  currency: z.string().length(3).optional(),
  description: z.string().min(1).max(200).default('Tuition and fees'),
  invoiceId: z.string().max(100).optional(),
  term: z.string().max(50).optional(),
  idempotencyKey, // one per checkout attempt: double taps / retries return the same PaymentIntent
});

const createIntentLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  keyGenerator: (req) => req.user?.id ?? req.ip,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

paymentsRouter.post('/create-intent', identifyStudent, createIntentLimiter, async (req, res) => {
  const body = createIntentBody.parse(req.body);
  if (body.amountCents < config.minPaymentCents || body.amountCents > config.maxPaymentCents) {
    throw new HttpError(400, 'INVALID_AMOUNT', 'Amount is outside the allowed range.', {
      minCents: config.minPaymentCents,
      maxCents: config.maxPaymentCents,
    });
  }

  const customerId = await findOrCreateCustomerId(req.user);
  const pi = await stripe.paymentIntents.create(
    {
      amount: body.amountCents,
      currency: (body.currency ?? config.defaultCurrency).toLowerCase(),
      customer: customerId,
      automatic_payment_methods: { enabled: true }, // cards, Apple Pay, Google Pay; 3D Secure when required
      description: body.description,
      receipt_email: req.user.email || undefined,
      metadata: {
        student_id: req.user.id,
        invoice_id: body.invoiceId ?? '',
        term: body.term ?? '',
        source: 'mynmc-app',
      },
    },
    { idempotencyKey: `mynmc-pi-${req.user.id}-${body.idempotencyKey}` },
  );

  if (pi.status === 'succeeded' || pi.status === 'processing' || pi.status === 'canceled') {
    throw new HttpError(409, 'PAYMENT_NOT_PAYABLE', 'This payment attempt is already complete. Start a new payment.', {
      paymentId: pi.id,
      status: pi.status,
    });
  }

  const ephemeralKey = await stripe.ephemeralKeys.create({ customer: customerId }, { apiVersion: config.ephemeralKeyApiVersion });

  console.log(`[payment] created ${pi.id} student=${req.user.id} amount=${pi.amount} ${pi.currency}`);
  res.status(201).json({
    paymentId: pi.id,
    paymentIntentClientSecret: pi.client_secret,
    customerId,
    customerEphemeralKeySecret: ephemeralKey.secret,
    amountCents: pi.amount,
    currency: pi.currency,
  });
});

// ---------------------------------------------------------------------------
// GET /api/payments/history?studentId=...&startingAfter=pi_...
// ---------------------------------------------------------------------------
const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  startingAfter: paymentIntentId.optional(),
});

paymentsRouter.get('/history', identifyStudent, async (req, res) => {
  const q = historyQuery.parse(req.query);
  const customerId = await findCustomerId(req.user.id);
  if (!customerId) return res.json({ items: [], nextCursor: null });

  const list = await stripe.paymentIntents.list({
    customer: customerId,
    limit: q.limit,
    starting_after: q.startingAfter,
    expand: ['data.latest_charge'],
  });
  // Hide abandoned checkouts (opened the sheet, never paid).
  const items = list.data
    .filter((pi) => pi.status !== 'canceled' && !(pi.status === 'requires_payment_method' && !pi.last_payment_error))
    .map(toPayment);
  res.json({ items, nextCursor: list.has_more ? list.data[list.data.length - 1].id : null });
});

// ---------------------------------------------------------------------------
// GET /api/payments/methods?studentId=...
// ---------------------------------------------------------------------------
paymentsRouter.get('/methods', identifyStudent, async (req, res) => {
  const customerId = await findCustomerId(req.user.id);
  if (!customerId) return res.json({ items: [] });
  const methods = await stripe.customers.listPaymentMethods(customerId, { type: 'card', limit: 20 });
  res.json({
    items: methods.data.map((pm) => ({
      id: pm.id,
      brand: pm.card?.brand,
      last4: pm.card?.last4,
      expMonth: pm.card?.exp_month,
      expYear: pm.card?.exp_year,
    })),
  });
});

// ---------------------------------------------------------------------------
// GET /api/payments/:id/status?studentId=...   (:id = PaymentIntent ID, pi_...)
// ---------------------------------------------------------------------------
paymentsRouter.get('/:id/status', identifyStudent, async (req, res) => {
  const id = paymentIntentId.parse(req.params.id);
  const pi = await getOwnedPaymentIntent(id, req.user.id);
  const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const refunds = charge ? (await stripe.refunds.list({ charge: charge.id, limit: 100 })).data : [];
  res.json({
    ...toPayment(pi),
    refunds: refunds.map((r) => ({
      id: r.id,
      amountCents: r.amount,
      status: r.status,
      createdAt: new Date(r.created * 1000).toISOString(),
    })),
  });
});

// ---------------------------------------------------------------------------
// POST /api/payments/refund   (x-admin-key header when ADMIN_API_KEY is set)
// ---------------------------------------------------------------------------
const refundBody = z.object({
  paymentId: paymentIntentId,
  amountCents: z.number().int().positive().optional(), // omit for a full refund of what's left
  reason: z.enum(['requested_by_customer', 'duplicate', 'fraudulent']).optional(),
  note: z.string().max(450).optional(),
  requestedBy: z.string().max(100).optional(),
  idempotencyKey,
});

paymentsRouter.post('/refund', requireAdminKey, async (req, res) => {
  const body = refundBody.parse(req.body);
  const pi = await stripe.paymentIntents.retrieve(body.paymentId, { expand: ['latest_charge'] });
  if (pi.status !== 'succeeded') throw new HttpError(409, 'NOT_REFUNDABLE', 'Only succeeded payments can be refunded.');

  const refundable = pi.amount_received - (pi.latest_charge?.amount_refunded ?? 0);
  if (refundable <= 0) throw new HttpError(409, 'FULLY_REFUNDED', 'This payment has already been fully refunded.');
  if (body.amountCents && body.amountCents > refundable) {
    throw new HttpError(400, 'AMOUNT_EXCEEDS_REFUNDABLE', 'Refund exceeds the refundable amount.', { refundableCents: refundable });
  }

  const refund = await stripe.refunds.create(
    {
      payment_intent: pi.id,
      amount: body.amountCents,
      reason: body.reason,
      metadata: {
        requested_by: body.requestedBy ?? 'business-office',
        note: body.note ?? '',
        student_id: pi.metadata?.student_id ?? '',
      },
    },
    { idempotencyKey: `mynmc-refund-${body.idempotencyKey}` },
  );
  console.log(`[refund] ${refund.id} for ${pi.id} amount=${refund.amount} status=${refund.status} by=${body.requestedBy ?? 'business-office'}`);
  res.status(201).json({ refundId: refund.id, amountCents: refund.amount, status: refund.status });
});
