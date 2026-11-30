// Local / long-running server entry point. On Vercel, src/app.js is used directly.
import app from './app.js';
import { config } from './config.js';

const server = app.listen(config.port, () => {
  const mode = config.stripeSecretKey.startsWith('sk_live') ? 'LIVE' : 'test';
  console.log(`myNMC payments API listening on :${config.port} (Stripe ${mode} mode)`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
