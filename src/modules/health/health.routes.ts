import { Router } from 'express';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { checkDbConnection } from '../../db/index.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
    try {
        await checkDbConnection();

        res.status(200).json({
            success: true,
            data: {
                status: 'ok',
                service: env.APP_NAME,
                environment: env.NODE_ENV,
                database: 'connected',
                uptimeSeconds: Math.floor(process.uptime()),
                timestamp: new Date().toISOString(),
            },
        });
    } catch (err) {
        logger.error({ err }, 'Health check failed: database unreachable');

        res.status(503).json({
            success: false,
            data: {
                status: 'degraded',
                service: env.APP_NAME,
                environment: env.NODE_ENV,
                database: 'disconnected',
                uptimeSeconds: Math.floor(process.uptime()),
                timestamp: new Date().toISOString(),
            },
        });
    }
});