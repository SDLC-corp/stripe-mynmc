import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { paymentsRouter } from './routes/payments.js';
import { webhooksRouter } from './routes/webhooks.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());

  // Reject plain HTTP in production (behind a TLS-terminating proxy set TRUST_PROXY=1).
  if (config.nodeEnv === 'production') {
    app.use((req, res, next) => {
      if (req.secure) return next();
      res.status(403).json({ error: { code: 'HTTPS_REQUIRED', message: 'HTTPS is required' } });
    });
  }

  app.get('/health', (req, res) => res.json({ ok: true }));

  // Webhooks need the raw body: mount before express.json().
  app.use('/api/webhooks', webhooksRouter);

  app.use(express.json({ limit: '32kb' }));
  app.use('/api/payments', paymentsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

// Vercel (and other serverless hosts) import this file and need the app as the default export.
const app = createApp();
export default app;
