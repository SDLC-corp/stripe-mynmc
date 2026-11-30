# myNMC Stripe Payments API

Node.js/Express backend for the myNMC React Native app (Stripe PaymentIntents + PaymentSheet + webhooks).
No database and no JWT: Stripe is the system of record. Each student is a Stripe Customer tagged
`metadata.student_id`, and each payment is a PaymentIntent tagged `metadata.student_id` / `invoice_id` / `source=mynmc-app`.

## Setup

```
npm install
copy .env.example .env     # fill in STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET
npm run dev                # or: npm start
```

Local webhooks with the Stripe CLI:

```
stripe listen --forward-to localhost:4242/api/webhooks/stripe
```

Use the `whsec_...` the CLI prints as `STRIPE_WEBHOOK_SECRET`.

## Identifying the student

Send the student ID on every student call, either as the `x-student-id` header or as `studentId` (body for POST, query string for GET).

## API

| Method | Path | Body / query | Returns |
|---|---|---|---|
| POST | `/api/payments/create-intent` | `studentId`, `amountCents`, `idempotencyKey` (16–128 chars, new per checkout attempt), optional `description`, `invoiceId`, `term`, `currency`, `email`, `name` | `paymentId`, `paymentIntentClientSecret`, `customerId`, `customerEphemeralKeySecret`, `amountCents`, `currency` → pass to `initPaymentSheet` |
| GET | `/api/payments/:id/status` | `studentId` (`:id` = `pi_...`) | payment status, receipt URL, card used, refunds |
| GET | `/api/payments/history` | `studentId`, optional `limit`, `startingAfter` | `items`, `nextCursor` |
| GET | `/api/payments/methods` | `studentId` | saved cards |
| POST | `/api/payments/refund` | `paymentId`, `idempotencyKey`, optional `amountCents`, `reason`, `note`, `requestedBy`; header `x-admin-key` if `ADMIN_API_KEY` is set | `refundId`, `status` |
| POST | `/api/webhooks/stripe` | Stripe only (signature verified) | |

Resending the same `idempotencyKey` returns the same PaymentIntent, so double taps and network retries don't create a second charge.

## Webhook events to enable (Stripe Dashboard → Developers → Webhooks)

`payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.processing`,
`payment_intent.canceled`, `charge.refunded`, `charge.dispute.created`

Endpoint: `https://<your-domain>/api/webhooks/stripe`. Events are logged. If `SIS_API_URL` is set, succeeded payments, refunds and disputes are also POSTed there, with the Stripe event ID as the idempotency key.

## Production checklist

- Serve over HTTPS. Behind a load balancer, set `TRUST_PROXY=1` and `NODE_ENV=production` (plain HTTP is then rejected).
- Switch to `sk_live_` / live `whsec_` keys and a live webhook endpoint.
- Set `ADMIN_API_KEY` so only the Business Office can issue refunds.
- Enable Apple Pay (register the domain/merchant ID) and Google Pay in the Stripe Dashboard.
