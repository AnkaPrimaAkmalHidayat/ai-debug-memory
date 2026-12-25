#!/usr/bin/env node
// Local records only. Never run a probe, parse a shell command or edit source code.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';

const usage = `AI Debug Memory • Node 20+ and Git • run inside a trusted checkout
  debug.mjs list
  debug.mjs log CASE --cause ID --probe ID --ms N --evidence "short observation"
      [--result open|refuted|supported] [--pass a,b] [--fail c,d] [--skip e]
      [--suite ID] [--tokens N]
  debug.mjs show CASE
  debug.mjs plan CASE --try cause:probe:estimatedMs [--try ...] [--suite ID] [--fail-on-review]
All accept --repo PATH and --json. Test IDs must be stable across comparable runs.
Use short safe labels and sanitized evidence. No command execution or network access.`;

function check(ok, message) {
  if (!ok) throw Error(message);
}
function safeText(s) {
  check(typeof s === 'string' && s.trim() && s.length <= 320 &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|(?:github_pat_|gh[pousr]_|sk-|xox[baprs]-|AKIA)[\w-]{8,}|-----BEGIN |(?:password|authorization|token|secret|api[_-]?key|cookie)\s*[:=]|\bbearer\s+\S|:\/\/\S+@/i.test(s),
    'Provide a short sanitized observation. Omit credentials, logs and control characters.');
  return s.trim();
}
function id(v) {
  check(typeof v === 'string' && /^[a-z0-9][a-z0-9_.-]{0,79}$/.test(v) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|\.$/.test(v), 'Use lowercase IDs with letters, digits, dots, underscores or hyphens.');
  return safeText(v);
}
function count(n) {
  check(/^(0|[1-9]\d{0,11})$/.test(String(n)), 'Expected a nonnegative integer of at most 12 digits.');
  return Number(n);
}
const stat = p => lstatSync(p, { throwIfNoEntry: false });
const sorted = a => [...a].sort();
const digest = b => createHash('sha256').update(b).digest('hex');

function checkout(repo) {
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' };
  for (const key of ['DIR','WORK_TREE','COMMON_DIR','INDEX_FILE','OBJECT_DIRECTORY','ALTERNATE_OBJECT_DIRECTORIES','PREFIX'])
    delete env['GIT_' + key];
  const git = (cwd, ...args) => execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const root = realpathSync(git(repo, 'rev-parse','--show-toplevel').trimEnd());
  const dir = join(git(root, 'rev-parse','--absolute-git-dir').trimEnd(), 'ai-debug-memory-v1');
  const snapshot = () => {
    const head = git(root, 'status','--porcelain=v2','--branch','-z','--no-renames','--untracked-files=all');
    const paths = new Set(git(root,'ls-files','--modified','--others','--exclude-standard','-z').split('\0').filter(Boolean));
    const files = [];
    let partial = false, bytes = 0;
    for (const name of sorted(paths)) {
      if (files.length >= 200) { partial = true; break; }
      const path = resolve(root, name);
      const s = stat(path);
      if (!s) continue;
      if (/(?:^|\/)(?:\.env[^/]*|\.ssh|\.aws|\.npmrc|.*(?:credential|secret|token|password).*|.*\.(?:key|pem))($|\/)/i.test(name)
          || !s.isFile() || s.nlink !== 1 || s.size > 1048576 || (bytes += s.size) > 8388608) {
        partial = true; continue;
      }
      const rel = relative(root, realpathSync(path));
      if (isAbsolute(rel) || rel.startsWith('..')) { partial = true; continue; }
      files.push([name, digest(readFileSync(path))]);
    }
    return { stamp: digest(JSON.stringify([head, files])), partial };
  };
  return { dir, snapshot };
}

function directory(path, create) {
  if (!stat(path) && create) mkdirSync(path, { mode: 0o700 });
  const s = stat(path);
  if (!s) return false;
  check(s.isDirectory() && !s.isSymbolicLink(), 'Unsafe history directory.');
  return true;
}

function validate(r) {
  check(r && r.v === 1 && typeof r.partial === 'boolean' && /^[0-9a-f]{64}$/.test(r.stamp)
    && ['refuted','supported','open'].includes(r.result) && typeof r.at === 'string'
    && new Date(r.at).toISOString() === r.at, 'Invalid record.');
  for (const key of ['cause','probe','suite']) id(r[key]);
  safeText(r.evidence);
  check(r.ms === count(r.ms) && (r.tokens === null || r.tokens === count(r.tokens)), 'Invalid measurements.');
  const names = new Set();
  for (const a of [r.pass,r.fail,r.skip]) {
    check(Array.isArray(a), 'Invalid test IDs.');
    for (const name of a) {
      check(!names.has(id(name)), 'Each test ID can appear only once per observation.');
      names.add(name);
    }
  }
  check(names.size > 0 && names.size <= 1000 && (r.pass.length || r.fail.length),
    'Report 1–1000 test IDs with at least one measured pass or failure.');
  return r;
}

