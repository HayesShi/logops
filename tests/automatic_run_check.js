// Run with node tests/automatic_run_check.js.
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const context={window:{}};
vm.runInNewContext(fs.readFileSync(__dirname+'/../web/automation.js','utf8'),context);
const steps=[
 {action:'query',title:'按页面统计',args:{group:['path']},status:'ok',why:'定位故障',evidence:{
   rows:[{path:'/api/items',requests:20,'4xx':0,'5xx':4,error_pct:20,'5xx_pct':20,bytes:80}],groups:1,invalid:0,matched:20}},
 {action:'probe',title:'检测网页',args:{page:'report'},why:'核对现状',status:'ok',evidence:{local:'/report/',http:200,ms:8}}
];
const brief=context.goalBrief({goal:'哪里出错',answer:'已核对',steps});
for(const word of ['哪里出错','已核对','/api/items','5xx 4','20%','HTTP 200','核对现状'])assert.ok(brief.includes(word));
assert.equal(context.goalEvidence({action:'backups',evidence:{recent:[]}}),'未找到备份');
assert.equal(context.goalEvidence({action:'restore',detail:'rows=123 PASS'}),'rows=123 PASS');
console.log('PASS: goal evidence and exported brief');
const goal='先看看网站，能打开就看看现在库里有多少条，打不开才看机器。';
assert.ok(context.goalWithSources(goal).includes('total_rows'));
assert.equal(context.originalGoal(context.goalWithSources(goal)),goal);
assert.equal(context.goalWithSources('帮我找找哪页出错最多'),'帮我找找哪页出错最多');
const long='库里有多少条'+'啊'.repeat(350);
assert.equal(context.goalWithSources(long),long);
const wrong={adaptive:true,status:'ok',goal,answer:'指标表共 100000 行',steps};
assert.ok(context.goalAudit(wrong).missing);
assert.ok(!context.goalBrief(wrong).includes(wrong.answer));
const db={action:'database',status:'ok',title:'核对数据库',why:'查行数',args:{},evidence:{total_rows:25061,latest_day:'2026-12-26'}};
const correct={...wrong,steps:[db],goal:context.goalWithSources(goal),answer:'已核实'};
assert.ok(context.goalAudit(correct).note.includes('25,061'));
assert.ok(!context.goalBrief(correct).includes('口径说明'));
assert.ok(!context.goalAudit({...wrong,status:'running'}).missing);
console.log('PASS: database row provenance and unverified result handling');
