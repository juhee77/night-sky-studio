import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookAt, perspective } from '../src/camera.ts';
import { planShots, shotCamera } from '../src/director.ts';
import { Simulation } from '../src/sim.ts';
import { expandShow, type Launcher, type Show, type Vec3 } from '../src/show.ts';
import { VENUES } from '../src/venues.ts';

const launchers: Launcher[] = [
  { id: 'barge-1', kind: 'barge', pos: [-220, 0, 0] },
  { id: 'barge-2', kind: 'barge', pos: [0, 0, -80] },
  { id: 'barge-3', kind: 'barge', pos: [220, 0, 60] },
];
// 한 발씩 이어지다 30초에 모든 바지선에서 큰 한 방
const cues: Show['cues'] = [
  ...Array.from({ length: 50 }, (_, k) => ({ t: 5 + k, at: launchers[k % 3].id, type: 'peony' as const, size: 3 as const, colors: ['gold' as const] })),
  ...launchers.map((l) => ({ t: 30, at: l.id, type: 'chrysanthemum' as const, size: 10 as const, colors: ['white' as const] })),
];
const show: Show = { version: 1, seed: 42, venue: { preset: 'river-bridge-city' }, launchers, cues };
const seats = Object.values(VENUES['river-bridge-city'].seats);
const mul = (a: Float32Array, b: Float32Array) => {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[i * 4 + j] += a[k * 4 + j] * b[i * 4 + k];
  return o;
};
const plan = (seed: number) => planShots(expandShow(show).launches, seats, 60, seed, [0, 170, 0]);

test('연출 카메라: 같은 쇼는 같은 길, 곡 전체를 빈틈없이 덮는다', () => {
  const a = plan(42);
  assert.deepEqual(plan(42), a);
  assert.notDeepEqual(plan(7), a);
  assert.equal(a[0].start, 0);
  for (let i = 1; i < a.length; i++) assert.ok(Math.abs(a[i].start - a[i - 1].end) < 1e-9);
  assert.ok(a[a.length - 1].end >= 60);
  // 평면도(위에서 보기) 자리는 쓰지 않는다
  for (const s of a) assert.ok(s.from.eye[1] < 400);
});

test('연출 카메라: 큰 한 방 1초 전에 다가가는 샷, 피날레는 넓게 잡고 다가간다', () => {
  const a = plan(42);
  const close = a.find((s) => s.kind === 'close');
  assert.ok(close, a.map((s) => s.kind).join());
  assert.ok(Math.abs(close!.start - 29) < 1e-9, `${close!.start}`);
  const fin = a[a.length - 1];
  assert.equal(fin.kind, 'finale');
  const d = (cam: { eye: number[] }) => Math.hypot(cam.eye[0], cam.eye[2]);
  assert.ok(d(fin.to) < d(fin.from));
});

test('연출 카메라: 샷 안에서는 천천히 움직이고, 바뀔 때만 끊어 넘어간다', () => {
  const a = plan(42);
  const starts = a.map((s) => s.start);
  let prev = shotCamera(a, 0)!;
  for (let t = 0.05; t < 60; t += 0.05) {
    const cam = shotCamera(a, t)!;
    const jump = Math.hypot(cam.eye[0] - prev.eye[0], cam.eye[1] - prev.eye[1], cam.eye[2] - prev.eye[2]);
    const cut = starts.some((s) => s > t - 0.05 && s <= t);
    if (!cut) assert.ok(jump < 15, `t=${t.toFixed(2)} ${jump.toFixed(1)}m`);
    prev = cam;
  }
});

test('연출 카메라: 큰 불꽃이 화면 위로 잘리지 않는다 (불꽃 바로 밑으로 들어가지 않고, 고개를 들거나 넓게 잡는다)', () => {
  for (const id of ['narrow-river', 'hangang', 'river-bridge-city']) {
    const v = VENUES[id];
    const barges = v.launchers.filter((l) => l.kind === 'barge');
    const big: Show = {
      version: 1, seed: 5, venue: { preset: id }, launchers: v.launchers,
      cues: Array.from({ length: 12 }, (_, k) => ({ t: 6 + k * 4, at: barges[k % barges.length].id, type: 'chrysanthemum' as const, size: (k % 3 ? 10 : 7) as 7 | 10, colors: ['gold' as const] })),
    };
    const sim = new Simulation(big);
    const n = barges.length;
    const center: Vec3 = [barges.reduce((s, l) => s + l.pos[0], 0) / n, 170, barges.reduce((s, l) => s + l.pos[2], 0) / n];
    const shots = planShots(sim.launches, Object.values(v.seats), Math.max(sim.duration, 10), big.seed, center);
    for (let t = 7; t < 52; t += 0.75) {
      sim.advanceTo(t);
      const c = shotCamera(shots, t)!;
      const m = mul(perspective((c.fovY * Math.PI) / 180, 16 / 9), lookAt(c.eye, c.target));
      const p = sim.pool;
      for (let i = 0; i < p.count; i++) {
        const x = p.px[i], y = p.py[i], z = p.pz[i];
        if (y < 60) continue; // 올라가는 알·물가 불꽃은 빼고 하늘에 퍼진 별만
        const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        assert.ok(w > 0 && cy / w <= 1, `${id} ${t.toFixed(2)}s 별 (${Math.round(x)}, ${Math.round(y)}, ${Math.round(z)})이 화면 위로 잘림`);
      }
    }
  }
});
