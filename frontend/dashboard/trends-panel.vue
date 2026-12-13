<template>
<section class="trends-panel" :class="{compact}" aria-label="Phân tích xu hướng F04" @pointerover="chartPointerOver" @pointermove="chartPointerMove" @pointerout="chartPointerOut" @focusin="chartFocus" @focusout="hideChartTooltip" @click="chartClick" @keydown.esc="hideChartTooltip">
  <div v-if="compact || preview" class="trend-section-head"><h2>{{compact?'Tóm tắt xu hướng':'Xu hướng các phiên Demo'}}</h2><a v-if="compact" href="./dashboard#posture-analysis" class="trend-link">Xem chi tiết ↗</a><button v-if="preview" class="secondary trend-generate" :disabled="preview.generating" @click="generateHistory">{{preview.generating?'Đang tạo phiên…':'Tạo 14 phiên ngẫu nhiên'}}</button></div>
  <form v-if="!compact && !missingDevice" class="trend-filter-card" @submit.prevent="load(true)">
    <div class="trend-presets" role="group" aria-label="Khoảng phân tích"><button v-for="item in presets" :key="item[0]" type="button" :class="{active:filters.preset===item[0]}" @click="filters.preset=item[0];reloadFilters()">{{item[1]}}</button></div>
    <div class="trend-filter-fields">
      <label v-if="!preview">Nguồn dữ liệu<select v-model="filters.source" @change="reloadFilters"><option value="real">Lịch sử thiết bị</option><option value="simulated">Lịch sử giả lập MQTT</option></select></label>
      <label>Tổng hợp<select v-model="filters.grouping" @change="reloadFilters"><option value="session">Theo phiên</option><option value="day">Theo ngày</option><option value="week">Theo tuần</option></select></label>
      <template v-if="filters.preset==='custom'"><label>Từ ngày<input type="date" v-model="filters.from"></label><label>Đến ngày<input type="date" v-model="filters.to"></label></template>
      <label v-if="filters.preset==='session'">Phiên đo<select v-model="filters.session_id" @change="reloadFilters"><option value="">Phiên gần nhất</option><option v-for="item in report?.sessions||[]" :key="item.id" :value="item.id">{{stamp(item.start)}} · {{item.id.slice(-8)}}</option></select></label>
      <label v-if="report?.groups.length>1">Mốc / metric / cấu hình<select v-model="filters.group" @change="reloadFilters"><option value="">Tất cả nhóm</option><option v-for="group in report.groups" :key="group.id" :value="group.id">{{group.metricLabel||'Metric chưa rõ'}} · {{group.reference||'Chỉ đo'}} · {{group.calibration||'—'}} · {{number(group.threshold)}}°</option></select></label>
      <button class="secondary trend-refresh" type="submit" :disabled="loading">{{loading?'Đang tải…':'Cập nhật'}}</button>
    </div>
  </form>
  <div v-if="missingDevice" class="trend-empty" role="status"><h3>Chưa có dữ liệu thiết bị</h3><p>Ghép ESP32 trong Cài đặt để xem lịch sử và nhận đánh giá AI cho các phiên đã lưu.</p></div>
  <div v-else-if="loading" class="trend-loading" role="status"><i></i>Đang tải dữ liệu…</div>
  <div v-else-if="error" class="trend-error" role="alert"><h3>Chưa đọc được dữ liệu</h3><p>{{error}}</p><button class="secondary" @click="load(true)">Thử lại</button></div>
  <template v-else-if="report">
    <div class="trend-data-caption"><span class="trend-source" :class="{simulated:report.source==='simulated'}">{{report.source==='simulated'?'DỮ LIỆU GIẢ LẬP':'LỊCH SỬ THIẾT BỊ'}}</span><span>{{report.range.preset==='session'?stamp(rows[0]?.start):report.range.label}}</span><span>Cập nhật {{stamp(report.updatedAt)}}</span></div>
    <div v-if="!report.current.totals.sessionCount" class="trend-empty"><h3>Chưa có phiên đã lưu trong khoảng này</h3><p>{{preview?'Bấm Bắt đầu rồi Kết thúc để lưu phiên, hoặc tạo 14 phiên mẫu.':'Đánh giá AI cần ít nhất một phiên đã lưu hoàn tất. Thử chọn Tất cả hoặc đổi nguồn dữ liệu.'}}</p></div>
    <template v-else>
      <div class="trend-kpis">
        <article class="trend-kpi"><span>Thời gian đo hợp lệ</span><strong>{{time(report.current.totals.validMs)}}</strong><small>{{report.current.totals.sessionCount}} phiên · {{number(report.current.totals.validRate)}}% dữ liệu hợp lệ</small></article>
        <article class="trend-kpi accent"><span>Tỷ lệ vượt ngưỡng</span><strong>{{number(report.current.totals.aboveRate)}}<em v-if="report.current.totals.aboveRate!==null">%</em></strong><small>{{report.current.totals.metricMs>0?time(report.current.totals.aboveMs)+' / '+time(report.current.totals.metricMs):'Chưa có dữ liệu theo mốc'}}</small></article>
        <article class="trend-kpi"><span>Lệch kéo dài / giờ</span><strong>{{number(report.current.totals.eventRate)}}</strong><small>{{report.current.totals.eventCount}} sự kiện</small></article>
        <article class="trend-kpi"><span>Độ lệch sau − trước rung</span><strong>{{number(report.vibration.delta)}}<em v-if="report.vibration.delta!==null">°</em></strong><small>{{report.vibration.items.length?report.vibration.eligibleCount+' đủ dữ liệu · '+report.vibration.excludedCount+' bị loại':'Chưa có sự kiện rung'}}</small></article>
      </div>
      <div class="trend-data-caption"><span>Tổng thời gian phiên: {{time(report.current.totals.elapsedMs)}}</span><span>Thiếu / không hợp lệ: {{time(report.current.totals.invalidMs)}}</span><span>Rung tự động đã lưu: {{report.current.totals.vibrationCount}}</span><span>Thời gian có mốc: {{time(report.current.totals.metricMs)}}</span></div>
      <div v-if="compact&&visibleInsights.length" class="trend-insights"><div><h3>Nhận xét</h3><p v-for="(item,index) in visibleInsights" :key="index">{{insightText(item.text)}}</p></div></div>
      <template v-if="!compact">
        <template v-if="habits">
          <div class="trend-habit-stats">
            <article><span>Thời lượng trung bình / phiên</span><strong>{{time(habits.averageSessionMs)}}</strong></article>
            <article><span>Phiên dài nhất trong khoảng</span><strong>{{time(habits.longestSessionMs)}}</strong></article>
            <article id="trend-bouts"><span>Đợt vượt ngưỡng dài nhất đã lưu</span><strong>{{time(habits.longestBoutMs)}}</strong><small v-if="habits.longestBoutMs===null">Chưa có sự kiện đủ thời điểm bắt đầu / kết thúc</small></article>
          </div>
          <div class="trend-overview-grid">
            <teleport to="body" :disabled="expandedChart!=='composition'">
<article id="trend-composition" class="trend-chart-card" :class="{'trend-chart-expanded':expandedChart==='composition'}" :role="expandedChart==='composition'?'dialog':null" :aria-modal="expandedChart==='composition'?'true':null" @pointerover="expandedChart==='composition'&&chartPointerOver($event)" @pointermove="expandedChart==='composition'&&chartPointerMove($event)" @pointerout="expandedChart==='composition'&&chartPointerOut($event)" @focusin="expandedChart==='composition'&&chartFocus($event)" @focusout="expandedChart==='composition'&&hideChartTooltip($event)" @click="expandedChart==='composition'&&chartClick($event)"><div class="trend-chart-heading"><h3>Thời gian trong các phiên</h3><button type="button" class="chart-expand-button trend-chart-expand" @click="toggleExpandedChart('composition',$event)" :aria-label="expandedChart==='composition'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="expandedChart==='composition'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="expandedChart==='composition'?'M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4':'M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4'"/></svg></button></div>
              <div class="trend-donut-layout"><svg class="trend-donut" viewBox="0 0 200 200" role="img" aria-label="Phân chia thời gian theo mốc và chất lượng cảm biến"><circle cx="100" cy="100" r="72" fill="none" stroke="#edf2ee" stroke-width="22"/><circle v-for="slice in donutSlices" :key="slice.key" cx="100" cy="100" r="72" fill="none" :stroke="slice.color" stroke-width="22" :stroke-dasharray="slice.length+' '+(452.39-slice.length)" :stroke-dashoffset="-slice.offset" transform="rotate(-90 100 100)" data-trend-tip tabindex="0"><desc>{{slice.label}}: {{time(slice.ms)}} · {{number(slice.percent)}}%</desc></circle><text x="100" y="98" text-anchor="middle" class="trend-donut-total">{{time(report.current.totals.elapsedMs)}}</text><text x="100" y="119" text-anchor="middle" class="trend-donut-caption">{{report.current.totals.sessionCount}} phiên đã lưu</text></svg>
                <div class="trend-time-legend"><div v-for="item in habits.composition" :key="item.key" tabindex="0" :data-trend-tip="item.label+' · '+time(item.ms)+' · '+number(report.current.totals.elapsedMs>0?item.ms/report.current.totals.elapsedMs*100:0)+'% tổng thời gian'"><span><i :style="{background:item.color}"></i>{{item.label}}</span><b>{{time(item.ms)}}</b></div></div>
              </div>
            </article>
</teleport>
            <teleport to="body" :disabled="expandedChart!=='duration'">
