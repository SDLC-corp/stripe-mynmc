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
  if (err?.type?.startsWith?.('Stripe')) {
    console.error('[stripe]', err.type, err.code, err.message, err.requestId);
    return res.status(502).json({ error: { code: 'PAYMENT_PROVIDER_ERROR', message: 'Payment provider error. Please try again.' } });
  }
  console.error(err);
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
}