function load(dir) {
  if (!directory(dir, false)) return [];
  const names = readdirSync(dir).sort();
  check(names.length <= 500, 'Case too large.');
  return names.map((name,i) => {
    check(name === filename(i+1), 'Unexpected or missing record. Inspect the local case.');
    const path = join(dir,name);
    const s = stat(path);
    check(s?.isFile() && s.nlink === 1 && s.size <= 100000, 'Unsafe record file.');
    let r;
    try { r = JSON.parse(readFileSync(path,'utf8')); } catch { throw Error('Unreadable case record.'); }
    return validate(r);
  });
}
const filename = n => String(n).padStart(4,'0')+'.json';
function observation(opts, state) {
  const ids = k => opts[k] === undefined ? [] : sorted(opts[k].split(',').map(id));
  return validate({ v:1, at:new Date().toISOString(), ...state,
    cause:id(opts.cause), probe:id(opts.probe), suite:id(opts.suite ?? 'default'),
    ms:count(opts.ms), tokens:opts.tokens === undefined ? null : count(opts.tokens),
    result:opts.result ?? 'open', evidence:safeText(opts.evidence),
    pass:ids('pass'), fail:ids('fail'), skip:ids('skip') });
}

function compare(rows) {
  const now = rows.at(-1);
  if (!now) return { status:'EMPTY' };
  const key = r => JSON.stringify([r.suite, sorted([...r.pass,...r.fail])]);
  const before = rows.at(-2);
  if (now.skip.length) return { status:'INCOMPLETE', skipped:now.skip };
  if (before && (before.skip.length || key(before) !== key(now))) return { status:'SCOPE_CHANGED' };
  if (!now.fail.length) return { status:'PASS' };
  if (!before) return { status:'BASELINE' };
  const fixed = before.fail.filter(t => now.pass.includes(t));
  const broken = before.pass.filter(t => now.fail.includes(t));
  const prev = rows.at(-3);
  const cycle = prev && !prev.skip.length && key(prev) === key(now) &&
    JSON.stringify(prev.fail) === JSON.stringify(now.fail) && (fixed.length || broken.length);
  let status;
  if (cycle) status = 'CYCLE';
  else if (broken.length) status = fixed.length ? 'TRADEOFF' : 'REGRESSION';
  else if (fixed.length) status = 'PROGRESS';
  else if (before.cause === now.cause && before.probe === now.probe && before.evidence === now.evidence &&
           before.result === now.result && before.stamp === now.stamp && !now.partial && !before.partial) status = 'REPEAT';
  else status = 'UNCHANGED';
  return {status, fixed, broken};
}

function median(times) {
  const a = times.slice().sort((a,b) => a-b);
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2;
}

