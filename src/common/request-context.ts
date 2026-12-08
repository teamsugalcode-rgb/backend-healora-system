import { AsyncLocalStorage } from 'async_hooks';
import type { NextFunction, Request, Response } from 'express';

export interface RequestContext {
  ip?: string;
  userAgent?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Captures IP and user agent so the audit log can record them without passing the request around. */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction) {
  const forwarded = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
  storage.run({ ip: forwarded || req.socket?.remoteAddress, userAgent: req.headers['user-agent'] }, () => next());
}

export function getRequestContext(): RequestContext {
  return storage.getStore() ?? {};
}