<article id="trend-duration" class="trend-chart-card" :class="{'trend-chart-expanded':expandedChart==='duration'}" :role="expandedChart==='duration'?'dialog':null" :aria-modal="expandedChart==='duration'?'true':null" @pointerover="expandedChart==='duration'&&chartPointerOver($event)" @pointermove="expandedChart==='duration'&&chartPointerMove($event)" @pointerout="expandedChart==='duration'&&chartPointerOut($event)" @focusin="expandedChart==='duration'&&chartFocus($event)" @focusout="expandedChart==='duration'&&hideChartTooltip($event)" @click="expandedChart==='duration'&&chartClick($event)"><div class="trend-chart-heading"><h3>{{durationMode==='duration'?'Thời lượng từng phiên':'Đợt vượt ngưỡng dài nhất / phiên'}}</h3><button type="button" class="chart-expand-button trend-chart-expand" @click="toggleExpandedChart('duration',$event)" :aria-label="expandedChart==='duration'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="expandedChart==='duration'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="expandedChart==='duration'?'M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4':'M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4'"/></svg></button></div>
              <div class="trend-view-switch" role="group" aria-label="Chỉ số thời lượng"><button :class="{active:durationMode==='duration'}" :aria-pressed="durationMode==='duration'" @click="durationMode='duration'">Thời lượng phiên</button><button :class="{active:durationMode==='bout'}" :aria-pressed="durationMode==='bout'" @click="durationMode='bout'">Đợt vượt ngưỡng</button></div>
              <div v-if="durationMode==='bout'&&!habitSessions.some(item=>item.longestBoutMs!==null)" class="trend-empty small">Chưa có sự kiện đủ dữ liệu để đo thời lượng.</div>
              <div v-else class="trend-svg-wrap"><svg viewBox="0 0 720 240" role="img" :aria-label="durationMode==='duration'?'Thời lượng theo từng phiên đã lưu':'Thời lượng đợt vượt ngưỡng dài nhất đã lưu'"><g v-for="tick in [0,durationLimit/2,durationLimit]" :key="tick"><line x1="48" :y1="y(tick,durationLimit)" x2="700" :y2="y(tick,durationLimit)" stroke="#e9eeeb"/><text x="38" :y="y(tick,durationLimit)+4" text-anchor="end">{{number(tick)}}</text></g><text x="48" y="10">phút</text><g v-for="(session,index) in habitSessions" :key="session.id"><template v-if="durationMode==='duration'"><rect v-for="bar in durationBars(session,index)" :key="bar.key" :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" :fill="bar.color" rx="2" data-trend-tip tabindex="0"><desc>{{stamp(session.start)}} · {{bar.label}}: {{time(bar.ms)}} · Toàn phiên {{time(session.elapsedMs)}}</desc></rect></template><rect v-else-if="session.longestBoutMs!==null" :x="x(index,habitSessions.length)-durationBarWidth/2" :y="y(session.longestBoutMs/60000,durationLimit)" :width="durationBarWidth" :height="Math.max(1,190-y(session.longestBoutMs/60000,durationLimit))" rx="3" fill="#d58b43" data-trend-tip tabindex="0"><desc>{{stamp(session.start)}} · Đợt vượt ngưỡng dài nhất đã lưu: {{time(session.longestBoutMs)}}</desc></rect></g><text v-for="tick in habitAxisTicks" :key="tick.key" :x="tick.x" y="218" text-anchor="middle">{{tick.label}}</text></svg></div>
              <div v-if="durationMode==='duration'" class="trend-legend"><span v-for="item in habits.composition.filter(item=>item.ms>0)" :key="item.key"><i :style="{background:item.color}"></i>{{item.label}}</span></div><small v-if="habits.sessions.length>30">30 phiên gần nhất trong khoảng đã chọn</small>
            </article>
</teleport>
            <teleport to="body" :disabled="expandedChart!=='distribution'">
<article id="trend-distribution" class="trend-chart-card" :class="{'trend-chart-expanded':expandedChart==='distribution'}" :role="expandedChart==='distribution'?'dialog':null" :aria-modal="expandedChart==='distribution'?'true':null" @pointerover="expandedChart==='distribution'&&chartPointerOver($event)" @pointermove="expandedChart==='distribution'&&chartPointerMove($event)" @pointerout="expandedChart==='distribution'&&chartPointerOut($event)" @focusin="expandedChart==='distribution'&&chartFocus($event)" @focusout="expandedChart==='distribution'&&hideChartTooltip($event)" @click="expandedChart==='distribution'&&chartClick($event)"><div class="trend-chart-heading"><h3>Thời gian ở từng mức lệch mốc</h3><button type="button" class="chart-expand-button trend-chart-expand" @click="toggleExpandedChart('distribution',$event)" :aria-label="expandedChart==='distribution'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="expandedChart==='distribution'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="expandedChart==='distribution'?'M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4':'M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4'"/></svg></button></div>
              <template v-if="habits.distribution?.coverageMs>0"><div class="trend-svg-wrap"><svg viewBox="0 0 720 240" role="img" aria-label="Phân bố thời gian theo metric độ lệch tham chiếu"><g v-for="tick in [0,distributionLimit/2,distributionLimit]" :key="tick"><line x1="48" :y1="y(tick,distributionLimit)" x2="700" :y2="y(tick,distributionLimit)" stroke="#e9eeeb"/><text x="38" :y="y(tick,distributionLimit)+4" text-anchor="end">{{number(tick)}}</text></g><text x="48" y="10">phút</text><g v-for="(ms,index) in habits.distribution.binsMs" :key="index"><rect :x="90+index*105" :y="y(ms/60000,distributionLimit)" width="50" :height="Math.max(1,190-y(ms/60000,distributionLimit))" rx="4" :fill="distributionColors[index]" data-trend-tip tabindex="0"><desc>{{distributionLabels[index]}} · {{time(ms)}} · {{number(ms/habits.distribution.coverageMs*100)}}%</desc></rect><text :x="115+index*105" y="218" text-anchor="middle">{{distributionLabels[index]}}</text></g></svg></div><small>{{filters.group ? report.groups.find(group=>group.id===filters.group)?.metricLabel : 'Metric đã chọn'}} · {{time(habits.distribution.coverageMs)}} có phân bố / {{time(habits.distribution.metricMs)}} có mốc</small></template>
              <div v-else class="trend-empty small">{{!filters.group&&report.groups.length>1?'Chọn một nhóm metric/version để xem phân bố không trộn lẫn.':'Chưa lưu phân bố độ lệch theo mốc của các phiên này.'}}</div>
            </article>
</teleport>
            <teleport to="body" :disabled="expandedChart!=='regions'">
<article id="trend-regions" class="trend-chart-card" :class="{'trend-chart-expanded':expandedChart==='regions'}" :role="expandedChart==='regions'?'dialog':null" :aria-modal="expandedChart==='regions'?'true':null" @pointerover="expandedChart==='regions'&&chartPointerOver($event)" @pointermove="expandedChart==='regions'&&chartPointerMove($event)" @pointerout="expandedChart==='regions'&&chartPointerOut($event)" @focusin="expandedChart==='regions'&&chartFocus($event)" @focusout="expandedChart==='regions'&&hideChartTooltip($event)" @click="expandedChart==='regions'&&chartClick($event)"><div class="trend-chart-heading"><h3>Vùng lưng lệch mốc nhiều hơn</h3><button type="button" class="chart-expand-button trend-chart-expand" @click="toggleExpandedChart('regions',$event)" :aria-label="expandedChart==='regions'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="expandedChart==='regions'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="expandedChart==='regions'?'M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4':'M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4'"/></svg></button></div>
              <div v-if="!regionDeviations.some(item=>item.value!==null)" class="trend-empty small">Chưa có thống kê độ lệch từng cảm biến so với mốc.</div>
              <div v-else class="trend-region-bars"><div v-for="region in regionDeviations" :key="region.name" tabindex="0" :data-trend-tip="region.name+' · Mức lệch trung bình: '+(region.value===null?'Chưa có dữ liệu':number(region.value)+'°')+' · Thời gian có dữ liệu so sánh: '+time(region.coverageMs)"><div><span><i :style="{background:region.color}"></i>{{region.name}}</span><b>{{number(region.value)}}<template v-if="region.value!==null">°</template></b></div><div class="trend-region-track"><i :style="{width:(region.value===null?0:region.value/regionLimit*100)+'%',background:region.color}"></i></div><small>{{time(region.coverageMs)}} có dữ liệu theo mốc</small></div></div><small>Độ lệch tuyệt đối trung bình có trọng số thời gian</small>
            </article>
</teleport>
          </div>
        </template>
        <div id="trend-comparison" class="trend-comparison" v-if="report.comparison.comparable"><span><b>Kỳ đối chiếu</b> · {{report.range.preset==='session'?'Phiên ngay trước':report.range.preset==='all'?'Không có kỳ trước cho toàn bộ lịch sử':day(report.range.previousFrom)+' → '+day(report.range.previousTo-1)}}</span><p>Tỷ lệ: {{number(report.comparison.metrics.aboveRate.absolute)}} điểm phần trăm · {{number(report.comparison.metrics.aboveRate.relativePercent)}}% tương đối. Sự kiện/giờ: {{number(report.comparison.metrics.eventRate.absolute)}}.</p><small v-if="report.range.incomplete">So sánh cùng phần thời gian đã trôi qua.</small></div>
        <div class="trend-chart-grid">
          <teleport to="body" :disabled="expandedChart!=='exceedance'">
