<template>
<div class="spt" v-if="s">
  <div class="page-topline"><span class="brand-caption">SMART POSTURE TRACKER</span><span class="banner" :class="{prod:page!=='Demo' && !s.simulated && s.mode!=='demo'}">{{page==='Demo'?'Demo · dữ liệu giả lập':s.mode==='demo'?'Demo giao diện':s.simulated?'Dữ liệu mô phỏng qua MQTT':s.diagnosticOnly?'Chẩn đoán cảm biến ESP32':s.mode==='connected'?'Dữ liệu qua MQTT':'Chưa kết nối thiết bị'}}</span></div>
  <div class="heading"><div><span class="eyebrow">{{page==='Dashboard'?'TỔNG QUAN':'SMART POSTURE TRACKER'}}</span><h1>{{title}}</h1><p class="page-description">{{page==='Demo'?'Chỉnh thông số MPU để thử mô hình, không cần mạch.':page==='Dashboard'?'Tư thế và số đo hiện tại.':page==='Tracking'?'Biểu đồ và trạng thái cảm biến theo thời gian thực.':page==='History'?'Các phiên đã lưu.':page==='Progress'?'Theo dõi thay đổi theo thời gian.':'Cấu hình thiết bị.'}}</p></div><div class="heading-date"><span>{{date(s.updated || Date.now()).split(',')[0]}}</span><span class="connection-pill" :class="{offline:page!=='Demo' && s.connection!=='online'}"><i></i>{{page==='Demo'?'Giả lập trên trình duyệt':s.mode==='demo'?'Thiết bị mô phỏng':s.connection==='online'?'Thiết bị đã kết nối':'Đang chờ thiết bị'}}</span></div></div>
  <div v-if="s.error" class="alert" role="alert">{{s.error}}</div><div v-if="s.notice" class="notice">{{s.notice}}</div><div v-if="viewNotice" class="notice" role="status">{{viewNotice}}</div>
  <template v-if="page==='Dashboard' || page==='Demo'">
    <div class="live-summary">
      <div class="live-summary-title"><h2>Tư thế của bạn</h2></div>
      <div class="live-session">
        <span class="live-time">{{s.connection==='online' && s.session==='active' && finite(s.started)?clockTime(Date.now()-s.started):'00:00'}}</span>
        <button v-if="s.connection!=='online'" class="session-action" disabled>Chờ kết nối</button>
        <button v-else-if="s.session==='active'" class="session-action stop-session" @click="command('STOP_SESSION')" :disabled="!!s.pending">{{s.pending?'Đang chờ…':'Kết thúc'}}</button>
        <button v-else class="session-action" @click="startSession" :disabled="!!s.pending || s.session!=='idle' || !(s.diagnosticOnly?s.diagnosticSensorReady:s.valid)">{{s.pending?'Đang chờ…':'Bắt đầu'}}</button>
      </div>
    </div>
    <div class="live-workspace">
      <div class="posture-view"><div class="view-head"><div><h2>Lưng hiện tại</h2><span>{{viewMode==='3d'?'Mô phỏng tư thế ngồi':'Nhìn từ bên hông'}}</span></div><div class="posture-view-tabs" role="group" aria-label="Chế độ hiển thị"><button @click="setViewMode('2d')" :class="{active:viewMode==='2d'}" :aria-pressed="viewMode==='2d'">2D</button><button @click="setViewMode('3d')" :class="{active:viewMode==='3d'}" :aria-pressed="viewMode==='3d'">3D</button></div></div>
        <div class="view-legend posture-legend"><span><i class="legend-line"></i> Hiện tại</span><span><i class="legend-line vertical"></i> Trục đứng</span><span v-if="refCurve && showReference"><i class="legend-line reference"></i> Mốc</span></div>
        <div class="curve-stage" v-if="curve">
                <svg v-bind="{viewBox:curve.viewBox}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Tư thế nhìn bên hông, đường lưng từ bốn cảm biến và trục đứng 0 độ">
                  <path :d="curve.backRibbon" class="back-ribbon" aria-hidden="true"/>
                  <path :d="curve.path" class="back-underlay" aria-hidden="true"/>
                  <path :d="curve.bodyPath" class="body-silhouette" aria-hidden="true"/>
                  <path :d="curve.shoulderPath" class="body-detail" aria-hidden="true"/>
                  <line x1="0" :y1="curve.uprightTop-25" x2="0" y2="22" class="vertical-reference"/>
                  <text x="-8" :y="curve.uprightTop-34" text-anchor="end" class="axis-label">0°</text>
                  <path v-if="showReference && refCurve" :d="refCurve.path" class="refline"/>
                  <line v-for="(point,index) in curve.points" :key="'delta'+index" x1="0" :y1="point[1]" :x2="point[0]" :y2="point[1]" class="offset-guide"/>
                  <path :d="curve.path" class="livepath"/>
                  <g v-for="(point,index) in curve.points" :key="index" class="sensor-marker" :class="{highlighted:activeSensor===3-index}" @mouseenter="activeSensor=3-index" @mouseleave="activeSensor=null">
                    <circle :cx="point[0]" :cy="point[1]" r="8" class="sensor-halo" :style="{stroke:colors[3-index]}"/>
                    <circle :cx="point[0]" :cy="point[1]" r="3.8" class="sensor-dot" :style="{fill:colors[3-index]}"/>
                    <line :x1="point[0]-12" :y1="point[1]" :x2="curve.labelX+9" :y2="point[1]" class="sensor-leader"/>
                    <text :x="curve.labelX" :y="point[1]-6" text-anchor="end" class="sensor-name">P{{4-index}} · {{regionNames[3-index]}}</text>
                    <text :x="curve.labelX" :y="point[1]+13" text-anchor="end" class="sensor-angle">{{signed(s.pitch[3-index])}}°</text>
                  </g>
                </svg>
        </div><div v-else class="curve-stage curve-empty"><h3>{{s.connection!=='online'?'Chưa kết nối':'Chưa đủ dữ liệu'}}</h3><p>{{s.valid?'Kiểm tra hướng gắn cảm biến.':'Cần bốn cảm biến để dựng hình.'}}</p></div>
        <div class="view-bottom"><span>{{drawingScale.measured?'Khoảng cách: '+drawingScale.values.join(' / ')+' mm':'Khoảng cách quy ước'}}</span><a v-if="page==='Demo'" href="#demo-controls" @click.prevent="demoControlsOpen=true">Chỉnh</a><a v-else href="./settings">{{drawingScale.measured?'Chỉnh':'Nhập khoảng cách'}}</a><span>{{viewMode==='3d'?'Lưng theo góc đo; dáng ngồi là minh họa':'Hình minh họa từ góc đo'}}</span></div>
      </div>
      <div class="live-details"><div class="live-details-heading"><h2>Cảm biến <span class="sensor-count" :class="{offline:s.connection!=='online' || readySensors<4}" role="status">{{s.connection==='online'?readySensors+' / 4':'Mất kết nối'}}</span></h2><a href="#tracking-chart">Xem biểu đồ</a></div><div class="live-readings"><button v-for="(name,index) in regionNames" :key="name" class="live-reading" :class="{selected:activeSensor===index}" @mouseenter="activeSensor=index" @mouseleave="activeSensor=null" @focus="activeSensor=index" @blur="activeSensor=null"><span class="reading-index" :style="{'--sensor-color':colors[index]}">P{{index+1}}</span><span class="reading-name">{{name}}<small v-if="s.sensorStatus?.[index]!=='ok'">{{sensorQuality(index)}}</small></span><strong>{{finite(s.pitch?.[index])?signed(s.pitch[index])+'°':'—'}}</strong></button></div>
        <div class="live-insight"><div><span>Độ nghiêng</span><strong>{{curve?signed(curve.lean)+'°':'—'}}</strong></div><div><span>{{comparisonMode==='personal'&&referencePitch?'Lệch so với mốc':'Lệch so với 0°'}}</span><strong>{{maxDifference?fmt(maxDifference.value)+'°':'—'}}</strong></div></div>
        <div class="reference-controls"><h3>Mốc so sánh</h3><div class="reference-options"><label :class="{active:comparisonMode==='zero'}"><input type="radio" value="zero" v-model="comparisonMode">Trục đứng</label><label :class="{active:comparisonMode==='personal',disabled:!referencePitch}"><input type="radio" value="personal" v-model="comparisonMode" :disabled="!referencePitch">Mốc của bạn</label></div><button class="reference-button" @click="captureViewReference" :disabled="!s.valid">{{localReference?'Cập nhật mốc':'Lưu tư thế làm mốc'}}</button><button v-if="localReference" class="reference-clear" @click="clearViewReference">Xóa mốc</button><small>Mốc được lưu trên trình duyệt này.</small></div>
      </div>
    </div>
    <div class="bending-row"><div><h2>Góc giữa các vùng</h2><span>0° là cùng hướng</span></div><div class="bending-measures"><div v-for="(name,index) in ['P1 – P2','P2 – P3','P3 – P4']" :key="name"><span>{{name}}</span><strong>{{finite(relativeAngles[index])?signed(relativeAngles[index])+'°':'—'}}</strong></div></div></div>
    <details v-if="s.mode==='demo' && page!=='Demo'" class="simulation-tools"><summary>Tùy chọn trải nghiệm</summary><div class="actions"><button class="secondary" v-for="scenario in scenarios" :key="scenario[0]" @click="dispatch({kind:'scenario',value:scenario[0]})">{{scenario[1]}}</button></div></details>
  </template>
  <template v-if="page==='Demo'"><teleport to="body"><div class="spt demo-floating-tools">
      <button class="demo-controls-toggle" @click="demoControlsOpen=!demoControlsOpen" :aria-expanded="demoControlsOpen" aria-controls="demo-controls">{{demoControlsOpen?'Đóng bộ điều chỉnh':'Điều chỉnh demo'}}</button>
      <section v-show="demoControlsOpen" id="demo-controls" class="card demo-3d-controls" aria-label="Bộ điều chỉnh demo"><h2>Bảng điều khiển demo</h2><p>Thay thông số để thử toàn bộ giao diện Tổng quan. Các số đo, mô hình 2D/3D và mốc so sánh cùng cập nhật theo dữ liệu này.</p>
        <div class="demo-playback"><button @click="toggleDemoPlayback" :aria-pressed="demoPlaying">{{demoPlaying?'Tạm dừng dữ liệu':'Chạy dữ liệu P1–P4'}}</button><label>Tốc độ <input type="range" min="0.25" max="2" step="0.25" v-model.number="demoSpeed" aria-label="Tốc độ dữ liệu giả"><span>{{demoSpeed}}×</span></label></div>
        <div class="demo-history-tools"><h3>Lịch sử phiên</h3><button class="secondary demo-history-generate" :disabled="demoHistoryGenerating" @click="generateDemoHistory(true)"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 7h.01M17 7h.01M12 12h.01M7 17h.01M17 17h.01"/></svg>{{demoHistoryGenerating?'Đang tạo dữ liệu…':'Tạo dữ liệu phiên ngẫu nhiên'}}</button><small>14 phiên giả lập · Cập nhật biểu đồ tự động</small></div>
        <div class="demo-control-grid"><div><h3>Góc pitch MPU</h3>
        <div class="actions"><button class="secondary" @click="demoPreset('straight')">Thẳng</button><button class="secondary" @click="demoPreset('c')">Cong C</button><button class="secondary" @click="demoPreset('s')">Cong S</button></div>
        <label class="demo-slider" v-for="(name,index) in regionNames" :key="name"><span><b>P{{index+1}} · {{name}}</b><strong>{{demoPitch[index]}}°</strong></span><input type="range" min="-90" max="90" step="1" v-model.number="demoPitch[index]" @input="onDemoPitchInput" :aria-label="'Pitch P'+(index+1)"></label>
        </div><div><h3>Khoảng cách cảm biến</h3><label class="demo-slider" v-for="index in 3" :key="index"><span><b>P{{index}} – P{{index+1}}</b><strong>{{demoDistances[index-1]}} mm</strong></span><input type="range" min="30" max="300" step="1" v-model.number="demoDistances[index-1]" :aria-label="'Khoảng cách P'+index+' đến P'+(index+1)"></label></div>
        <div class="demo-device-controls"><h3>Trạng thái thiết bị</h3><label><input type="checkbox" v-model="demoOnline"> Đã kết nối</label><label class="field" v-for="(name,index) in regionNames" :key="name">P{{index+1}} · {{name}}<select v-model="demoSensorStatus[index]" :aria-label="'Trạng thái P'+(index+1)"><option value="ok">Hoạt động</option><option value="missing">Thiếu cảm biến</option><option value="read_error">Lỗi đọc</option><option value="stale">Dữ liệu cũ</option></select></label></div></div>
        <p class="muted">Dữ liệu và thao tác phiên trong tab này được giả lập trên trình duyệt. Mô hình hiện sử dụng pitch.</p>
      </section>
  </div></teleport></template>
  <template v-if="page==='Dashboard' || page==='Demo'">
    <teleport to="body"><div v-if="chartExpanded" class="chart-backdrop" @click="chartExpanded=false"></div></teleport>
    <div id="tracking-chart" class="monitor-layout"><teleport to="body" :disabled="!chartExpanded"><section class="monitor-chart" :class="{'chart-expanded':chartExpanded}" :role="chartExpanded?'dialog':null" :aria-modal="chartExpanded?'true':null" :aria-label="chartExpanded?'Biểu đồ phóng to':null"><div class="monitor-heading"><div><span class="monitor-kicker">BIỂU ĐỒ</span><h2>Góc theo thời gian</h2></div><div class="chart-heading-actions"><span class="monitor-samples">{{s.samples?.length||0}} mẫu</span><button class="chart-expand-button" type="button" @click="chartExpanded=!chartExpanded" :aria-label="chartExpanded?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'" :title="chartExpanded?'Thu nhỏ biểu đồ':'Phóng to biểu đồ'"><svg v-if="!chartExpanded" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4"/></svg><svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h4V4M20 8h-4V4M4 16h4v4M20 16h-4v4"/></svg></button></div></div>
      <div class="monitor-tabs" role="group" aria-label="Nhóm góc"><button :class="{active:selected.length>0 && selected.every(i=>i<4)}" :aria-pressed="selected.length>0 && selected.every(i=>i<4)" @click="selected=[0,1,2,3]">Cảm biến</button><button :class="{active:selected.length>0 && selected.every(i=>i>=4)}" :aria-pressed="selected.length>0 && selected.every(i=>i>=4)" @click="selected=[4,5,6]">Giữa các vùng</button></div>
      <div class="monitor-series" role="group" aria-label="Chọn đường biểu đồ"><button v-for="(name,index) in names" :key="name" :style="{'--series-color':colors[index]}" :class="{selected:selected.includes(index)}" :aria-pressed="selected.includes(index)" @click="toggleSeries(index)">{{name}}</button></div>
      <div class="plot-wrap"><div class="monitor-unit">Góc (°) · 60 giây gần nhất</div><div class="signal-chart"><div class="y-labels" aria-hidden="true"><span v-for="tick in visibleChartTicks" :key="tick.value" :style="{top:(tick.y/220*100)+'%'}">{{tick.value}}°</span></div><svg class="timeline" viewBox="0 0 720 220" preserveAspectRatio="none" role="img" aria-label="Biểu đồ góc trong 60 giây gần nhất"><line v-for="tick in visibleChartTicks" :key="tick.value" x1="0" :y1="tick.y" x2="720" :y2="tick.y" :class="{'chart-zero':tick.value===0}" stroke="#dfe7ed"/><path v-for="index in selected" :key="index" :d="timeline(index)" fill="none" :stroke="colors[index]" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg></div><div class="chart-axis"><span v-for="offset in (chartExpanded?[60000,45000,30000,15000,0]:[60000,0])" :key="offset">{{s.samples?.length?timeLabel(s.samples[s.samples.length-1].t-offset):'--:--'}}</span></div></div>
      <p class="monitor-note">{{s.samples?.length?'Khoảng trống là dữ liệu bị thiếu.':'Bắt đầu phiên để xem biểu đồ.'}}</p>
    </section></teleport><aside class="monitor-sensors"><div class="monitor-heading"><div><span class="monitor-kicker">CẢM BIẾN</span><h2>Góc hiện tại</h2></div><span class="monitor-count-light">{{readySensors}} / 4</span></div><div class="monitor-readings"><div class="monitor-reading" v-for="(name,index) in regionNames" :key="name" :style="{'--sensor-color':colors[index]}"><div><span class="monitor-index">P{{index+1}}</span><span class="monitor-name">{{name}}</span><small v-if="s.sensorStatus?.[index]!=='ok'">{{sensorQuality(index)}}</small></div><strong>{{finite(s.pitch?.[index])?signed(s.pitch[index])+'°':'—'}}</strong></div></div><div class="monitor-updated">Cập nhật {{timeLabel(s.updated)}}</div><p v-if="readySensors<4" class="monitor-warning">Kiểm tra dây và nguồn cảm biến bị thiếu.</p></aside></div>
  </template>
    <section v-if="page==='Dashboard'" id="posture-analysis" class="overview-f04-preview" aria-label="Phân tích các phiên đã lưu"><h2>Phân tích các phiên đã lưu</h2><div ref="trendsHost"></div></section>
    <section v-if="page==='Demo'" class="demo-f04-preview" aria-label="Xu hướng từ lịch sử các phiên Demo"><div ref="demoTrendsHost"></div></section>
  <teleport to="body">
    <div v-if="viewMode==='3d'" class="spt posture-modal-backdrop" @click.self="setViewMode('2d')">
      <section ref="postureDialog" class="posture-modal" role="dialog" aria-modal="true" aria-label="Theo dõi tư thế 3D" tabindex="-1">
        <header class="posture-modal-header"><div><span class="eyebrow">{{page==='Demo'?'DỮ LIỆU GIẢ LẬP':'TƯ THẾ TRỰC TIẾP'}}</span><h2>Theo dõi tư thế 3D</h2></div><div class="actions"><button v-if="page==='Demo'" class="modal-icon-button modal-playback" @click="toggleDemoPlayback" :aria-pressed="demoPlaying" :aria-label="demoPlaying?'Tạm dừng dữ liệu P1–P4':'Chạy dữ liệu P1–P4'" :title="demoPlaying?'Tạm dừng dữ liệu':'Chạy dữ liệu P1–P4'"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path v-if="demoPlaying" d="M9 5v14M15 5v14"/><path v-else d="m8 5 11 7-11 7Z"/></svg></button><button class="modal-icon-button modal-close" @click="setViewMode('2d')" aria-label="Đóng cửa sổ 3D" title="Đóng cửa sổ 3D"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div></header>
        <div class="posture-modal-stage"><div v-if="curve" ref="posture3dHost" class="posture-3d-canvas" role="img" aria-label="Mô hình tư thế 3D"></div><div v-else class="curve-empty"><h3>{{s.connection!=='online'?'Chưa kết nối':'Chưa đủ dữ liệu'}}</h3><p>Cần dữ liệu hợp lệ từ cả bốn cảm biến.</p></div><div v-if="view3dError" class="posture-3d-error" role="alert">{{view3dError}}</div><button v-if="curve" class="posture-3d-reset" @click="reset3d">Đặt lại góc nhìn</button><span class="posture-3d-hint">Kéo để xoay mô hình</span></div>
        <div class="posture-modal-bottom">
          <div class="posture-thumbnail"><span>Góc nhìn 2D</span><svg v-if="curve" v-bind="{viewBox:curve.viewBox}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Hình 2D thu nhỏ"><path :d="curve.bodyPath" class="body-silhouette"/><line x1="0" y1="-340" x2="0" y2="22" class="vertical-reference"/><path v-if="refCurve && showReference" :d="refCurve.path" class="refline"/><path :d="curve.path" class="livepath"/><circle v-for="(point,index) in curve.points" :key="index" :cx="point[0]" :cy="point[1]" r="6" :fill="colors[3-index]"/></svg><p v-else>Chưa đủ dữ liệu</p></div>
          <div class="sensor-mini-charts"><div v-for="(name,index) in regionNames" :key="name" class="sensor-mini-chart"><div><span :style="{color:colors[index]}">P{{index+1}} · {{name}}</span><strong>{{degrees(s.pitch?.[index])}}</strong></div><svg viewBox="0 0 720 220" preserveAspectRatio="none" role="img" :aria-label="'Biểu đồ P'+(index+1)+' trong 60 giây'"><line x1="0" y1="110" x2="720" y2="110" stroke="#dce8e1"/><path :d="sensorTimeline(index)" fill="none" :stroke="colors[index]" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg><small>60 giây · ±{{sensorChartScale.limit}}°</small></div></div>
        </div>
      </section>
    </div>
  </teleport>
  <template v-if="page==='History'">
    <div class="section"><div><span class="eyebrow">NHẬT KÝ PHIÊN ĐO</span><h2>Nhìn lại các phiên của bạn</h2></div><span class="muted">{{filtered.length}} phiên</span></div>
    <div class="card history-list"><div class="section compact"><div><h2>Danh sách phiên</h2><p>Chọn phiên để xem chi tiết.</p></div><div class="actions"><label>Từ ngày <input type="date" v-model="from"></label><label>Đến ngày <input type="date" v-model="to"></label></div></div>
      <div v-if="!filtered.length" class="empty">Chưa có phiên trong khoảng thời gian này.</div>
      <button v-for="h in filtered" :key="h.id" class="history-row" :class="{active:chosenId===h.id}" @click="chooseSession(h)"><span class="session-main"><b>{{h.id}}</b><small>{{date(h.started)}} <span v-if="h.simulated">· Mô phỏng</span><span v-else-if="h.diagnosticOnly">· Chẩn đoán cảm biến</span></small></span><span class="session-time">{{duration(elapsed(h))}}<small>Thời gian phiên</small></span><span class="session-time">{{duration(h.validMs)}}<small>Dữ liệu hợp lệ</small></span><span class="session-link">Xem chi tiết</span></button>
      <div v-if="s.mode==='connected'" class="actions">
        <button class="secondary" @click="dispatch({kind:'historyRefresh',id:chosenId})">Làm mới lịch sử</button>
        <button v-if="s.historyCursor" class="secondary" @click="dispatch({kind:'historyMore'})">Tải phiên cũ hơn</button>
      </div>
    </div>
    <p v-if="chosenId && !chosen" role="status">Đang tải chi tiết phiên…</p>
    <template v-if="chosen"><div class="section"><div><span class="eyebrow">CHI TIẾT PHIÊN</span><h2>{{chosen.id}}</h2><p class="muted">{{date(chosen.started)}} — {{date(chosen.ended)}}</p></div><span class="status-pill">{{chosen.status || 'Đã kết thúc'}}</span></div>
      <p v-if="s.mode==='connected'">Dữ liệu phiên: {{chosen.saved?'Đã lưu bản tổng hợp cuối':'Chưa có bản tổng hợp cuối'}}</p>
      <div class="grid metrics"><div class="card"><small>Thời gian phiên</small><strong>{{duration(elapsed(chosen))}}</strong></div><div class="card"><small>Đo hợp lệ</small><strong>{{duration(chosen.validMs)}}</strong></div><div v-if="s.mode==='connected'" class="card"><small>Thiếu dữ liệu</small><strong>{{duration(chosen.invalidMs)}}</strong></div><div class="card"><small>Sự kiện vượt ngưỡng</small><strong>{{chosen.events ?? '—'}}</strong><p v-if="chosen.deviationStats">Ngưỡng {{degrees(chosen.deviationStats.threshold_deg)}}</p></div><div v-if="s.mode==='demo'" class="card"><small>Nhắc rung</small><strong>{{chosen.vibrations || 0}}</strong><p>Số lần mô phỏng</p></div></div>
      <div class="grid two"><div class="card"><h2>Diễn biến góc trong phiên</h2><p>Pitch bốn cảm biến · dữ liệu đã lưu</p><svg class="timeline" viewBox="0 0 600 180" preserveAspectRatio="none"><line x1="0" y1="90" x2="600" y2="90" stroke="#dbe4ea"/><path v-for="i in 4" :key="i" :d="historyLine(chosen,i-1)" fill="none" :stroke="colors[i-1]" stroke-width="2.5"/></svg><div class="legend"><span v-for="i in 4" :key="i" :style="{color:colors[i-1]}">P{{i}}　</span></div><div class="chart-axis"><span>{{date(chosen.started)}}</span><span>{{date(chosen.ended)}}</span></div></div>
      <div class="card"><h2>Phân bố độ lệch so với mốc</h2><p>{{chosen.metricLabel || 'Không rõ phiên bản metric'}} · đơn vị độ · thời lượng hợp lệ {{duration(binTotal)}}</p><div v-if="!chosen.metricLabel || !binTotal" class="empty">Không có phân bố được xác định metric cho phiên này.</div><div v-else v-for="(b,i) in bins" :key="i" class="bin"><span>{{['0–&lt;5°','5–&lt;10°','10–&lt;15°','15–&lt;20°','20–&lt;25°','≥25°'][i]}}</span><div><i :style="{width:(100*b/binTotal)+'%'}"></i></div><span>{{(b/60000).toFixed(2)}} phút · {{(100*b/binTotal).toFixed(1)}}%</span></div><p class="muted">Các nhóm góc chỉ để quan sát, không phải đánh giá y khoa.</p></div></div>
      <div v-if="chosen.cursors?.samples" class="actions"><button class="secondary" @click="loadOlder('samples')">Tải mẫu góc cũ hơn</button></div>
      <div v-if="s.mode==='connected'" class="card"><h2>Thống kê góc</h2><p>Trung bình theo thời lượng đo hợp lệ.</p><div class="grid pitch">
        <div v-for="(stat,i) in savedAngles" :key="names[i]" class="angle-summary"><small>{{names[i]}}</small><strong>{{degrees(stat?.mean_deg)}}</strong><span>Nhỏ nhất {{degrees(stat?.min_deg)}} · Lớn nhất {{degrees(stat?.max_deg)}}</span></div>
      </div></div>
      <div v-else class="card"><h2>Góc theo cảm biến</h2><p>Trung bình và lớn nhất trong các mẫu hợp lệ đã lưu.</p><div class="grid pitch"><div v-for="n in 4" :key="n" class="angle-summary"><small>P{{n}}</small><strong>{{sessionAverage(chosen,n-1)}}°</strong><span>Lớn nhất {{sessionMax(chosen,n-1)}}°</span></div></div><p>Góc tương đối trung bình: P1–P2 {{sessionRelative(chosen,0)}}° · P2–P3 {{sessionRelative(chosen,1)}}° · P3–P4 {{sessionRelative(chosen,2)}}°</p></div>
      <div class="grid two"><div class="card"><h2>Nhật ký sự kiện</h2><div v-if="!(chosen.eventLog||[]).length" class="empty">Chưa có sự kiện đã lưu.</div><div v-for="(e,i) in chosen.eventLog || []" :key="e.id ?? i" class="event-row"><b>{{e.metric}}<template v-if="finite(e.peak)"> · {{degrees(e.peak)}}</template></b><span>{{date(e.start)}} – {{e.end ? date(e.end) : 'Đang mở'}}</span><small>{{duration(e.durationMs ?? (e.end ? e.end-e.start : null))}}<template v-if="e.vibrated"> · {{s.mode==='demo'?'Đã rung demo':'Đã ghi nhận rung'}}</template></small><small v-if="e.response">{{e.response}}</small></div><button v-if="chosen.cursors?.events" class="secondary" @click="loadOlder('events')">Tải sự kiện cũ hơn</button></div>
      <div class="card"><h2>Điều kiện phiên</h2><p>{{chosen.conditions || 'Chưa có thông tin'}}</p><p v-if="chosen.deviationStats">Thời gian vượt ngưỡng: {{duration(chosen.deviationStats.above_threshold_ms)}}</p><template v-if="s.mode==='demo'"><label class="field">Ghi chú phiên <textarea v-model="noteDraft" rows="3" placeholder="Ví dụ: học trên máy tính"></textarea></label><button class="secondary" @click="dispatch({kind:'sessionNote',id:chosen.id,value:noteDraft})">Lưu ghi chú demo</button></template></div></div>
    </template>
  </template>
  <template v-if="page==='Progress'">
    <div ref="trendsHost"></div>
    <div v-if="s.mode==='demo'">
      <div class="period-tabs" aria-label="Khoảng thời gian"><button v-for="period in ['Phiên','Ngày','7 ngày']" :key="period" :class="{selected:progressPeriod===period}" @click="progressPeriod=period">{{period}}</button><span>Đang xem: {{progressPeriod}} · số liệu minh họa</span></div>
      <div class="section"><div><span class="eyebrow">{{progressPeriod.toUpperCase()}} · DỮ LIỆU MINH HỌA</span><h2>Tổng quan tiến trình</h2></div><span class="muted">Thống kê demo, chưa kết nối F04</span></div>
      <div class="grid metrics"><div class="card"><small>Thời gian hợp lệ</small><strong>{{periodSummary.time}}</strong><p>Trong khoảng đã chọn</p></div><div class="card"><small>Phiên đo</small><strong>{{periodSummary.sessions}} phiên</strong><p>Dữ liệu minh họa</p></div><div class="card"><small>Sự kiện vượt ngưỡng</small><strong>{{periodSummary.events}} sự kiện</strong><p>Theo ngưỡng cấu hình demo</p></div><div class="card"><small>Nhắc rung</small><strong>{{periodSummary.vibrations}} lần</strong><p>Giả lập trong khoảng đã chọn</p></div></div>
      <div class="grid two"><div class="card"><h2>Tỷ lệ thời gian vượt ngưỡng</h2><p>Phần trăm trên thời gian đo hợp lệ · theo ngày</p><div class="bar-chart"><div v-for="(v,i) in visibleRates" :key="i" class="bar-col"><b>{{v}}%</b><div class="bar-track"><i :style="{height:(v*3)+'%'}"></i></div><span>{{dayLabel(i+7-visibleRates.length)}}</span></div></div></div><div class="card"><h2>Sự kiện trên giờ hợp lệ</h2><p>Số lần vượt ngưỡng / giờ · dữ liệu minh họa</p><div class="bar-chart"><div v-for="(v,i) in visibleEvents" :key="i" class="bar-col"><b>{{v}}</b><div class="bar-track light"><i :style="{height:(v*12)+'%'}"></i></div><span>{{dayLabel(i+7-visibleEvents.length)}}</span></div></div></div></div>
      <div class="grid two"><div class="card"><h2>Xu hướng góc tương đối</h2><p>Góc trung bình từng vùng trong 7 ngày · độ (°)</p><svg class="timeline" viewBox="0 0 600 180" preserveAspectRatio="none"><line x1="0" y1="140" x2="600" y2="140" stroke="#cbd5e1"/><path v-for="(series,i) in demoAngles" :key="i" :d="demoLine(series)" fill="none" :stroke="colors[i]" stroke-width="3"/></svg><div class="legend"><span v-for="(name,i) in ['P1–P2','P2–P3','P3–P4']" :key="name" :style="{color:colors[i]}">{{name}}</span></div></div><div class="card"><h2>Phân bố độ lệch so với mốc</h2><p>Tổng thời gian minh họa · không phải đánh giá y khoa</p><div v-for="(v,i) in [76,94,68,42,25,15]" :key="i" class="bin"><span>{{['0–5°','5–10°','10–15°','15–20°','20–25°','≥25°'][i]}}</span><div><i :style="{width:(v/94*100)+'%'}"></i></div><span>{{v}} phút · {{(v/320*100).toFixed(1)}}%</span></div></div></div>
      <div class="card"><h2>So sánh gần đây</h2><div class="comparison"><div><small>Hôm qua</small><strong>15%</strong><p>Thời gian vượt ngưỡng</p></div><div><small>Trung bình 7 ngày</small><strong>20%</strong><p>Thời gian vượt ngưỡng</p></div><div><small>Sự kiện / giờ</small><strong>3,6</strong><p>Trên thời gian hợp lệ</p></div></div><p class="muted">Số liệu trên chỉ để minh họa, không dùng để đánh giá sức khỏe.</p></div>
      <div class="grid two"><div class="card"><span class="eyebrow">DỮ LIỆU MINH HỌA</span><h2>Phản hồi sau rung</h2><p>Theo dõi chỉ số sau mỗi lần nhắc; chỉ đánh giá khi dữ liệu liên tục hợp lệ.</p><div class="response-stat"><strong>8 / 12</strong><span>lần quay về gần mốc<br>trong cửa sổ 60 giây</span></div><div class="info-row"><span>Chỉ số trước rung</span><b>18,4°</b></div><div class="info-row"><span>Chỉ số sau rung</span><b>7,2°</b></div><div class="info-row"><span>Mẫu bị loại</span><b>1 lần thiếu dữ liệu</b></div></div><div class="card"><span class="eyebrow">LƯU Ý KHI SO SÁNH</span><h2>Điều kiện đo</h2><p>Chỉ đối chiếu các phiên có vị trí gắn, khoảng cách, mốc và ngưỡng tương đối nhất quán.</p><div class="comparison-warning">Các chỉ số và phản hồi ở đây là ví dụ demo. Khi backend cung cấp thông tin khác biệt giữa các phiên, cảnh báo sẽ được hiển thị tại đây.</div><p>Độ bao phủ, cửa sổ phân tích và số mẫu loại cần được kiểm tra trước khi kết luận xu hướng.</p></div></div>
    </div><div v-else class="card"><h2>Xu hướng tư thế</h2><div class="empty">Chưa đủ dữ liệu phân tích xu hướng từ F04.</div></div>
  </template>
  <template v-if="page==='Settings' && s.mode==='connected'">
    <div class="card geometry-settings"><div class="card-heading"><div><span class="eyebrow">KHOẢNG CÁCH LẮP THỰC TẾ</span><h2>Vị trí bốn cảm biến</h2><p>Nhập khoảng cách đo dọc theo đai.</p></div><span class="unit-tag">mm</span></div><div class="form-grid distance-fields"><label v-for="(name,index) in ['P1 – P2','P2 – P3','P3 – P4']" :key="name">{{name}}<span class="distance-input"><input type="number" min="1" max="1000" step="0.1" v-model.number="distanceForm[index]" placeholder="Nhập số đo"><span>mm</span></span></label></div><div class="geometry-settings-footer"><p>Ví dụ: 7 cm = 70 mm. Chỉ áp dụng cho hình trên trình duyệt này.</p><button @click="saveDisplayDistances">Lưu khoảng cách hiển thị</button></div></div>
    <div class="grid two">
      <div class="card" v-if="s.referenceSupported">
        <h2>Thiết lập mốc cá nhân</h2>
        <label class="field">Tư thế tham chiếu<select v-model="posture" :disabled="!!s.pending || s.session!=='idle'"><option value="seated">Ngồi</option><option value="standing">Đứng</option></select></label>
        <p>{{posture==='seated'?'Ngồi thoải mái, đặt hai chân vững trên sàn và thả lỏng vai.':'Đứng thoải mái, phân bố trọng lượng đều hai chân và thả lỏng vai.'}} Kiểm tra vị trí gắn cảm biến, rồi giữ yên khi bắt đầu lấy mốc.</p>
        <div class="checklist">
          <span :class="{ok:s.valid}">Bốn cảm biến: {{s.valid?'Đủ dữ liệu':'Chưa đủ dữ liệu'}}</span>
          <span :class="{ok:s.mountingConfirmed}">Cách lắp: {{s.mountingConfirmed?'Đã xác nhận':'Chưa xác nhận'}}</span>
        </div>
        <p v-if="s.session!=='idle'">Kết thúc phiên trước khi đổi mốc.</p>
        <label><input type="checkbox" v-model="guidedConfirmation" :disabled="!!s.pending || s.session!=='idle'"> Tôi đã vào tư thế tham chiếu và sẵn sàng giữ yên.</label>
        <p v-if="!s.referenceSupported">Firmware của thiết bị này chưa hỗ trợ lấy mốc cá nhân.</p>
        <div class="actions"><button @click="saveReference" :disabled="!s.referenceSupported || !guidedConfirmation || !!s.pending || s.connection!=='online' || s.session!=='idle' || !s.mountingConfirmed">Bắt đầu lấy mốc</button></div>
        <div v-if="s.referenceCapture" role="status">
          <p>{{captureLabel}} · {{(s.referenceCapture.stable_ms/1000).toFixed(1)}} / {{(s.referenceCapture.required_ms/1000).toFixed(1)}} giây</p>
          <progress :value="s.referenceCapture.stable_ms" :max="s.referenceCapture.required_ms" aria-label="Thời gian cảm biến ổn định"></progress>
        </div>
        <p v-else-if="s.pending?.status==='unknown'" role="status">Kết quả lệnh chưa xác định. Đang đối chiếu thiết bị.</p>
      </div>
      <div v-else class="card"><h2>Mốc cá nhân</h2><p>Thiết bị chưa hỗ trợ lưu mốc. Bạn có thể lưu mốc hiển thị ở trang Tổng quan.</p><a href="./dashboard" class="tracking-back">Về tổng quan</a></div>
      <div class="card" v-if="s.referenceSupported">
        <h2>Mốc hiện tại</h2>
        <template v-if="s.reference">
          <p>{{postureLabel(s.reference.posture)}} · {{date(s.reference.timestamp)}}<br>Phiên bản {{s.reference.reference_rev}} · Hiệu chuẩn {{s.reference.calibration_rev || '—'}}</p>
          <p v-if="!s.referenceReady">Hãy lấy lại mốc sau khi thay đổi hiệu chuẩn hoặc cách lắp.</p>
          <div class="reference-grid"><div v-for="(pitch,i) in s.reference.pitch" :key="i"><small>P{{i+1}}</small><strong>{{degrees(pitch)}}</strong></div></div>
          <p>Góc tương đối P1–P2 / P2–P3 / P3–P4: {{(s.reference.relative || []).map(value=>degrees(value)).join(' / ') || '—'}}</p>
        </template>
        <div v-else class="empty">Chưa có mốc được xác nhận.</div>
      </div>
    </div>
    <div v-if="s.referenceSupported" class="card"><h2>Lịch sử đổi mốc</h2>
      <p v-if="!s.references.length">Chưa có mốc đã lưu.</p>
      <div class="event-row" v-for="reference in s.references" :key="reference.reference_rev">
        <b>{{postureLabel(reference.posture)}} · {{date(reference.timestamp)}}</b>
        <small>{{reference.reference_rev}} · Hiệu chuẩn {{reference.calibration_rev || '—'}}<template v-if="reference.simulated"> · Mô phỏng</template></small>
        <span>Pitch: {{reference.pitch.map(value=>degrees(value)).join(' / ')}}</span>
        <span v-if="reference.relative">Góc tương đối: {{reference.relative.map(value=>degrees(value)).join(' / ')}}</span>
      </div>
      <button v-if="s.referenceCursor" class="secondary" @click="dispatch({kind:'referenceMore'})">Tải mốc cũ hơn</button>
    </div>
  </template>
  <template v-if="page==='Settings' && s.mode!=='connected'"><div class="grid two"><div class="card"><span class="eyebrow">THÔNG TIN THIẾT BỊ</span><h2>Thiết bị & cảm biến</h2><div class="info-row"><span>Device ID</span><b>{{s.deviceId||'—'}}</b></div><div class="info-row"><span>Kết nối</span><b>{{s.connection}}</b></div><div class="info-row"><span>Cập nhật gần nhất</span><b>{{date(s.updated)}}</b></div><div class="info-row" v-for="n in 4" :key="n"><span>Cảm biến P{{n}}</span><b>{{s.sensorStatus?.[n-1]==='ok'?'Hoạt động':'Không có dữ liệu'}}</b></div><p class="muted">Firmware và hiệu chuẩn sẽ hiển thị khi backend cung cấp.</p></div>
  <div class="card"><span class="eyebrow">MỐC TƯ THẾ CÁ NHÂN</span><h2>Thiết lập mốc tham chiếu</h2><p>Ngồi thoải mái, đặt chân vững, thả lỏng vai và giữ yên các cảm biến. Mốc cá nhân khác với hiệu chuẩn cảm biến.</p><div class="checklist"><span :class="{ok:s.valid}">Bốn cảm biến: {{s.valid?'Đủ dữ liệu':'Chưa đủ dữ liệu'}}</span><span>Kiểm tra hướng lắp và khoảng cách</span><span>Chờ dữ liệu ổn định</span></div><div v-if="s.reference" class="reference-grid"><div v-for="(p,i) in s.reference.pitch" :key="i"><small>P{{i+1}}</small><strong>{{fmt(p)}}°</strong></div></div><div v-else class="empty">Chưa có mốc được xác nhận.</div><p v-if="s.reference">Góc tương đối: {{fmt(s.reference.pitch[0]-s.reference.pitch[1])}}° · {{fmt(s.reference.pitch[1]-s.reference.pitch[2])}}° · {{fmt(s.reference.pitch[2]-s.reference.pitch[3])}}°<br>Lưu lúc {{date(s.reference.timestamp)}} · {{s.reference.deviceId}}</p><p class="muted">Nếu tháo đeo lại hoặc thay đổi vị trí, hãy kiểm tra và đặt lại mốc trước khi so sánh.</p><button @click="command('SAVE_REFERENCE')" :disabled="!!s.pending || !s.valid || s.session!=='idle'">Lưu mốc cá nhân</button></div>
  <div class="card"><span class="eyebrow">THIẾT LẬP KHOẢNG CÁCH · DEMO</span><h2>Vị trí cảm biến</h2><p>Đơn vị mm. Cấu hình dưới đây chỉ ảnh hưởng mô phỏng.</p><div class="form-grid"><label v-for="(name,i) in ['d12 · P1–P2','d23 · P2–P3','d34 · P3–P4']" :key="name">{{name}}<input type="number" min="1" v-model.number="form.distances[i]" :disabled="s.mode!=='demo'"></label></div></div>
  <div class="card"><span class="eyebrow">NHẮC NHỞ</span><h2>Chế độ rung</h2><p>Trạng thái: <b>{{s.reminder?'Đang bật':'Đang tắt'}}</b></p><div class="actions"><button @click="command('SET_REMINDER',{enabled:!s.reminder})" :disabled="!!s.pending">{{s.reminder?'Tắt':'Bật'}} nhắc rung</button><button class="secondary" @click="command('TEST_VIBRATION')" :disabled="!!s.pending">Kiểm tra rung</button></div><p>Các giá trị bên dưới là cấu hình demo, chưa gửi firmware.</p><p>Metric theo dõi: RMS độ lệch tham chiếu của cả bốn cảm biến (°).</p><div class="form-grid"><label>Ngưỡng kích hoạt (°)<input type="number" min="1" v-model.number="form.trigger" :disabled="s.mode!=='demo'"></label><label>Ngưỡng kết thúc (°)<input type="number" min="0" v-model.number="form.release" :disabled="s.mode!=='demo'"></label><label>Thời gian duy trì (giây)<input type="number" min="0" v-model.number="form.hold" :disabled="s.mode!=='demo'"></label><label>Cooldown (giây)<input type="number" min="0" v-model.number="form.cooldown" :disabled="s.mode!=='demo'"></label></div><div class="info-row"><span>Chế độ viết bài · tạm dừng nhắc (demo)</span><button class="secondary small-button" @click="dispatch({kind:'writingMode',value:!s.writingMode})" :disabled="s.mode!=='demo'">{{s.writingMode?'Đang bật':'Đang tắt'}}</button></div><p class="muted">Ngưỡng hiện có chưa được hiệu chuẩn cho RMS; cần xác nhận lại bằng thử nghiệm trước khi áp dụng. Chế độ viết chỉ là trạng thái minh họa.</p></div>
  <div class="card"><span class="eyebrow">THÔNG BÁO · DEMO</span><h2>Thông báo email</h2><p>Chỉ lưu lựa chọn mô phỏng, không gửi email.</p><label><input type="checkbox" v-model="form.emailEnabled" :disabled="s.mode!=='demo'"> Bật thông báo email</label><div class="form-grid"><label>Địa chỉ nhận<input type="email" placeholder="ban@example.com" v-model="form.email" :disabled="s.mode!=='demo'"></label><label>Lệch kéo dài (giây)<input type="number" min="1" v-model.number="form.emailHold" :disabled="s.mode!=='demo'"></label></div><p>Trạng thái gửi: chưa kết nối dịch vụ email.</p></div><div class="card"><h2>Lưu cấu hình demo</h2><p>Các thay đổi lưu trong bộ nhớ và mất khi khởi động lại. Cấu hình thiết bị thật đang chờ backend.</p><button @click="dispatch({kind:'demoSettings',value:form})" :disabled="s.mode!=='demo'">Lưu cấu hình demo</button></div></div></template>
