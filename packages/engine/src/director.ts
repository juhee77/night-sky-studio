// 연출 카메라: 쇼를 보고 카메라 길을 미리 짜 둔다. 같은 쇼면 언제 봐도 같은 길이다 (쇼 시드로 정한다).
// 평소에는 7~11초마다 관람석을 바꿔 가며 천천히 다가가거나 옆으로 흐르고,
// 큰 한 방이 오기 1초 전에는 그쪽으로 다가가며, 피날레는 가까운 자리에서 넓게 잡았다가 천천히 다가간다.

import type { Camera } from './camera.ts';
import { SIZE_SPECS } from './catalog.ts';
import { mulberry32 } from './rng.ts';
import type { Launch, Vec3 } from './show.ts';
import type { Seat } from './venues.ts';

export interface Shot {
  start: number;
  end: number;
  from: Camera;
  to: Camera;
  kind: 'drift' | 'push' | 'close' | 'finale';
}

const DEG = Math.PI / 180;
/** 화면 가장자리에서 이만큼(반 화각의 비율) 안쪽에 불꽃 꼭대기가 오게 한다 */
const FILL = 0.84;
/** 불꽃을 다 담으려고 넓히는 세로 화각의 끝(도) */
const MAX_FOV = 72;

interface Span {
  x: number;
  y: number;
  z: number;
  /** 퍼지는 반지름 (별 꼬리·빛 번짐이 있어 조금 더 잡는다) */
  r: number;
}

/** 하늘에 터지는 알이 퍼지는 공 (땅 위 불꽃·드론은 빼고) */
function burstSpan(l: Launch): Span | null {
  if (l.type === 'niagara' || l.type === 'lancework' || l.type === 'drones') return null;
  const spec = SIZE_SPECS[l.size];
  if (!spec) return null;
  const tilt = l.angle * DEG;
  const y = l.origin[1] + spec.height * Math.cos(tilt);
  return { x: l.origin[0] + spec.height * Math.sin(tilt), y, z: l.origin[2], r: spec.spread * 0.55 };
}

/**
 * 그 샷 동안 터질 불꽃이 위아래로 다 들어오게 카메라를 고친다.
 * 꼭대기가 잘리면 고개를 들고, 아래까지 한 화면에 안 들어오면 화각을 넓힌다 (MAX_FOV까지). 그래도 안 되면 꼭대기를 지킨다.
 */
function frame(c: Camera, spans: Span[], minFov = c.fovY): Camera {
  if (!spans.length) return c;
  const dx = c.target[0] - c.eye[0];
  const dz = c.target[2] - c.eye[2];
  const flat = Math.hypot(dx, dz) || 1;
  const fx = dx / flat;
  const fz = dz / flat;
  // 카메라가 바라보는 수평 방향으로 잰 앞 거리와 높이 차. 불꽃 공의 둘레(카메라 쪽으로 퍼진 별까지)를 30°마다 잰다.
  // 지평선(눈높이)도 되도록 담아 도시 야경을 남긴다.
  const pts: [number, number][] = [];
  const horizon: [number, number][] = [];
  for (const s of spans) {
    const f = (s.x - c.eye[0]) * fx + (s.z - c.eye[2]) * fz;
    if (f < 20) continue; // 카메라 옆이나 뒤에서 터지는 것은 맞추지 않는다
    for (let a = 0; a < 12; a++) {
      const th = (a / 12) * 2 * Math.PI;
      pts.push([Math.max(10, f + s.r * Math.cos(th)), s.y + s.r * Math.sin(th) - c.eye[1]]);
    }
    horizon.push([f, -c.eye[1]]);
  }
  if (!pts.length) return c;
  const base = Math.atan2(c.target[1] - c.eye[1], flat);
  /** 고개를 pitch만큼 들었을 때 화면 세로 위치(tan 단위)의 가장 위·아래 */
  const extent = (list: [number, number][], pitch: number): [number, number] => {
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    let hi = -Infinity;
    let lo = Infinity;
    for (const [f, h] of list) {
      const z = f * cp + h * sp;
      const y = h * cp - f * sp;
      const v = z > 1 ? y / z : 99;
      hi = Math.max(hi, v);
      lo = Math.min(lo, v);
    }
    return [hi, lo];
  };
  // 가장 좁은 화각부터, 위아래가 다 들어오는 고개 각도 가운데 원래 각도에 가장 가까운 것을 고른다.
  // 먼저 지평선까지 함께 담아 보고, 안 되면 불꽃만 담는다.
  for (const list of [[...pts, ...horizon], pts]) {
    for (let fovY = Math.max(c.fovY, minFov); fovY <= MAX_FOV + 1e-9; fovY += 1) {
      const lim = FILL * Math.tan((fovY / 2) * DEG);
      let best: number | null = null;
      for (let p = -10; p <= 80; p += 0.5) {
        const [hi, lo] = extent(list, p * DEG);
        if (hi <= lim && lo >= -lim && (best === null || Math.abs(p * DEG - base) < Math.abs(best - base))) best = p * DEG;
      }
      if (best !== null) return aim(c, flat, best, fovY);
    }
  }
  // 다 못 담으면 가장 넓은 화각에서 꼭대기가 들어오는 가장 낮은 고개 각도
  const lim = FILL * Math.tan((MAX_FOV / 2) * DEG);
  for (let p = -10; p <= 85; p += 0.5) if (extent(pts, p * DEG)[0] <= lim) return aim(c, flat, Math.max(base, p * DEG), MAX_FOV);
  return aim(c, flat, 85 * DEG, MAX_FOV);
}