<article id="trend-exceedance" class="trend-chart-card" :class="{'trend-chart-expanded':expandedChart==='exceedance'}" :role="expandedChart==='exceedance'?'dialog':null" :aria-modal="expandedChart==='exceedance'?'true':null" @pointerover="expandedChart==='exceedance'&&chartPointerOver($event)" @pointermove="expandedChart==='exceedance'&&chartPointerMove($event)" @pointerout="expandedChart==='exceedance'&&chartPointerOut($event)" @focusin="expandedChart==='exceedance'&&chartFocus($event)" @focusout="expandedChart==='exceedance'&&hideChartTooltip($event)" @click="expandedChart==='exceedance'&&chartClick($event)"><div class="trend-chart-heading"><div><h3>Tư thế thay đổi qua các phiên</h3></div><b>{{number(report.current.totals.aboveRate)}}<template v-if="report.current.totals.aboveRate!==null">%</template></b><button type="button" class="chart-expand-button trend-chart-expand" @click="toggleExpandedChart('exceedance',$event)" :aria-label="expandedChart==='exceedance'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="expandedChart==='exceedance'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="expandedChart==='exceedance'?'M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4':'M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4'"/></svg></button></div>
            <div ref="ratePlot" data-trend-plot="rate" class="trend-svg-wrap trend-line-plot"><svg :viewBox="'0 0 '+plotWidths.rate+' 220'" role="img" aria-label="Tỷ lệ vượt ngưỡng qua các phiên đã lưu"><g v-for="tick in rateTicks" :key="tick"><line x1="48" :y1="rateY(tick)" :x2="plotWidths.rate-20" :y2="rateY(tick)" class="trend-grid-line"/><text x="38" :y="rateY(tick)+4" text-anchor="end">{{number(tick)}}%</text></g><path :d="line(rows,'aboveRate',100)" fill="none" stroke="#087f6b" class="trend-data-line"/><path v-if="showComparison" :d="line(comparisonRows,'aboveRate',100)" fill="none" stroke="#4c91ed" class="trend-data-line"/><g v-if="showComparison"><circle v-for="point in metricMarkers(comparisonRows,'aboveRate',100)" :key="point.key" :cx="point.x" :cy="point.y" r="3" fill="#4c91ed" data-trend-period="previous" class="trend-data-point" data-trend-tip tabindex="0"><desc>{{point.label}}</desc></circle></g><circle v-for="point in metricMarkers(rows,'aboveRate',100)" :key="point.key" :cx="point.x" :cy="point.y" r="3" fill="#087f6b" data-trend-period="current" class="trend-data-point" data-trend-tip tabindex="0"><desc>{{point.label}}</desc></circle><text v-for="tick in axisTicksFor(plotWidths.rate)" :key="tick.key" :x="tick.x" y="213" text-anchor="middle">{{tick.label}}</text><line v-if="chartTooltip?.plot==='rate'" :x1="x(chartTooltip.index,rows.length,plotWidths.rate)" :x2="x(chartTooltip.index,rows.length,plotWidths.rate)" y1="20" y2="190" class="trend-hover-guide"/></svg></div>
            <div class="trend-legend"><span><i style="background:#087f6b"></i>{{showComparison?'Kỳ đang chọn':groupingLabel}}</span><span v-if="showComparison"><i style="background:#4c91ed"></i>Kỳ trước</span></div>
            <small>Tỷ lệ thời gian lệch khỏi mốc đã lưu · thấp hơn là gần mốc hơn.</small>
            <div v-if="report.sessionEvolution" class="trend-session-evolution">
              <template v-if="report.sessionEvolution.comparable"><div class="trend-session-values"><span>Phiên đầu<strong>{{number(report.sessionEvolution.firstRate)}}%</strong></span><span>Phiên gần nhất<strong>{{number(report.sessionEvolution.latestRate)}}%</strong></span></div><p>{{evolutionLabel}} · {{report.sessionEvolution.sessionCount}} phiên cùng mốc.</p></template>
              <p v-else>{{report.sessionEvolution.reason}}</p>
            </div>
          </article>
</teleport>
          <teleport to="body" :disabled="expandedChart!=='events'">
<article id="trend-events" class="trend-chart-card" :class="{'trend-chart-expanded':expandedChart==='events'}" :role="expandedChart==='events'?'dialog':null" :aria-modal="expandedChart==='events'?'true':null" @pointerover="expandedChart==='events'&&chartPointerOver($event)" @pointermove="expandedChart==='events'&&chartPointerMove($event)" @pointerout="expandedChart==='events'&&chartPointerOut($event)" @focusin="expandedChart==='events'&&chartFocus($event)" @focusout="expandedChart==='events'&&hideChartTooltip($event)" @click="expandedChart==='events'&&chartClick($event)"><div class="trend-chart-heading"><div><h3>Lệch kéo dài trên giờ có metric hợp lệ</h3></div><b>{{number(report.current.totals.eventRate)}}</b><button type="button" class="chart-expand-button trend-chart-expand" @click="toggleExpandedChart('events',$event)" :aria-label="expandedChart==='events'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="expandedChart==='events'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="expandedChart==='events'?'M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4':'M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4'"/></svg></button></div>
            <div ref="eventsPlot" data-trend-plot="events" class="trend-svg-wrap trend-line-plot"><svg :viewBox="'0 0 '+plotWidths.events+' 220'" role="img" aria-label="Sự kiện lệch kéo dài trên giờ"><g v-for="tick in [0,eventLimit/2,eventLimit]" :key="tick"><line x1="48" :y1="y(tick,eventLimit)" :x2="plotWidths.events-20" :y2="y(tick,eventLimit)" class="trend-grid-line"/><text x="38" :y="y(tick,eventLimit)+4" text-anchor="end">{{number(tick)}}</text></g><rect v-for="row in rows.filter(r=>r.eventRate>0)" :key="row.key" :x="x(rows.indexOf(row),rows.length,plotWidths.events)-eventBarWidth/2" :y="y(row.eventRate,eventLimit)" :width="eventBarWidth" :height="190-y(row.eventRate,eventLimit)" rx="4" fill="#4965c7" data-trend-tip tabindex="0"><desc>{{rowLabel(row,rows.indexOf(row))}} · {{row.eventCount}} sự kiện · {{time(row.metricMs)}} có metric hợp lệ · {{number(row.eventRate)}}/giờ</desc></rect><text v-for="tick in axisTicksFor(plotWidths.events)" :key="tick.key" :x="tick.x" y="213" text-anchor="middle">{{tick.label}}</text><line v-if="chartTooltip?.plot==='events'" :x1="x(chartTooltip.index,rows.length,plotWidths.events)" :x2="x(chartTooltip.index,rows.length,plotWidths.events)" y1="20" y2="190" class="trend-hover-guide"/></svg></div>
            <div class="trend-legend"><span><i style="background:#4965c7"></i>Sự kiện / giờ có metric hợp lệ</span></div>
            <small v-if="report.current.totals.metricMs>0&&report.current.totals.eventCount===0">Chưa có sự kiện lệch kéo dài đã lưu trong khoảng này.</small>
            <small v-else-if="report.current.totals.metricMs===0">Chưa có thời gian đo theo mốc để tính sự kiện / giờ.</small>
            <div class="trend-session-evolution"><div class="trend-session-values"><span>Đợt kéo dài<strong>{{report.current.totals.eventCountKnown===false?'—':number(report.current.totals.eventCount)}}</strong></span><span>Đợt lệch lâu nhất<strong>{{time(habits?.longestBoutMs)}}</strong></span></div><p>Trong khoảng thời gian đang chọn.</p></div>
          </article>
</teleport>
        </div>
        <teleport to="body" :disabled="expandedChart!=='angles'">
