import express from 'express';
import { voiceRouter } from './voice.js';
import { publicRouter } from './public.js';
import { adminRouter } from './admin.js';

// ctx = { db, coach, stripe, twilio } — passed in so tests can use fakes.
export function createApp(ctx) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use('/twilio', voiceRouter(ctx));
  app.use('/admin', adminRouter(ctx));
  app.use(publicRouter(ctx));
  app.use((err, req, res, next) => {
    console.error(err);
    if (req.path.startsWith('/twilio')) {
      return res.type('text/xml').send('<Response><Say>Sorry, something went wrong. Please try again.</Say></Response>');
    }
    res.status(500).send('Something went wrong. Please try again.');
  });
  return app;
}