</div><div v-else class="spt empty">Đang tải dữ liệu…</div>
</template>
<script>
export default {
  data() {
    return {
      viewNotice: '',
      chartExpanded: false,
      viewMode: '2d',
      demoPitch: [0, 0, 0, 0],
      demoDistances: [100, 100, 100],
      demoOnline: true,
      demoSensorStatus: ['ok', 'ok', 'ok', 'ok'],
      demoStarted: null,
      demoNow: Date.now(),
      demoNotice: '',
      demoControlsOpen: false,
      demoPlaying: false,
      demoSpeed: 1,
      demoPhase: 0,
      demoSamples: [],
      demoSampleGap: true,
      demoHistory: [],
      demoHistoryGenerating: false,
      demoHistoryGeneration: 0,
      view3dError: '',
      viewDeviceId: null,
      displayDistances: null,
      distanceForm: ['', '', ''],
      localReference: null,
      comparisonMode: 'zero',
      regionNames: ['Lưng trên', 'Giữa trên', 'Giữa dưới', 'Lưng dưới'],
      activeSensor: null,
      progressPeriod: '7 ngày',
      noteDraft: '',
      posture: 'seated',
      guidedConfirmation: false,
      useReference: true,
      formLoaded: false,
      form: {
        distances: [70, 70, 70], trigger: 15, release: 10, hold: 30,
        cooldown: 60, emailHold: 180, metric: 'rms_reference_deviation', emailEnabled: false, email: ''
      },
      demoRates: [25, 23, 21, 24, 18, 15, 14],
      demoEvents: [5.2, 4.8, 4.2, 4.5, 3.5, 3.0, 2.8],
      demoAngles: [[12, 11, 10, 12, 9, 8, 7], [8, 9, 8, 7, 8, 7, 6], [6, 6, 7, 6, 5, 6, 5]],
      showReference: true,
      selected: [0, 1, 2, 3],
      from: '',
      to: '',
      chosenId: null,
      names: ['P1', 'P2', 'P3', 'P4', 'P1–P2', 'P2–P3', 'P3–P4'],
      colors: ['#087f6b', '#4965c7', '#be7020', '#8f52a3', '#c05b58', '#28788e', '#698343'],
      scenarios: [
        ['straight', 'Gần thẳng'], ['c', 'Cong C'], ['s', 'Cong S'],
        ['missing', 'Thiếu cảm biến'], ['disconnect', 'Mất kết nối']
      ]
    };
  },

  watch: {
    demoPlaying(value) { if (!value) this.demoSampleGap = true; },
    curve: {
      handler(value) { if (this.viewMode === '3d') { if (!value) this.dispose3d(); else this.$nextTick(() => this.sync3d()); } }
    },
    s: {
      immediate: true,
      handler(state) {
        if (state && ['Dashboard','Progress','Demo'].includes(this.page))this.$nextTick(()=>this.mountTrends());
        if (state && this.page==='History' && !this.historyLinkRequested) {
          const sessionId=new URLSearchParams(location.search).get('session');
          if (sessionId && /^[A-Za-z0-9_-]{1,64}$/.test(sessionId)) { this.historyLinkRequested=true;this.chosenId=sessionId;this.dispatch({kind:'historyDetail',id:sessionId}); }
        }
        if (state?.deviceId && this.viewDeviceId !== state.deviceId) this.loadViewConfig(state);
        if (this.comparisonMode === 'personal' && !this.referencePitch) this.comparisonMode = 'zero';
        if (!this.formLoaded && state?.demoSettings) {
          this.form = { ...state.demoSettings, distances: [...state.distances] };
          this.formLoaded = true;
        }
      }
    }
  },

  mounted() {
    this.$nextTick(()=>this.mountTrends());
    if (!globalThis.sptReloadClientLoaded) {
      globalThis.sptReloadClientLoaded = true;
      const script = document.createElement('script'); script.src = '/spt/dev/live-reload.js'; document.head.appendChild(script);
    }
    if (this.page === 'Demo') { this.loadDemoHistory(); this.demoTimer = setInterval(() => this.tickDemo(), 100); }
    this.chartKeyListener = event => {
      if (event.key === 'Tab' && this.viewMode === '3d') this.modalKeydown(event);
      if (event.key === 'Escape') { if (this.demoControlsOpen) this.demoControlsOpen = false; else if (this.viewMode === '3d') this.setViewMode('2d'); else this.chartExpanded = false; }
    };
    window.addEventListener('keydown', this.chartKeyListener);
    this.displayStorageListener = () => { if (this.s?.deviceId) this.loadViewConfig(this.s); };
    window.addEventListener('spt-display-change', this.displayStorageListener);
    window.addEventListener('storage', this.displayStorageListener);
  },
  unmounted() {
    this.disposeTrends();
    clearInterval(this.demoTimer);
    this.releaseModal();
    this.dispose3d();
    window.removeEventListener('keydown', this.chartKeyListener);
    window.removeEventListener('spt-display-change', this.displayStorageListener);
    window.removeEventListener('storage', this.displayStorageListener);
  },

  computed: {
    s() {
      if (this.page !== 'Demo') return this.msg?.payload;
      const sensorStatus = this.demoOnline ? this.demoSensorStatus : ['offline','offline','offline','offline'];
      return { mode:'demo', deviceId:'browser-dashboard-demo', connection:this.demoOnline?'online':'offline',
        valid:this.demoOnline && sensorStatus.every(value => value === 'ok'), sensorStatus,
        pitch:this.demoPitch.map((value, index) => sensorStatus[index] === 'ok' ? value : null),
        distances:this.demoDistances, session:this.demoStarted === null?'idle':'active', started:this.demoStarted,
        updated:this.demoNow, pending:null, notice:this.demoNotice, samples:this.demoSamples, geometryRev:0, calibrationRev:0 };
    },
    page() { return PAGE_NAME; },
    title() {
      return { Dashboard: 'Tổng quan', Tracking: 'Theo dõi chuyển động', History: 'Nhật ký theo dõi', Progress: 'Tiến trình của bạn', Settings: 'Thiết lập cá nhân', Demo: 'Demo tổng quan' }[this.page];
    },
    readySensors() { return (this.s?.sensorStatus || []).filter(status => status === 'ok').length; },
    drawingScale() { return this.viewMath().dimensions(this.s || {}, this.page === 'Demo' ? null : this.displayDistances); },
    curve() { return this.geometry(this.s?.pitch); },
    referencePitch() {
      const ref = this.localReference;
      if (ref && ref.geometryRev === this.s?.geometryRev && ref.calibrationRev === this.s?.calibrationRev) return ref.pitch;
      return this.s?.reference && (this.s.referenceReady || this.s.mode === 'demo') ? this.s.reference.pitch : null;
    },
    refCurve() {
      return this.comparisonMode === 'personal' && this.referencePitch ? this.geometry(this.referencePitch) : null;
    },
    differences() { return this.viewMath().differences(this.s?.pitch, this.comparisonMode === 'personal' && this.referencePitch ? this.referencePitch : undefined); },
    maxDifference() {
      const values = this.differences.map((value, index) => ({ value: Math.abs(value), index, valid: Number.isFinite(value) })).filter(item => item.valid);
      return values.length ? values.reduce((max, item) => item.value > max.value ? item : max) : null;
    },
    totalBend() { return this.viewMath().differences([this.s?.pitch?.[0]], [this.s?.pitch?.[3]])[0]; },
    relativeAngles() { return [0, 1, 2].map(index => this.viewMath().differences([this.s?.pitch?.[index]], [this.s?.pitch?.[index+1]])[0]); },
    sensorChartScale() { return this.viewMath().chart(this.s?.samples || [], [0,1,2,3]); },
    chartScale() { return this.viewMath().chart(this.s?.samples || [], this.selected); },
    visibleChartTicks() { return this.chartExpanded ? Array.from({length:9}, (_, i) => { const value = this.chartScale.limit * (1 - i / 4); return {value, y:this.chartScale.y(value)}; }) : this.chartScale.ticks; },
    chosen() {
      if (!this.chosenId) return null;
      return this.s.mode === 'connected' ? this.s.historyDetails?.[this.chosenId] : this.s.history.find(session => session.id === this.chosenId);
    },
    captureLabel() {
      const labels = { waiting: 'Đang chờ mẫu', stabilizing: 'Đang kiểm tra ổn định', unstable: 'Phát hiện chuyển động, đang đếm lại',
        invalid: 'Đang chờ đủ bốn cảm biến', ready: 'Đang lưu mốc' };
      return labels[this.s.referenceCapture?.status];
    },
    savedAngles() {
      const stats = this.chosen?.angleStats;
      return stats ? [...stats.pitch, ...stats.relative] : this.names.map(() => null);
    },
    periodSummary() {
      if (this.progressPeriod === 'Phiên') return { time: '42 phút', sessions: 1, events: 2, vibrations: 1 };
      if (this.progressPeriod === 'Ngày') return { time: '1 giờ 5 phút', sessions: 2, events: 4, vibrations: 2 };
      return { time: '5 giờ 20 phút', sessions: 7, events: 19, vibrations: 12 };
    },
    visibleRates() { return this.progressPeriod === '7 ngày' ? this.demoRates : this.demoRates.slice(-1); },
    visibleEvents() { return this.progressPeriod === '7 ngày' ? this.demoEvents : this.demoEvents.slice(-1); },
    filtered() {
      return (this.s.history || []).filter(session => {
        const sessionDate = new Date(session.started).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
        return (!this.from || sessionDate >= this.from) && (!this.to || sessionDate <= this.to);
      }).sort((first, second) => second.started - first.started);
    },
    bins() {
      const histogram = [0, 0, 0, 0, 0, 0];
      const session = this.chosen;
      if (this.s.mode === 'connected') return session?.metricLabel ? session.histogram ?? histogram : histogram;
      if (!session?.reference) return histogram;
      for (let index = 1; index < session.samples.length; index++) {
        const previousSample = session.samples[index - 1];
        const currentSample = session.samples[index];
        const elapsedMilliseconds = currentSample.t - previousSample.t;
        if (previousSample.pitch && currentSample.pitch && elapsedMilliseconds > 0 && elapsedMilliseconds <= 2000) {
          const deviationDegrees = this.rmsReferenceDeviation(previousSample.pitch, session.reference.pitch);
          if (deviationDegrees === null) continue;
          const binIndex = Math.min(5, Math.floor(deviationDegrees / 5));
          histogram[binIndex] += elapsedMilliseconds;
        }
      }
      return histogram;
    },
    binTotal() { return this.bins.reduce((total, duration) => total + duration, 0); }
  },

  methods: {
    rmsReferenceDeviation(pitch, reference) {
      if (!Array.isArray(pitch) || pitch.length !== 4 || !Array.isArray(reference) || reference.length !== 4 ||
        !pitch.every(Number.isFinite) || !reference.every(Number.isFinite)) return null;
      const wrap = angle => ((angle + 180) % 360 + 360) % 360 - 180;
      return Math.sqrt(pitch.reduce((sum, value, index) => {
        const error = wrap(value - reference[index]);
        return sum + error * error;
      }, 0) / 4);
    },
    mountTrends() {
      // Dashboard contains the full saved-session analysis; Demo stays isolated.
      const host=this.$refs.trendsHost||this.$refs.demoTrendsHost;
      if(!host||host._trendsApp)return;
      const component=/* F04_COMPONENT */;
      const root={render:()=>globalThis.Vue.h(component,this.page==='Demo'?{preview:{sessions:this.demoHistory,generating:this.demoHistoryGenerating,generation:this.demoHistoryGeneration},onGenerateHistory:()=>this.generateDemoHistory()}:{compact:this.page==='Progress'})};
      host._trendsApp=globalThis.Vue.createApp(root);this.trendsApp=host._trendsApp;host._trendsApp.mount(host);
      if(this.page==='Dashboard'&&location.hash==='#posture-analysis')this.$nextTick(()=>document.getElementById('posture-analysis')?.scrollIntoView());
    },
    disposeTrends() {this.trendsApp?.unmount();this.trendsApp=null;},
    releaseModal() {
      if (this.savedBodyOverflow !== undefined) { document.body.style.overflow = this.savedBodyOverflow; this.savedBodyOverflow = undefined; this.modalReturnFocus?.focus(); }
    },
    modalKeydown(event) {
      if (event.key !== 'Tab') return;
      const roots = [this.$refs.postureDialog, ...(this.demoControlsOpen ? [document.querySelector('.demo-floating-tools')] : [])];
      const items = roots.flatMap(root => root ? [...root.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href]')].filter(el => el.getClientRects().length) : []);
      const index = items.indexOf(document.activeElement);
      event.preventDefault(); items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    },
    toggleDemoPlayback() { this.demoPlaying = !this.demoPlaying; },
    onDemoPitchInput() { this.demoPlaying = false; this.demoSampleGap = true; this.recordDemoSample(); },
    tickDemo() {
      this.demoNow = Date.now();
      if (!this.demoPlaying) return;
      this.demoPhase += 0.1 * this.demoSpeed;
      const t = this.demoPhase;
      this.demoPitch = [22*Math.sin(t*0.7)+8, 15*Math.sin(t*0.7-0.55)+4, 10*Math.sin(t*0.7-1.1), 6*Math.sin(t*0.7-1.6)].map(v => Math.round(v*10)/10);
      this.recordDemoSample();
    },
    recordDemoSample() {
      const now = Date.now(), pitch = this.s.pitch.slice();
      const relative = this.viewMath().differences(pitch.slice(0,3), pitch.slice(1));
      const sample = {t:now, pitch, relative, gapBefore:this.demoSampleGap};
      this.demoSamples.push(sample);
      if (this.demoSamples.length > 601) this.demoSamples.shift();
      if(this.demoStarted!==null)this.demoSessionRecorder?.record(sample);
      // A pause is unmeasured time, including a short pause below the usual gap limit.
      this.demoSampleGap = !this.demoPlaying;
    },
    demoRecorderClass() { if(!globalThis.DemoSession) { /* F04_DEMO_CORE */ } return globalThis.DemoSession; },
    loadDemoHistory() {
      try { const saved=JSON.parse(localStorage.getItem('spt.demo.sessions.v1')||'[]');this.demoHistory=Array.isArray(saved)?saved.filter(item=>item?.meta?.device_id==='browser_demo'&&item.final).slice(-50):[]; }
      catch { this.demoNotice='Không đọc được lịch sử Demo đã lưu.'; }
    },
    saveDemoHistory(records) {
      const unique=new Map([...this.demoHistory,...records].map(record=>[record.meta.session_id,record]));
      const next=[...unique.values()].sort((a,b)=>a.meta.started_at_ms-b.meta.started_at_ms).slice(-50);
      try { localStorage.setItem('spt.demo.sessions.v1',JSON.stringify(next));this.demoHistory=next; }
      catch { this.demoHistory=next;this.demoNotice='Đã giữ phiên Demo trong bộ nhớ; trình duyệt không lưu được lịch sử local.'; }
    },
    async generateDemoHistory(reveal=false) {
      if(this.demoHistoryGenerating)return;
      this.demoHistoryGenerating=true;
      try {
      const Recorder=this.demoRecorderClass(),now=Date.now(),records=[];
      // Keep one randomized example per calendar day; regenerate without duplicating history.
      const monday=new Date(now+7*3600000);monday.setUTCHours(0,0,0,0);
      monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
      const weekStart=monday.getTime()-7*3600000;
      for(let i=0;i<14;i++) {
        const day=weekStart+(i-14)*86400000,start=day+Math.round((8+Math.random()*10)*3600000);
        const recorder=new Recorder({id:'demo_seed_'+day,start,reference:[0,0,0,0],simulateProlonged:true});
        const fraction=0.12+Math.random()*0.46,offset=Math.random()*(1-fraction),phase=Math.random()*6.28,boutCount=1+Math.floor(Math.random()*4);
        const highAngle=30+Math.random()*14,lowAngle=2+Math.random()*8,direction=Math.random()<0.2?-1:1;
        const ratios=[0.45+Math.random()*0.35,0.18+Math.random()*0.25,0.03+Math.random()*0.15];
        const duration=(18+Math.floor(Math.random()*25))*60000,count=duration/250;
        for(let n=0;n<=count;n++) {
          const position=(n/count*boutCount)%1,high=position>=offset&&position<offset+fraction,p1=direction*((high?highAngle:lowAngle)+2*Math.sin(n/20+phase));
          recorder.record({t:start+n*250,pitch:[p1,p1*ratios[0]+Math.sin(phase),p1*ratios[1],p1*ratios[2]]});
        }
        records.push(recorder.finish(start+duration));
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      this.demoHistoryGeneration++;
      this.saveDemoHistory(records);this.demoNotice='Đã tạo 14 phiên ngẫu nhiên trong lịch sử Demo.';
      if(reveal) {
        this.demoControlsOpen=false;
        if(this.viewMode==='3d')await this.setViewMode('2d');
        await this.$nextTick();document.querySelector('.demo-f04-preview')?.scrollIntoView({behavior:'smooth',block:'start'});
      }
      } finally {this.demoHistoryGenerating=false;}
    },
    sensorTimeline(index) { return this.viewMath().timeline(this.s.samples || [], index, this.sensorChartScale.limit); },
    demoPreset(name) { this.demoPitch = ({straight:[0,0,0,0], c:[35,25,15,5], s:[30,10,-15,-5]})[name].slice(); this.onDemoPitchInput(); },
    async setViewMode(mode) {
      if (mode === this.viewMode) return;
      if (mode === '3d') { this.modalReturnFocus = document.activeElement; this.savedBodyOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; }
      else this.releaseModal();
      if (mode !== '3d') this.dispose3d();
      this.viewMode = mode;
      this.view3dError = '';
      if (mode === '3d') { await this.$nextTick(); this.$refs.postureDialog?.focus(); await this.sync3d(); }
    },
    async sync3d() {
      const host = this.$refs.posture3dHost;
      if (!host || this.viewMode !== '3d' || !this.curve) return;
      try {
        if (!globalThis.posture3dLoad) {
          const load = src => new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = src; script.onload = resolve; script.onerror = () => reject(new Error('Không tải được mô hình 3D.')); document.head.appendChild(script); });
          const version = globalThis.sptAssetVersion ? '?v=' + encodeURIComponent(globalThis.sptAssetVersion) : '';
          globalThis.posture3dLoad = (globalThis.THREE ? Promise.resolve() : load('/spt/vendor/three.min.js')).then(() => globalThis.createPosture3D ? undefined : load('/spt/vendor/posture-3d.js' + version)).catch(error => { globalThis.posture3dLoad = null; throw error; });
        }
        await globalThis.posture3dLoad;
        if (this.viewMode !== '3d' || this.$refs.posture3dHost !== host || !this.curve) return;
        if (!host._viewer) host._viewer = globalThis.createPosture3D(host);
        host._viewer.update(this.curve);
      } catch (error) { this.view3dError = 'Không hiển thị được 3D. Hãy thử lại hoặc xem 2D.'; }
    },
    dispose3d() { const host = this.$refs.posture3dHost; if (host?._viewer) { host._viewer.destroy(); host._viewer = null; } },
    reset3d() { this.$refs.posture3dHost?._viewer?.reset(); },
    viewMath() {
      if (!globalThis.Spine2D) { /* F02.1_CORE */ }
      if (!globalThis.PostureView) { /* POSTURE_VIEW_CORE */ }
      return globalThis.PostureView;
    },
    toggleSeries(index) { this.selected = this.selected.includes(index) ? this.selected.filter(value => value !== index) : [...this.selected, index]; },
    sensorQuality(index) { const quality = this.s?.sensorStatus?.[index]; return ({missing:'Không tìm thấy MPU',read_error:'Lỗi đọc I2C',stale:'Mẫu quá cũ',motion:'Đang chuyển động mạnh',offline:'Mất kết nối'})[quality] || 'Chưa có dữ liệu'; },
    signed(value) { return Number.isFinite(value) ? (value > 0.05 ? '+' : '') + (Math.abs(value) < 0.05 ? '0.0' : value.toFixed(1)) : '—'; },
    loadViewConfig(state) {
      this.viewDeviceId = state.deviceId;
      this.displayDistances = null;
      this.localReference = null;
      try {
        const saved = JSON.parse(localStorage.getItem('spt.display.v1.' + state.deviceId) || '{}');
        if (this.viewMath().validDistances(saved.distances)) this.displayDistances = saved.distances;
        if (saved.reference?.pitch?.length === 4 && saved.reference.pitch.every(Number.isFinite)) this.localReference = saved.reference;
      } catch (_) { /* Invalid or unavailable browser storage leaves live data intact. */ }
      this.distanceForm = [...(this.displayDistances || (this.viewMath().validDistances(state.distances) ? state.distances : ['', '', '']))];
    },
    persistViewConfig() {
      if (this.page === 'Demo') return;
      try {
        localStorage.setItem('spt.display.v1.' + this.s.deviceId, JSON.stringify({ distances: this.displayDistances, reference: this.localReference }));
        window.dispatchEvent(new Event('spt-display-change'));
      }
      catch (_) { this.viewNotice = 'Trình duyệt chưa cho phép lưu. Các lựa chọn chỉ giữ đến khi tải lại trang.'; }
    },
    saveDisplayDistances() {
      if (!this.viewMath().validDistances(this.distanceForm)) { this.viewNotice = 'Nhập đủ ba khoảng cách từ 0 đến 1000 mm (lớn hơn 0).'; return; }
      this.displayDistances = [...this.distanceForm];
      this.viewNotice = 'Đã lưu khoảng cách cho sơ đồ trên trình duyệt này.';
      this.persistViewConfig();
    },
    captureViewReference() {
      if (!this.s.valid || !this.s.pitch?.every(Number.isFinite)) return;
      this.localReference = { pitch: [...this.s.pitch], timestamp: Date.now(), geometryRev: this.s.geometryRev, calibrationRev: this.s.calibrationRev };
      this.comparisonMode = 'personal';
      this.showReference = true;
      this.viewNotice = 'Đã chụp mốc hiển thị. Δ là góc hiện tại trừ góc của mốc vừa lưu.';
      this.persistViewConfig();
    },
    clearViewReference() {
      this.localReference = null;
      this.comparisonMode = 'zero';
      this.viewNotice = 'Đã xóa mốc hiển thị; đang so với trục đứng 0°.';
      this.persistViewConfig();
    },
    finite(value) { return Number.isFinite(value); },
    fmt(value) { return Number.isFinite(value) ? value.toFixed(1) : '—'; },
    degrees(value) { return Number.isFinite(value) ? this.fmt(value) + '°' : '—'; },
    postureLabel(value) { return { seated: 'Ngồi', standing: 'Đứng' }[value] || 'Chưa ghi tư thế'; },
    date(timestamp) {
      return timestamp ? new Date(timestamp).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—';
    },
    timeLabel(timestamp) {
      return timestamp ? new Date(timestamp).toLocaleTimeString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit'
      }) : '--:--';
    },
    duration(milliseconds) {
      if (!Number.isFinite(milliseconds)) return '—';
      const totalSeconds = Math.floor(milliseconds / 1000);
      return Math.floor(totalSeconds / 60) + ' phút ' + totalSeconds % 60 + ' giây';
    },
    elapsed(session) { return session.elapsedMs ?? (session.ended ? session.ended - session.started : null); },
    clockTime(milliseconds) {
      const totalSeconds = Math.floor(Math.max(0, milliseconds || 0) / 1000);
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor(totalSeconds / 60) % 60;
      const seconds = totalSeconds % 60;
      const minuteAndSecond = String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
      return hours > 0 ? String(hours).padStart(2, '0') + ':' + minuteAndSecond : minuteAndSecond;
    },
    dispatch(payload) {
      if (this.page === 'Demo') {
        if (payload.kind === 'command' && payload.command === 'START_SESSION' && this.s.valid) {
          if(this.demoStarted!==null)return;
          this.demoStarted = Date.now();
          const Recorder=this.demoRecorderClass();
          this.demoSessionRecorder=new Recorder({id:'demo_'+crypto.randomUUID(),start:this.demoStarted,reference:this.referencePitch,distances:this.demoDistances});
          this.demoSamples=[];this.demoSampleGap=false;this.demoPlaying=true;
          this.recordDemoSample();this.demoNotice = 'Đã bắt đầu phiên demo.';
        } else if (payload.kind === 'command' && payload.command === 'STOP_SESSION') {
          if(this.demoStarted===null)return;
          if(this.demoPlaying)this.recordDemoSample();const record=this.demoSessionRecorder.finish(Date.now());
          this.demoSessionRecorder=null;this.demoStarted = null; this.demoPlaying = false; this.demoNotice = 'Đã lưu phiên vào lịch sử Demo.';
          this.saveDemoHistory([record]);
        }
        return;
      }
      this.send({ payload: payload });
    },
    command(commandType, payload = {}) {
      this.dispatch({ kind: 'command', command: commandType, payload: payload });
    },
    startSession() {
      this.command('START_SESSION', { mode: !this.s.diagnosticOnly && this.useReference && this.s.referenceReady ? 'reference' : 'measurement_only' });
    },
    saveReference() {
      this.command('SAVE_REFERENCE', { posture: this.posture, guided_confirmation: this.guidedConfirmation });
      this.guidedConfirmation = false;
    },

    // Chỉ đổi kết quả hình học sang SVG. Toàn bộ công thức dựng cung nằm ở core.
    geometry(pitchDegrees) {
      if (!['demo', 'connected'].includes(this.s?.mode)) return null;
      return this.viewMath().posture(this.s, pitchDegrees, this.page === 'Demo' ? null : this.displayDistances);
    },
    timeline(seriesIndex) {
      return this.viewMath().timeline(this.s.samples || [], seriesIndex, this.chartScale.limit);
    },
    chooseSession(session) {
      this.chosenId = session.id;
      this.noteDraft = session.note || '';
      if (this.s.mode === 'connected') this.dispatch({ kind: 'historyDetail', id: session.id });
    },
    loadOlder(more) { this.dispatch({ kind: 'historyDetail', id: this.chosenId, more }); },
    sessionAverage(session, sensorIndex) {
      const samples = session.samples.filter(sample => sample.pitch && Number.isFinite(sample.pitch[sensorIndex]));
      if (!samples.length) return '—';
      const sum = samples.reduce((total, sample) => total + sample.pitch[sensorIndex], 0);
      return this.fmt(sum / samples.length);
    },
    sessionMax(session, sensorIndex) {
      const samples = (session.samples || []).filter(sample => sample.pitch && Number.isFinite(sample.pitch[sensorIndex]));
      return samples.length ? this.fmt(Math.max(...samples.map(sample => sample.pitch[sensorIndex]))) : '—';
    },
    sessionRelative(session, sensorIndex) {
      const samples = (session.samples || []).filter(sample => sample.pitch && Number.isFinite(sample.pitch[sensorIndex]) && Number.isFinite(sample.pitch[sensorIndex + 1]));
      if (!samples.length) return '—';
      const sum = samples.reduce((total, sample) => total + sample.pitch[sensorIndex] - sample.pitch[sensorIndex + 1], 0);
      return this.fmt(sum / samples.length);
    },
    historyLine(session, sensorIndex) {
      const samples = session.samples || [];
      const range = Math.max(45, ...(session.angleStats?.pitch ?? []).flatMap(stat =>
        [Math.abs(stat.min_deg ?? 0), Math.abs(stat.max_deg ?? 0)]));
      let path = '';
      let hasPreviousPoint = false;
      let previousMono;
      samples.forEach((sample, index) => {
        const angleDegrees = sample.pitch?.[sensorIndex];
        if (!Number.isFinite(angleDegrees)) { hasPreviousPoint = false; return; }
        const elapsedMs = this.elapsed(session);
        const positionX = elapsedMs > 0 ? Math.max(0, Math.min(600, (sample.t - session.started) * 600 / elapsedMs))
          : samples.length > 1 ? index * 600 / (samples.length - 1) : 0;
        if (sample.gapBefore || session.gaps?.some(gap => gap.startMono < sample.mono && (gap.endMono ?? Infinity) > previousMono)) hasPreviousPoint = false;
        path += (hasPreviousPoint ? ' L ' : ' M ') + positionX + ' ' + (90 - angleDegrees * 80 / range);
        hasPreviousPoint = true;
        previousMono = sample.mono;
      });
      return path;
    },
    dayLabel(dayIndex) {
      const date = new Date(Date.now() - (6 - dayIndex) * 86400000);
      return date.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' });
    },
    demoLine(values) {
      return values.map((value, index) => (index ? 'L ' : 'M ') + index * 100 + ' ' + (150 - value * 7)).join(' ');
    }
  }
};
</script>
