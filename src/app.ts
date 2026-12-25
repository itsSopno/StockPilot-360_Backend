import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { setupSwagger } from './config/swagger.js';
import { errorHandler, notFoundHandler } from './common/middleware/error-handler.js';
import { apiRouter } from './routes/index.js';

export const app = express();

// Security headers
app.use(helmet());

// CORS (supports credentials for cookies)
app.use(
  cors({
    origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
    credentials: true,
  }),
);

// Body & cookie parsers
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Structured HTTP request logging
app.use(
  pinoHttp({
    logger,
  }),
);

// Swagger / OpenAPI docs
setupSwagger(app);

// API routes
app.use('/api/v1', apiRouter);

// 404 & global error handler (MUST be registered last)
app.use(notFoundHandler);
app.use(errorHandler);
