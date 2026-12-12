'use strict';
const { createHash } = require('node:crypto');
const { normalizeSession, normalizeFrames, intervalPieces, uniqueEvents } = require('./adapter');
const { emptyTotals, mergeTotals, results } = require('./statistics');
const { isAutomatic, analyzeVibrations } = require('./vibration');
const { comparison, insights } = require('./insights');
const { savedBoutMs, summarizeHabits } = require('./habits');
const { sessionEvolution } = require('./session-evolution');
const { compactTimeline } = require('./posture-timeline');
const { DAY, finite, dayKey, dayStart, weekKey, period } = require('./time');
const { AppError } = require('../logic/errors');
const { id } = require('../integrations/mqtt/protocol');

class HistoryDataService {
  constructor(service) { this.service=service;this.store=service.store;this.cache=new Map();this.pending=new Map(); }
  async cached(key,load,refresh=false) {
    const saved=this.cache.get(key);
    if(!refresh&&saved&&Date.now()-saved.at<15000)return structuredClone(saved.value);
    if(this.pending.has(key))return this.pending.get(key);
    const work=load().then(value=>{if(this.cache.size>=40)this.cache.delete(this.cache.keys().next().value);this.cache.set(key,{at:Date.now(),value});return structuredClone(value);});
    this.pending.set(key,work);try{return await work;}finally{this.pending.delete(key);}
  }
  async collection(path,max=5000) {
    let before,items=[],truncated=false;
    do {
      const batch=await this.store.list(path,{before,limit:200}),keys=Object.keys(batch).sort();
      items.push(...keys.map(key=>batch[key])); before=keys.length===200?keys[0]:null;
      if(items.length>=max&&before){truncated=true;break;}
    }while(before);
    return {items,truncated};
  }
  async sessions(deviceId,refresh) {
    return this.cached('sessions:'+deviceId,async()=>{
      let before,records=[],truncated=false;
      do {
        const page=await this.store.list(`device_sessions/${deviceId}`,{before,limit:100}),keys=Object.keys(page).sort();
        // Bounded concurrency; never read sessions/{id} with all raw descendants.
        for(let i=0;i<keys.length;i+=8)records.push(...await Promise.all(keys.slice(i,i+8).map(sessionId=>this.service.sessionInfo(sessionId))));
        before=keys.length===100?keys[0]:null;
        if(records.length>=2000&&before){truncated=true;break;}
      }while(before);
      return {records,truncated};
    },refresh);
  }
  async events(sessionId,refresh) { return this.cached('events:'+sessionId,()=>this.collection(`sessions/${sessionId}/events`),refresh); }
  async postureTimeline(sessionId,refresh) {return this.cached('posture:'+sessionId,()=>this.collection(`sessions/${sessionId}/analytics_v1/posture_timeline`,1440),refresh);}
  groupId(session) { return createHash('sha256').update(session.totals.groups[0]).digest('hex').slice(0,16); }
  async report(query={}) {
    const deviceId=id(query.device_id,'device_id');
    let range;try{range=period(query,this.service.now());}catch(error){throw new AppError('INVALID_QUERY',error.message,400);}
    const grouping=query.grouping||'day',source=query.source||'real';
    if(!['session','day','week'].includes(grouping)||!['real','simulated'].includes(source))throw new AppError('INVALID_QUERY','Bộ lọc không hợp lệ.',400);
    return this.cached('report:'+JSON.stringify({...query,device_id:deviceId}),async()=>{
      const {records,truncated}=await this.sessions(deviceId,query.refresh==='1');
      const sessions=records.map(normalizeSession).filter(s=>s.id&&finite(s.start)&&finite(s.end)&&s.end>=s.start&&s.meta.status!=='rejected'&&s.simulated===(source==='simulated')&&
        (query.completed_only!=='1'||!s.incomplete)).sort((a,b)=>a.start-b.start);
      const candidates=sessions.filter(s=>range.preset==='all'||range.preset==='session'||(s.end>=range.previousFrom&&s.start<range.to));
      const groups=[...new Map(candidates.map(s=>[this.groupId(s),{id:this.groupId(s),reference:s.config.reference_rev,
        calibration:s.config.calibration_rev,threshold:s.threshold,mode:s.meta.mode,metric:s.metric,metricVersion:s.metricVersion,
        metricLabel:s.metric==='rms_reference_deviation'?'RMS bốn cảm biến':s.metric==='upper_reference_deviation'?'P1-only (lịch sử cũ)':null}])).values()];
      const selected=candidates.filter(s=>!query.group||this.groupId(s)===query.group);
      if(range.preset==='all'&&selected.length){range.from=selected[0].start;range.previousFrom=0;range.previousTo=0;range.label=`${dayKey(range.from)} → ${dayKey(range.to-1)}`;}
      let currentIds,previousIds;
      if(range.preset==='session') {
        const chosen=query.session_id?selected.find(s=>s.id===query.session_id):selected.at(-1);
        const index=selected.indexOf(chosen);currentIds=chosen?[chosen.id]:[];previousIds=index>0?[selected[index-1].id]:[];
        if(chosen){range.from=chosen.start;range.to=Math.max(chosen.start+1,chosen.end);range.label=chosen.id;}
      }
      const warnings=[];
      if(selected.some(s=>s.meta.time_quality!=='device_utc'))warnings.push('Một số phiên thiếu timestamp UTC từ thiết bị. Phân ngày dùng thời điểm bắt đầu được backend lưu; đồng hồ có thể là thời gian nhận ước lượng.');
      if(truncated)warnings.push('Đã đạt giới hạn 2.000 phiên; báo cáo chưa bao phủ toàn bộ lịch sử. Thu hẹp phạm vi hoặc phân trang chỉ mục.');
      const loaded=new Map();
      for(const session of selected) {
        if(currentIds?!currentIds.includes(session.id)&&!previousIds.includes(session.id):session.end<range.previousFrom||session.start>=range.to)continue;
        const [events,days]=await Promise.all([this.events(session.id,query.refresh==='1'),
          this.cached('days:'+session.id,()=>this.store.get(`sessions/${session.id}/analytics_v1/days`),query.refresh==='1')]);
        const unique=uniqueEvents(events.items);
        const windows=unique.some(isAutomatic)?await this.cached('windows:'+session.id,()=>this.store.get(`sessions/${session.id}/analytics_v1/event_windows`),query.refresh==='1'):null;
        loaded.set(session.id,{events:unique,days:days||{},windows:windows||{},truncated:events.truncated});
      }
      const summarize=(from,to,ids)=>{
        const totals=emptyTotals(),rows=new Map(),excluded=[],sessionDurations=[],distributions=new Map();
        const rowFor=(key,label)=>{if(!rows.has(key))rows.set(key,{key,label,totals:emptyTotals(),sessionIds:[],provenance:new Set()});return rows.get(key);};
        if(grouping!=='session'&&!ids&&to>from&&to-from<=366*DAY)for(let at=dayStart(dayKey(from));at<to;at+=DAY){const key=grouping==='week'?weekKey(at):dayKey(at);rowFor(key,key);}
        for(const s of selected) {
          if(ids?!ids.includes(s.id):s.end<=from||s.start>=to)continue;
          const data=loaded.get(s.id);if(!data)continue;
          const detailedAngles=emptyTotals();for(const bucket of Object.values(data.days))mergeTotals(detailedAngles,bucket);
          if(detailedAngles.validMs>0) s.totals.angles=detailedAngles.angles;
          if(!s.totals.deviationCoverageMs&&detailedAngles.deviationCoverageMs>0) {
            s.totals.deviationBinsMs=detailedAngles.deviationBinsMs;s.totals.deviationCoverageMs=detailedAngles.deviationCoverageMs;
          }
          const whole=ids||s.start>=from&&s.end<=to;
          const contributions=[];
          if(whole&&s.validSummary)contributions.push({start:s.start,totals:structuredClone(s.totals),provenance:'device_summary',whole:true});
          else for(const [day,value] of Object.entries(data.days)) {
            const at=dayStart(day);
            if((value.firstAt??at)>=from&&(value.lastAt??at+DAY)<=to)contributions.push({start:at,totals:structuredClone(value),provenance:'accepted_telemetry',whole:false});
          }
          if(!contributions.length){excluded.push({id:s.id,reason:s.validSummary?'Thiếu dữ liệu để cắt chính xác phiên theo khoảng đã chọn.':'Chưa có summary hợp lệ.'});continue;}
          const segment=emptyTotals();for(const item of contributions)mergeTotals(segment,item.totals);
          const bouts=data.events.map(event=>savedBoutMs(event,s,ids?s.start:from,ids?s.end:to)).filter(finite);
          const hasPartialBout = data.events.some(event => event.ended_reason === 'hold_met');
          const longestBoutMs=data.truncated?null:bouts.length?Math.max(...bouts):segment.metricMs>0&&!hasPartialBout&&s.totals.postureCount===0?0:null;
          sessionDurations.push({id:s.id,start:s.start,elapsedMs:segment.elapsedMs,validMs:segment.validMs,metricMs:segment.metricMs,
            aboveMs:segment.aboveKnown&&segment.metricMs>0?segment.aboveMs:null,invalidMs:segment.invalidMs,longestBoutMs,whole:!!whole,
            complete:!s.incomplete,group:this.groupId(s),aboveRate:results(segment).aboveRate,
            deviations:results(segment).angles.slice(0,4).map(angle=>angle.absoluteDeviation)});
          // Session totals always use the canonical cumulative summary once, never sum snapshots.
          for(const contribution of contributions) {
            mergeTotals(totals,contribution.totals);
            if(s.metric!==null&&s.metricVersion!==null) {
              const identity=JSON.stringify([s.metric,s.metricVersion]);
              let distribution=distributions.get(identity);
              if(!distribution)distributions.set(identity,distribution={metric:s.metric,metricVersion:s.metricVersion,
                binsMs:Array(6).fill(0),coverageMs:0,metricMs:0});
              contribution.totals.deviationBinsMs?.forEach((ms,index)=>{if(index<6)distribution.binsMs[index]+=ms;});
              distribution.coverageMs+=contribution.totals.deviationCoverageMs||0;
              distribution.metricMs+=contribution.totals.metricMs||0;
            }
          }
          const sameDay=dayKey(s.start)===dayKey(Math.max(s.start,s.end-1));
          if(grouping==='session') {
            const row=rowFor(s.id,s.id);for(const contribution of contributions){mergeTotals(row.totals,contribution.totals);row.provenance.add(contribution.provenance);}row.start=s.start;
          } else if(sameDay&&whole) {
            const key=grouping==='week'?weekKey(s.start):dayKey(s.start),row=rowFor(key,key);
            mergeTotals(row.totals,s.totals);row.provenance.add('device_summary');
          } else {
            let allocated=0;
            for(const [day,value] of Object.entries(data.days)) {
              const at=dayStart(day);if(!ids&&(at+DAY<=from||at>=to))continue;
              if(!whole&&((value.firstAt??at)<from||(value.lastAt??at+DAY)>to))continue;
              const key=grouping==='week'?weekKey(at):day,row=rowFor(key,key);mergeTotals(row.totals,value);row.provenance.add('accepted_telemetry');allocated+=value.validMs||0;
            }
            if(whole&&allocated<s.totals.validMs)excluded.push({id:s.id,reason:'Phiên qua nửa đêm: không đủ chi tiết để phân bổ toàn bộ thời lượng vào ngày/tuần. Tổng KPI vẫn dùng summary phiên.'});
          }
          for(const event of data.events) {
            const at=s.start+(event.started_at_mono_us-s.startUs)/1000;
            if(!finite(at)||(!ids&&(at<from||at>=to)))continue;
            const prolonged=event.type==='prolonged',automatic=isAutomatic(event);
            if(prolonged)totals.eventCount++;if(automatic)totals.vibrationCount++;
            const key=grouping==='session'?s.id:grouping==='week'?weekKey(at):dayKey(at),row=rowFor(key,key);
            if(prolonged)row.totals.eventCount++;if(automatic)row.totals.vibrationCount++;
          }
          if(data.truncated){
            totals.eventCountKnown=false;for(const row of rows.values())if(row.totals.sessionIds.includes(s.id))row.totals.eventCountKnown=false;
            excluded.push({id:s.id,reason:'Nhật ký sự kiện vượt giới hạn tải; số sự kiện là cận dưới và không tính sự kiện/giờ.'});
          }
        }
        const output=results(totals);
        const mixedMetrics=distributions.size>1;
        if(mixedMetrics) {
          output.deviationBinsMs=null;
          output.deviationCoverageMs=0;
        }
        const sessionById=new Map(selected.map(session=>[session.id,session]));
        const reportRows=[...rows.values()].sort((a,b)=>(a.start??dayStart(a.key))-(b.start??dayStart(b.key))).map(row=>{
          const rowMetrics=new Set(row.totals.sessionIds.map(sessionId=>sessionById.get(sessionId))
            .filter(session=>session?.metric!==null&&session?.metricVersion!==null)
            .map(session=>JSON.stringify([session.metric,session.metricVersion])));
          if(rowMetrics.size>1) {
            row.totals.deviationBinsMs=null;
            row.totals.deviationCoverageMs=0;
          }
          return {key:row.key,label:row.label,start:row.start,...results(row.totals),provenance:[...row.provenance]};
        });
        return {totals:output,habits:summarizeHabits(output,sessionDurations,[...distributions.values()]),
          rows:reportRows,excluded};
      };
      const current=summarize(range.from,range.to,currentIds),previous=summarize(range.previousFrom,range.previousTo,previousIds),compare=comparison(current.totals,previous.totals);
      if(current.habits.distribution===null)
        warnings.push('Đã ẩn phân bố tổng hợp vì các phiên dùng metric/version khác nhau. Chọn một nhóm để xem phân bố hoặc gửi dữ liệu cho AI.');
      const postureSessions=[];
      const recent=current.habits.sessions.slice(-12);
      for(const item of recent){
        const session=selected.find(value=>value.id===item.id);
        const series=await this.postureTimeline(item.id,query.refresh==='1');
        const reference=session.config.reference?.pitch_deg;
        postureSessions.push({start:item.start,group:item.group,complete:item.complete,whole:item.whole,
          reference:Array.isArray(reference)?[...reference,...require('../logic/reference').relativeAngles(reference)]:null,
          angles:results(session.totals).angles,
          timeline:compactTimeline(series.items.filter(bucket=>bucket.firstAt>=range.from&&bucket.lastAt<=range.to),item.start,8),truncated:series.truncated});
      }
      const vibrationItems=[];
      for(const s of selected) {
        if(currentIds?!currentIds.includes(s.id):s.end<=range.from||s.start>=range.to)continue;
        const data=loaded.get(s.id);if(!data)continue;
        const analysis=analyzeVibrations(s,Object.values(data.windows).flatMap(value=>value.frames||[]),data.events);
        for(const item of analysis.items) {
          const event=data.events.find(event=>event.event_id===item.id),at=s.start+((item.anchorUs??event.started_at_mono_us)-s.startUs)/1000;
          if(!currentIds&&(at<range.from||at>=range.to))continue;
          const {series,...compact}=item;vibrationItems.push({...compact,sessionId:s.id,at});
        }
      }
      const eligible=vibrationItems.filter(item=>item.eligible),avg=key=>eligible.length?eligible.reduce((sum,item)=>sum+item[key],0)/eligible.length:null;
      const vibration={items:vibrationItems,eligibleCount:eligible.length,excludedCount:vibrationItems.length-eligible.length,before:avg('before'),after:avg('after'),delta:avg('delta'),
        distribution:Object.fromEntries(['decreased','unchanged','increased'].map(key=>[key,eligible.filter(item=>item.direction===key).length]))};
      const notes=insights(current.totals,compare,range.label);
      if(current.habits.sessions.length)notes.push({target:'duration',text:`${current.habits.sessions.length} phiên có dữ liệu; thời lượng trung bình ${(current.habits.averageSessionMs/60000).toFixed(1)} phút/phiên.`});
      if(current.habits.longestBoutMs>0)notes.push({target:'bouts',text:`Đợt vượt ngưỡng dài nhất đã lưu kéo dài ${(current.habits.longestBoutMs/60000).toFixed(1)} phút.`});
      if(eligible.length)notes.push({target:'vibration',text:`${eligible.length} sự kiện đủ điều kiện. Độ lệch sau trừ trước rung trung bình ${vibration.delta.toFixed(1)}°. Đây là đối chiếu quan sát.`});
      if(vibration.excludedCount)notes.push({target:'vibration',text:`Có ${vibration.excludedCount} sự kiện rung bị loại do không đủ điều kiện đối chiếu.`});
      // More precise moments/distributions exist only for the accepted telemetry sidecar.
      return {version:1,updatedAt:this.service.now(),storage:this.store.kind,source,deviceId,range,grouping,groups,
        current,previous,comparison:compare,insights:notes,vibration,warnings,sessionEvolution:sessionEvolution(current.habits.sessions),
        postureSessions,postureSessionCount:current.habits.sessions.length,
        sessions:selected.map(s=>({id:s.id,start:s.start,end:s.end,group:this.groupId(s),incomplete:s.incomplete,validMs:s.totals.validMs})),
        definitions:{metric:'rms_reference_deviation',metricVersion:1,legacyMetric:'upper_reference_deviation',
          ratioDenominator:'valid_metric_ms',eventRateDenominator:'valid_metric_ms',event:'prolonged',
          posture:'posture = khoảng vượt ngưỡng, không đồng nghĩa lệch kéo dài',timezone:range.timezone,
          week:'Thứ Hai – Chủ nhật',angles:'Trung bình/độ lệch chuẩn tròn có trọng số thời gian; trung vị từ histogram 1° nếu có.'}};
    },query.refresh==='1');
  }
  async detail(sessionId,query={}) {
    id(sessionId,'session_id');const record=await this.service.sessionInfo(sessionId),session=normalizeSession(record);
    if(query.device_id&&session.meta.device_id!==query.device_id)throw new AppError('SESSION_NOT_FOUND','Không tìm thấy phiên của thiết bị này.',404);
    return this.cached('detail:'+sessionId,async()=>{
      const [samples,events,windows,days]=await Promise.all([this.collection(`sessions/${sessionId}/keyframes`,10000),this.events(sessionId),
        this.store.get(`sessions/${sessionId}/analytics_v1/event_windows`),this.store.get(`sessions/${sessionId}/analytics_v1/days`)]);
      const normalized=normalizeFrames([...samples.items,...Object.values(windows||{}).flatMap(value=>value.frames||[])],session),totals=emptyTotals();
      for(let i=1;i<normalized.frames.length;i++)for(const piece of intervalPieces(normalized.frames[i-1],normalized.frames[i],session))mergeTotals(totals,piece.totals);
      const stored=emptyTotals();for(const day of Object.values(days||{}))mergeTotals(stored,day);
      return {id:sessionId,storage:this.store.kind,simulated:session.simulated,angles:results(stored.validMs?stored:totals).angles,
        coverageMs:totals.validMs,sessionValidMs:session.totals.validMs,truncated:samples.truncated||events.truncated,
        rejected:normalized.rejected,duplicates:normalized.duplicates,
        vibration:analyzeVibrations(session,normalized.frames,events.items),
        note:'Keyframe rút gọn không thay thế raw liên tục. Không nối khoảng mẫu >250 ms để suy ra thống kê hay trước/sau rung.'};
    },query.refresh==='1');
  }
}
module.exports={HistoryDataService};