function aim(c: Camera, flat: number, pitch: number, fovY: number): Camera {
  return { eye: c.eye, target: [c.target[0], c.eye[1] + flat * Math.tan(pitch), c.target[2]], fovY };
}

const lerp3 = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const ease = (k: number) => k * k * (3 - 2 * k);

/** 초마다 얼마나 크게 터지는지 (알 크기를 더한 값) */
function intensity(launches: Launch[], duration: number): number[] {
  const per = new Array(Math.max(1, Math.ceil(duration))).fill(0);
  for (const l of launches) {
    const i = Math.floor(l.burstAt);
    if (i >= 0 && i < per.length) per[i] += l.type === 'cake' ? 1 : l.size;
  }
  return per;
}

/**
 * seats: 땅 위 관람석들 (평면도 제외). center: 불꽃이 터지는 가운데 (바지선들 가운데 높이 170m쯤).
 * clear: 카메라가 그 자리에 있어도 되는지 (건물 속, 벽에 붙은 자리, 불꽃 쪽이 건물에 가린 자리면 false).
 * 길 위 어디라도 막히면 그 샷은 더 짧게 움직이는 샷으로, 그래도 막히면 막히지 않은 관람석에 가만히 선 샷으로 바꾼다.
 */
export function planShots(
  launches: Launch[], seats: Seat[], duration: number, seed: number, center: Vec3, clear: (eye: Vec3) => boolean = () => true,
): Shot[] {
  const ground = seats.filter((s) => !s.plan);
  if (!ground.length || duration <= 0) return [];
  const rnd = mulberry32(seed ^ 0x5eed);
  const per = intensity(launches, duration);
  const mean = per.reduce((a, b) => a + b, 0) / per.length || 1;
  // 큰 한 방: 평소의 세 배 넘게 몰린 1초 (서로 6초 넘게 떨어진 것만)
  const peaks: number[] = [];
  per.forEach((v, i) => {
    if (v > mean * 3 && v >= (per[i - 1] ?? 0) && v >= (per[i + 1] ?? 0) && peaks.every((p) => i - p > 6)) peaks.push(i);
  });
  const finale = duration * 0.85;
  // 피날레: 가장 가까운 관람석에서 조금 물러나 넓게 잡았다가 다가간다 (먼 자리에서는 불꽃이 작아 보인다).
  const dist = (s: Seat) => Math.hypot(s.eye[0] - center[0], s.eye[2] - center[2]);
  const nearest = [...ground].sort((a, b) => dist(a) - dist(b))[0];

  const shots: Shot[] = [];
  let t = 0;
  let last = -1;
  const pickSeat = () => {
    let k = Math.floor(rnd() * ground.length);
    if (ground.length > 1 && k === last) k = (k + 1) % ground.length;
    last = k;
    return ground[k];
  };
  // 이 샷 동안 하늘에 떠 있을 불꽃 (샷이 끝나기 직전에 터지는 것부터, 샷 전에 터져 아직 지지 않은 버들까지)
  const spansIn = (start: number, end: number) => launches.filter((l) => l.burstAt >= start - 5 && l.burstAt < end + 0.5).map(burstSpan).filter((s) => s !== null);
  // 큰 불꽃 바로 밑으로 들어가면 카메라 쪽으로 퍼진 별이 머리 위로 지나가 화면에 담을 수 없다.
  // 그 샷에 터지는 가장 큰 불꽃 지름의 1.1배보다 가까이 다가가지 않는다 (관람석이 더 가까우면 조금 물러난다).
  let room = 0;
  const toward = (s: Seat, kWant: number, keep = room): Camera => {
    const d = Math.hypot(s.eye[0] - center[0], s.eye[2] - center[2]) || 1;
    const k = Math.max(Math.min(kWant, -0.4), Math.min(kWant, 1 - keep / d));
    const target: Vec3 = [center[0] * 0.5 + s.target[0] * 0.5, s.target[1], center[2] * 0.5 + s.target[2] * 0.5];
    const eye = lerp3(s.eye, [center[0], s.eye[1], center[2]], k);
    // 다가가도 땅에 붙지 않게, 가까워질수록 조금 위로
    eye[1] = Math.max(s.eye[1], s.eye[1] + 40 * k);
    return { eye, target, fovY: s.fovY };
  };
  // 관람석 자리 그대로는 늘 된다 (63빌딩 전망대처럼 일부러 벽 바로 바깥에 둔 자리도 있다)
  const ok = (e: Vec3) => ground.some((g) => Math.hypot(g.eye[0] - e[0], g.eye[1] - e[1], g.eye[2] - e[2]) < 1) || clear(e);
  const pathClear = (a: Camera, b: Camera) => [0, 0.25, 0.5, 0.75, 1].every((k) => ok(lerp3(a.eye, b.eye, k)));
  const add = (shot: Shot, seat: Seat) => {
    if (!pathClear(shot.from, shot.to)) {
      const from = toward(seat, 0);
      const to = toward(seat, shot.kind === 'finale' || shot.kind === 'close' ? 0.2 : 0.12);
      if (pathClear(from, to)) Object.assign(shot, { from, to });
      else {
        // 그 관람석이 막혔으면 막히지 않은 다른 관람석에 가만히 선다 (모두 막혔으면 그 자리 그대로)
        const other = [seat, ...ground].map((g) => toward(g, 0)).find((c) => clear(c.eye)) ?? toward(seat, 0, 0);
        Object.assign(shot, { from: other, to: other });
      }
    }
    const spans = spansIn(shot.start, shot.end);
    // 처음과 끝을 같은 화각으로 맞춰야 그 사이(둘을 섞은 카메라)에서도 잘리지 않는다.
    const fov = Math.max(frame(shot.from, spans).fovY, frame(shot.to, spans).fovY);
    shot.from = frame(shot.from, spans, fov);
    shot.to = frame(shot.to, spans, fov);
    shots.push(shot);
  };
  const keepFor = (start: number, end: number) => Math.max(0, ...spansIn(start, end).map((s) => 2 * s.r));
  while (t < duration) {
    if (t >= finale - 0.5) {
      room = keepFor(t, duration);
      add({ start: t, end: duration + 5, kind: 'finale', from: toward(nearest, -0.3), to: toward(nearest, 0.2) }, nearest);
      break;
    }
    const nextPeak = peaks.find((p) => p - 1 > t + 2);
    let len = 7 + rnd() * 4;
    // 큰 한 방 1초 전에 끊어 다가가는 샷을 시작한다.
    if (nextPeak !== undefined && nextPeak - 1 < t + len) len = nextPeak - 1 - t;
    len = Math.min(len, finale - t);
    const seat = pickSeat();
    room = keepFor(t, t + len);
    const atPeak = peaks.some((p) => Math.abs(p - 1 - t) < 0.01);
    if (atPeak) {
      add({ start: t, end: t + len, kind: 'close', from: toward(seat, 0.15), to: toward(seat, 0.45) }, seat);
    } else if (rnd() < 0.5) {
      add({ start: t, end: t + len, kind: 'push', from: toward(seat, 0), to: toward(seat, 0.12) }, seat);
    } else {
      // 옆으로 흐르기: 관람석 둘레를 조금 돈다
      const side = (rnd() < 0.5 ? -1 : 1) * 60;
      const from = toward(seat, 0.04);
      const to = { ...from, eye: [from.eye[0] + side, from.eye[1], from.eye[2]] as Vec3 };
      from.eye = [from.eye[0] - side, from.eye[1], from.eye[2]];
      add({ start: t, end: t + len, kind: 'drift', from, to }, seat);
    }
    t += len;
  }
  return shots;
}

/** 그 시각의 카메라: 샷 안에서는 천천히 움직이고, 샷이 바뀔 때는 중계처럼 끊어 넘어간다 (먼 관람석 사이를 날아가면 어지럽다). */
export function shotCamera(shots: Shot[], t: number): Camera | null {
  if (!shots.length) return null;
  const i = shots.findIndex((s) => t < s.end);
  const s = i === -1 ? shots[shots.length - 1] : shots[i];
  const k = ease(Math.min(1, Math.max(0, (t - s.start) / Math.max(0.1, s.end - s.start))));
  return { eye: lerp3(s.from.eye, s.to.eye, k), target: lerp3(s.from.target, s.to.target, k), fovY: s.from.fovY + (s.to.fovY - s.from.fovY) * k };
}
