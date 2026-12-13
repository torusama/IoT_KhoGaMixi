'use strict';
const { FileStore } = require('../integrations/firebase/store');
const { normalizeSession } = require('./adapter');
const { HistoryDataService } = require('./history-service');
const { AppError } = require('../logic/errors');

// Completed browser-demo summaries use History in an isolated memory store.
async function previewAnalytics(input) {
  if(!Array.isArray(input?.sessions)||input.sessions.length>100)throw new AppError('INVALID_QUERY','Lịch sử Demo không hợp lệ.',400);
  const store=await new FileStore().init();store.kind='memory';
  const records=new Map();
  for(const record of input.sessions) {
    const session=normalizeSession(record||{}),name=session.id;
    if(!/^[A-Za-z0-9_-]{1,64}$/.test(name||'')||session.meta.device_id!=='browser_demo'||!session.simulated||session.incomplete||
      !session.validSummary||!Number.isFinite(session.start)||session.start<=0||session.meta.status!=='stopped')throw new AppError('INVALID_QUERY','Phiên Demo chưa kết thúc hoặc không hợp lệ.',400);
    records.set(name,record);
  }
  for(const [name,record] of records)await store.update({['device_sessions/browser_demo/'+name]:true,['sessions/'+name]:record});
  const service={store,now:Date.now,sessionInfo:name=>Promise.resolve(records.get(name))};
  return {api:new HistoryDataService(service),records};
}
async function previewReport(input){
  const {api}=await previewAnalytics(input);
  const report=await api.report({...input.filters,device_id:'browser_demo',source:'simulated',completed_only:'1'});
  report.preview=true;return report;
}
async function previewDetail(input){
  const {api,records}=await previewAnalytics(input);
  const id=input.detail_session_id;
  if(typeof id!=='string'||!records.has(id))throw new AppError('SESSION_NOT_FOUND','Không tìm thấy phiên Demo.',404);
  return {...await api.detail(id,{device_id:'browser_demo'}),preview:true};
}
module.exports={previewReport,previewDetail};
