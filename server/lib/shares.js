import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config, paths } from '../config.js';
import { atomicWrite, readJson } from './atomic.js';
import { validateSession } from '../../shared/session.js';
import { encodeShare } from '../../shared/share-code.js';

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const SHARE_ID = /^[a-z2-9]{10}$/;
const MAX_MEMORY_SHARES = 500;
const MEMORY_TTL_MS = 6 * 3600_000;

/** Process-local fallback for hosts without a writable or persistent disk. */
const memory = new Map();

function newId() {
  const bytes = randomBytes(10);
  let out = '';
  for (const byte of bytes) out += ALPHABET[byte % ALPHABET.length];
  return out;
}

function rememberInMemory(id, record) {
  memory.set(id, record);
  if (memory.size > MAX_MEMORY_SHARES) {
    const oldest = memory.keys().next().value;
    memory.delete(oldest);
  }
}

/**
 * Validate and persist a shared session.
 * @param {unknown} raw
 * @returns {Promise<{ok: true, id: string, session: object, code: string} | {ok: false, errors: string[]}>}
 */
export async function createShare(raw) {
  const validation = validateSession(raw);
  if (!validation.ok) return { ok: false, errors: validation.errors };

  const id = newId();
  const record = {
    id,
    createdAt: new Date().toISOString(),
    session: validation.value,
  };

  if (config.storage === 'memory') {
    rememberInMemory(id, record);
  } else {
    await atomicWrite(path.join(paths.shares, `${id}.json`), JSON.stringify(record, null, 2));
  }

  return { ok: true, id, session: record.session, code: encodeShare(record.session) };
}

/**
 * @param {string} id
 */
export async function getShare(id) {
  if (!SHARE_ID.test(String(id || ''))) return null;

  if (config.storage === 'memory') {
    const record = memory.get(id);
    if (!record) return null;
    if (Date.now() - new Date(record.createdAt).getTime() > MEMORY_TTL_MS) {
      memory.delete(id);
      return null;
    }
    return record;
  }

  try {
    const record = await readJson(path.join(paths.shares, `${id}.json`));
    return record?.session ? record : null;
  } catch {
    return null;
  }
}

/** Remove shares older than `maxAgeDays`. */
export async function pruneShares(maxAgeDays = 180) {
  if (config.storage === 'memory') return 0;
  const cutoff = Date.now() - maxAgeDays * 86_400_000;
  let files = [];
  try {
    files = await fs.readdir(paths.shares);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const full = path.join(paths.shares, file);
    try {
      const record = await readJson(full);
      if (new Date(record.createdAt).getTime() < cutoff) {
        await fs.unlink(full);
        removed += 1;
      }
    } catch {
      // ignore unreadable share files
    }
  }
  return removed;
}
