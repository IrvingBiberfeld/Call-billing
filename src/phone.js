// Phone numbers are stored in E.164 form, e.g. +15551234567.
export function normalizePhone(input) {
  if (!input) return null;
  const s = String(input).trim();
  const digits = s.replace(/\D/g, '');
  if (s.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

export function isNorthAmerican(e164) {
  return /^\+1\d{10}$/.test(e164 || '');
}

export function formatPhone(e164) {
  if (!e164) return '';
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

export function spokenDigits(e164) {
  return formatPhone(e164).replace(/\D/g, '').split('').join(' ');
}
