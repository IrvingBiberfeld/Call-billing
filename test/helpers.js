import { config } from '../src/config.js';
import { openDb, ensureCoach } from '../src/db.js';
import { createApp } from '../src/app.js';
import { sentLog } from '../src/mailer.js';

config.twilio.validateSignatures = false;
config.publicUrl = 'https://billing.example.com';
config.adminPassword = 'secret-pass';
config.sessionSecret = 'test-session-secret';
config.email.adminEmail = '';

export const COACH_PHONE = '+15550000001';
export const BUSINESS = '+15550009999';

// A pretend Stripe that records what was asked of it.
export function fakeStripe({ decline = false } = {}) {
  const calls = [];
  const s = {
    calls,
    decline,
    customers: {
      create: async (a) => { calls.push(['customers.create', a]); return { id: `cus_${calls.length}` }; },
      update: async (id, a) => { calls.push(['customers.update', id, a]); return { id }; },
    },
    checkout: {
      sessions: {
        create: async (a) => { calls.push(['checkout.create', a]); return { id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' }; },
        retrieve: async (id) => s.session,
      },
    },
    paymentIntents: {
      create: async (a, opts) => {
        calls.push(['pi.create', a, opts]);
        if (s.decline) {
          const err = new Error('Your card was declined.');
          err.payment_intent = { id: 'pi_declined' };
          throw err;
        }
        return { id: `pi_${calls.length}`, status: 'succeeded' };
      },
    },
    session: null,
  };
  return s;
}

export async function setup({ stripe = fakeStripe() } = {}) {
  const db = openDb(':memory:');
  const coach = ensureCoach(db, {
    slug: 'mom', name: 'Dr. Test', email: 'coach@example.com', forwardPhone: COACH_PHONE,
    businessNumber: BUSINESS, timezone: 'America/New_York', outboundPin: '',
  });
  const ctx = { db, coach, stripe, twilio: null };
  const app = createApp(ctx);
  const server = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  sentLog.length = 0;

  const post = (path, body, headers = {}) => fetch(base + path, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(body).toString(),
  });
  const get = (path, headers = {}) => fetch(base + path, { redirect: 'manual', headers });
  return { db, coach, ctx, stripe, base, post, get, close: () => server.close() };
}
