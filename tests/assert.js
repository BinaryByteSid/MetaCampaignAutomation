'use strict';
/**
 * node:assert/strict with deepEqual that ignores realm differences.
 * Objects created inside the VM context (where the Apps Script code runs)
 * have that context's Array/Object prototypes, so they are normalised
 * through JSON before a deep comparison. Dates become ISO strings.
 */
const strict = require('node:assert/strict');

const norm = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

module.exports = Object.assign(Object.create(strict), strict, {
  deepEqual(actual, expected, message) {
    return strict.deepStrictEqual(norm(actual), norm(expected), message);
  }
});
