// The lender's own settings: plan limits, and who customers can complain to.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_LIMITS, readLimits } from './plans.js';
import { LENDER } from './policy.js';

const DEFAULTS = { limits: DEFAULT_LIMITS, complaints: { name: `Complaints officer, ${LENDER} (made up)`, phone: '1800 000 0000', email: 'complaints@demo.example' } };

function readComplaints(raw = {}) {
  const c = Object.fromEntries(['name', 'phone', 'email'].map((k) => [k, String(raw[k] ?? '').trim().slice(0, 80)]));
  if (!c.name || (!c.phone && !c.email)) throw Object.assign(new Error('Complaints need a name, and a phone or an email'), { status: 400 });
  return c;
}

export function openSettings(file = null) {
  let now = DEFAULTS;
  if (file) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      now = { limits: readLimits(saved.limits), complaints: readComplaints(saved.complaints) };
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('The saved settings could not be read, so the usual ones are used.');
    }
  }
  return {
    get limits() { return now.limits; },
    get complaints() { return now.complaints; },
    change(raw) {
      now = { limits: readLimits(raw.limits), complaints: readComplaints(raw.complaints) };
      if (!file) return;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.new`, JSON.stringify(now));
      renameSync(`${file}.new`, file);
    },
  };
}
