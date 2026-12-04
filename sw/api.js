// Platform-neutral request validation for /api/parse (used by sw.js and tests).
export const MAX_INPUT_BYTES = 10 * 1024;

/** returns {error:{code,message,status}} or null when the request is acceptable */
export function validateParseRequest(body) {
  if (body === null || typeof body !== 'object') {
    return { code: 'bad_request', message: 'expected JSON object', status: 400 };
  }
  if (typeof body.text !== 'string') {
    return { code: 'bad_request', message: 'text must be a string', status: 400 };
  }
  if (body.n !== undefined && (!Number.isInteger(body.n) || body.n < 1 || body.n > 16)) {
    return { code: 'bad_request', message: 'n must be an integer in [1,16]', status: 400 };
  }
  return null;
}

export function isTooLong(text) {
  return new TextEncoder().encode(text).length > MAX_INPUT_BYTES;
}
