import path from 'node:path';
import Stripe from 'stripe';
import twilio from 'twilio';
import { config } from './config.js';
import { openDb, ensureCoach } from './db.js';
import { normalizePhone } from './phone.js';
import { createApp } from './app.js';
import { startScheduler } from './scheduler.js';

const db = openDb(path.join(config.dataDir, 'billing.db'));
const coach = ensureCoach(db, {
  ...config.coach,
  forwardPhone: normalizePhone(config.coach.forwardPhone),
  businessNumber: normalizePhone(config.coach.businessNumber),
});

const ctx = {
  db,
  coach,
  stripe: config.stripe.secretKey ? new Stripe(config.stripe.secretKey) : null,
  twilio: config.twilio.accountSid && config.twilio.authToken ? twilio(config.twilio.accountSid, config.twilio.authToken) : null,
};

createApp(ctx).listen(config.port, () => {
  console.log(`Call billing running on port ${config.port} (${config.publicUrl})`);
  if (!ctx.stripe) console.log('Stripe not configured yet: card saving and charging are disabled.');
  if (!ctx.twilio) console.log('Twilio not configured yet: click-to-call is disabled.');
});
startScheduler(ctx);
