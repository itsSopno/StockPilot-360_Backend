export class AppError extends Error {
    public readonly statusCode: number;
    public readonly code: string;
    public readonly details?: unknown;
    public readonly isOperational: boolean;

    constructor(
        statusCode: number,
        message: string,
        code = 'APP_ERROR',
        details?: unknown,
        isOperational = true,
    ) {
        super(message);
        this.name = 'AppError';
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
        this.isOperational = isOperational;

        // Ensures `err instanceof AppError` always works properly
        Object.setPrototypeOf(this, new.target.prototype);

        // Stack trace clean rakhe (constructor line bad diye actual throw line dekhay)
        Error.captureStackTrace(this, this.constructor);
    }

    // Shortcut factory methods (clean & readable throw)
    static badRequest(message: string, code = 'BAD_REQUEST', details?: unknown) {
        return new AppError(400, message, code, details);
    }

    static unauthorized(message = 'Authentication required', code = 'UNAUTHORIZED') {
        return new AppError(401, message, code);
    }

    static forbidden(message = 'Access denied', code = 'FORBIDDEN') {
        return new AppError(403, message, code);
    }

    static notFound(message = 'Resource not found', code = 'NOT_FOUND') {
        return new AppError(404, message, code);
    }

    static conflict(message: string, code = 'CONFLICT', details?: unknown) {
        return new AppError(409, message, code, details);
    }

    static unprocessable(message: string, code = 'UNPROCESSABLE_ENTITY', details?: unknown) {
        return new AppError(422, message, code, details);
    }
}