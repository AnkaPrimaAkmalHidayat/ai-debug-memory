import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync, symlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const cli = fileURLToPath(new URL('../skills/ai-debug-memory/scripts/debug.mjs',import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(),'debug memory '));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const git = (...args) => execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',
    '-c','commit.gpgsign=false',...args],{cwd,encoding:'utf8',stdio:'pipe'});
  git('init','-q');
  const raw = (...args) => spawnSync(process.execPath,[cli,...args,'--json','--repo',cwd],{encoding:'utf8'});
  const run = (...args) => {
    const r = raw(...args);
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  const log = (pass,fail,opts={}) => run('log','cart','--cause',opts.cause??'cache','--probe',opts.probe??'unit',
    '--ms',String(opts.ms??50),'--evidence',opts.evidence??'Stale price persists','--result',opts.result??'open',
    ...(pass?['--pass',pass]:[]),...(fail?['--fail',fail]:[]),...(opts.more??[]));
  const path = name => join(cwd,name);
  const records = path('.git/ai-debug-memory-v1');
  return {run,raw,git,log,path,records};
}
test('same failure count distinguishes a tradeoff, a cycle and actual progress',t=>{
  const {log} = fixture(t);
  assert.equal(log('tax','cart,price').delta.status,'BASELINE');
  assert.deepEqual(log('cart','tax,price').delta,{status:'TRADEOFF',fixed:['cart'],broken:['tax']});
  assert.equal(log('tax','cart,price').delta.status,'CYCLE');
  assert.equal(log('tax,cart','price').delta.status,'PROGRESS');
  assert.equal(log('tax,cart,price','').delta.status,'PASS');
  assert.equal(log('tax','cart,price').delta.status,'REGRESSION');
});
test('new observations avoid the repeat warning, exact repeats trigger a review exit',t=>{
  const {log,raw} = fixture(t);
  log('tax','price');
  const evidence = 'Price remains stale with empty local storage';
  assert.equal(log('tax','price',{evidence}).delta.status,'UNCHANGED');
  assert.equal(log('tax','price',{evidence}).delta.status,'REPEAT');
  assert.equal(raw('plan','cart','--try','tax:rates:4','--fail-on-review').status,2);
});
test('an omitted, skipped or differently scoped test cannot silently turn a failure green',t=>{
  const {log} = fixture(t);
  log('tax','price');
  assert.equal(log('tax','').delta.status,'SCOPE_CHANGED');
  assert.equal(log('tax','',{more:['--skip','price']}).delta.status,'INCOMPLETE');
  assert.equal(log('tax,price','').delta.status,'SCOPE_CHANGED');
  assert.equal(log('tax,price','',{more:['--suite','other']}).delta.status,'SCOPE_CHANGED');
});
test('same cause under another probe is deferred, median times beat estimates, tokens stay explicit',t=>{
  const {log,run,raw,git} = fixture(t);
  log('tax','price',{ms:40,more:['--tokens','280']});
  log('tax','price',{ms:20,result:'refuted',evidence:'Reproduced without cache'});
  const r=run('plan','cart','--try','cache:reset:1','--try','race:unit:500','--try','tax:rates:35');
  assert.equal(r.options[2].reason,'REFUTED');
  assert.equal(r.next.cause,'race');
  assert.equal(r.next.ms,30);
  assert.equal(r.next.samples,2);
  assert.equal(r.reportedTokens,280);
  assert.equal(r.tokenSamples,1);
  assert.equal(r.totalMs,60);
  assert.equal(raw('plan','cart','--try','cache:new:1','--fail-on-review').status,2);
  assert.deepEqual(run('list').cases,['cart']);
  assert.equal(git('status','--porcelain'),'');
});
test('rechecks same-length uncommitted edits, staging and commits',t=>{
  const {log,path,run,git,records} = fixture(t);
  writeFileSync(path('index.js'),'first');
  log('tax','price',{result:'refuted'});
  assert.equal(run('show','cart').workspace,'MATCH');
  writeFileSync(path('index.js'),'other');
  const plan=run('plan','cart','--try','cache:reset:100');
  assert.equal(plan.workspace,'DRIFT');
  assert.equal(plan.options[0].reason,'RECHECK');
  git('add','index.js');
  log('tax','price');
  git('commit','-qm','first');
  assert.equal(run('show','cart').workspace,'DRIFT');
  assert.ok(!readFileSync(join(records,'cart','0001.json'),'utf8').includes('first'));
});
test('partial fingerprint never confirms a previous refutation',t=>{
  const {log,run,path}=fixture(t);
  writeFileSync(path('.env'),'example');
  log('tax','price',{result:'refuted'});
  const r = run('plan','cart','--try','cache:clear:20');
  assert.equal(r.workspace,'PARTIAL');
  assert.equal(r.options[0].reason,'RECHECK');
});
test('rejects invalid or sensitive input before writing, even with an unknown case',t=>{
  const {raw,records}=fixture(t);
  const args=['log','cart','--cause','cache','--probe','unit','--ms','10'];
  assert.equal(raw('show','../secret').status,1);
  assert.equal(raw(...args,'--evidence','token=fixture','--fail','a').status,1);
  assert.equal(raw(...args,'--evidence','ok','--pass','a','--fail','a').status,1);
  assert.equal(raw(...args,'--evidence','ok').status,1);
  assert.equal(raw('plan','cart','--try','a:b:-30').status,1);
  assert.ok(!existsSync(records));
});
test('a linked case directory cannot redirect a write',t=>{
  const {raw,path,records} = fixture(t);
  mkdirSync(records);
  mkdirSync(path('external'));
  try {
    symlinkSync(path('external'),join(records,'cart'),process.platform==='win32'?'junction':'dir');
  } catch (err) {
    if (['EPERM','EACCES','ENOTSUP'].includes(err.code)) return t.skip('Environment cannot create links');
    throw err;
  }
  assert.equal(raw('log','cart','--cause','cache','--probe','unit','--ms','2','--evidence','ok','--pass','x').status,1);
  assert.ok(!existsSync(path('external/0001.json')));
});
test('corrupt data cannot be silently overwritten',t=>{
  const {log,raw,records}=fixture(t);
  log('tax','price');
  const file = join(records,'cart','0001.json');
  writeFileSync(file,'{}');
  assert.equal(raw('show','cart').status,1);
  assert.equal(readFileSync(file,'utf8'),'{}');
});
test('avoid pooling timing data or conclusions across distinct configurations',t=>{
  const {log,run}=fixture(t);
  log('tax','price',{result:'refuted',ms:12,more:['--suite','chrome']});
  const result=run('plan','cart','--suite','firefox','--try','cache:unit:55');
  assert.equal(result.next.ms,55);
  assert.equal(result.next.reason,'CANDIDATE');
  assert.equal(result.next.source,'estimate');
});
test('refuse ordinary files in place of record directories even on restricted systems',t=>{
  const {raw,records}=fixture(t);
  mkdirSync(records);
  writeFileSync(join(records,'cart'),'preserve');
  assert.equal(raw('log','cart','--cause','cache','--probe','unit','--ms','2','--evidence','ok','--pass','x').status,1);
  assert.equal(readFileSync(join(records,'cart'),'utf8'),'preserve');
});
