import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { checkDbConnection, closeDbConnection } from './db/index.js';

async function bootstrap(): Promise<void> {
  try {
    await checkDbConnection();
    logger.info('Database connection established');
  } catch (err) {
    logger.warn(
      { err },
      'Database not reachable at startup. Server will still start; /api/v1/health will report degraded.',
    );
  }

  const server = app.listen(env.PORT, () => {
    logger.info(
      { port: env.PORT, env: env.NODE_ENV },
      `${env.APP_NAME} running at http://localhost:${env.PORT}`,
    );
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Shutting down server gracefully...');
    server.close(async () => {
      try {
        await closeDbConnection();
        logger.info('Database pool closed');
        process.exit(0);
      } catch (err) {
        logger.error({ err }, 'Error while closing database pool');
        process.exit(1);
      }
    });

    // Force exit if shutdown hangs
    setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void bootstrap();