<article id="trend-angles" class="trend-chart-card" :class="{'trend-chart-expanded':expandedChart==='angles'}" :role="expandedChart==='angles'?'dialog':null" :aria-modal="expandedChart==='angles'?'true':null" @pointerover="expandedChart==='angles'&&chartPointerOver($event)" @pointermove="expandedChart==='angles'&&chartPointerMove($event)" @pointerout="expandedChart==='angles'&&chartPointerOut($event)" @focusin="expandedChart==='angles'&&chartFocus($event)" @focusout="expandedChart==='angles'&&hideChartTooltip($event)" @click="expandedChart==='angles'&&chartClick($event)"><div class="trend-chart-heading"><div><h3>Dáng ngồi qua các phiên</h3></div><span class="trend-count">{{rows.filter(row=>row.sessionCount).length}} {{filters.grouping==='session'?'phiên':filters.grouping==='day'?'ngày':'tuần'}}</span><button type="button" class="chart-expand-button trend-chart-expand" @click="toggleExpandedChart('angles',$event)" :aria-label="expandedChart==='angles'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="expandedChart==='angles'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="expandedChart==='angles'?'M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4':'M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4'"/></svg></button></div>
          <div v-if="postureSessionIndex===''" ref="anglesPlot" data-trend-plot="angles" class="trend-svg-wrap trend-line-plot"><svg :viewBox="'0 0 '+plotWidths.angles+' 220'" role="img" aria-label="Góc trung bình qua các phiên đã lưu"><g v-for="tick in [-angleLimit,-angleLimit/2,0,angleLimit/2,angleLimit]" :key="tick"><line x1="48" :y1="angleY(tick)" :x2="plotWidths.angles-20" :y2="angleY(tick)" class="trend-grid-line"/><text x="38" :y="angleY(tick)+4" text-anchor="end">{{tick}}°</text></g><g v-for="index in series" :key="index"><path :d="angleLine(index)" fill="none" :stroke="colors[index]" class="trend-data-line"/><circle v-for="point in angleMarkers(index)" :key="point.key" :cx="point.x" :cy="angleY(point.value)" r="3" :fill="colors[index]" class="trend-data-point" data-trend-tip tabindex="0"><desc>{{point.label}} · {{names[index]}}: {{number(point.value)}}°</desc></circle></g><text v-for="tick in axisTicksFor(plotWidths.angles)" :key="tick.key" :x="tick.x" y="213" text-anchor="middle">{{tick.label}}</text><line v-if="chartTooltip?.plot==='angles'" :x1="x(chartTooltip.index,rows.length,plotWidths.angles)" :x2="x(chartTooltip.index,rows.length,plotWidths.angles)" y1="20" y2="190" class="trend-hover-guide"/></svg></div>
          <template v-else><div v-if="selectedPostureSession?.timeline?.length" class="trend-svg-wrap trend-line-plot"><svg :viewBox="'0 0 '+plotWidths.angles+' 220'" role="img" aria-label="Diễn biến dáng ngồi trong phiên"><g v-for="tick in [-angleLimit,0,angleLimit]" :key="tick"><line x1="48" :y1="angleY(tick)" :x2="plotWidths.angles-20" :y2="angleY(tick)" class="trend-grid-line"/><text x="38" :y="angleY(tick)+4" text-anchor="end">{{tick}}°</text></g><g v-for="index in series" :key="index"><path :d="postureTimelineLine(index)" fill="none" :stroke="colors[index]" class="trend-data-line"/><circle v-for="point in postureTimelinePoints(index)" :key="point.key" :cx="point.x" :cy="angleY(point.value)" r="3" :fill="colors[index]" data-trend-tip tabindex="0"><desc>{{names[index]}} · {{time(point.fromMs)}} – {{time(point.toMs)}}: {{number(point.value)}}°</desc></circle></g><text x="48" y="213">Bắt đầu</text><text :x="plotWidths.angles-20" y="213" text-anchor="end">{{time(selectedPostureSession.timeline.at(-1).toMs)}}</text></svg></div><div v-else class="trend-empty small">Phiên này chưa lưu diễn biến theo thời gian.</div></template>
          <label class="trend-posture-select">Xem dáng ngồi<select v-model="postureSessionIndex"><option value="">Trung bình qua các phiên</option><option v-for="(session,index) in report.postureSessions||[]" :key="index" :value="String(index)">Trong phiên · {{stamp(session.start)}}</option></select></label>
          <small>Góc bốn vùng lưng và góc giữa các vùng. Diễn biến trong phiên là các khoảng tổng hợp theo thời gian; khoảng thiếu dữ liệu không được nối.</small>
          <div class="trend-series trend-line-legend" role="group" aria-label="Chọn góc phân tích"><button v-for="(name,index) in names" :key="name" :style="{'--series-color':colors[index]}" :class="{active:series.includes(index)}" :aria-pressed="series.includes(index)" @click="toggleSeries(index)"><i :style="{background:colors[index]}"></i>{{name}}</button></div>
          <small v-if="filters.grouping==='session'&&rows.length===1">1 phiên đã lưu · Thêm phiên để so sánh xu hướng.</small>
          <div class="trend-table-scroll"><table class="trend-table angle-stats"><thead><tr><th>Góc</th><th>Trung bình</th><th>Trung vị ≈</th><th>Min / Max</th><th>σ tròn</th><th>Biên độ</th><th>|Lệch mốc| TB</th></tr></thead><tbody><tr v-for="index in series" :key="index"><td>{{names[index]}}</td><td>{{number(report.current.totals.angles[index].mean)}}°</td><td>{{number(report.current.totals.angles[index].median)}}°</td><td>{{number(report.current.totals.angles[index].min)}} / {{number(report.current.totals.angles[index].max)}}°</td><td>{{number(report.current.totals.angles[index].standardDeviation)}}°</td><td>{{number(report.current.totals.angles[index].amplitude)}}°</td><td>{{number(report.current.totals.angles[index].absoluteDeviation)}}°</td></tr></tbody></table></div><small>— Chưa đủ dữ liệu · Trung vị xấp xỉ theo khoảng 1°</small>
        </article>
</teleport>
        <teleport to="body" :disabled="expandedChart!=='vibration'">
<article id="trend-vibration" class="trend-chart-card" :class="{'trend-chart-expanded':expandedChart==='vibration'}" :role="expandedChart==='vibration'?'dialog':null" :aria-modal="expandedChart==='vibration'?'true':null" @pointerover="expandedChart==='vibration'&&chartPointerOver($event)" @pointermove="expandedChart==='vibration'&&chartPointerMove($event)" @pointerout="expandedChart==='vibration'&&chartPointerOut($event)" @focusin="expandedChart==='vibration'&&chartFocus($event)" @focusout="expandedChart==='vibration'&&hideChartTooltip($event)" @click="expandedChart==='vibration'&&chartClick($event)"><div class="trend-chart-heading"><div><h3>Trước và sau rung tự động</h3></div><span class="trend-count">{{report.vibration.items.length}} lần ghi nhận · {{report.vibration.eligibleCount}} đủ dữ liệu</span><button type="button" class="chart-expand-button trend-chart-expand" @click="toggleExpandedChart('vibration',$event)" :aria-label="expandedChart==='vibration'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="expandedChart==='vibration'?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="expandedChart==='vibration'?'M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4':'M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4'"/></svg></button></div><p v-if="report.vibration.items.length">So sánh 10 giây trước và 10 giây sau khi rung xong</p>
          <div v-if="!report.vibration.items.length" class="trend-empty small"><h3>Chưa có lần rung nào trong các phiên đang chọn</h3><p>{{preview?'Tạo phiên mẫu để xem phản hồi trước và sau nhắc rung.':'Các lần nhắc rung sẽ hiện sau khi kết thúc và lưu phiên.'}}</p><button v-if="preview" class="secondary" :disabled="preview.generating" @click="generateHistory">Tạo phiên Demo có nhắc rung</button></div>
          <template v-else><div class="trend-vibration-summary"><div><span>Độ lệch trước</span><b>{{number(report.vibration.before)}}°</b></div><div><span>Độ lệch sau</span><b>{{number(report.vibration.after)}}°</b></div><div><span>Sau − trước</span><b>{{number(report.vibration.delta)}}°</b></div><div><span>Bị loại</span><b>{{report.vibration.excludedCount}}</b></div></div><div class="trend-distribution"><span>Giảm lệch: {{report.vibration.distribution.decreased}}</span><span>Gần như không đổi: {{report.vibration.distribution.unchanged}}</span><span>Tăng lệch: {{report.vibration.distribution.increased}}</span></div>
          <div v-if="report.vibration.eligibleCount" class="trend-before-after"><label v-for="key in ['before','after']" :key="key"><span>{{key==='before'?'Trước rung':'Sau rung'}}</span><i :style="{width:(report.vibration[key]/Math.max(1,report.vibration.before,report.vibration.after)*75)+'%'}"></i><b>{{number(report.vibration[key])}}°</b></label></div>
          <label class="trend-event-select">Chọn sự kiện<select v-model="eventKey" @change="loadEvent"><option value="">Xem một sự kiện</option><option v-for="item in report.vibration.items" :key="item.sessionId+item.id" :value="item.sessionId+'|'+item.id">{{stamp(item.at)}}{{item.simulated?' · Giả lập':''}} · {{item.eligible?'Đủ điều kiện':item.reason}}</option></select></label></template>
          <p v-if="detailLoading" role="status">Đang đọc chi tiết sự kiện…</p><p v-if="detailError" class="trend-error" role="alert">{{detailError}}</p>
          <div v-if="selectedEvent"><p>{{selectedEvent.eligible?'Đủ hai cửa sổ hợp lệ.':selectedEvent.reason}} · {{selectedEvent.simulated?'Nhắc rung giả lập':selectedEvent.timestampQuality==='confirmed'?'Đã xác nhận rung':selectedEvent.timestampQuality==='trigger_only'?'Mốc kích hoạt · chưa xác nhận rung':'Thiếu thời điểm rung'}}</p><div v-if="selectedEvent.series.length" class="trend-svg-wrap"><svg viewBox="0 0 720 220" role="img" aria-label="Độ lệch xung quanh sự kiện rung"><line :x1="eventX(0)" y1="15" :x2="eventX(0)" y2="190" stroke="#be7020" stroke-dasharray="4 4"/><path :d="eventLine()" fill="none" stroke="#087f6b" stroke-width="2.5"/><text :x="eventX(0)+6" y="25">Mốc rung</text><text x="48" y="212">−10 giây</text><text x="650" y="212">+{{number(10+(selectedEvent.afterStartsSeconds??0.5))}} giây</text></svg></div></div>

        </article>
