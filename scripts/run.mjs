/**
 * Runs a project tool (vite, vitest) from a consistently spelled folder.
 *
 * Windows treats c:\ and C:\ as the same place, but Vite and Vitest don't:
 * started from a lowercase drive letter (as VS Code terminals often are) they
 * load some packages twice. Two copies of React crash the extension.
 *
 *   node scripts/run.mjs vitest run
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const fixDrive = (p) => p.replace(/^[a-z]:/, (d) => d.toUpperCase());
const [tool, ...args] = process.argv.slice(2);
const pkgDir = fixDrive(resolve(import.meta.dirname, '../node_modules', tool));
const { bin } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const entry = join(pkgDir, typeof bin === 'string' ? bin : bin[tool]);

spawn(process.execPath, [entry, ...args], { cwd: fixDrive(process.cwd()), stdio: 'inherit' })
  .on('exit', (code) => process.exit(code ?? 1));
