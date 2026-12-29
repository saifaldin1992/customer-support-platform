// An error the caller may see. Anything else becomes a plain 500 with no detail.
export class AppError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
export const fail = (status, code) => { throw new AppError(status, code); };

const byPgCode = {
  '22P02': [400, 'INVALID_ID'], '23503': [400, 'UNKNOWN_REFERENCE'], '23505': [409, 'ALREADY_EXISTS'],
  '23514': [400, 'INVALID_VALUE'], '42501': [403, 'FORBIDDEN'], '57014': [503, 'TIMEOUT_RETRY'],
};
export function toAppError(e) {
  if (e instanceof AppError) return e;
  const known = byPgCode[e?.code];
  return known ? new AppError(...known) : null;
}