</teleport>
        <article id="trend-insights" class="trend-chart-card trend-ai-card" aria-label="Đánh giá từ AI">
          <div class="trend-chart-heading"><h3>Đánh giá từ AI</h3></div>
          <div v-if="aiLoading" class="trend-ai-status" role="status"><i></i>{{aiJobId?'AI đang phân tích và tổng hợp nhận xét. Bạn có thể tiếp tục xem biểu đồ trong lúc chờ…':'Đang xem lại các phiên của bạn…'}}</div>
          <div v-else-if="aiState==='waiting'" class="trend-ai-status" role="status">{{aiRetryScheduled?'Đang chờ lượt đánh giá. Web sẽ tự thử lại một lần sau '+aiWaitSeconds+' giây.':'Đang chờ lượt đánh giá.'}}<button v-if="!aiRetryScheduled" class="secondary" :disabled="aiWaitSeconds>0" @click="loadAi(false,true)">{{aiWaitSeconds>0?'Thử lại sau '+aiWaitSeconds+' giây':'Thử lại'}}</button></div>
          <div v-else-if="aiError" class="trend-ai-status" role="alert">{{aiError}}<button class="secondary" :disabled="aiWaitSeconds>0" @click="loadAi(false,true)">{{aiWaitSeconds>0?'Thử lại sau '+aiWaitSeconds+' giây':'Thử lại'}}</button></div>
          <template v-if="aiResult">
            <p v-if="aiPrevious" class="trend-ai-status">Đánh giá đã lưu · {{day(aiPrevious.range.from)}} – {{day(aiPrevious.range.to-1)}}. Kết quả mới chưa hoàn tất.</p>
            <p class="trend-ai-overview">{{aiResult.overview}}</p>
            <h4>Điểm bạn cần chú ý</h4>
            <div class="trend-ai-attention">
              <section v-for="(item,index) in aiResult.attention" :key="index" :aria-label="item.title">
                <div class="trend-ai-copy">
                  <div class="trend-ai-item-heading"><span class="trend-ai-number" aria-hidden="true">{{String(index+1).padStart(2,'0')}}</span><h5>{{item.title}}</h5></div>
                  <p>{{item.text}}</p>
                  <a v-if="item.chart" class="trend-ai-chart-link" :href="'#trend-'+item.chart.id">Xem biểu đồ · {{item.chart.label}} <span aria-hidden="true">↗</span></a>
                </div>
                <div v-if="item.evidence.length" class="trend-evidence-block"><p v-if="item.evidence.some(fact=>/^(postureRegionChange|sessionRegionChange)/.test(fact.id))" class="trend-evidence-hint">So với phiên đầu: âm là gần mốc hơn, dương là xa mốc hơn.</p><dl class="trend-ai-evidence">
                  <div v-for="fact in item.evidence" :key="fact.id"><dt><strong>{{evidenceTitle(fact)}}</strong><small v-if="evidenceDescription(fact)">{{evidenceDescription(fact)}}</small></dt><dd><span>{{fact.unit==='ms'?time(fact.value):number(fact.value)}}</span><small v-if="fact.unit!=='ms'">{{fact.unit}}</small></dd></div>
                </dl></div>
              </section>
            </div>
            <div class="trend-ai-reminders"><h4>Nhắc nhỏ cho lần học tới</h4><ul><li v-for="(reminder,index) in aiResult.reminders" :key="index">{{reminder}}</li></ul></div>
          </template>
          <p v-else-if="!aiLoading&&!aiError&&aiState!=='waiting'" class="trend-ai-status">{{aiState==='not_configured'||aiState==='disabled'?'Nhận xét AI chưa được bật.':'AI sẽ nhận xét từ các phiên đang chọn.'}}</p>
          <div v-if="aiError&&!aiResult&&visibleInsights.length" class="trend-insights">
            <div><h4>Tóm tắt từ thống kê phiên</h4><p v-for="item in visibleInsights" :key="item.text">{{insightText(item.text)}}</p></div>
          </div>
        </article>
        <article id="trend-details" class="trend-chart-card"><div class="trend-chart-heading"><div><h3>Bảng tổng hợp</h3></div><button class="secondary" @click="descending=!descending">{{descending?'Mới nhất ↓':'Cũ nhất ↑'}}</button></div><div class="trend-table-scroll"><table class="trend-table"><thead><tr><th>Khoảng thời gian</th><th>Phiên</th><th>Hợp lệ</th><th>Thiếu / lỗi</th><th>Vượt ngưỡng</th><th>Tỷ lệ</th><th>Sự kiện / giờ</th><th>Nguồn thống kê</th></tr></thead><tbody><tr v-for="row in pagedRows" :key="row.key"><td><a v-if="filters.grouping==='session'&&!preview" :href="'./history?session='+encodeURIComponent(row.key)">{{stamp(row.start)}} ↗</a><span v-else>{{filters.grouping==='session'?stamp(row.start):row.label}}</span></td><td>{{row.sessionCount||'—'}}</td><td>{{row.sessionCount?time(row.validMs):'—'}}</td><td>{{row.sessionCount?time(row.invalidMs):'—'}}</td><td>{{time(row.aboveMs)}}</td><td>{{number(row.aboveRate)}}%</td><td>{{number(row.eventRate)}}</td><td>{{row.provenance.includes('accepted_telemetry')?'Mẫu đo':row.sessionCount?'Tổng kết phiên':'Không có dữ liệu'}}</td></tr></tbody></table></div><div class="trend-pagination"><button class="secondary" :disabled="page<=1" @click="page--">Trước</button><span>{{page}} / {{Math.max(1,Math.ceil(rows.length/12))}}</span><button class="secondary" :disabled="page*12>=rows.length" @click="page++">Sau</button></div>

        </article>
      </template>
    </template>
  </template>
  <teleport to="body"><div v-if="expandedChart" class="trend-chart-backdrop" @click="closeExpandedChart"></div></teleport>
  <teleport to="body"><transition name="trend-tooltip"><aside v-if="chartTooltip" :id="chartTooltipId" ref="chartTooltipElement" class="trend-chart-tooltip" role="tooltip" :style="{left:chartTooltip.x+'px',top:chartTooltip.y+'px'}"><strong>{{chartTooltip.title}}</strong><div v-for="(item,index) in chartTooltip.items" :key="index" class="trend-tooltip-row"><span><i v-if="item.color" :style="{background:item.color}"></i>{{item.label}}</span><b v-if="item.value">{{item.value}}</b></div></aside></transition></teleport>
