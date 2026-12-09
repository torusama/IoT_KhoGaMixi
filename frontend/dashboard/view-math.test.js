const { test } = require('node:test');
const assert = require('node:assert/strict');
const view = require('./view-math');
const state = { mode: 'connected', valid: true, curveReady: false, diagnosticOnly: true,
  sensorStatus: ['ok', 'ok', 'ok', 'ok'], distances: null, mountingConfirmed: false };

test('four live sensors produce an illustration even in diagnostic mode without physical distances', () => {
  const drawing = view.posture(state, [10, 5, 3, 8]);
  assert.ok(drawing.path.length > 100);
  assert.equal(drawing.points.length, 4);
  assert.equal(drawing.lengths.measured, false);
  assert.equal(drawing.offsetMm, null);
  assert.equal(drawing.backRibbon, drawing.path);
});
test('measured distances affect proportions, while straight tilt keeps its real angle', () => {
  const mounted = { ...state, diagnosticOnly: false, mountingConfirmed: true, distances: [70, 85, 95] };
  const drawing = view.posture(mounted, [20, 20, 20, 20]);
  assert.equal(drawing.lengths.measured, true);
  assert.ok(Math.abs(drawing.lean - 20) < 1e-10);
  assert.ok(Math.abs(drawing.offsetMm - 250 * Math.sin(20 * Math.PI / 180)) < 1e-9);
  const top = drawing.points[3], second = drawing.points[2];
  assert.ok(Math.abs(Math.hypot(top[0]-second[0], top[1]-second[1]) - 300*70/250) < 1e-9);
});
test('3D spine points track the same changing sensor geometry as the 2D curve', () => {
  const straight = view.posture(state, [0,0,0,0]);
  const bent = view.posture(state, [35,20,10,0]);
  assert.equal(straight.polyline.length, bent.polyline.length);
  assert.deepEqual(straight.polyline[0], bent.polyline[0]);
  assert.ok(Math.abs(bent.polyline.at(-1)[0] - straight.polyline.at(-1)[0]) > 20);
  for (const point of bent.points) assert.ok(bent.polyline.some(sample => Math.hypot(sample[0]-point[0],sample[1]-point[1]) < 1e-8));
});
test('missing or invalid sensor data clears the figure instead of retaining a previous curve', () => {
  assert.equal(view.posture({ ...state, valid: false }, [10, 5, 3, 8]), null);
  assert.equal(view.posture({ ...state, sensorStatus: ['ok', 'ok', 'missing', 'ok'] }, [10, 5, null, 8]), null);
  assert.equal(view.posture(state, [10, 5, NaN, 8]), null);
});
test('display references compare signed angles with wraparound and preserve unavailable values', () => {
  assert.deepEqual(view.differences([10, -5, 179, null], [8, 0, -179, 0]), [2, -5, -2, null]);
});
test('profile comparison fits both curves on one scale from the P4 origin', () => {
  const mounted = { ...state, diagnosticOnly: false, mountingConfirmed: true, distances: [70, 85, 95] };
  const current = view.posture(mounted, [25, 20, 10, 5]);
  const reference = view.posture(mounted, [-120, -115, -110, -105]);
  const comparison = view.profileComparison(current, reference);
  const [originX, originY, scale] = comparison.transform.match(/-?[\d.]+/g).map(Number);
  assert.equal(comparison.unit, 'cm');
  assert.equal(comparison.xTicks.find(tick => tick.label === '0').position, originX);
  assert.equal(comparison.yTicks.find(tick => tick.label === '0').position, originY);
  assert.ok(comparison.yTicks.some(tick => tick.label.startsWith('-')));
  for (const [x, y] of [...current.polyline, ...reference.polyline]) {
    assert.ok(originX + x * scale >= comparison.plot.left && originX + x * scale <= comparison.plot.right);
    assert.ok(originY + y * scale >= comparison.plot.top && originY + y * scale <= comparison.plot.bottom);
  }
  assert.equal(view.profileComparison(view.posture(state, [15, 3, -7, 4])).unit, '%');
  assert.equal(view.profileComparison(null, reference), null);
});
test('chart zero and paths use a fixed one-minute window', () => {
  const samples = [{t:1000, pitch:[-65]}, {t:1500,pitch:[0]}, {t:2000,pitch:[65]}];
  const scale = view.chart(samples, [0]);
  assert.equal(scale.limit, 70);
  assert.equal(scale.y(0), 110);
  const path = view.timeline(samples, 0, scale.limit);
  assert.match(path, /L 714 110/);
  assert.match(path, /L 720 /);
  for (const tick of scale.ticks) assert.equal(tick.y, scale.y(tick.value));
});
test('latest sample stays at the right and earlier samples move left as time advances', () => {
  const before = view.timeline([{t:1000,pitch:[5]}, {t:2000,pitch:[6]}], 0, 10);
  const after = view.timeline([{t:1000,pitch:[5]}, {t:2000,pitch:[6]}, {t:3000,pitch:[7]}], 0, 10);
  assert.match(before, /M 708 /);
  assert.match(after, /M 696 /);
  assert.match(after, /L 720 /);
});
test('chart preserves explicit gaps, null samples and long time gaps', () => {
  const samples = [{t:1000,pitch:[5]}, {t:2000,pitch:[null]}, {t:3000,pitch:[7]},
    {t:4000,pitch:[8],gapBefore:true}, {t:10000,pitch:[9]}];
  const path = view.timeline(samples, 0, 10);
  assert.equal((path.match(/M /g) || []).length, 4);
  assert.equal((path.match(/h 0/g) || []).length, 4);
  assert.doesNotMatch(path, / L /);
  assert.equal(view.validDistances([70, 0, 80]), false);
  assert.equal(view.validDistances(['70', 80, 90]), false);
});
test('a delayed two-second dashboard poll does not invent a sensor gap', () => {
  const samples = [{t:1000,pitch:[5]}, {t:3200,pitch:[6]}];
  assert.equal((view.timeline(samples, 0, 10).match(/M /g) || []).length, 1);
  assert.match(view.timeline(samples, 0, 10), / L /);
});
