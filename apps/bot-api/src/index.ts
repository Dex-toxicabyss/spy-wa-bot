import { buildBotApp } from './server.js';

async function main() {
  const { app, env, shutdown } = await buildBotApp();

  const onSignal = async () => {
    await shutdown();
    process.exit(0);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((err) => {
  console.error('Failed to start @spy/bot-api:', err);
  process.exit(1);
});
