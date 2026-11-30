export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err?.name === 'ZodError') {
    return res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request', details: err.issues } });
  }
  // body-parser errors: invalid JSON, body too large, unsupported encoding.
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'BODY_TOO_LARGE', message: 'Request body is too large.' } });
  }
  if (err?.expose && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: { code: 'BAD_REQUEST', message: err.message } });
  }
  if (err?.type === 'StripeIdempotencyError') {
    return res.status(409).json({
      error: { code: 'IDEMPOTENCY_KEY_REUSED', message: 'This idempotencyKey was already used with different details. Generate a new key for a new payment.' },
    });
  }
  if (err?.type === 'StripeInvalidRequestError') {
    console.warn('[stripe]', err.code, err.message, err.requestId);
    return res.status(400).json({ error: { code: 'INVALID_PAYMENT_REQUEST', message: err.message } });
  }
  if (err?.type === 'StripeCardError') {
    return res.status(402).json({ error: { code: err.code ?? 'CARD_ERROR', message: err.message } });
  }
  if (err?.type?.startsWith?.('Stripe')) {
    console.error('[stripe]', err.type, err.code, err.message, err.requestId);
    return res.status(502).json({ error: { code: 'PAYMENT_PROVIDER_ERROR', message: 'Payment provider error. Please try again.' } });
  }
  console.error(err);
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
}