</section>
</template>
<script>
export default {
  props:{compact:Boolean,preview:{type:Object,default:null},accountUid:String,accountDevice:String},
  emits:['generate-history'],
  data(){return {loading:false,error:'',report:null,aiViewKey:"",aiJobId:null,aiPrevious:null,chartTooltip:null,expandedChart:null,expandedChartTrigger:null,expandedChartOverflow:'',chartTooltipId:'trend-tooltip-'+Math.random().toString(36).slice(2),aiLoading:false,aiError:'',aiState:'idle',aiResult:null,aiInput:null,aiRetryAt:0,aiNow:Date.now(),aiRetryScheduled:false,aiAutoAttempts:0,lastHistoryGeneration:this.preview?.generation||0,filters:{preset:this.preview?'all':'7d',source:'real',grouping:'session',from:'',to:'',group:'',session_id:'',completed_only:'1'},page:1,descending:true,
    presets:[['today','Hôm nay'],['7d','7 ngày'],['30d','30 ngày'],['week','Tuần này'],['lastweek','Tuần trước'],['session','Một phiên'],['all','Tất cả'],['custom','Tùy chọn']],
    plotWidths:{rate:720,events:720,angles:720},durationMode:'duration',distributionLabels:['<5°','5–<10°','10–<15°','15–<20°','20–<25°','≥25°'],distributionColors:['#4a9880','#71ad9b','#a2c4ad','#d7bc7e','#d6a365','#ca8655'],
    postureSessionIndex:'',series:[0,1,2,3],names:['P1','P2','P3','P4','P1–P2','P2–P3','P3–P4'],colors:['#087f6b','#4965c7','#be7020','#8f52a3','#c05b58','#28788e','#698343'],eventKey:'',detail:null,detailLoading:false,detailError:''};},
  computed:{
    evolutionLabel(){const trend=this.report?.sessionEvolution;return {decreased:'Tỷ lệ lệch giảm',increased:'Tỷ lệ lệch tăng',unchanged:'Tỷ lệ lệch gần như tương đương'}[trend?.direction]||'Chưa đủ dữ liệu so sánh';},
    selectedPostureSession(){return this.postureSessionIndex===''?null:this.report?.postureSessions?.[Number(this.postureSessionIndex)];},
    missingDevice(){return !!this.accountUid && !this.accountDevice && !this.preview;},
    aiWaitSeconds(){return Math.max(0,Math.ceil((this.aiRetryAt-this.aiNow)/1000));},
    visibleInsights(){
      const items=this.report?.insights||[];
      const priority=['exceedance','duration','bouts','angles','vibration','comparison','details'];
      return items.filter(item=>item.target!=='exceedance'||this.report.current.totals.metricMs>0).sort((a,b)=>priority.indexOf(a.target)-priority.indexOf(b.target)).slice(0,this.compact?2:4);
    },
    habits(){return this.report?.current.habits;},
    habitSessions(){return this.habits?.sessions.slice(-30)||[];},
    durationLimit(){return Math.max(1,...this.habitSessions.map(item=>(this.durationMode==='duration'?item.elapsedMs:item.longestBoutMs||0)/60000))*1.1;},
    durationBarWidth(){return Math.min(36,440/Math.max(1,this.habitSessions.length));},
    habitAxisTicks(){return this.habitSessions.flatMap((item,index)=>this.habitSessions.length<=6||index===this.habitSessions.length-1||index%Math.ceil(this.habitSessions.length/5)===0?[{key:item.id,x:this.x(index,this.habitSessions.length),label:'Phiên '+(index+1+Math.max(0,this.habits.sessions.length-30))}]:[]);},
    donutSlices(){let offset=0;const total=this.report.current.totals.elapsedMs;return this.habits.composition.filter(item=>item.ms>0).map(item=>{const length=total>0?item.ms/total*452.39:0,slice={...item,length,offset,percent:total>0?item.ms/total*100:0};offset+=length;return slice;});},
    distributionLimit(){return Math.max(1,...(this.habits?.distribution?.binsMs||[]).map(ms=>ms/60000))*1.1;},
    regionDeviations(){return this.report.current.totals.angles.slice(0,4).map((angle,index)=>({name:['P1 · Lưng trên','P2 · Giữa trên','P3 · Giữa dưới','P4 · Lưng dưới'][index],value:angle.absoluteDeviation,coverageMs:angle.referenceWeightMs||0,color:this.colors[index]}));},
    regionLimit(){return Math.max(1,...this.regionDeviations.map(item=>item.value||0));},
    rows(){return this.report?.current.rows||[];},pagedRows(){const rows=this.descending?[...this.rows].reverse():this.rows;return rows.slice((this.page-1)*12,this.page*12);},
    eventLimit(){return Math.max(1,...this.rows.map(row=>row.eventRate||0))*1.1;},
    eventBarWidth(){return Math.min(32,Math.max(0,this.plotWidths.events-68)/Math.max(1,this.rows.length)*0.55);},
    groupingLabel(){return {session:'Theo phiên',day:'Theo ngày',week:'Theo tuần'}[this.filters.grouping];},
    comparisonRows(){const shift=this.report.range.from-this.report.range.previousFrom;return this.rows.map(row=>this.report.previous.rows.find(previous=>Date.parse(previous.key)===Date.parse(row.key)-shift)||{key:row.key,aboveRate:null});},
    showComparison(){return this.filters.grouping!=='session'&&this.report?.comparison.comparable&&this.comparisonRows.some(row=>row.aboveRate!==null);},
    rateBounds(){const values=[...this.rows,...(this.showComparison?this.comparisonRows:[])].map(row=>row.aboveRate).filter(Number.isFinite);return values.length?{min:Math.max(0,Math.floor(Math.min(...values)/5)*5-5),max:Math.min(100,Math.ceil(Math.max(...values)/5)*5+5)}:{min:0,max:100};},
    rateTicks(){const {min,max}=this.rateBounds,step=Math.max(5,Math.ceil((max-min)/20)*5);const ticks=[];for(let value=min;value<=max;value+=step)ticks.push(value);if(ticks.at(-1)!==max)ticks.push(max);return ticks;},
    angleLimit(){return Math.max(10,Math.ceil(Math.max(0,...(this.selectedPostureSession?.timeline||this.rows).flatMap(row=>this.series.map(i=>Math.abs(row.angles[i]?.mean||0))))/10)*10);},
    selectedEvent(){return this.detail?.vibration.items.find(item=>item.id===this.eventKey.split('|')[1])||null;}
  },
  watch:{report(){this.hideChartTooltip();this.$nextTick(()=>{this.observePlots();this.revealChartCards();});},
    // Loading removes the SVGs from the DOM. Observe their replacements after
    // rendering, even if the report watcher ran while the AI cache key was awaiting.
    loading(value){if(!value)this.$nextTick(()=>{this.observePlots();this.revealChartCards();});},
    durationMode(){this.hideChartTooltip();},series(){this.hideChartTooltip();},selectedEvent(){this.hideChartTooltip();},'preview.sessions'(){
    if(this.preview.generation!==this.lastHistoryGeneration){this.lastHistoryGeneration=this.preview.generation;this.selectGeneratedHistory();}
    this.load(false,true);
  }},
  mounted(){try{this.aiMemoryScope=localStorage.getItem('spt.ai.memory.scope');if(!this.aiMemoryScope){this.aiMemoryScope=crypto.randomUUID();localStorage.setItem('spt.ai.memory.scope',this.aiMemoryScope);}}catch{this.aiMemoryScope=crypto.randomUUID();}this.restoreAnalysisFilters();this.aiClock=setInterval(()=>{this.aiNow=Date.now();},1000);this.chartViewportChanged=()=>{if(this.chartTooltip&&this.chartTooltipTarget===document.activeElement)this.showMarkTooltip(this.chartTooltipTarget);else this.hideChartTooltip();};this.chartOutside=event=>{if(this.chartTooltip&&!this.chartContains(event.target))this.hideChartTooltip();};this.expandedChartKeydown=event=>{if(event.key==='Escape'&&this.expandedChart){event.preventDefault();event.stopPropagation();this.closeExpandedChart();}};window.addEventListener('scroll',this.chartViewportChanged,true);window.addEventListener('resize',this.chartViewportChanged);document.addEventListener('pointerdown',this.chartOutside);document.addEventListener('keydown',this.expandedChartKeydown,true);this.load();},
  beforeUnmount(){this.closeExpandedChart(false);this.hideChartTooltip();window.removeEventListener('scroll',this.chartViewportChanged,true);window.removeEventListener('resize',this.chartViewportChanged);document.removeEventListener('pointerdown',this.chartOutside);document.removeEventListener('keydown',this.expandedChartKeydown,true);this.chartRevealObserver?.disconnect();clearInterval(this.aiClock);clearTimeout(this.aiPollTimer);clearTimeout(this.aiRetryTimer);clearTimeout(this.aiDebounceTimer);this.plotObserver?.disconnect();this.reportAbort?.abort();this.detailAbort?.abort();this.aiAbort?.abort();},
  methods:{
    evidenceTitle(fact){const match=/^(referenceDeviation|postureRegionChange|sessionRegionChange|angleVariation)([0-3])$/.exec(fact.id);return match?['Lưng trên','Giữa lưng trên','Giữa lưng dưới','Lưng dưới'][Number(match[2])]:fact.label.split(' · ')[0];},
    evidenceDescription(fact){if(/^referenceDeviation[0-3]$/.test(fact.id))return 'Lệch trung bình so với mốc';if(/^(postureRegionChange|sessionRegionChange)[0-3]$/.test(fact.id))return 'Phiên gần nhất so với phiên đầu';if(/^angleVariation[0-3]$/.test(fact.id))return 'Mức thay đổi góc';return fact.label.includes(' · ')?fact.label.split(' · ').slice(1).join(' · '):'';},
    toggleExpandedChart(id,event){if(this.expandedChart===id)return this.closeExpandedChart();this.hideChartTooltip();this.expandedChartTrigger=event.currentTarget;this.expandedChartOverflow=document.body.style.overflow;this.expandedChart=id;document.body.style.overflow='hidden';this.$nextTick(()=>this.expandedChartTrigger?.focus());},
    closeExpandedChart(restoreFocus=true){if(!this.expandedChart)return;this.hideChartTooltip();this.expandedChart=null;document.body.style.overflow=this.expandedChartOverflow;const trigger=this.expandedChartTrigger;this.expandedChartTrigger=null;if(restoreFocus)this.$nextTick(()=>trigger?.focus());},
    readSessionValue(key){if(this.accountUid)return null;try{return JSON.parse(sessionStorage.getItem(key)||'null');}catch{return null;}},
    writeSessionValue(key,value){if(this.accountUid)return;try{sessionStorage.setItem(key,JSON.stringify(value));}catch{}},
    historyFetch(route, options={}) {
      return fetch(this.accountUid?'/spt/account/api/v1/reports/trends'+route:'/spt/analytics'+route,
        this.accountUid?{...options,headers:{...options.headers,'X-SPT-Account':this.accountUid},cache:'no-store'}:options);
    },
    aiScope(){return this.preview?'demo:'+this.aiMemoryScope:'history';},
    restoreAnalysisFilters(){if(this.compact)return;const saved=this.readSessionValue('spt.analysis.filters.v1')?.[this.aiScope()];if(saved&&typeof saved==='object'){for(const key of Object.keys(this.filters))if(typeof saved[key]==='string')this.filters[key]=saved[key];}},
    saveAnalysisFilters(){if(this.compact)return;const saved=this.readSessionValue('spt.analysis.filters.v1')||{};saved[this.aiScope()]={...this.filters};this.writeSessionValue('spt.analysis.filters.v1',saved);},
    async analysisViewKey(report){
      // Signed-in reports use only server-side storage, scoped to the account.
      if(this.accountUid)return '';
      if(report.analysisKey)return this.aiScope()+':'+report.analysisKey;
      const value=JSON.stringify([report.source,report.deviceId,report.grouping,report.current,report.previous,report.comparison,report.groups,report.vibration]);
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return this.aiScope()+':'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    },
    rememberAnalysis(body){
      if(!this.aiViewKey)return;const saved=this.readSessionValue('spt.ai.views.v1')||{};
      saved[this.aiViewKey]={at:Date.now(),body:{...body,...(body.status==='processing'?{startedAt:body.startedAt||this.aiPollStarted}:{}),...(body.status==='waiting'?{retryAt:body.retryAt||Date.now()+(body.retryAfter||60)*1000}:{})}};
      const entries=Object.entries(saved).filter(([,entry])=>entry?.body&&Date.now()-entry.at<86400000).sort((a,b)=>b[1].at-a[1].at).slice(0,12);
      this.writeSessionValue('spt.ai.views.v1',Object.fromEntries(entries));
    },
    restoreAnalysis(){
      if(!this.aiViewKey)return false;
      const saved=this.readSessionValue('spt.ai.views.v1')?.[this.aiViewKey];if(!saved?.body||Date.now()-saved.at>86400000)return false;
      const body=saved.body;this.aiState=body.status;
      if(body.status==='ready'&&body.feedback){this.aiResult=body.feedback;this.aiLoading=false;return true;}
      if(body.status==='processing'&&body.jobId&&Date.now()-(body.startedAt||saved.at)<660000){this.aiJobId=body.jobId;this.aiPollStarted=body.startedAt||saved.at;this.aiLoading=true;this.aiPollTimer=setTimeout(()=>void this.loadAi(true),100);return true;}
      if(body.status==='failed'){
        this.aiError=body.error?.message||'Chưa nhận được đánh giá AI. Bạn thử lại nhé.';
        this.aiRetryAt=body.retryAt||0;
        if(body.previous){this.aiResult=body.previous.feedback;this.aiPrevious=body.previous;}
        return true;
      }
      if(body.status==='waiting'&&body.retryAt>Date.now()){
        this.aiRetryAt=body.retryAt;this.aiNow=Date.now();this.aiRetryScheduled=false;this.aiAutoAttempts=1;return true;
      }
      return false;
    },
    revealChartCards(){
      if(!('IntersectionObserver' in window)||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
      if(!this.chartRevealObserver){this.chartRevealSeen=new WeakSet();this.chartRevealObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){entry.target.classList.remove('trend-reveal-pending');entry.target.classList.add('trend-revealed');this.chartRevealObserver.unobserve(entry.target);}},{threshold:0,rootMargin:'0px 0px -24px 0px'});}
      this.$el.querySelectorAll('.trend-chart-card,.trend-kpi,.trend-habit-stats>article').forEach((card,index)=>{if(this.chartRevealSeen.has(card))return;this.chartRevealSeen.add(card);card.style.setProperty('--trend-reveal-delay',Math.min(index%4*40,120)+'ms');card.classList.add('trend-reveal-pending');this.chartRevealObserver.observe(card);});
    },
    chartContains(target){return Boolean(target&&(this.$el.contains(target)||this.expandedChart&&target.closest?.('.trend-chart-expanded')));},
    chartMark(event){const target=event.target?.closest?.('[data-trend-tip]');return target&&this.chartContains(target)?target:null;},
    showChartTooltip(target,content,event){
      if(!content?.items?.length)return;
      if(this.chartTooltipTarget!==target){this.chartTooltipTarget?.removeAttribute('aria-describedby');this.chartTooltipTarget?.removeAttribute('data-tip-active');this.chartTooltipTarget=target;target.setAttribute('aria-describedby',this.chartTooltipId);target.setAttribute('data-tip-active','true');}
      const key=JSON.stringify(content);
      if(this.chartTooltipKey!==key||!this.chartTooltip){this.chartTooltipKey=key;this.chartTooltip={...content,x:12,y:12};}
      const bounds=target.getBoundingClientRect();this.chartTooltipAnchor=event&&Number.isFinite(event.clientX)?{x:event.clientX,y:event.clientY}:{x:bounds.left+bounds.width/2,y:bounds.top+bounds.height/2};
      this.positionChartTooltip();this.$nextTick(()=>this.positionChartTooltip());
    },
    positionChartTooltip(){
      if(!this.chartTooltip||!this.chartTooltipAnchor)return;
      const box=this.$refs.chartTooltipElement,width=box?.offsetWidth||Math.min(310,innerWidth-24),height=box?.offsetHeight||150,{x,y}=this.chartTooltipAnchor;
      // Pointer movement only moves the popup; don't rerender every SVG point.
      if(box){box.style.left=Math.max(12,Math.min(x+16+width>innerWidth-12?x-width-16:x+16,innerWidth-width-12))+'px';box.style.top=Math.max(12,Math.min(y+18+height>innerHeight-12?y-height-14:y+18,innerHeight-height-12))+'px';}
    },
    hideChartTooltip(){this.chartTooltipTarget?.removeAttribute('aria-describedby');this.chartTooltipTarget?.removeAttribute('data-tip-active');this.chartTooltipTarget=null;this.chartTooltipKey=null;this.chartTooltip=null;},
    showMarkTooltip(target,event){
      let description=target.dataset.trendTip||target.querySelector('desc')?.textContent;if(!description)return;
      if(target.dataset.trendPeriod)description=(target.dataset.trendPeriod==='previous'?'Kỳ trước':'Kỳ đang chọn')+' · '+description;
      target.setAttribute('aria-label',description);
      const title=target.closest('.trend-chart-card')?.querySelector('h3')?.textContent||'Thông tin biểu đồ';
      this.showChartTooltip(target,{title,items:description.split(' · ').map(label=>{const match=/^(.+?):\s+(.+)$/.exec(label);return match?{label:match[1],value:match[2]}:{label};})},event);
    },
    showPlotTooltip(plot,event){
      const name=plot.dataset.trendPlot,svg=plot.querySelector('svg'),bounds=svg?.getBoundingClientRect(),width=this.plotWidths[name];
      if(!bounds?.width||!this.rows.length||!width)return;
      const localX=(event.clientX-bounds.left)/bounds.width*width;
      if(localX<48||localX>width-20){this.hideChartTooltip();return;}
      const index=this.rows.length===1?0:Math.max(0,Math.min(this.rows.length-1,Math.round((localX-48)/Math.max(1,width-68)*(this.rows.length-1)))),row=this.rows[index];
      const value=(number,suffix='')=>Number.isFinite(number)?this.number(number)+suffix:'Chưa có dữ liệu';let items=[];
      if(name==='rate'){
        items=[{label:this.showComparison?'Kỳ đang chọn':'Tỷ lệ thời gian ngồi lệch tư thế',value:value(row.aboveRate,'%'),color:this.colors[0]},{label:'Thời gian ngồi lệch tư thế',value:this.time(row.aboveMs)},{label:'Thời gian có dữ liệu so sánh',value:this.time(row.metricMs)}];
        if(this.showComparison)items.push({label:'Kỳ trước',value:value(this.comparisonRows[index]?.aboveRate,'%'),color:'#4c91ed'});
      }else if(name==='angles')items=this.series.map(i=>({label:this.names[i],value:value(row.angles[i]?.mean,'°'),color:this.colors[i]}));
      else if(name==='events')items=[{label:'Số đợt kéo dài mỗi giờ',value:value(row.eventRate,' lần/giờ'),color:'#4965c7'},{label:'Số đợt đã ghi nhận',value:row.eventCountKnown===false?'Chưa có dữ liệu':value(row.eventCount,' lần')},{label:'Thời gian ghi nhận đủ số đo',value:this.time(row.validMs)}];
      const at=Number.isFinite(row.start)?row.start:Date.parse(row.key),title=this.filters.grouping==='session'?this.rowLabel(row,index):Number.isFinite(at)?this.day(at):this.rowLabel(row,index);
      this.showChartTooltip(plot,{title,items,plot:name,index},event);
    },
    chartPointerOver(event){if(event.pointerType==='touch')return;const mark=this.chartMark(event);if(mark&&!mark.closest('[data-trend-plot]'))this.showMarkTooltip(mark,event);},
    chartPointerMove(event){if(event.pointerType==='touch')return;const plot=event.target?.closest?.('[data-trend-plot]');if(plot&&this.chartContains(plot)){this.showPlotTooltip(plot,event);return;}const mark=this.chartMark(event);if(mark)this.showMarkTooltip(mark,event);},
    chartPointerOut(event){if(event.pointerType==='touch')return;const target=this.chartTooltipTarget;if(target===document.activeElement||target&&event.relatedTarget&&target.contains(event.relatedTarget))return;if(target&&target.contains(event.target))this.hideChartTooltip();},
    chartFocus(event){const mark=this.chartMark(event);if(mark)this.showMarkTooltip(mark);},
    chartClick(event){const plot=event.target?.closest?.('[data-trend-plot]');if(plot&&this.chartContains(plot)){this.showPlotTooltip(plot,event);return;}const mark=this.chartMark(event);if(mark)this.showMarkTooltip(mark);else this.hideChartTooltip();},
    observePlots(){
      if(!this.plotObserver)this.plotObserver=new ResizeObserver(entries=>{
        for(const entry of entries){const key=entry.target.dataset.trendPlot,width=Math.round(entry.contentRect.width);if(width>0&&this.plotWidths[key]!==width)this.plotWidths[key]=width;}
      });
      this.plotObserver.disconnect();
      for(const name of ['ratePlot','eventsPlot','anglesPlot'])if(this.$refs[name])this.plotObserver.observe(this.$refs[name]);
    },
    axisTicksFor(width){const spacing=this.filters.grouping==='session'?65:42,maximum=Math.max(2,Math.floor((width-68)/spacing)),step=Math.max(1,Math.ceil((this.rows.length-1)/maximum));return this.rows.flatMap((row,index)=>index%step===0||index===this.rows.length-1?[{key:row.key,x:this.x(index,this.rows.length,width),label:this.shortLabel(row,index)}]:[]);},
    insightText(text){
      return text.replace(this.report.range.label+' · ','').replace(this.report.range.label+': ','').split(' Đây là')[0];
    },
    number(value){return Number.isFinite(value)?value.toLocaleString('vi-VN',{maximumFractionDigits:1}):'—';},
    time(ms){if(!Number.isFinite(ms))return '—';if(ms>=3600000)return this.number(ms/3600000)+' giờ';if(ms>=60000)return this.number(ms/60000)+' phút';return this.number(ms/1000)+' giây';},
    stamp(ms){return Number.isFinite(ms)?new Date(ms).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';},
    day(ms){return Number.isFinite(ms)&&ms>=0?new Date(ms).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—';},
    shortLabel(row,index){if(!row)return '—';if(this.filters.grouping==='session')return 'Phiên '+(index+1);const at=Date.parse(row.key+'T00:00:00+07:00');if(this.filters.grouping==='day'&&['week','lastweek'].includes(this.filters.preset))return ['CN','T2','T3','T4','T5','T6','T7'][new Date(at+7*3600000).getUTCDay()];return new Date(at).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit'});},
    rowLabel(row,index){return this.filters.grouping==='session'?'Phiên '+(index+1)+' · '+this.stamp(row.start):row.label;},
    selectGeneratedHistory(){this.filters.preset='lastweek';this.filters.grouping='day';this.filters.group='';this.filters.session_id='';this.page=1;this.eventKey='';this.detail=null;},
    generateHistory(){this.$emit('generate-history');},
    reloadFilters(){this.page=1;this.eventKey='';this.detail=null;this.load();},
    async load(refresh=false,background=false){
      this.reportAbort?.abort();const abort=this.reportAbort=new AbortController();this.reportPending=true;this.loading=!background;this.error='';
      this.aiAbort?.abort();this.aiLoading=false;this.aiResult=null;this.aiPrevious=null;this.aiJobId=null;this.aiViewKey='';this.aiError='';this.aiState='idle';this.aiInput=null;clearTimeout(this.aiPollTimer);
      clearTimeout(this.aiRetryTimer);clearTimeout(this.aiDebounceTimer);this.aiRetryAt=0;this.aiAutoAttempts=0;this.aiRetryScheduled=false;this.aiJobRecovered=false;
      if(this.missingDevice){this.report=null;this.loading=false;this.reportPending=false;return;}
      try{
        const query=new URLSearchParams({...this.filters,...(refresh?{refresh:'1'}:{}),...(this.accountUid?{device_id:this.accountDevice}:{})});
        const response=await this.historyFetch(this.preview?'/preview':(this.accountUid?'?':'/report?')+query,{signal:abort.signal,cache:'no-store',...(this.preview?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...this.preview,filters:this.filters})}:{})});
        const body=await response.json();if(!response.ok)throw new Error(response.status===401||response.status===403?'Không có quyền đọc lịch sử. Kiểm tra xác thực phía server.':body.error?.message||'Không tải được dữ liệu.');
        if(this.reportAbort===abort){this.report=body;if(!background){this.page=1;this.postureSessionIndex='';}
          if(!this.compact&&body.current.totals.sessionCount>0){
            this.saveAnalysisFilters();const aiFilters={...this.filters,...(refresh?{refresh:'1'}:{}),...(this.accountUid?{device_id:this.accountDevice}:{})};this.aiInput=this.preview?{preview:{sessions:this.preview.sessions,filters:aiFilters,memory_scope:this.aiMemoryScope}}:{filters:aiFilters};
            const key=await this.analysisViewKey(body);if(this.reportAbort!==abort)return;this.aiViewKey=key;
            if(!this.restoreAnalysis())this.aiDebounceTimer=setTimeout(()=>{void this.loadAi(false,refresh);},600);
          }
        }
      }catch(error){if(error.name!=='AbortError'&&this.reportAbort===abort){this.report=null;this.error=error.message||'Không đọc được lịch sử.';}}
      finally{if(this.reportAbort===abort){this.loading=false;this.reportPending=false;}}
    },
    async loadAi(automatic=false,retry=false){
      if(!this.aiInput||Date.now()<this.aiRetryAt)return;
      if(automatic!==true){this.aiAutoAttempts=0;this.aiJobId=null;this.aiPrevious=null;this.aiPollStarted=Date.now();this.aiJobRecovered=false;}clearTimeout(this.aiPollTimer);
      this.aiAbort?.abort();const abort=this.aiAbort=new AbortController(),report=this.report;this.aiLoading=true;this.aiState='loading';this.aiError='';
      try{
        const payload=this.aiJobId?{jobId:this.aiJobId,filters:this.aiInput.filters,...(this.aiInput.preview?{preview:{memory_scope:this.aiMemoryScope}}:{})}:{...this.aiInput,async:true,retry};
        const response=await this.historyFetch('/insights',{method:'POST',headers:{'Content-Type':'application/json'},signal:abort.signal,body:JSON.stringify(payload)});
        const body=await response.json();
        if(this.aiAbort!==abort||this.report!==report)return;
        if(!response.ok){
          // A runtime restart loses in-memory jobs. Re-submit the original
          // filters once so the server can recall or rebuild this assessment.
          if(payload.jobId&&response.status===404&&body.error?.code==='AI_JOB_NOT_FOUND'&&!this.aiJobRecovered){
            this.aiJobRecovered=true;this.aiJobId=null;
            return this.loadAi(true);
          }
          this.aiRetryAt=Date.now()+(response.status===429?60000:5000);
          throw new Error(body.error?.message||'Chưa nhận được nhận xét AI. Bạn thử lại nhé.');
        }
        if(this.aiAbort===abort&&this.report===report){
          this.aiState=body.status;this.rememberAnalysis(body);
          if(body.status==='processing'){
            this.aiJobId=body.jobId;
            if(Date.now()-this.aiPollStarted>660000)throw new Error('Lượt đánh giá kéo dài hơn dự kiến. Bạn thử lại nhé.');
            this.aiPollTimer=setTimeout(()=>{if(this.report===report&&this.aiAbort===abort)void this.loadAi(true);},Math.max(1000,Math.min(10000,(body.pollAfter||2)*1000)));return;
          }
          this.aiJobId=null;
          if(body.status==='failed'){
            if(body.previous){this.aiResult=body.previous.feedback;this.aiPrevious=body.previous;}
            this.aiRetryAt=Date.now()+5000;throw new Error(body.error?.message||'Chưa nhận được đánh giá mới. Bạn thử lại nhé.');
          }
          this.aiResult=body.status==='ready'?body.feedback:null;this.aiPrevious=null;
          if(body.status==='waiting'){
            const delay=Math.max(1000,Math.min(86400000,body.retryAt?body.retryAt-Date.now():(Number(body.retryAfter)||60)*1000));this.aiRetryAt=Date.now()+delay;this.aiNow=Date.now();
            if(this.aiAutoAttempts<1){this.aiAutoAttempts++;this.aiRetryScheduled=true;this.aiRetryTimer=setTimeout(()=>{
              this.aiRetryScheduled=false;if(this.report===report&&this.aiAbort===abort){this.aiRetryAt=0;void this.loadAi(true);}
            },delay+100);}
          }else{this.aiRetryAt=0;this.aiRetryScheduled=false;}
        }
      }catch(error){if(error.name!=='AbortError'&&this.aiAbort===abort&&this.report===report){if(!this.aiPrevious)this.aiResult=null;this.aiJobId=null;this.aiState='failed';this.aiError=error.message||'Chưa nhận được nhận xét AI.';this.rememberAnalysis({status:'failed',error:{message:this.aiError},retryAt:this.aiRetryAt,...(this.aiPrevious?{previous:this.aiPrevious}:{})});}}
      finally{if(this.aiAbort===abort)this.aiLoading=this.aiState==='processing'&&!this.aiError;}
    },
    x(index,count,width=720){const span=Math.max(0,width-68);return count<=1?48+span/2:48+index*span/(count-1);},y(value,limit){return 190-value*170/limit;},angleY(value){return 105-value*85/this.angleLimit;},
    rateY(value){return 190-(value-this.rateBounds.min)*170/(this.rateBounds.max-this.rateBounds.min);},
    durationBars(session,index){let accumulated=0;return session.composition.filter(item=>item.ms>0).map(item=>{accumulated+=item.ms;return {...item,x:this.x(index,this.habitSessions.length)-this.durationBarWidth/2,y:this.y(accumulated/60000,this.durationLimit),width:this.durationBarWidth,height:item.ms/60000*170/this.durationLimit};});},
    gap(rows,index){if(index<=0)return false;if(rows[index].groups&&rows[index-1].groups&&JSON.stringify(rows[index].groups)!==JSON.stringify(rows[index-1].groups))return true;return this.filters.grouping!=='session'&&Date.parse(rows[index].key)-Date.parse(rows[index-1].key)>(this.filters.grouping==='week'?7:1)*86400000;},
    line(rows,key,limit){let connected=false;return rows.map((row,index)=>{const value=row[key];if(!Number.isFinite(value)){connected=false;return '';}const part=(connected&&!this.gap(rows,index)?'L':'M')+this.x(index,rows.length,key==='aboveRate'?this.plotWidths.rate:720)+' '+(key==='aboveRate'?this.rateY(value):this.y(value,limit));connected=true;return part;}).join(' ');},
    metricMarkers(rows,key,limit){return rows.flatMap((row,index)=>Number.isFinite(row[key])?[{key:row.key,x:this.x(index,rows.length,this.plotWidths.rate),y:key==='aboveRate'?this.rateY(row[key]):this.y(row[key],limit),label:this.rowLabel(row,index)+' · '+this.number(row[key])+'% · '+this.time(row.aboveMs)+' vượt / '+this.time(row.metricMs)+' có mốc'}]:[]);},
    postureTimelinePoints(index){const rows=this.selectedPostureSession?.timeline||[],end=rows.at(-1)?.toMs||1;return rows.flatMap((row,key)=>Number.isFinite(row.angles[index]?.mean)?[{key,fromMs:row.fromMs,toMs:row.toMs,value:row.angles[index].mean,x:48+(row.fromMs+row.toMs)/2/end*(this.plotWidths.angles-68)}]:[]);},
    postureTimelineLine(index){const rows=this.selectedPostureSession?.timeline||[],points=this.postureTimelinePoints(index);let previous=null;return points.map(point=>{const row=rows[point.key],join=previous&&point.key===previous.key+1&&row.fromMs<=rows[previous.key].toMs&&row.invalidMs===0&&rows[previous.key].invalidMs===0;const segment=(join?'L':'M')+point.x+' '+this.angleY(point.value);previous=point;return segment;}).join(' ');},
    angleMarkers(index){
      return this.rows.flatMap((row,i)=>Number.isFinite(row.angles[index].mean)?[{key:row.key,x:this.x(i,this.rows.length,this.plotWidths.angles),value:row.angles[index].mean,label:this.rowLabel(row,i)+' · σ '+this.number(row.angles[index].standardDeviation)+'°'}]:[]);
    },
    angleLine(index){
      let previous=false;
      return this.rows.map((row,i)=>{const value=row.angles[index].mean;if(!Number.isFinite(value)){previous=false;return '';}const part=(previous&&!this.gap(this.rows,i)?'L':'M')+this.x(i,this.rows.length,this.plotWidths.angles)+' '+this.angleY(value);previous=true;return part;}).join(' ');
    },
    toggleSeries(index){this.series=this.series.includes(index)?this.series.filter(i=>i!==index):[...this.series,index];},
    async loadEvent(){
      this.detailAbort?.abort();this.detail=null;this.detailError='';if(!this.eventKey)return;
      const abort=this.detailAbort=new AbortController();this.detailLoading=true;
      try{const id=this.eventKey.split('|')[0];const response=await this.historyFetch(this.preview?'/preview':'/sessions/'+encodeURIComponent(id)+(this.accountUid?'?device_id='+encodeURIComponent(this.accountDevice):''),{signal:abort.signal,...(this.preview?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessions:this.preview.sessions.filter(session=>session.meta?.session_id===id),detail_session_id:id})}:{})});const body=await response.json();if(!response.ok)throw new Error(body.error?.message||'Không đọc được sự kiện.');if(this.detailAbort===abort)this.detail=body;}
      catch(error){if(error.name!=='AbortError')this.detailError=error.message;}
      finally{if(this.detailAbort===abort)this.detailLoading=false;}
    },
    eventX(seconds){return 48+(seconds+10)/(20+(this.selectedEvent?.afterStartsSeconds??0.5))*652;},
    eventLine(){let previous=null;const limit=Math.max(10,...this.selectedEvent.series.map(item=>item.deviation||0));return this.selectedEvent.series.map(item=>{if(!Number.isFinite(item.deviation)){previous=null;return '';}const gap=item.gapBefore||!previous||item.seconds-previous.seconds>0.2500001;const part=(gap?'M':'L')+this.eventX(item.seconds)+' '+this.y(item.deviation,limit);previous=item;return part;}).join(' ');}
  }
};
</script>
