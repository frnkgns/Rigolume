'use strict';

/**
 * Rigolume static checks: `node --check` on every project JavaScript file
 * (excluding node_modules/.git) and JSON validation for package files.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'coverage', '.vscode', '.idea']);

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function rel(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

function main() {
  const files = walk(ROOT, []);
  const jsFiles = files.filter((f) => /\.(js|cjs|mjs)$/i.test(f)).sort();
  const jsonFiles = files.filter((f) => /\.json$/i.test(f) && !/package-lock\.json$/i.test(f)).sort();
  const failures = [];

  let jsChecked = 0;
  for (const file of jsFiles) {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: ['ignore', 'ignore', 'pipe'] });
      jsChecked += 1;
    } catch (err) {
      const detail = String((err && err.stderr) || (err && err.message) || err).trim();
      failures.push({ file: rel(file), error: detail });
    }
  }

  let jsonChecked = 0;
  for (const file of jsonFiles) {
    try {
      JSON.parse(fs.readFileSync(file, 'utf8'));
      jsonChecked += 1;
    } catch (err) {
      failures.push({ file: rel(file), error: String((err && err.message) || err) });
    }
  }

  /* Every script referenced by the two HTML entry points must exist. */
  const htmlFiles = files.filter((f) => /\.html$/i.test(f)).sort();
  let refsChecked = 0;
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    const dir = path.dirname(file);
    const re = /(?:src|href)\s*=\s*"([^"]+)"/g;
    let match;
    while ((match = re.exec(html)) !== null) {
      const ref = match[1].trim();
      if (!ref || /^(https?:|data:|#|mailto:)/i.test(ref)) continue;
      refsChecked += 1;
      const target = path.join(dir, ref.split(/[?#]/)[0]);
      if (!fs.existsSync(target)) {
        failures.push({ file: rel(file), error: `referenced asset is missing: ${ref}` });
      }
    }
  }

  if (failures.length) {
    console.error('Rigolume check failed:');
    for (const f of failures) console.error(`  - ${f.file}: ${f.error}`);
    process.exitCode = 1;
    return;
  }

  console.log(`Rigolume check passed: ${jsChecked} JavaScript files, ${jsonChecked} JSON files, ${refsChecked} HTML references.`);
}

main();
