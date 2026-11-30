// Usage: docker compose … config --format json | node lint.ts <local|production> <name>
import { text } from 'node:stream/consumers';

import { lintLocal, lintProduction, type Project } from './rules.ts';

const [kind, name = 'Compose file'] = process.argv.slice(2);
const project = JSON.parse(await text(process.stdin)) as Project;
if (kind !== 'local' && kind !== 'production') throw new Error('expected local or production');

const problems =
  kind === 'production' ? lintProduction(project, 'growthpilot') : lintLocal(project);
for (const problem of problems) process.stderr.write(`${name}: ${problem}\n`);
if (problems.length > 0) process.exitCode = 1;
else {
  const count = Object.keys(project.services).length;
  process.stdout.write(`${name}: ${String(count)} services pass\n`);
}
