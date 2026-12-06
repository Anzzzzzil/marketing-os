import { loadEnv } from './env.ts';
import { buildServer } from './server.ts';

const env = loadEnv();
const app = await buildServer(env);

try {
  await app.listen({ port: env.API_PORT, host: '0.0.0.0' });
  app.log.info(`MARKETING OS API running in ${env.DEMO_MODE ? 'DEMO' : 'SUPABASE'} mode`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
