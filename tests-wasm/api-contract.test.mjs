import assert from 'node:assert';
import { validateParseRequest, isTooLong } from '../sw/api.js';

assert.equal(validateParseRequest('not-an-object').code, 'bad_request');
assert.equal(validateParseRequest({}).code, 'bad_request');            // no text
assert.equal(validateParseRequest({ text: 5 }).code, 'bad_request');   // wrong type
assert.equal(validateParseRequest({ text: 'ok', n: 0 }).code, 'bad_request');
assert.equal(validateParseRequest({ text: 'ok', n: 99 }).code, 'bad_request');
assert.equal(validateParseRequest({ text: 'ok', n: 3 }), null);
assert.equal(validateParseRequest({ text: '' }), null);                // empty handled as 0-result
assert.equal(isTooLong(''), false);
assert.equal(isTooLong('あ'.repeat(4000)), true);                      // 12000 bytes > 10KB
assert.equal(isTooLong('a'.repeat(10240)), false);                     // exactly at limit
console.log('api contract tests OK');
