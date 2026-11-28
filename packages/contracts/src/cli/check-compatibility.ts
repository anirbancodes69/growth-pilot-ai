// Compares committed contract snapshots with those of a base Git revision, so an
// incompatible change fails even if the snapshot was regenerated.
//   make contracts-check BASE=origin/develop
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { findBreakingChanges } from '../compatibility.js';

const SNAPSHOTS = 'tests/contract/snapshots/contracts';

const base = process.argv[2];
if (!base || !/^[A-Za-z0-9_./-]+$/.test(base)) {
  process.stderr.write('usage: check-compatibility <git revision>\n');
  process.exit(2);
}

const repository = join(import.meta.dirname, '../../../..');
const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' });

// Fails loudly if the revision does not exist, instead of comparing against nothing.
git('rev-parse', '--verify', `${base}^{commit}`);

const files = git('ls-tree', '-r', '--name-only', base, '--', SNAPSHOTS)
  .split('\n')
  .filter(Boolean);

const failures: string[] = [];
for (const file of files) {
  const current = join(repository, file);
  if (!existsSync(current)) {
    failures.push(`${file}: published contract was removed`);
    continue;
  }
  const problems = findBreakingChanges(
    JSON.parse(git('show', `${base}:${file}`)),
    JSON.parse(readFileSync(current, 'utf8')),
  );
  failures.push(...problems.map((problem) => `${file}: ${problem}`));
}

if (failures.length > 0) {
  process.stderr.write(
    `Incompatible contract changes since ${base} (publish a new version instead):\n  ${failures.join('\n  ')}\n`,
  );
  process.exit(1);
}
process.stdout.write(`${String(files.length)} published contracts compatible with ${base}\n`);
