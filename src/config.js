import 'dotenv/config';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

const stripeSecretKey = required('STRIPE_SECRET_KEY');
if (stripeSecretKey.startsWith('pk_')) {
  throw new Error('STRIPE_SECRET_KEY must be a secret key (sk_ or rk_), not a publishable key');
}

export const config = {
  port: Number(process.env.PORT ?? 4242),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  // Vercel terminates HTTPS at its edge proxy, so trust one proxy hop there.
  trustProxy: process.env.VERCEL
    ? Math.max(1, Number(process.env.TRUST_PROXY || 1))
    : Number(process.env.TRUST_PROXY || 0),

  stripeSecretKey,
  stripeWebhookSecret: required('STRIPE_WEBHOOK_SECRET'),
  ephemeralKeyApiVersion: process.env.STRIPE_EPHEMERAL_KEY_API_VERSION || '2024-06-20',
  defaultCurrency: (process.env.DEFAULT_CURRENCY || 'usd').toLowerCase(),

  minPaymentCents: Number(process.env.MIN_PAYMENT_CENTS || 50),
  maxPaymentCents: Number(process.env.MAX_PAYMENT_CENTS || 2_000_000),

  adminApiKey: process.env.ADMIN_API_KEY || undefined,

  sis: {
    apiUrl: process.env.SIS_API_URL || undefined,
    apiKey: process.env.SIS_API_KEY || undefined,
  },
};
