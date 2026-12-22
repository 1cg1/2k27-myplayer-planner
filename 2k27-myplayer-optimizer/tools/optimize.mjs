/**
 * CLI: read a JSON request from a file or stdin, print the solved build.
 *
 *   node tools/optimize.mjs request.json
 *   cat request.json | node tools/optimize.mjs
 *
 * Progress goes to stderr so stdout stays valid JSON.
 */

import { readFileSync } from 'node:fs';
import optimizer from '../node.js';

function readInput() {
  const path = process.argv[2];
  if (path) return readFileSync(path, 'utf8');
  return readFileSync(0, 'utf8');
}

function main() {
  const input = JSON.parse(readInput());
  const result = optimizer.solve(input, {
    onProgress({ phase, done, total }) {
      process.stderr.write(`${phase} ${done}/${total}\n`);
    },
  });

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main();
