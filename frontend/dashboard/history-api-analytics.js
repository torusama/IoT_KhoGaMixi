'use strict';
const { HistoryDataService } = require('../../backend/analytics/history-service');

// Adapt the existing authenticated History API to the shared F04 calculator.
// This supports backend processes with missing routes or an older report shape.
class HistoryApiAnalytics extends HistoryDataService {
  constructor(request) {
    const store = { kind: 'unknown', async get() { return null; } };
    super({ store, now: Date.now });
    this.request = request;
    this.service.sessionInfo = sessionId => this.cached('session:' + sessionId,
      () => this.request('/sessions/' + encodeURIComponent(sessionId)));
  }

  async sessions(deviceId, refresh) {
    return this.cached('sessions:' + deviceId, async () => {
      const health = await this.request('/health');
      this.store.kind = health.storage;
      const records = [];
      let before;
      do {
        const query = new URLSearchParams({ device_id: deviceId, limit: '100' });
        if (before) query.set('before', before);
        const page = await this.request('/sessions?' + query);
        for (let index = 0; index < page.items.length; index += 8) {
          const batch = page.items.slice(index, index + 8);
          records.push(...await Promise.all(batch.map(meta => {
            const key = 'session:' + meta.session_id;
            return this.cached(key, () => this.request('/sessions/' + encodeURIComponent(meta.session_id)), refresh);
          })));
        }
        if (page.next_cursor === before && before) throw new Error('History pagination did not advance');
        before = page.next_cursor;
      } while (before && records.length < 2000);
      return { records, truncated: Boolean(before) };
    }, refresh);
  }

  async collection(path, maximum = 5000) {
    const match = /^sessions\/([A-Za-z0-9_-]+)\/(events|keyframes)$/.exec(path);
    if (!match) throw new Error('Unsupported History collection');
    const items = [];
    let before;
    do {
      const query = new URLSearchParams({ limit: '200' });
      if (before) query.set('before', before);
      const page = await this.request(`/sessions/${match[1]}/${match[2]}?${query}`);
      items.push(...page.items);
      if (page.next_cursor === before && before) throw new Error('History pagination did not advance');
      before = page.next_cursor;
    } while (before && items.length < maximum);
    return { items, truncated: Boolean(before) };
  }

  async report(query) {
    const report = await super.report(query);
    report.warnings.push('Báo cáo được tính từ API Nhật ký của backend đang chạy. Phân bố và thống kê vùng lưng chỉ hiện khi lịch sử có dữ liệu tương ứng.');
    return report;
  }
  // The legacy History API has no endpoint for this additive sidecar.
  async postureTimeline() {return {items:[],truncated:false};}
}
module.exports = { HistoryApiAnalytics };
