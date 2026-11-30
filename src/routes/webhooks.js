import express, { Router } from 'express';
import { config } from '../config.js';
import { stripe } from '../stripe.js';
import { notifySis } from '../services/sis.js';

export const webhooksRouter = Router();

// Recently processed event IDs, so a retried delivery isn't forwarded twice by this process.
const seen = new Set();
function remember(id) {
  seen.add(id);
  if (seen.size > 5000) seen.delete(seen.values().next().value);
}

function paymentSummary(pi) {
  return {
    paymentIntentId: pi.id,
    studentId: pi.metadata?.student_id || null,
    invoiceId: pi.metadata?.invoice_id || null,
    term: pi.metadata?.term || null,
    amountCents: pi.amount,
    currency: pi.currency,
    status: pi.status,
    failure: pi.last_payment_error?.message ?? null,
  };
}

// Stripe signs the exact raw bytes, so this route must not go through express.json().
webhooksRouter.post('/stripe', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), config.stripeWebhookSecret);
  } catch (err) {
    console.warn('[webhook] signature verification failed:', err.message);
    return res.status(400).send('Invalid signature');
  }
  if (seen.has(event.id)) return res.json({ received: true, duplicate: true });

  const obj = event.data.object;
  try {
    switch (event.type) {
      case 'payment_intent.succeeded':
      case 'payment_intent.payment_failed':
      case 'payment_intent.processing':
      case 'payment_intent.canceled': {
        if (obj.metadata?.source !== 'mynmc-app') break;
        const data = paymentSummary(obj);
        console.log(`[webhook] ${event.type}`, JSON.stringify(data));
        if (event.type === 'payment_intent.succeeded') await notifySis(event.id, 'payment.succeeded', data);
        break;
      }
      case 'charge.refunded': {
        const data = {
          paymentIntentId: obj.payment_intent,
          chargeId: obj.id,
          amountRefundedCents: obj.amount_refunded,
          fullyRefunded: obj.refunded,
          currency: obj.currency,
        };
        console.log('[webhook] charge.refunded', JSON.stringify(data));
        await notifySis(event.id, 'payment.refunded', data);
        break;
      }
      case 'charge.dispute.created': {
        const data = {
          disputeId: obj.id,
          chargeId: obj.charge,
          paymentIntentId: obj.payment_intent,
          amountCents: obj.amount,
          reason: obj.reason,
          evidenceDueBy: obj.evidence_details?.due_by ?? null,
        };
        console.warn('[webhook] DISPUTE created', JSON.stringify(data));
        await notifySis(event.id, 'payment.disputed', data);
        break;
      }
      default:
        return res.json({ received: true, ignored: true });
    }
    remember(event.id);
    res.json({ received: true });
  } catch (err) {
    // Non-2xx makes Stripe retry the delivery with backoff.
    console.error(`[webhook] failed to process ${event.type} ${event.id}`, err);
    res.status(500).send('Webhook processing failed');
  }
});
