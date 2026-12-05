'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sessionEvolution}=require('../../backend/analytics/session-evolution');
const {history,record}=require('./analytics-fixtures');
const {buildContext}=require('../../backend/analytics/ai-insights');

test('session evolution compares complete sessions with the same baseline and retains missing regions',()=>{
  const item=(start,aboveRate,deviations)=>({start,aboveRate,deviations,complete:true,whole:true,group:'same',metricMs:60000});
  const out=sessionEvolution([item(1,40,[10,null,5,0]),item(2,60,[12,null,4,0]),item(3,20,[8,null,6,0])]);
  assert.equal(out.comparable,true);assert.equal(out.change,-20);assert.equal(out.direction,'decreased');
  assert.equal(out.regions[0].change,-2);assert.equal(out.regions[1].change,null);assert.equal(out.regions[2].change,1);
  assert.deepEqual(out.recent.map(item=>item.aboveRate),[40,60,20]);
  for(const change of [{group:'new'},{whole:false},{complete:false},{aboveRate:null}]){
    const blocked=sessionEvolution([item(1,40,[]),{...item(2,20,[]),...change}]);
    assert.equal(blocked.comparable,false);assert.equal(blocked.change,null);
  }
  assert.equal(sessionEvolution([]).direction,'unknown');
});

test('report and AI compare saved sessions even with daily chart grouping; new baselines reset the comparison',async()=>{
  const sessions=[record('first',{start:100000,aboveMs:24000}),record('last',{start:200000,aboveMs:6000})];
  const {api}=await history(sessions);const report=await api.report({device_id:'esp32_01',preset:'all',grouping:'day'});
  assert.equal(report.sessionEvolution.change,-30);
  const context=buildContext(report);
  assert.equal(context.facts.sessionRateChange.value,-30);
  assert.ok(context.charts.find(chart=>chart.id==='exceedance').metric_ids.includes('sessionRateChange'));
  assert.equal(context.sessionEvolution.comparable,true);
  const changed=(await history([...sessions,record('new',{start:300000,referenceRev:'new_reference'})])).api;
  const out=await changed.report({device_id:'esp32_01',preset:'all'});
  assert.equal(out.sessionEvolution.comparable,false);
  assert.equal(buildContext(out).facts.sessionRateChange,undefined);
});
