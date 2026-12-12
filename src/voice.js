import express from 'express';
import twilio from 'twilio';
import { config } from './config.js';
import { nowIso, findClientByPhone, getClient } from './db.js';
import { normalizePhone, isNorthAmerican } from './phone.js';
import { roundMinutes } from './pricing.js';
import { textNewCaller } from './sms.js';

const { VoiceResponse } = twilio.twiml;
const VOICE = { voice: 'Polly.Joanna' };

function twiml(res, vr) {
  res.type('text/xml').send(vr.toString());
}

// Only accept requests that really come from Twilio.
function twilioOnly(req, res, next) {
  if (!config.twilio.validateSignatures) return next();
  const ok = twilio.validateRequest(config.twilio.authToken, req.get('X-Twilio-Signature') || '', config.publicUrl + req.originalUrl, req.body || {});
  if (!ok) return res.status(403).send('Invalid signature');
  next();
}

const q = (v) => encodeURIComponent(v);

export function voiceRouter(ctx) {
  const { db } = ctx;
  const r = express.Router();
  r.use(express.urlencoded({ extended: false }), twilioOnly);

  const coachFor = (req) => ctx.coach; // single coach now; later: look up by req.body.To
  const callBySid = (sid) => db.prepare('SELECT * FROM calls WHERE call_sid=?').get(sid);
  const nameOf = (c) => c?.name || 'the client';

  function outboundMenu(vr) {
    const g = vr.gather({ input: 'dtmf', finishOnKey: '#', timeout: 10, action: '/twilio/out-dial' });
    g.say(VOICE, 'To call a client, enter their client code, or their ten digit phone number, then press pound.');
    vr.say(VOICE, 'Goodbye.');
  }

  // 1) Someone calls the business number.
  r.post('/voice', (req, res) => {
    const coach = coachFor(req);
    const from = normalizePhone(req.body.From);
    const vr = new VoiceResponse();

    // The coach calling her own business number = she wants to call a client out.
    if (from && from === coach.forward_phone) {
      if (coach.outbound_pin) {
        const g = vr.gather({ input: 'dtmf', finishOnKey: '#', timeout: 10, action: '/twilio/out-pin' });
        g.say(VOICE, 'Please enter your PIN, then press pound.');
        vr.say(VOICE, 'Goodbye.');
      } else outboundMenu(vr);
      return twiml(res, vr);
    }

    const client = findClientByPhone(db, coach.id, from);
    db.prepare(`INSERT OR IGNORE INTO calls (coach_id, client_id, call_sid, direction, client_phone, status, started_at) VALUES (?,?,?,?,?,?,?)`)
      .run(coach.id, client?.id || null, req.body.CallSid, 'inbound', from || req.body.From || null, 'ringing', nowIso());

    if (!coach.forward_phone) {
      vr.say(VOICE, 'Sorry, this line is not set up yet. Goodbye.');
      return twiml(res, vr);
    }
    // New callers hear one short sentence first, so they know a text is coming (carriers expect this notice).
    if (!client && config.sms.enabled && config.sms.newCallerNotice) {
      vr.say(VOICE, `Thanks for calling ${coach.name}. After your call, we'll text you a link to set up billing. Connecting you now.`);
    }
    // Ring her phone, showing the caller's own number. With screening on, she presses a key to
    // accept, so her phone's voicemail picking up never counts as a session.
    const dial = vr.dial({ callerId: req.body.From, timeout: config.twilio.ringSeconds, action: '/twilio/dial-done', answerOnBridge: true });
    if (config.twilio.screenCalls) dial.number({ url: `/twilio/screen?parent=${q(req.body.CallSid)}` }, coach.forward_phone);
    else dial.number(coach.forward_phone);
    twiml(res, vr);
  });

  // 2) She answers: tell her who it is, wait for a key press.
  r.post('/screen', (req, res) => {
    const call = callBySid(req.query.parent);
    const client = call?.client_id ? getClient(db, call.client_id) : null;
    const vr = new VoiceResponse();
    const g = vr.gather({ input: 'dtmf', numDigits: 1, timeout: 8, action: `/twilio/screen-accept?parent=${q(req.query.parent)}` });
    g.say(VOICE, client ? `Call from ${client.name}. Press any key to accept.` : 'Call from an unknown caller. Press any key to accept.');
    vr.hangup();
    twiml(res, vr);
  });

  // 3) She pressed a key: the session clock starts now.
  r.post('/screen-accept', (req, res) => {
    db.prepare(`UPDATE calls SET accepted_at=?, status='in-progress' WHERE call_sid=? AND accepted_at IS NULL`).run(nowIso(), req.query.parent);
    twiml(res, new VoiceResponse()); // empty response = connect the two sides
  });

  // 4) The forwarded/outgoing leg ended. Work out the billable time.
  r.post('/dial-done', (req, res) => {
    const call = callBySid(req.body.CallSid);
    const vr = new VoiceResponse();
    if (!call) { vr.hangup(); return twiml(res, vr); }
    const now = new Date();
    const status = req.body.DialCallStatus;
    let seconds = 0;
    let startedAt = call.started_at;

    if (call.direction === 'inbound' && config.twilio.screenCalls) {
      if (call.accepted_at) { seconds = Math.round((now - new Date(call.accepted_at)) / 1000); startedAt = call.accepted_at; }
    } else if (status === 'completed') {
      seconds = Number(req.body.DialCallDuration || 0);
      startedAt = new Date(now.getTime() - seconds * 1000).toISOString();
    }

    if (seconds > 0) {
      db.prepare(`UPDATE calls SET status='completed', started_at=?, ended_at=?, duration_seconds=?, billable_minutes=? WHERE id=?`)
        .run(startedAt, now.toISOString(), seconds, roundMinutes(seconds), call.id);
      vr.hangup();
      // A caller who hasn't signed up yet gets the signup link by text. The call stays on file and is
      // attached to them (and billed the following Monday) once they sign up with this phone number.
      if (call.direction === 'inbound' && !call.client_id) textNewCaller(ctx, call.client_phone);
    } else if (call.direction === 'inbound') {
      db.prepare(`UPDATE calls SET status='missed', ended_at=? WHERE id=?`).run(now.toISOString(), call.id);
      vr.say(VOICE, `Sorry, ${ctx.coach.name} can't take your call right now. Please leave a message after the tone.`);
      vr.record({ maxLength: 180, playBeep: true, action: '/twilio/voicemail-done' });
    } else {
      db.prepare(`UPDATE calls SET status=?, ended_at=? WHERE id=?`).run(status === 'busy' || status === 'no-answer' ? 'missed' : 'failed', now.toISOString(), call.id);
      vr.say(VOICE, 'The call did not go through. Goodbye.');
    }
    twiml(res, vr);
  });

  r.post('/voicemail-done', (req, res) => {
    if (req.body.RecordingUrl) {
      db.prepare(`UPDATE calls SET status='voicemail', voicemail_url=? WHERE call_sid=?`).run(req.body.RecordingUrl, req.body.CallSid);
    }
    const vr = new VoiceResponse();
    vr.say(VOICE, 'Thank you. Goodbye.');
    vr.hangup();
    twiml(res, vr);
  });

  // ---- Calling a client out, from her flip phone ----
  r.post('/out-pin', (req, res) => {
    const vr = new VoiceResponse();
    if (req.body.Digits && req.body.Digits === ctx.coach.outbound_pin) outboundMenu(vr);
    else vr.say(VOICE, 'That PIN is not correct. Goodbye.');
    twiml(res, vr);
  });

  r.post('/out-dial', (req, res) => {
    const coach = coachFor(req);
    const digits = String(req.body.Digits || '').replace(/\D/g, '');
    const vr = new VoiceResponse();
    // Re-check that it's really her (the PIN step, if any, already happened on this call).
    if (normalizePhone(req.body.From) !== coach.forward_phone) { vr.hangup(); return twiml(res, vr); }

    let client = null;
    let number = null;
    if (digits.length > 0 && digits.length <= 4) {
      client = db.prepare('SELECT * FROM clients WHERE coach_id=? AND code=?').get(coach.id, Number(digits));
      number = client?.phone || null;
    } else {
      number = normalizePhone(digits);
      client = findClientByPhone(db, coach.id, number);
    }
    if (!number || !isNorthAmerican(number)) {
      vr.say(VOICE, 'Sorry, I could not find that client or number.');
      outboundMenu(vr);
      return twiml(res, vr);
    }
    db.prepare(`INSERT OR REPLACE INTO calls (coach_id, client_id, call_sid, direction, client_phone, status, started_at) VALUES (?,?,?,?,?,?,?)`)
      .run(coach.id, client?.id || null, req.body.CallSid, 'outbound', number, 'ringing', nowIso());
    vr.say(VOICE, `Calling ${client ? client.name : 'that number'}.`);
    const dial = vr.dial({ callerId: coach.business_number, timeout: 30, action: '/twilio/dial-done' });
    dial.number(number);
    twiml(res, vr);
  });

  // ---- "Call now" from the dashboard: rings her phone first, then the client ----
  r.post('/click-connect', (req, res) => {
    const client = getClient(db, Number(req.query.client));
    const vr = new VoiceResponse();
    const g = vr.gather({ input: 'dtmf', numDigits: 1, timeout: 8, action: `/twilio/click-go?client=${q(req.query.client)}` });
    g.say(VOICE, `Press any key to call ${nameOf(client)}.`);
    vr.hangup(); // no key = her voicemail answered; don't call the client
    twiml(res, vr);
  });

  r.post('/click-go', (req, res) => {
    const client = getClient(db, Number(req.query.client));
    const vr = new VoiceResponse();
    if (!client?.phone) { vr.say(VOICE, 'This client has no phone number.'); return twiml(res, vr); }
    vr.say(VOICE, `Calling ${client.name}.`);
    const dial = vr.dial({ callerId: ctx.coach.business_number, timeout: 30, action: '/twilio/dial-done' });
    dial.number(client.phone);
    twiml(res, vr);
  });

  return r;
}

// Starts a dashboard "Call now".
export async function startClickToCall(ctx, client) {
  const { coach, db } = ctx;
  if (!ctx.twilio) throw new Error('Twilio is not set up yet.');
  if (!coach.forward_phone || !coach.business_number) throw new Error('Coach phone or business number missing.');
  if (!client.phone) throw new Error('This client has no phone number.');
  const call = await ctx.twilio.calls.create({
    to: coach.forward_phone,
    from: coach.business_number,
    url: `${config.publicUrl}/twilio/click-connect?client=${client.id}`,
    timeout: 25,
  });
  db.prepare(`INSERT INTO calls (coach_id, client_id, call_sid, direction, client_phone, status, started_at) VALUES (?,?,?,?,?,?,?)`)
    .run(coach.id, client.id, call.sid, 'outbound', client.phone, 'ringing', nowIso());
  return call.sid;
}
