#!/usr/bin/env node
/**
 * apply_patch.mjs
 * Fixes SyntaxError from multi-line string in single quotes like:
 *   lines.push(' ...\n ...');
 * by converting to a template literal:
 *   lines.push(` ...
 *               ...`);
 *
 * Usage:
 *   node apply_patch.mjs [path/to/server.mjs]
 * Default path: ./sequencer-api/server.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const targetPath = process.argv[2] || path.join(process.cwd(), 'sequencer-api', 'server.mjs');
if (!fs.existsSync(targetPath)) {
  console.error('[ERROR] File not found:', targetPath);
  process.exit(1);
}

let src = fs.readFileSync(targetPath, 'utf8');
let original = src;

// 1) Generic: Convert any lines.push('<multi-line>') or lines.push("<multi-line>") to backticks.
//    We scan for occurrences of lines.push( ['"] and find the matching closing quote followed by );
//    This is a naive scanner but robust enough for this code pattern.
function fixMultiLinePush(input) {
  let out = '';
  let i = 0;
  const n = input.length;

  while (i < n) {
    const start = input.indexOf('lines.push(', i);
    if (start === -1) {
      out += input.slice(i);
      break;
    }
    // copy chunk before match
    out += input.slice(i, start);
    i = start;

    // detect quote char
    const qIdx = start + 'lines.push('.length;
    const q = input[qIdx];
    if (q !== "'" && q !== '"') {
      // not a simple quoted string; copy one char and continue
      out += input[i];
      i += 1;
      continue;
    }

    // find closing pattern: <quote>) or <quote>, then ); (most code uses ');')
    // We'll search for the next occurrence of that same quote followed by );
    // To tolerate content containing the same quote escaped (\' or \"), we skip escaped quotes.
    let j = qIdx + 1;
    let found = -1;
    while (j < n) {
      if (input[j] === '\\\\') {
        j += 2; // skip escaped char
        continue;
      }
      if (input[j] === q) {
        // check if next non-space chars include );
        const tail = input.slice(j+1, j+10);
        if (tail.startsWith(')') || tail.startswith(',') || tail.trimStart().startsWith(')')) {
          found = j;
          break;
        }
      }
      j += 1;
    }
    if (found === -1) {
      // fallback: bail out and copy rest
      out += input.slice(i);
      break;
    }

    const literalContent = input.slice(qIdx+1, found);
    const after = input.slice(found+1);

    // Decide if it is multi-line (has raw newline)
    const isMulti = literalContent.includes('\n') || literalContent.includes('\r');
    if (!isMulti) {
      // leave as-is
      out += input.slice(i, found+1); // up to and including closing quote
      i = found+1;
      continue;
    }

    // Replace with template literal; preserve content unchanged
    const safe = literalContent.replace(/`/g, '\\`');
    out += 'lines.push(`' + safe + '`';
    // advance i to after the closing quote we consumed
    i = found + 1;
  }

  return out;
}

let patched = fixMultiLinePush(src);

// 2) Specific band-aid: ensure the infamous A1/A2 track chunk is wrapped if still not fixed.
patched = patched.replace(
  /lines\.push\(['"](\s*<track producer="A1"\/>[\s\S]*?<track producer="A2"\/>[\s\S]*?)['"]\s*\);/m,
  (m, p1) => 'lines.push(`' + p1.replace(/`/g, '\\`') + '`);'
);

if (patched !== original) {
  fs.writeFileSync(targetPath, patched, 'utf8');
  console.log('[OK] Patched file saved:', targetPath);
} else {
  console.log('[INFO] No changes made. The specific multi-line pattern was not found.');
}
