import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../../config/logger.js';
import { AppError } from '../errors/app-errors.js'; // Notice plural: app-errors.js!

// 1. Unknown route catcher (e.g. GET /api/v1/wrong-url)
export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
    next(AppError.notFound(`Route not found: ${req.method} ${req.originalUrl}`, 'ROUTE_NOT_FOUND'));
}

// 2. Global error handler — Express rule: MUST have 4 params (err, req, res, _next)!
export function errorHandler(
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction,
): void {
    // Response already start hoye gele header abar set kora jay na
    if (res.headersSent) {
        _next(err);
        return;
    }

    // Branch A: Expected business error (AppError)
    if (err instanceof AppError) {
        logger.warn(
            { code: err.code, statusCode: err.statusCode, path: req.originalUrl, method: req.method },
            err.message,
        );

        res.status(err.statusCode).json({
            success: false,
            error: {
                code: err.code,
                message: err.message,
                ...(err.details !== undefined ? { details: err.details } : {}),
            },
        });
        return;
    }

    // Branch Z: Zod validation error
    if (err instanceof ZodError) {
        logger.warn(
            { path: req.originalUrl, method: req.method, issues: err.flatten().fieldErrors },
            'Validation failed',
        );

        res.status(400).json({
            success: false,
            error: {
                code: 'VALIDATION_ERROR',
                message: 'Invalid request data',
                details: err.flatten().fieldErrors,
            },
        });
        return;
    }

    // Branch F: Unexpected / Programming / DB crash — log full error, send safe generic 500
    logger.error(
        { err, path: req.originalUrl, method: req.method },
        'Unhandled server error',
    );

    res.status(500).json({
        success: false,
        error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Something went wrong',
        },
    });
}