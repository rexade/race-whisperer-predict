import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const configs = readdirSync(new URL('./', import.meta.url))
  .filter(name => /^tsconfig\..+\.json$/.test(name)).sort();
if (!configs.length) throw new Error('No offline-tool TypeScript configurations found');

for (const config of configs) {
  console.log(`Type checking scripts/${config}`);
  const result = spawnSync(process.execPath,
    ['node_modules/typescript/bin/tsc', '--noEmit', '-p', `scripts/${config}`],
    { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
