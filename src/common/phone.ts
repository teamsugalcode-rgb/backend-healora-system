/** Normalizes Philippine mobile numbers to 09XXXXXXXXX. Returns null if the format is not recognized. */
export function normalizeMobile(input: string): string | null {
  const digits = (input || '').replace(/[^\d]/g, '');
  if (/^09\d{9}$/.test(digits)) return digits;
  if (/^639\d{9}$/.test(digits)) return `0${digits.slice(2)}`;
  if (/^9\d{9}$/.test(digits)) return `0${digits}`;
  return null;
}

export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}

export function maskMobile(mobile: string): string {
  return `${mobile.slice(0, 4)}*****${mobile.slice(-2)}`;
}
