import { NextFunction, Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env';
import { AppError } from '../errors/app-error';

const rateLimitHandler = (_request: Request, response: Response) => {
  response.status(429).json({
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again later.',
    },
  });
};

const limiter = (windowMs: number, limit: number | (() => number)) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: rateLimitHandler,
  });

/**
 * Keys the limiter on caller IP *and* the targeted email.
 *
 * IP alone lets a botnet spread guesses across addresses and walk past the
 * limit. Email alone lets an attacker lock a victim out of their own account
 * by deliberately failing. Combining them defeats both.
 *
 * ipKeyGenerator normalises IPv6 addresses to their /64 prefix — without it,
 * an attacker with an IPv6 range gets a fresh budget from every address.
 */
const ipAndEmailKey = (request: Request) => {
  const ip = ipKeyGenerator(request.ip ?? '');
  const email =
    typeof request.body?.email === 'string'
      ? request.body.email.trim().toLowerCase()
      : 'unknown';
  return `${ip}:${email}`;
};

const credentialLimiter = (windowMs: number, limit: number | (() => number)) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: ipAndEmailKey,
    handler: rateLimitHandler,
  });

/**
 * Outside production every budget is raised to a number no human session
 * reaches, so developing against the app is not interrupted by its own
 * throttles. That also means the limits cannot be exercised unless they can
 * be lowered deliberately, which is what these overrides are for — a test
 * that wants to prove brute-force protection actually fires sets the
 * matching variable before the app is imported. Unset, behaviour is
 * unchanged.
 */
/**
 * Resolved per request, not once at import. Outside production every budget
 * is raised to a number no human session reaches, so developing against the
 * app is never interrupted by its own throttles — which also means the
 * limits cannot be exercised unless they can be lowered deliberately. A test
 * that wants to prove brute-force protection fires sets the matching
 * variable around its own case; reading it per request means it can also
 * unset it afterwards, instead of leaking a lowered limit into every other
 * test file sharing the worker process. Unset, behaviour is unchanged.
 */
const limitFor =
  (variable: string, productionLimit: number, relaxedLimit: number) => (): number => {
    const override = Number(process.env[variable]);
    if (Number.isInteger(override) && override > 0) return override;
    return env.isProduction ? productionLimit : relaxedLimit;
  };

export const apiRateLimit = limiter(15 * 60 * 1000, limitFor('API_RATE_LIMIT_MAX', 300, 10000));
export const loginRateLimit = credentialLimiter(15 * 60 * 1000, limitFor('LOGIN_RATE_LIMIT_MAX', 5, 1000));
export const registrationRateLimit = limiter(60 * 60 * 1000, limitFor('REGISTRATION_RATE_LIMIT_MAX', 10, 1000));
export const passwordResetRateLimit = credentialLimiter(15 * 60 * 1000, limitFor('PASSWORD_RESET_RATE_LIMIT_MAX', 5, 1000));

const containsOperatorKey = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some(containsOperatorKey);
  }
  return Object.entries(value).some(
    ([key, child]) =>
      key.startsWith('$') || key.includes('.') || containsOperatorKey(child),
  );
};

/**
 * MongoDB does not execute SQL, but operator-shaped objects can create the
 * equivalent injection vulnerability. Reject them before validation/querying.
 */
export const preventOperatorInjection = (
  request: Request,
  _response: Response,
  next: NextFunction,
) => {
  if (
    containsOperatorKey(request.body) ||
    containsOperatorKey(request.query) ||
    containsOperatorKey(request.params)
  ) {
    return next(
      new AppError(
        400,
        'Request contains prohibited input',
        'PROHIBITED_INPUT',
      ),
    );
  }
  return next();
};
