'use strict';
/**
 * Compiles every Apps Script file (and the dialog's inline script) with V8 to
 * catch syntax errors before `clasp push` / copy-paste into the Script Editor.
 * Usage: npm run check
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'apps-script');
let failed = 0;
fs.readdirSync(dir).forEach(file => {
  const full = path.join(dir, file);
  let code = null;
  if (file.endsWith('.gs')) code = fs.readFileSync(full, 'utf8');
  if (file.endsWith('.html')) {
    const m = fs.readFileSync(full, 'utf8').match(/<script>([\s\S]*?)<\/script>/);
    code = m ? m[1] : '';
  }
  if (code === null) return;
  try {
    new vm.Script(code, { filename: file });
    console.log('ok   ' + file);
  } catch (e) {
    failed++;
    console.error('FAIL ' + file + ': ' + e.message);
  }
});
JSON.parse(fs.readFileSync(path.join(dir, 'appsscript.json'), 'utf8'));
console.log('ok   appsscript.json');
process.exit(failed ? 1 : 0);
