'use strict';
const { finite } = require('./time');
function change(current,previous,unit) {
  return {current,previous,absolute:finite(current)&&finite(previous)?current-previous:null,
    relativePercent:finite(current)&&finite(previous)&&previous!==0?(current-previous)/Math.abs(previous)*100:null,unit};
}
function comparison(current,previous) {
  const comparable=current.sessionCount>0&&previous.sessionCount>0&&current.groups.length===1&&previous.groups.length===1&&current.groups[0]===previous.groups[0];
  return {comparable,reason:!current.sessionCount||!previous.sessionCount?'Chưa có đủ dữ liệu của hai kỳ.':!comparable?'Hai kỳ dùng mốc, hiệu chuẩn hoặc ngưỡng khác nhau; chọn một nhóm cấu hình để đối chiếu.':null,
    metrics:Object.fromEntries(['aboveRate','eventRate','validMs'].map(key=>[key,change(comparable?current[key]:null,comparable?previous[key]:null,key==='aboveRate'?'điểm phần trăm':key==='validMs'?'ms':'sự kiện/giờ')]))};
}
function insights(current,compare,label) {
  const items=[];
  if(compare.comparable&&finite(compare.metrics.aboveRate.absolute)) {
    const delta=compare.metrics.aboveRate.absolute;
    items.push({target:'exceedance',text:Math.abs(delta)<0.05?`${label} · Tỷ lệ vượt ngưỡng gần như bằng kỳ đối chiếu.`:`${label} · Tỷ lệ vượt ngưỡng ${delta<0?'giảm':'tăng'} ${Math.abs(delta).toFixed(1)} điểm phần trăm so với kỳ đối chiếu.`});
  } else items.push({target:'comparison',text:compare.reason || 'Chưa đủ dữ liệu xác định xu hướng.'});
  if(compare.comparable && finite(compare.metrics.eventRate.absolute))items.push({target:'details',text:`${label}: sự kiện lệch kéo dài trên giờ có metric hợp lệ thay đổi từ ${compare.metrics.eventRate.previous.toFixed(1)} thành ${compare.metrics.eventRate.current.toFixed(1)} sự kiện/giờ.`});
  const relative=current.angles.slice(4).map((value,i)=>({value:value.standardDeviation,i})).filter(item=>finite(item.value)).sort((a,b)=>b.value-a.value);
  if(relative.length)items.push({target:'angles',text:`${label}: góc P${relative[0].i+1}–P${relative[0].i+2} có độ lệch chuẩn lớn nhất (${relative[0].value.toFixed(1)}°). Đây là độ biến thiên, không phải đánh giá tư thế tốt/xấu.`});
  if(current.incompleteCount)items.push({target:'details',text:`Có ${current.incompleteCount} phiên chưa có bản tổng kết cuối; số liệu đang được cập nhật.`});
  if(current.validMs>current.metricMs)items.push({target:'exceedance',text:'Một phần thời gian đo không có mốc tham chiếu hợp lệ. Tỷ lệ vượt ngưỡng chỉ tính trên thời gian có chỉ số độ lệch.'});
  return items;
}
module.exports={change,comparison,insights};
