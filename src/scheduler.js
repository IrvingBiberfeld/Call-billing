import { runBilling } from './billing.js';
import { config } from './config.js';

// Checks every 10 minutes whether last week has been billed yet; bills it once it's Monday morning or later.
// If the server was down on Monday, it catches up as soon as it's back.
export function startScheduler(ctx) {
  if (!config.billing.enabled) {
    console.log('Automatic billing is OFF (BILLING_ENABLED=false).');
    return null;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const out = await runBilling(ctx);
      if (!out.skipped) console.log(`Billed week ${out.period.label}:`, out.results);
    } catch (err) {
      console.error('Billing run failed:', err);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 5000);
  return setInterval(tick, 10 * 60 * 1000);
}
