import { config } from './config.js';
import { HttpError } from './errors.js';

/**
 * No token auth: the caller identifies the student directly.
 * The student ID is read from the `x-student-id` header, or `studentId` in the body / query string.
 * Optional `email` and `name` (body) are stored on the student and used for Stripe receipts.
 */
export function identifyStudent(req, res, next) {
  const id = req.get('x-student-id') ?? req.body?.studentId ?? req.query?.studentId;
  if (!id || typeof id !== 'string' || id.length > 64) {
    return next(new HttpError(400, 'STUDENT_ID_REQUIRED', 'studentId is required'));
  }
  req.user = { id, email: req.body?.email, name: req.body?.name };
  next();
}

/** Refunds: if ADMIN_API_KEY is set, require it in the `x-admin-key` header. */
export function requireAdminKey(req, res, next) {
  if (config.adminApiKey && req.get('x-admin-key') !== config.adminApiKey) {
    return next(new HttpError(403, 'FORBIDDEN', 'Not allowed'));
  }
  next();
}
