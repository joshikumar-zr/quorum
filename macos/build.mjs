import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Build on an Apple Silicon Mac.');
const root = join(import.meta.dirname, '..');
const run = (tool, ...args) => execFileSync(tool, args, { cwd: root, stdio: 'inherit' });
const runtime = 'node-v24.24.0-darwin-arm64';
const sha = 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14';
const cache = join(root, 'node_modules/.cache/quorum');
mkdirSync(cache, { recursive: true });
const archive = join(cache, `${runtime}.tar.gz`);
if (!existsSync(archive)) {
  run('curl', '--fail', '--location', '--retry', '2', '-o', `${archive}.part`,
    `https://nodejs.org/dist/v24.24.0/${runtime}.tar.gz`);
  renameSync(`${archive}.part`, archive);
}
if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== sha)
  throw new Error('Node archive checksum mismatch. Check the cached download before rebuilding.');

const release = join(root, 'release');
mkdirSync(release, { recursive: true });
const out = mkdtempSync(join(release, 'mac-'));
const app = join(out, 'Quorum.app');
const contents = join(app, 'Contents');
const resources = join(contents, 'Resources');
const icons = mkdtempSync(join(cache, 'icon-')) + '/Quorum.iconset';
for (const path of ['MacOS', 'Helpers', 'Resources/web']) mkdirSync(join(contents, path), { recursive: true });
mkdirSync(icons);
copyFileSync(join(root, 'macos/Info.plist'), join(contents, 'Info.plist'));
copyFileSync(join(root, 'web/index.html'), join(resources, 'web/index.html'));
run('tar', '-xzf', archive, '-C', join(contents, 'Helpers'), '--strip-components=2', `${runtime}/bin/node`);
run('tar', '-xzf', archive, '-C', resources, '--strip-components=1', `${runtime}/LICENSE`);
renameSync(join(resources, 'LICENSE'), join(resources, 'Node-LICENSE'));
for (const font of ['dm-sans','newsreader']) {
  copyFileSync(join(root, `node_modules/@fontsource-variable/${font}/LICENSE`), join(resources, `${font}-LICENSE`));
}
await build({
  absWorkingDir: root, entryPoints: ['web/app.jsx'], outdir: join(resources, 'dist'), bundle: true,
  target: 'safari17', minify: true, loader: { '.woff2': 'file', '.webp': 'file', '.svg': 'file' },
});
await build({
  absWorkingDir: root, entryPoints: ['server.mjs', 'council.mjs'], outdir: resources, bundle: true,
  platform: 'node', format: 'esm', target: 'node24', outExtension: { '.js': '.mjs' },
  banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);` },
});
run('xcrun', 'swift', 'macos/Icon.swift', icons);
run('iconutil', '-c', 'icns', icons, '-o', join(resources, 'Quorum.icns'));
run('xcrun', 'swiftc', '-O', '-parse-as-library', '-target', 'arm64-apple-macos14.0', 'macos/Quorum.swift', '-o', join(contents, 'MacOS/Quorum'));
run('codesign', '--force', '--sign', '-', '--timestamp=none', app);
run('codesign', '--verify', '--deep', '--strict', app);
console.log(`App: ${app}`);
if (process.argv.includes('--dmg')) {
  const image = `${out}.dmg`;
  run('hdiutil', 'create', '-volname', 'Quorum', '-srcfolder', out, '-format', 'UDZO', '-fs', 'HFS+', image);
  run('hdiutil', 'verify', image);
}
