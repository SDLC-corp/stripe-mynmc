import Stripe from 'stripe';
import { config } from './config.js';

export const stripe = new Stripe(config.stripeSecretKey, {
  maxNetworkRetries: 2,
  appInfo: { name: 'myNMC Payments', version: '1.0.0' },
});
