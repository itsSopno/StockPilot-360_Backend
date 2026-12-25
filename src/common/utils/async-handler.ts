import type { NextFunction, Request, RequestHandler, Response } from 'express';

// Wraps async route handlers so Express 4 automatically sends errors to errorHandler
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
