/**
 * Fails the build if the browser bundle contains anything that belongs only
 * on the server: Anthropic keys or endpoints, the Supabase service-role key,
 * or the names of server-only secrets. Run automatically by `npm run build`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve relative to this script (not the working directory). fileURLToPath
// decodes %20 and gives a proper Windows path (C:\...\MARKETING OS\...).
const dist = fileURLToPath(new URL('../apps/web/dist/', import.meta.url));
const FORBIDDEN = [
  /sk-ant-[a-z0-9]/i,
  /api\.anthropic\.com/i,
  /ANTHROPIC_API_KEY/,
  /SUPABASE_SERVICE_ROLE_KEY/,
  /AI_PRICING_JSON/,
  /TOKEN_ENCRYPTION_KEY/,
  /@anthropic-ai\/sdk/,
];
// Values of real secrets, if this machine has them, must not appear either.
for (const name of ['ANTHROPIC_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'TOKEN_ENCRYPTION_KEY']) {
  const v = process.env[name];
  if (v && v.length >= 12) FORBIDDEN.push(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
}

function files(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

let all;
try {
  all = files(dist);
} catch (err) {
  console.error(`check-bundle-secrets: can't read ${dist} (${err.code ?? err.message}) - run the web build first.`);
  process.exit(1);
}
const hits = [];
for (const file of all) {
  if (!/\.(js|css|html|map|json|txt)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  for (const re of FORBIDDEN) if (re.test(text)) hits.push(`${file.replace(dist, 'dist/')}: ${re}`);
}
if (hits.length) {
  console.error('Server-only secrets or endpoints found in the browser bundle:\n' + hits.join('\n'));
  process.exit(1);
}
console.log(`check-bundle-secrets: ${all.length} files scanned, no server-only secrets found.`);
