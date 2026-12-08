import { randomInt } from 'crypto';

// No 0/O/1/I/L so codes are easy to read aloud and type.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export const patientCode = (seq: number) => `HL-${String(seq).padStart(6, '0')}`;
export const labOrderNo = (seq: number) => `LAB-${String(seq).padStart(6, '0')}`;
export const appointmentRef = () => `APT-${randomCode(8)}`;
export const prescriptionRef = () => `RX-${randomCode(4)}-${randomCode(4)}`;

export function otpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}
