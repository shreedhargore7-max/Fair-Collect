// Keeps finished calls in a private file, so they survive a restart.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Call } from './call.js';

export function loadCalls(file) {
  try {
    return new Map(JSON.parse(readFileSync(file, 'utf8')).map((saved) => [saved.id, Call.restore(saved)]));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // Never overwrite a file we could not read.
      renameSync(file, `${file}.unreadable-${Date.now()}`);
      console.error('Saved calls could not be read. The old file was kept beside the new one.');
    }
    return new Map();
  }
}

export function keepSaved(file, calls, everyMs = 1500) {
  mkdirSync(dirname(file), { recursive: true });
  let last = null;
  const save = () => {
    const text = JSON.stringify([...calls.values()].map((c) => c.view()));
    if (text === last) return;
    writeFileSync(`${file}.new`, text);
    renameSync(`${file}.new`, file);
    last = text;
  };
  setInterval(() => { try { save(); } catch (error) { console.error('Could not save calls:', error.message); } }, everyMs).unref();
  return save;
}
