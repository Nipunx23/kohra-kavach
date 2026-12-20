// Copies the Lambda handlers plus the shared engine and corridor data into backend/dist,
// which template.yaml deploys as-is (no build tools needed; the AWS SDK v3 ships with
// the Node.js Lambda runtime).

import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const dist = new URL('../dist/', import.meta.url);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(new URL('backend/src/handlers/', root), new URL('handlers/', dist), { recursive: true });
cpSync(new URL('backend/src/lib/', root), new URL('lib/', dist), { recursive: true });
cpSync(new URL('web/shared/', root), new URL('shared/', dist), { recursive: true });
mkdirSync(new URL('data/', dist), { recursive: true });
cpSync(new URL('web/data/corridor-yex.json', root), new URL('data/corridor-yex.json', dist));
writeFileSync(new URL('package.json', dist), JSON.stringify({ name: 'kohra-kavach-lambda', private: true, type: 'module' }, null, 2));
console.log('Bundled Lambda code into backend/dist');
