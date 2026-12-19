import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const id = prefix => prefix + '_' + randomBytes(14).toString('hex');
export const hash = value => createHash('sha256').update(String(value)).digest('hex');
export const same = (a, b) => Boolean(a && b) && timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
export const iso = ms => new Date(ms).toISOString();
export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const unique = array => [...new Set(array)];
export const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(value);
export const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
export const zoned = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
export class Problem extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
export function check(ok, code = 'INVALID_INPUT', status = 400) {
  if (!ok) throw new Problem(status, code);
}
export function exactKeys(value, allowed) {
  check(record(value) && Object.keys(value).every(k => allowed.includes(k)));
}
export function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (record(value)) return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  return JSON.stringify(value);
}

