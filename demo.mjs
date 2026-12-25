import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./skills/ai-debug-memory/scripts/debug.mjs',import.meta.url));
const cwd = mkdtempSync(join(tmpdir(),'demo-debug-'));
function run(...args) {
  return execFileSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
}
try {
  execFileSync('git',['init','-q'],{cwd});
  // A free delivery offer must keep the handling fee.
  const tests = [
    ['standard', false, 1250],
    ['free-delivery', true, 1050]
  ];
  const allFees = () => 1000 + 200 + 50;
  const alwaysFree = () => 1050;
  const correct = free => 1000 + 50 + (free ? 0 : 200);
  function measure(fn,cause,note) {
    const pass = [], fail = [];
    const start = performance.now();
    for (const [name,free,expected] of tests) (fn(free) === expected ? pass : fail).push(name);
    const elapsed = String(Math.ceil(performance.now()-start));
    const r = JSON.parse(run('log','fees','--cause',cause,'--probe','totals',
      '--ms',elapsed,'--evidence',note,'--pass',pass.join(','),
      ...(fail.length ? ['--fail',fail.join(',')] : []),'--json'));
    console.log(r.delta.status.padEnd(12),note,'| failed:',fail.join(',')||'none');
  }
  measure(allFees,'fee-policy','Shipping still charged');
  measure(alwaysFree,'waiver','Waiving delivery for every order breaks standard shipping');
  measure(allFees,'fee-policy','Reverting brings back the first failure');
  console.log(run('plan','fees','--try','waiver:totals:1','--try','separate-fees:components:30','--try','currency:integration:2000'));
  measure(correct,'separate-fees','Only the delivery fee is waived');
} finally {
  rmSync(cwd,{recursive:true,force:true});
}
