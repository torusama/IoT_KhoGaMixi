(function (scope, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../shared/geometry/spine2d'));
  else scope.PostureView = factory(scope.Spine2D);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';
  const finite = Number.isFinite;
  const validDistances = values => Array.isArray(values) && values.length === 3 && values.every(value => finite(value) && value > 0 && value <= 1000);
  function dimensions(state, displayDistances) {
    if (validDistances(displayDistances)) return { values: displayDistances, measured: true, source: 'display' };
    if ((state.mountingConfirmed || state.mode === 'demo') && validDistances(state.distances)) return { values: state.distances, measured: true, source: 'device' };
    return { values: [100, 100, 100], measured: false, source: 'normalized' };
  }
  function posture(state, pitch, displayDistances) {
    if (!state.valid || !Array.isArray(pitch) || pitch.length !== 4 || !pitch.every(finite) ||
        state.sensorStatus?.length !== 4 || !state.sensorStatus.every(value => value === 'ok')) return null;
    const lengths = dimensions(state, displayDistances);
    const ids = ['P1', 'P2', 'P3', 'P4'];
    const result = core.reconstructSpine2D({ pitchDeg: Object.fromEntries(ids.map((id, i) => [id, pitch[i]])),
      sensorStatus: Object.fromEntries(ids.map(id => [id, 'OK'])),
      distances: { d12: lengths.values[0], d23: lengths.values[1], d34: lengths.values[2] },
      unit: 'mm', frameValid: true, synchronized: true });
    if (!result.valid) return null;
    // Drawing space has a constant 300-unit spine length. Physical measurements
    // remain in result; normalized distances are never reported as millimetres.
    const scale = 300 / result.totalLength;
    const points = ['P4', 'P3', 'P2', 'P1'].map(id => [result.points[id].x * scale, -result.points[id].y * scale]);
    const polyline = result.curvePoints.map(point => [point.x * scale, -point.y * scale]);
    const path = polyline.map((point, i) => `${i ? 'L' : 'M'} ${point.join(' ')}`).join(' ');
    // A soft translucent band follows the measured curve; its width is
    // decorative and never affects positions or angles of the four sensors.
    const backRibbon = path;
    const [bottom, , middle, top] = points;
    let bodyPath = `M ${bottom[0] + 5} ${bottom[1] + 12}`;
    for (const point of polyline) bodyPath += ` L ${point[0] + 5} ${point[1]}`;
    bodyPath += ` C ${top[0] + 12} ${top[1] - 10} ${top[0] + 19} ${top[1] - 15} ${top[0] + 23} ${top[1] - 26}`;
    bodyPath += ` C ${top[0] + 25} ${top[1] - 36} ${top[0] + 19} ${top[1] - 44} ${top[0] + 21} ${top[1] - 57}`;
    bodyPath += ` C ${top[0] + 24} ${top[1] - 82} ${top[0] + 61} ${top[1] - 86} ${top[0] + 68} ${top[1] - 62}`;
    bodyPath += ` C ${top[0] + 70} ${top[1] - 54} ${top[0] + 70} ${top[1] - 49} ${top[0] + 78} ${top[1] - 42}`;
    bodyPath += ` Q ${top[0] + 84} ${top[1] - 37} ${top[0] + 74} ${top[1] - 33}`;
    bodyPath += ` C ${top[0] + 73} ${top[1] - 18} ${top[0] + 64} ${top[1] - 14} ${top[0] + 51} ${top[1] - 17}`;
    bodyPath += ` Q ${top[0] + 47} ${top[1] - 8} ${top[0] + 59} ${top[1] - 2}`;
    bodyPath += ` C ${top[0] + 105} ${top[1] + 15} ${top[0] + 108} ${top[1] + 56} ${middle[0] + 78} ${middle[1] + 38}`;
    bodyPath += ` C ${middle[0] + 68} ${middle[1] + 90} ${bottom[0] + 82} ${bottom[1] - 30} ${bottom[0] + 79} ${bottom[1] + 12}`;
    bodyPath += ` Q ${bottom[0] + 42} ${bottom[1] + 27} ${bottom[0] + 5} ${bottom[1] + 12} Z`;
    const shoulderPath = `M ${top[0] + 45} ${top[1] + 13} C ${top[0] + 75} ${top[1] + 27} ${middle[0] + 81} ${middle[1] - 18} ${middle[0] + 69} ${middle[1] + 26}`;
    const xs = polyline.map(point => point[0]);
    const ys = polyline.map(point => point[1]);
    const left = Math.min(...xs) - 40;
    const right = Math.max(...xs) + 116;
    const upper = Math.min(...ys) - 94;
    const lower = Math.max(...ys) + 34;
    const p1 = result.points.P1;
    return { points, polyline, path, backRibbon, bodyPath, shoulderPath, lengths,
      viewBox: [left, upper, right - left, lower - upper].join(' '),
      lean: Math.atan2(p1.x, p1.y) * 180 / Math.PI,
      offsetMm: lengths.measured ? p1.x : null,
      relative: [0, 1, 2].map(i => core.wrapDegrees(pitch[i] - pitch[i + 1])) };
  }
  function differences(pitch, reference = [0, 0, 0, 0]) {
    return [0, 1, 2, 3].map(i => finite(pitch?.[i]) && finite(reference?.[i]) ? core.wrapDegrees(pitch[i] - reference[i]) : null);
  }
  function profileComparison(current, reference) {
    if (!current) return null;
    const { measured, values } = current.lengths;
    const totalLength = measured ? values.reduce((sum, length) => sum + length, 0) / 10 : 100;
    const unitsPerDrawingPoint = totalLength / 300;
    const points = reference ? [...current.polyline, ...reference.polyline] : current.polyline;
    const maxOffset = Math.max(...points.map(([x]) => Math.abs(x))) * unitsPerDrawingPoint;
    const minHeight = Math.min(0, ...points.map(([, y]) => -y)) * unitsPerDrawingPoint;
    const desiredStep = Math.max(totalLength / 5, 0.01);
    const magnitude = 10 ** Math.floor(Math.log10(desiredStep));
    const step = [1, 2, 5, 10].map(value => value * magnitude).find(value => value >= desiredStep);
    const horizontalSteps = Math.max(2, Math.ceil(maxOffset / step));
    const bottomStep = Math.floor(minHeight / step);
    const topStep = Math.ceil(totalLength / step);

    const plot = { left: 53, right: 324, top: 14, bottom: 318 };
    const width = plot.right - plot.left;
    const height = plot.bottom - plot.top;
    const heightRange = (topStep - bottomStep) * step;
    // Use one scale for both axes and both curves, with the P4 origin shared.
    const unitScale = Math.min((width - 12) / (2 * horizontalSteps * step), (height - 12) / heightRange);
    const originX = plot.left + width / 2;
    const originY = plot.bottom - (height - heightRange * unitScale) / 2 + bottomStep * step * unitScale;
    const drawingScale = unitsPerDrawingPoint * unitScale;
    const formatter = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
    const ticks = (first, last, position) => Array.from({ length: last - first + 1 }, (_, index) => {
      const value = (first + index) * step;
      return { label: formatter.format(value), position: position(value) };
    });

    return {
      plot, unit: measured ? 'cm' : '%', markerRadius: 3.2 / drawingScale,
      transform: `translate(${originX} ${originY}) scale(${drawingScale})`,
      xTicks: ticks(-horizontalSteps, horizontalSteps, value => originX + value * unitScale),
      yTicks: ticks(bottomStep, topStep, value => originY - value * unitScale)
    };
  }
  function chart(samples, selected) {
    const last = [...samples].reverse().find(sample => finite(sample.t))?.t;
    const visible = finite(last) ? samples.filter(sample => finite(sample.t) && sample.t >= last - 60000 && sample.t <= last) : [];
    const values = visible.flatMap(sample => selected.map(i => i < 4 ? sample.pitch?.[i] : sample.relative?.[i - 4])).filter(finite);
    const limit = Math.max(10, Math.ceil(Math.max(0, ...values.map(Math.abs)) / 10) * 10);
    const y = value => 110 - value * 92 / limit;
    return { limit, y, ticks: [limit, limit / 2, 0, -limit / 2, -limit].map(value => ({ value, y: y(value) })) };
  }
  function timeline(samples, index, limit) {
    const last = [...samples].reverse().find(sample => finite(sample.t))?.t;
    if (!finite(last)) return '';
    const duration = 60000;
    const first = last - duration;
    let path = '', previous = null;
    for (const sample of samples) {
      if (!finite(sample.t) || sample.t < first || sample.t > last) { previous = null; continue; }
      const value = index < 4 ? sample.pitch?.[index] : sample.relative?.[index - 4];
      if (!finite(value) || !finite(sample.t)) { previous = null; continue; }
      // Dashboard polls once a second; a delayed poll is not itself a lost
      // acquisition frame. Explicit device gaps and null samples remain gaps.
      const gap = sample.gapBefore || (previous && (sample.t - previous.t > 5000 || sample.t <= previous.t));
      path += `${previous && !gap ? ' L' : ' M'} ${(sample.t - first) * 720 / duration} ${110 - value * 92 / limit}`;
      previous = sample;
    }
    return path;
  }
  return { validDistances, dimensions, posture, differences, profileComparison, chart, timeline };
});
