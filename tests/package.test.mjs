/**
 * Static packaging tests.
 *
 * Verifies that `tools/package.mjs` produces a self-contained browser deploy
 * folder in the sibling layout, excludes development-only files, preserves
 * relative module and data URLs, and refuses unsafe output locations.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  ROOT_REDIRECT_HTML,
  packageRuntime,
} from '../tools/package.mjs';

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GUI_DIR = '2k27-myplayer-planner-gui';
const ENGINE_DIR = '2k27-myplayer-engine';
const OPTIMIZER_DIR = '2k27-myplayer-optimizer';

async function listFiles(dir, base = dir, out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await listFiles(full, base, out);
    else if (entry.isFile()) out.push(relative(base, full).split('\\').join('/'));
  }
  return out.sort();
}

function collectImportSpecifiers(code) {
  const specifiers = [];
  const patterns = [
    // `import ... from './x'`, `export ... from './x'`, including multiline imports.
    /\bfrom\s*['"]([^'"]+)['"]/g,
    // Side-effect import: `import './x.js'`.
    /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g,
    // Dynamic import: `import('./x.js')`.
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function collectCssImports(css) {
  const imports = [];
  for (const match of css.matchAll(/@import\s+url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    imports.push(match[1]);
  }
  return imports;
}

async function startStaticServer(siteRoot) {
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  };
  const server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    let filePath = join(siteRoot, pathname);
    if (!filePath.startsWith(siteRoot)) {
      response.writeHead(403).end();
      return;
    }
    let info = await stat(filePath).catch(() => null);
    if (info?.isDirectory()) {
      filePath = join(filePath, 'index.html');
      info = await stat(filePath).catch(() => null);
    }
    if (!info?.isFile()) {
      response.writeHead(404).end();
      return;
    }
    const body = await readFile(filePath);
    response.writeHead(200, {
      'Content-Type': mimeTypes[extname(filePath)] ?? 'application/octet-stream',
      'Content-Length': body.length,
    });
    response.end(body);
  });

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

test('the packaged site loads its entry modules and engine data over HTTP', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'myplayer-package-http-'));
  const outDir = join(tempRoot, 'site');

  try {
    await packageRuntime({ outDir });
    const server = await startStaticServer(outDir);

    try {
      const rootResponse = await fetch(`${server.baseUrl}/`);
      assert.equal(rootResponse.status, 200);
      const rootHtml = await rootResponse.text();
      assert.match(rootHtml, /url=\.\/2k27-myplayer-planner-gui\//);

      const guiResponse = await fetch(`${server.baseUrl}/${GUI_DIR}/`);
      assert.equal(guiResponse.status, 200);
      const guiHtml = await guiResponse.text();
      assert.match(guiHtml, /src="\.\/src\/main\.js"/);
      assert.match(guiHtml, /href="\.\/styles\/app\.css"/);

      for (const path of [
        `${GUI_DIR}/src/main.js`,
        `${GUI_DIR}/src/engine-adapter.js`,
        `${GUI_DIR}/src/optimizer-adapter.js`,
        `${ENGINE_DIR}/index.js`,
        `${OPTIMIZER_DIR}/index.js`,
        `${GUI_DIR}/styles/app.css`,
        `${ENGINE_DIR}/data/badges.json`,
        `${ENGINE_DIR}/data/body_caps.json`,
        `${ENGINE_DIR}/data/ovr_weights.json`,
        `${ENGINE_DIR}/data/tethers.json`,
        `${ENGINE_DIR}/data/token_tables.json`,
      ]) {
        const response = await fetch(`${server.baseUrl}/${path}`);
        assert.equal(response.status, 200, `${path} should be served`);
        if (path.endsWith('.json')) {
          const parsed = await response.json();
          assert.equal(typeof parsed, 'object');
        } else {
          assert.ok((await response.text()).length > 0, `${path} should not be empty`);
        }
      }
    } finally {
      await server.close();
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('packageRuntime assembles a self-contained browser deploy folder', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'myplayer-package-'));
  const outDir = join(tempRoot, 'site');

  try {
    const result = await packageRuntime({ outDir });
    assert.equal(result.outDir, resolve(outDir));

    const packaged = await listFiles(outDir);
    assert.deepEqual(packaged, result.files.map((file) => file.path));
    assert.equal(result.count, packaged.length);

    for (const expected of [
      '.nojekyll',
      'index.html',
      `${GUI_DIR}/index.html`,
      `${GUI_DIR}/src/main.js`,
      `${GUI_DIR}/styles/app.css`,
      `${ENGINE_DIR}/index.js`,
      `${ENGINE_DIR}/src/context.js`,
      `${ENGINE_DIR}/data/badges.json`,
      `${ENGINE_DIR}/data/body_caps.json`,
      `${ENGINE_DIR}/data/ovr_weights.json`,
      `${ENGINE_DIR}/data/tethers.json`,
      `${ENGINE_DIR}/data/token_tables.json`,
      `${OPTIMIZER_DIR}/index.js`,
      `${OPTIMIZER_DIR}/src/reverse/solver.js`,
    ]) {
      assert.ok(packaged.includes(expected), `missing ${expected}`);
    }

    const topLevel = [...new Set(packaged.map((file) => file.split('/')[0]))].sort();
    assert.deepEqual(topLevel, [
      '.nojekyll',
      ENGINE_DIR,
      OPTIMIZER_DIR,
      GUI_DIR,
      'index.html',
    ]);

    // Development-only files never enter the deploy folder.
    const excludedSegments = new Set([
      '.git', '.github', '.devcontainer', 'node.js', 'README.md', 'package.json',
      'plans', 'test', 'tests', 'tools', 'truth',
    ]);
    for (const file of packaged) {
      for (const segment of file.split('/')) {
        assert.equal(excludedSegments.has(segment), false, `unexpected packaged path ${file}`);
      }
    }

    const redirect = await readFile(join(outDir, 'index.html'), 'utf8');
    assert.equal(redirect, ROOT_REDIRECT_HTML);
    assert.match(redirect, /url=\.\/2k27-myplayer-planner-gui\//);
    assert.equal((await stat(join(outDir, '.nojekyll'))).size, 0);

    for (const file of packaged) {
      if (file === 'index.html' || file === '.nojekyll') continue;
      const source = await readFile(join(ROOT, file));
      const copy = await readFile(join(outDir, file));
      assert.deepEqual(copy, source, `${file} should be byte-identical`);
    }

    const html = await readFile(join(outDir, GUI_DIR, 'index.html'), 'utf8');
    assert.match(html, /href="\.\/styles\/app\.css"/);
    assert.match(html, /src="\.\/src\/main\.js"/);

    // Every module import is relative and resolves inside the deploy folder.
    for (const file of packaged.filter((name) => name.endsWith('.js'))) {
      const code = await readFile(join(outDir, file), 'utf8');
      for (const specifier of collectImportSpecifiers(code)) {
        assert.ok(
          specifier.startsWith('./') || specifier.startsWith('../'),
          `${file}: non-relative import ${specifier}`,
        );
        const resolved = resolve(dirname(join(outDir, file)), specifier);
        const rel = relative(outDir, resolved).split('\\').join('/');
        assert.ok(packaged.includes(rel), `${file}: unresolved import ${specifier} -> ${rel}`);
      }
    }

    // Stylesheet imports resolve too.
    for (const file of packaged.filter((name) => name.endsWith('.css'))) {
      const css = await readFile(join(outDir, file), 'utf8');
      for (const specifier of collectCssImports(css)) {
        assert.ok(specifier.startsWith('./') || specifier.startsWith('../'), `${file}: ${specifier}`);
        const resolved = resolve(dirname(join(outDir, file)), specifier);
        const rel = relative(outDir, resolved).split('\\').join('/');
        assert.ok(packaged.includes(rel), `${file}: unresolved style import ${specifier} -> ${rel}`);
      }
    }

    // The engine root URL in engine-adapter resolves to the packaged data folder.
    const engineAdapter = await readFile(
      join(outDir, GUI_DIR, 'src/engine-adapter.js'),
      'utf8',
    );
    const engineRootMatch = engineAdapter.match(
      /new URL\('([^']+)',\s*import\.meta\.url\)/,
    );
    assert.ok(engineRootMatch, 'engine-adapter should declare ENGINE_ROOT_URL');
    const adapterDir = join(outDir, GUI_DIR, 'src');
    const engineRoot = resolve(adapterDir, engineRootMatch[1]);
    assert.equal(relative(outDir, engineRoot).split('\\').join('/'), ENGINE_DIR);

    const dataSource = await readFile(
      join(outDir, GUI_DIR, 'src/data-source.js'),
      'utf8',
    );
    const dataPaths = [...dataSource.matchAll(/'data\/([^'"]+\.json)'/g)]
      .map((match) => match[1])
      .sort();
    assert.deepEqual(dataPaths, [
      'badges.json',
      'body_caps.json',
      'ovr_weights.json',
      'tethers.json',
      'token_tables.json',
    ]);
    for (const name of dataPaths) {
      const data = JSON.parse(
        await readFile(join(outDir, ENGINE_DIR, 'data', name), 'utf8'),
      );
      assert.equal(typeof data, 'object');
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('packageRuntime refuses the repository root, source folders and git metadata', async () => {
  const unsafeTargets = [
    ROOT,
    dirname(ROOT),
    join(ROOT, '.git'),
    join(ROOT, '.github'),
    join(ROOT, GUI_DIR),
    join(ROOT, ENGINE_DIR),
    join(ROOT, OPTIMIZER_DIR),
    join(ROOT, 'tests'),
    join(ROOT, 'tools'),
    join(ROOT, 'plans'),
  ];

  for (const outDir of unsafeTargets) {
    await assert.rejects(
      packageRuntime({ outDir }),
      /Refusing to package into/,
      `should reject ${outDir}`,
    );
  }

  await assert.rejects(
    packageRuntime({ outDir: join(ROOT, '.gitignore') }),
    /Refusing to overwrite existing file/,
  );

  assert.ok((await stat(join(ROOT, GUI_DIR, 'index.html'))).isFile());
  assert.ok((await stat(join(ROOT, ENGINE_DIR, 'index.js'))).isFile());
  assert.ok((await stat(join(ROOT, OPTIMIZER_DIR, 'index.js'))).isFile());
  assert.ok((await stat(join(ROOT, '.gitignore'))).isFile());
});

test('the package CLI writes to an explicit --out directory', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'myplayer-package-cli-'));
  const outDir = join(tempRoot, 'out');

  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [join(ROOT, 'tools/package.mjs'), '--out', outDir],
      { cwd: ROOT },
    );
    assert.match(stdout, /Packaged \d+ files/);
    assert.ok((await stat(join(outDir, GUI_DIR, 'index.html'))).isFile());
    assert.ok((await stat(join(outDir, ENGINE_DIR, 'data/body_caps.json'))).isFile());
    assert.ok((await stat(join(outDir, OPTIMIZER_DIR, 'index.js'))).isFile());
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
