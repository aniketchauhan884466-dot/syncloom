#!/usr/bin/env node
/**
 * Build the deliverable ZIP: the complete source tree without node_modules,
 * data, git metadata or local environment files.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProjectArchive } from '../server/lib/project-archive.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { filename, entries, buffer } = await buildProjectArchive(root);
await fs.writeFile(path.join(root, filename), buffer);

console.log(`✔ Packaged ${entries.length} files into ${filename} (${(buffer.length / 1024).toFixed(1)} KiB)`);
for (const dir of ['public/css', 'public/js', 'server', 'views', 'shared', 'tests', 'docs', 'scripts']) {
  const count = entries.filter((entry) => entry.name.includes(`/${dir}/`)).length;
  console.log(`  ${dir.padEnd(14)} ${count} files`);
}
