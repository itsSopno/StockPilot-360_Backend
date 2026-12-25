import type { NextFunction, Request, Response } from 'express';
import type { AnyZodObject } from 'zod';

// Validates request body (and optionally params/query) using a Zod schema
export function validateBody(schema: AnyZodObject) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(parsed.error); // Handled cleanly by Branch Z in error-handler.ts
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateQuery(schema: AnyZodObject) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    req.query = parsed.data;
    next();
  };
}
