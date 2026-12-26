import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';

// Read metadata and files from one commit, including dot-directories on Windows.
const cwd = resolve(import.meta.dirname, '..');
const git = (...args) => execFileSync('git', args, {cwd, encoding:'utf8'}).trim();
const commit = git('rev-parse', '--verify', 'HEAD');
const read = path => JSON.parse(git('show', commit + ':' + path));
const {version} = read('package.json');
const tag = 'v' + version;
if (!/^\d+\.\d+\.\d+$/.test(version) || (process.argv[2] && process.argv[2] !== tag)) {
  throw new Error('Expected release tag ' + tag + ', got ' + process.argv[2]);
}

const manifest = '.agents/plugins/marketplace.json';
const {plugins} = read(manifest);
const paths = new Set();
for (const {name, source} of plugins) {
  const path = 'plugins/' + name;
  if (!/^[a-z0-9-]+$/.test(name) || paths.has(path) ||
      source.source !== 'local' || source.path !== './' + path) {
    throw new Error('Invalid marketplace entry: ' + name);
  }
  const plugin = read(path + '/.codex-plugin/plugin.json');
  if (plugin.name !== name || !/^\d+\.\d+\.\d+$/.test(plugin.version)) {
    throw new Error('Invalid plugin metadata: ' + name);
  }
  paths.add(path);
}
if (!paths.size) throw new Error('Empty marketplace');
const file = 'Bzs.CodexPlugin-' + tag + '.zip';
const dir = resolve(cwd, 'dist');
mkdirSync(dir, {recursive:true});
const zip = resolve(dir, file);
git('archive', '--format=zip', '--output=' + zip, commit, '--', manifest, 'README.md', ...paths);
const hash = createHash('sha256').update(readFileSync(zip)).digest('hex');
writeFileSync(resolve(dir, 'SHA256SUMS'), hash + '  ' + file + '\n');
console.log(file, hash);
