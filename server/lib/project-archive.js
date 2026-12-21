import fs from 'node:fs/promises';
import path from 'node:path';
import { createZip } from './zip.js';

const EXCLUDE_DIRS = new Set(['node_modules', '.git', 'data', '.tmp', 'coverage', '.agent_tmp']);
const EXCLUDE_FILES = new Set(['.env', '.DS_Store']);
const EXCLUDE_EXT = /\.(log|zip)$/;

export async function collectProjectFiles(root, prefix) {
  const entries = [];
  async function walk(dir, current) {
    const items = await fs.readdir(dir, { withFileTypes: true });
    for (const item of items) {
      if (item.isDirectory()) {
        if (EXCLUDE_DIRS.has(item.name)) continue;
        await walk(path.join(dir, item.name), `${current}${item.name}/`);
        continue;
      }
      if (EXCLUDE_FILES.has(item.name) || EXCLUDE_EXT.test(item.name)) continue;
      entries.push({ name: `${current}${item.name}`, data: await fs.readFile(path.join(dir, item.name)) });
    }
  }
  await walk(root, prefix);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries;
}

export async function buildProjectArchive(root) {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const filename = `${pkg.name}-${pkg.version}.zip`;
  const entries = await collectProjectFiles(root, `${pkg.name}-${pkg.version}/`);
  return { filename, entries, buffer: createZip(entries) };
}