function rank(specs, rows, state) {
  return specs.map(spec => {
    const fields = spec.split(':');
    check(fields.length === 3, 'Expected cause:probe:estimatedMs.');
    const [cause,probe] = fields.slice(0,2).map(id);
    const estimate = count(fields[2]);
    const timings = rows.filter(r => r.probe === probe && !r.skip.length).map(r => r.ms);
    const previous = rows.findLast(r => r.cause === cause);
    const same = rows.findLast(r => r.cause === cause && r.probe === probe);
    const relevant = previous?.result === 'refuted' ? previous : same;
    let reason = 'CANDIDATE';
    if (relevant) {
      if (relevant.stamp !== state.stamp || state.partial || relevant.partial || relevant.skip.length)
        reason = 'RECHECK';
      else reason = previous?.result === 'refuted' ? 'REFUTED' : 'TRIED';
    }
    return { cause, probe, ms:timings.length ? median(timings) : estimate,
      source:timings.length ? 'median' : 'estimate', samples:timings.length,
      reason, priorEvidence:relevant?.evidence ?? null };
  }).sort((a,b) => Number(a.reason !== 'CANDIDATE')-Number(b.reason !== 'CANDIDATE') || a.ms-b.ms);
}
function output(obj,json) {
  if (json) return console.log(JSON.stringify(obj,null,2));
  if (obj.cases) return console.log(obj.cases.join('\n') || 'No local cases.');
  const {status,fixed,broken} = obj.delta;
  console.log(obj.case,'|',status,'|',obj.workspace,'|',obj.attempts,'observations');
  if (fixed?.length) console.log('Fixed:',fixed.join(', '));
  if (broken?.length) console.log('New failures:',broken.join(', '));
  console.log('Recorded time',obj.totalMs,'ms | tokens',obj.tokenSamples ? obj.reportedTokens : 'unknown',
    '('+obj.tokenSamples+'/'+obj.attempts+' reported)');
  for (const r of obj.history.slice(-8)) {
    console.log(r.suite,r.cause+'/'+r.probe,r.result,r.ms+'ms','failed='+(r.fail.join(',')||'-'),'skipped='+(r.skip.join(',')||'-'));
    console.log('  Observation:',JSON.stringify(r.evidence));
  }
  if (obj.history.length > 8) console.log('Showing last 8 observations. Use --json for all records.');
  for (const p of obj.options) console.log(p.reason,p.cause+'/'+p.probe,p.ms+'ms','('+p.source+', n='+p.samples+')',
    p.priorEvidence ? JSON.stringify(p.priorEvidence) : '');
  if (obj.options.length) console.log('Next:',obj.next ? obj.next.cause+'/'+obj.next.probe : 'Review prior evidence or propose a different test.');
  if (obj.review) console.log('Review required. Verify context and compare evidence before another edit.');
}

function main(args) {
  if (!args.length || args.includes('--help')) return console.log(usage);
  const [action,...rest] = args;
  const settings = {
    log:Object.fromEntries(['cause','probe','ms','tokens','result','evidence','pass','fail','skip','suite'].map(k=>[k,{type:'string'}])),
    list:{}, show:{}, plan:{try:{type:'string',multiple:true},suite:{type:'string'},'fail-on-review':{type:'boolean'}}
  };
  check(Object.hasOwn(settings,action),usage);
  const {values:o, positionals} = parseArgs({ args:rest, allowPositionals:true,
    options:{ repo:{type:'string'}, json:{type:'boolean'}, ...settings[action] } });
  check(positionals.length === (action === 'list' ? 0 : 1),usage);
  const {dir,snapshot} = checkout(resolve(o.repo ?? '.'));
  if (action === 'list') {
    const cases = directory(dir,false) ? readdirSync(dir).map(id).sort() : [];
    return output({cases},o.json);
  }
  const name = id(positionals[0]);
  const folder = join(dir,name);
  const rows = directory(dir,false) ? load(folder) : [];
  const state = snapshot();
  if (action === 'log') {
    const row = observation(o,state);
    check(rows.length < 500, 'Case full. Choose a new case ID.');
    directory(dir,true);
    directory(folder,true);
    writeFileSync(join(folder,filename(rows.length+1)),JSON.stringify(row)+'\n',{flag:'wx',mode:0o600});
    rows.push(row);
  }
  if (action === 'plan') check(o.try?.length,'Provide at least one --try cause:probe:estimatedMs.');
  const suite = id(o.suite ?? rows.at(-1)?.suite ?? 'default');
  const options = rank(o.try ?? [], rows.filter(r => r.suite === suite), state);
  const next = options.find(p=>p.reason==='CANDIDATE') ?? null;
  const delta = compare(rows);
  const last = rows.at(-1);
  const workspace = !last ? 'NEW' : last.stamp !== state.stamp ? 'DRIFT' :
    last.partial || state.partial ? 'PARTIAL' : 'MATCH';
  const review = ['DRIFT','PARTIAL'].includes(workspace) ||
    ['CYCLE','REGRESSION','TRADEOFF','REPEAT','INCOMPLETE','SCOPE_CHANGED'].includes(delta.status) ||
    (action === 'plan' && !next);
  output({case:name, suite, workspace, attempts:rows.length, delta, review, history:rows, options, next,
    totalMs:rows.reduce((s,r)=>s+r.ms,0), reportedTokens:rows.reduce((s,r)=>s+(r.tokens??0),0),
    tokenSamples:rows.filter(r=>r.tokens !== null).length},o.json);
  if (o['fail-on-review'] && review) process.exitCode=2;
}
try { main(process.argv.slice(2)); }
catch (err) {
  console.error('AI Debug Memory:',err.code ? 'Check arguments, trusted Git checkout and local record permissions. Use --help.' : err.message);
  process.exitCode=1;
}
