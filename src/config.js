// All settings come from environment variables (set them in Railway's "Variables" tab).
// Nothing secret is ever stored in the code.
const env = process.env;

const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));

export const config = {
  port: Number(env.PORT || 3000),
  publicUrl: (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
  dataDir: env.DATA_DIR || './data',

  adminPassword: env.ADMIN_PASSWORD || '',
  sessionSecret: env.SESSION_SECRET || '',

  coach: {
    slug: env.COACH_SLUG || 'coach',
    name: env.COACH_NAME || 'Your Coach',
    email: env.COACH_EMAIL || '',
    forwardPhone: env.COACH_PHONE || '', // her own (flip) phone, where calls are forwarded
    businessNumber: env.TWILIO_PHONE_NUMBER || '', // the Twilio number clients call
    timezone: env.COACH_TIMEZONE || 'America/New_York',
    outboundPin: env.OUTBOUND_PIN || '',
  },

  twilio: {
    accountSid: env.TWILIO_ACCOUNT_SID || '',
    authToken: env.TWILIO_AUTH_TOKEN || '',
    validateSignatures: bool(env.TWILIO_VALIDATE_SIGNATURES, true),
    screenCalls: bool(env.SCREEN_CALLS, true),
    ringSeconds: Number(env.RING_SECONDS || 20),
  },

  sms: {
    // Texts the signup link to new callers. Leave off until Twilio approves the texting registration (A2P 10DLC).
    enabled: bool(env.SMS_ENABLED, false),
    messagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID || '',
    newCallerNotice: bool(env.NEW_CALLER_NOTICE, true),
  },

  google: {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || '',
  },

  stripe: {
    secretKey: env.STRIPE_SECRET_KEY || '',
    webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
  },

  email: {
    from: env.EMAIL_FROM || '',
    replyTo: env.EMAIL_REPLY_TO || '',
    resendApiKey: env.RESEND_API_KEY || '',
    smtpHost: env.SMTP_HOST || '',
    smtpPort: Number(env.SMTP_PORT || 587),
    smtpUser: env.SMTP_USER || '',
    smtpPass: env.SMTP_PASS || '',
    adminEmail: env.ADMIN_EMAIL || '',
  },

  billing: {
    enabled: bool(env.BILLING_ENABLED, true),
    hour: Number(env.BILLING_HOUR || 8), // Monday, this hour, coach's time zone
  },
};

export function configStatus() {
  return {
    admin: Boolean(config.adminPassword && config.sessionSecret),
    twilio: Boolean(config.twilio.accountSid && config.twilio.authToken && config.coach.businessNumber),
    coachPhone: Boolean(config.coach.forwardPhone),
    stripe: Boolean(config.stripe.secretKey),
    stripeWebhook: Boolean(config.stripe.webhookSecret),
    email: Boolean(config.email.from && (config.email.resendApiKey || config.email.smtpHost)),
    sms: config.sms.enabled,
    google: Boolean(config.google.clientId && config.google.clientSecret),
    publicUrl: !config.publicUrl.includes('localhost'),
  };
}
