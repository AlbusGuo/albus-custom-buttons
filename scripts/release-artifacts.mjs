// Standalone build helper v1. Each repository owns its copy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const source = path.join(root, 'manifest.json');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const git = (...args) => execFileSync('git', ['--no-optional-locks', '-C', root, ...args],
  {encoding: 'utf8', windowsHide: true}).trim();

function check(file, directory = false, optional = false) {
  const stat = fs.lstatSync(file, {throwIfNoEntry: false});
  if (!stat && optional) return false;
  assert(stat && !stat.isSymbolicLink(), '路径丢失或含联接: ' + file);
  assert(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1, file);
  assert.equal(path.relative(file, fs.realpathSync.native(file)), '', file);
  return true;
}

function checkGit(files) {
  assert.equal(path.relative(root,git('rev-parse','--show-toplevel')), '', 'Git 根目录错误');
  assert(/^\/dist\/\r?$/m.test(fs.readFileSync(path.join(root,'.gitignore'),'utf8')));
  assert.equal(git('ls-files','--','dist'), '', 'dist 中存在已跟踪文件');
  const paths = files.map(name => 'dist/' + name);
  assert.equal(git('check-ignore','--',...paths).split('\n').length, paths.length);
}

export function release(id, {css, packs = [], watch = []} = {}) {
  assert(/^albus-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id));
  assert.equal(path.relative(root, process.cwd()), '', '请在插件根目录构建');
  assert(packs.every(name => /^[a-z0-9-]+$/.test(name)));
  const files = ['main.js','styles.css',...packs.map(p => 'view-packs/'+p+'.mbvpack'),'manifest.json'];
  const previous = new Set([...files,'main.css']);
  if (id === 'albus-custom-icons') {
    for (const name of ['.hotreload','api.d.ts','THIRD_PARTY_NOTICES.md']) previous.add(name);
  }

  function list() {
    check(dist,true);
    const found = [];
    for (const name of fs.readdirSync(dist)) {
      const item = path.join(dist,name);
      if (name === 'view-packs' && packs.length) {
        check(item,true);
        for (const pack of fs.readdirSync(item)) {
          check(path.join(item,pack));
          found.push('view-packs/'+pack);
        }
      } else {
        check(item);
        found.push(name);
      }
    }
    return found;
  }

  let inputHash;
  function prepare() {
    check(source);
    assert.equal(JSON.parse(fs.readFileSync(source,'utf8')).id,id);
    inputHash = digest(source);
    checkGit(files);
    if (!check(dist,true,true)) fs.mkdirSync(dist);
    const old = list();
    for (const name of old) assert(previous.has(name), 'dist 中存在未知文件: ' + name);
    // Only remove verified, known build outputs. Never recurse into an unknown directory.
    for (const name of old) fs.unlinkSync(path.join(dist,name));
  }

  async function finish() {
    check(dist,true);
    if (css) await css();
    else if (css !== false) fs.copyFileSync(path.join(root,'styles.css'),path.join(dist,'styles.css'));
    const manifest = path.join(dist,'manifest.json');
    assert.equal(digest(source),inputHash,'构建中清单发生变化');
    fs.copyFileSync(source,manifest);
    assert.deepEqual(list().sort(), [...files].sort());
    const built = JSON.parse(fs.readFileSync(manifest,'utf8'));
    assert.equal(built.id,id);
    assert.equal(digest(manifest),inputHash);
    checkGit(files);
    const hashes = new Map();
    for (const name of files) {
      const file = path.join(dist,name);
      assert(fs.statSync(file).size > 0, '空产物: ' + name);
      hashes.set(name,digest(file));
    }
    console.log('[dist]', id, files.join(', '));
    if (process.env.CI === 'true' || process.platform !== 'win32') {
      console.log('[本次仅构建] CI 或非 Windows 环境, 未同步');
      return;
    }
    const vault = 'D:\\Albus';
    const config = path.join(vault,'.obsidian');
    const parent = path.join(config,'plugins');
    for (const dir of [vault,config,parent]) check(dir,true);
    const target = path.join(parent,built.id);
    assert.equal(path.dirname(target),parent);
    const dirs = packs.length ? [target,path.join(target,'view-packs')] : [target];
    for (const dir of dirs) {
      if (!check(dir,true,true)) fs.mkdirSync(dir);
      check(dir,true);
    }
    for (const name of files) check(path.join(target,name),false,true);
    for (const [name,hash] of hashes) {
      const to = path.join(target,name);
      if (!check(to,false,true) || digest(to)!==hash) fs.copyFileSync(path.join(dist,name),to);
    }
    for (const [name,hash] of hashes) {
      const to = path.join(target,name);
      check(to);
      assert.equal(digest(to),hash,'同步校验失败: ' + name);
    }
    console.log('[SHA-256]',target);
  }

  const plugin = {
    name: 'release-artifacts',
    setup(build) {
      let ready = false;
      build.onLoad({filter: /[\\/]main\.ts$/}, () => ({
        watchFiles: [source, ...watch.map(file => path.join(root,file))],
      }));
      build.onStart(() => { ready = false; prepare(); ready = true; });
      build.onEnd(async result => {
        if (ready && !result.errors.length) await finish();
      });
    },
  };
  return {prepare,finish,plugin};
}
