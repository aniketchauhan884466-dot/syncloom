#!/usr/bin/env node
/**
 * Parse every JavaScript module in the project with the Node parser.
 * Fails with a non-zero exit code on the first file that does not parse.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', 'data', '.tmp', 'coverage']);
const files = [];

async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full);
    else if (/\.(js|mjs)$/.test(entry.name)) files.push(full);
  }
}

await walk(root);
files.sort();

const failures = [];
for (const file of files) {
  try {
    await run(process.execPath, ['--check', file]);
  } catch (error) {
    failures.push({ file: path.relative(root, file), message: (error.stderr || error.message).trim().split('\n').slice(0, 4).join(' ') });
  }
}

if (failures.length) {
  console.error(`✖ ${failures.length} of ${files.length} files failed to parse:`);
  for (const failure of failures) console.error(`  ${failure.file}: ${failure.message}`);
  process.exit(1);
}
console.log(`✔ ${files.length} JavaScript files parse cleanly.`);
