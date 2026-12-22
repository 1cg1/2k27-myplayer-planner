#!/usr/bin/env node
/**
 * Assemble the minimal static deploy folder.
 *
 * Only the browser runtime files are copied, keeping the sibling package layout
 * so the GUI can import `../<engine>/index.js` and fetch `../<engine>/data/*`.
 * The output also gets a root `index.html` redirect and `.nojekyll`.
 *
 *   node tools/package.mjs
 *   node tools/package.mjs --out /path/to/site
 *   node tools/package.mjs /path/to/site
 */

import { copyFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import {
  dirname, isAbsolute, join, relative, resolve, sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const GUI_DIR = '2k27-myplayer-planner-gui';
const ENGINE_DIR = '2k27-myplayer-engine';
const OPTIMIZER_DIR = '2k27-myplayer-optimizer';

/** Source paths, relative to the repository root, that make up the static site. */
export const RUNTIME_ENTRIES = Object.freeze([
  `${GUI_DIR}/index.html`,
  `${GUI_DIR}/src`,
  `${GUI_DIR}/styles`,
  `${ENGINE_DIR}/index.js`,
  `${ENGINE_DIR}/src`,
  `${ENGINE_DIR}/data`,
  `${OPTIMIZER_DIR}/index.js`,
  `${OPTIMIZER_DIR}/src`,
]);

/** Written to the deploy root so `/` opens the planner folder on any host. */
export const ROOT_REDIRECT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MyPLAYER Builder</title>
<meta http-equiv="refresh" content="0; url=./${GUI_DIR}/">
</head>
<body>
<p><a href="./${GUI_DIR}/">Open the MyPLAYER Builder</a></p>
</body>
</html>
`;

function containsPath(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

async function assertSafeOutputRoot(rootDir, outDir) {
  const resolvedRoot = resolve(rootDir);
  const resolvedOut = resolve(outDir);

  // Never delete the repository root (or one of its ancestors).
  if (containsPath(resolvedOut, resolvedRoot)) {
    throw new Error(`Refusing to package into ${resolvedOut}: it contains the repository root`);
  }

  // Keep generated output out of the source packages, tests, tooling and metadata.
  const protectedDirs = [
    '.git',
    '.github',
    '.devcontainer',
    GUI_DIR,
    ENGINE_DIR,
    OPTIMIZER_DIR,
    'tests',
    'tools',
    'plans',
  ].map((name) => join(resolvedRoot, name));
  for (const dir of protectedDirs) {
    if (containsPath(dir, resolvedOut)) {
      throw new Error(`Refusing to package into ${resolvedOut}: it is inside ${dir}`);
    }
  }

  const existing = await stat(resolvedOut).catch(() => null);
  if (existing && !existing.isDirectory()) {
    throw new Error(`Refusing to overwrite existing file ${resolvedOut}`);
  }
}

async function walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await walkFiles(full));
    } else if (entry.isFile()) {
      files.push(full);
    } else {
      throw new Error(`Unsupported entry in runtime folder: ${full}`);
    }
  }
  return files;
}

async function copyRuntimeEntry(sourceRoot, outputRoot, entry, records) {
  const source = join(sourceRoot, entry);
  const destination = join(outputRoot, entry);
  const info = await stat(source);

  if (info.isDirectory()) {
    await mkdir(destination, { recursive: true });
    for (const file of await walkFiles(source)) {
      const relFromRoot = relative(sourceRoot, file);
      const outputFile = join(outputRoot, relFromRoot);
      const fileInfo = await stat(file);
      await mkdir(dirname(outputFile), { recursive: true });
      await copyFile(file, outputFile);
      records.push({
        path: relFromRoot.split(sep).join('/'),
        bytes: fileInfo.size,
      });
    }
    return;
  }

  if (!info.isFile()) {
    throw new Error(`Unsupported runtime entry: ${source}`);
  }

  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
  records.push({
    path: entry.split(sep).join('/'),
    bytes: info.size,
  });
}

/**
 * Build the static deploy folder.
 *
 * @param {{ rootDir?: string, outDir?: string }} options
 * @returns {Promise<{ outDir: string, files: Array<{path: string, bytes: number}>, bytes: number, count: number }>}
 */
export async function packageRuntime({
  rootDir = ROOT_DIR,
  outDir = join(rootDir, 'dist'),
} = {}) {
  const sourceRoot = resolve(rootDir);
  const outputRoot = resolve(outDir);
  await assertSafeOutputRoot(sourceRoot, outputRoot);

  await rm(outputRoot, { recursive: true, force: true });
  await mkdir(outputRoot, { recursive: true });

  const files = [];
  for (const entry of RUNTIME_ENTRIES) {
    await copyRuntimeEntry(sourceRoot, outputRoot, entry, files);
  }

  await writeFile(join(outputRoot, 'index.html'), ROOT_REDIRECT_HTML, 'utf8');
  files.push({
    path: 'index.html',
    bytes: Buffer.byteLength(ROOT_REDIRECT_HTML, 'utf8'),
  });

  await writeFile(join(outputRoot, '.nojekyll'), '', 'utf8');
  files.push({ path: '.nojekyll', bytes: 0 });

  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const bytes = files.reduce((total, file) => total + file.bytes, 0);

  return {
    outDir: outputRoot,
    files,
    bytes,
    count: files.length,
  };
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unit]}`;
}

function parseCliArgs(argv) {
  let out = null;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return { help: true, out: null };

    if (arg === '--out') {
      const value = argv[index + 1];
      if (!value) throw new Error('--out needs a directory path');
      out = value;
      index += 1;
      continue;
    }

    if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length);
      if (!value) throw new Error('--out needs a directory path');
      out = value;
      continue;
    }

    if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    if (out !== null) throw new Error('Pass at most one output directory');
    out = arg;
  }

  return { help: false, out };
}

async function main() {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      console.log('Usage: node tools/package.mjs [output-dir] [--out output-dir]');
      return;
    }

    const outDir = args.out ? resolve(process.cwd(), args.out) : resolve(ROOT_DIR, 'dist');
    const result = await packageRuntime({ rootDir: ROOT_DIR, outDir });
    console.log(`Packaged ${result.count} files (${formatBytes(result.bytes)}) -> ${result.outDir}`);
    console.log(`  entry  ${join(result.outDir, 'index.html')} -> /${GUI_DIR}/`);
    console.log('  serve the folder with any static web server (do not open with file://).');
  } catch (error) {
    console.error(`Could not package the static site: ${error.message}`);
    process.exitCode = 1;
  }
}

const isMain = process.argv[1]
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
