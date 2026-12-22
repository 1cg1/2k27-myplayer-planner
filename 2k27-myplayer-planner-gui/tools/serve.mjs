#!/usr/bin/env node
/**
 * Zero-dependency static server for local development.
 *
 * The server is rooted one level above this GUI folder, so the page can import
 * `../<engine-folder>/index.js` and fetch the engine JSON tables. Run it from
 * anywhere:
 *
 *   node tools/serve.mjs
 *   PORT=8080 node tools/serve.mjs
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const GUI_DIRECTORY = '2k27-myplayer-planner-gui';
const PORT = Number(process.env.PORT ?? 5173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function respond(response, status, body, headers = {}) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'text/plain; charset=utf-8',
    ...headers,
  });
  response.end(body);
}

async function fileInfo(path) {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    respond(response, 405, 'Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
  } catch {
    respond(response, 400, 'Bad request');
    return;
  }

  if (pathname === '/') {
    respond(response, 302, '', { Location: `/${GUI_DIRECTORY}/` });
    return;
  }

  let path = resolve(ROOT, `.${pathname}`);
  if (path !== ROOT && !path.startsWith(ROOT + sep)) {
    respond(response, 403, 'Forbidden');
    return;
  }

  let info = await fileInfo(path);
  if (info?.isDirectory()) {
    path = join(path, 'index.html');
    info = await fileInfo(path);
  }

  if (!info?.isFile()) {
    respond(response, 404, `Not found: ${pathname}`);
    return;
  }

  try {
    const body = await readFile(path);
    response.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Type': MIME_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': body.length,
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    respond(response, 500, `Could not read file: ${error.message}`);
  }
});

server.listen(PORT, () => {
  console.log(`Serving ${ROOT}`);
  console.log(`  planner  http://localhost:${PORT}/${GUI_DIRECTORY}/`);
  console.log('  ctrl-c   stop');
});
