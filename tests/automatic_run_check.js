// Run with node tests/automatic_run_check.js. No live model or container needed.
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const context={window:{}};
vm.runInNewContext(fs.readFileSync(__dirname+'/../web/automation.js','utf8'),context);
const plan=(...actions)=>({source:'DeepSeek + 本机依赖校验',token:'fixture',steps:actions.map(action=>({action}))});
const pause=context.logopsAutoPause;
const demo='明天要演示了，帮我看看网站有没有问题，整理一下大家都看了些什么，再帮我把数据存一份，试试能不能找回来。';
assert.equal(pause(plan('check','report','backup','restore'),demo),'');
assert.equal(pause(plan('check'),'网页打不开，你先看看，别动别的。'),'');
assert.equal(pause(plan('check','backup','restore'),'帮我存一份，再试试能不能找回来，别影响我现在用的。'),'');
assert.ok(pause({...plan('check'),source:'本机规划（模型建议不可用）'},'检查服务'));
assert.ok(pause(plan('check','backup'),'只看看网站，千万不要备份'));
assert.ok(pause(plan('report'),'先出个计划，不要执行'));
assert.ok(pause(plan('restore'),'帮我恢复上周的数据'));
assert.ok(pause(plan('check','report'),'网页没问题吗？'));
assert.ok(pause(plan('report'),'每天出报告'));
assert.ok(pause(plan('check','check'),'检查一下'));
assert.ok(pause(plan('restore','backup'),demo));
for(const action of ['restart','deploy','sync','rotate','repair','unknown'])assert.ok(pause(plan(action),demo));
const q=context.logopsReviewQuestion([{title:'备份',status:'ok',detail:'private data'},
  {title:'恢复',action:'restore',status:'ok',detail:'rows=25061 sha256=private PASS'}]);
assert.ok(q.includes('25061')&&!q.includes('private')&&q.includes('不执行')&&q.length<=360);
console.log('PASS: automatic execution scope, dependencies, model fallback and receipt minimization');
