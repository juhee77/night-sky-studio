// 3D 도시: 무대의 건물과 다리를 입체 모형(삼각형)으로 만든다.
// 건물은 앞면·옆면·지붕이 있는 상자이고, 창문은 셰이더가 층마다 격자로 그린다 (몇 개는 불이 켜져 있다).
// 다리는 상판·교각·아치·주탑을 상자로 만들고, 상판을 따라 가로등을 단다.
// 강변도로에는 차 불빛이 오간다 (시각만으로 정해지므로 같은 시각이면 늘 같다).

import { RENDER_STRIDE } from '../sim.ts';
import type { Vec3 } from '../show.ts';
import { mulberry32 } from '../rng.ts';
import { GLOWS, type BridgeShape, type Crossing, type Hill, type Landmark, type Venue } from '../venues.ts';

/** 꼭짓점 하나: 위치(3) 법선(3) 면 위 자리 m(2) 건물 번호·종류(2) */
export const CITY_STRIDE = 10;

/** 종류: 0 건물(창문), 1 다리, 2 땅(산·언덕·숲), 3 조명받는 겉면(번호가 빛깔) */
const KIND_BUILDING = 0;
const KIND_BRIDGE = 1;
const KIND_TERRAIN = 2;
const KIND_GLOW = 3;
const KIND_POOL = 4;

type V3 = [number, number, number];
const sub = (a: Vec3, b: Vec3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface CityMesh {
  /** 꼭짓점 (CITY_STRIDE개씩, 삼각형 목록) */
  vertices: Float32Array;
  count: number;
  /** 늘 켜진 불빛: 다리 가로등, 높은 건물 꼭대기 항공등 (점 버퍼, RENDER_STRIDE개씩) */
  lamps: Float32Array;
  lampCount: number;
  /** vertices에서 이 번호부터 끝까지는 가로등이 비춘 땅의 빛 웅덩이 (빛으로 더해 그린다) */
  poolStart: number;
}

class Builder {
  private v: number[] = [];
  private lamps: number[] = [];
  private pools: number[] = [];

  /** 사각형 면 하나 (a→b→c→d 반시계, 법선 n). 면 위 자리는 가로 a→b, 세로 a→d 길이(m) */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, n: Vec3, seed: number, kind: number): void {
    const w = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const h = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const put = (p: Vec3, u: number, t: number) => this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], u, t, seed, kind);
    put(a, 0, 0);
    put(b, w, 0);
    put(c, w, h);
    put(a, 0, 0);
    put(c, w, h);
    put(d, 0, h);
  }

  /** 상자: 바닥 x0..x1, z0..z1, 높이 y0..y1 (바닥면은 안 보이므로 뺀다) */
  box(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, seed: number, kind: number): void {
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], seed, kind); // 앞(관람석 쪽)
    this.quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [0, 0, 1], seed, kind); // 뒤
    this.quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [-1, 0, 0], seed, kind); // 왼쪽
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], seed, kind); // 오른쪽
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], seed, kind); // 지붕
  }

  /** 기울어진 막대 (아치 조각·케이블): a에서 b까지 두께 t인 상자 */
  beam(a: Vec3, b: Vec3, t: number, depth: number, seed: number): void {
    const x0 = Math.min(a[0], b[0]);
    const x1 = Math.max(a[0], b[0]);
    const y0 = Math.min(a[1], b[1]);
    const y1 = Math.max(a[1], b[1]) + t;
    this.box(x0, Math.max(x1, x0 + t), a[2] - depth / 2, a[2] + depth / 2, y0, y1, seed, KIND_BRIDGE);
  }

  /** 남북(z) 방향으로 기울어진 막대: a에서 b까지 두께 t, 폭 width */
  beamZ(a: Vec3, b: Vec3, t: number, width: number, seed: number): void {
    const z0 = Math.min(a[2], b[2]);
    const z1 = Math.max(a[2], b[2]);
    this.box(a[0] - width / 2, a[0] + width / 2, z0, Math.max(z1, z0 + t), Math.min(a[1], b[1]), Math.max(a[1], b[1]) + t, seed, KIND_BRIDGE);
  }

  /** 삼각형 하나. 법선은 위(땅) 또는 관람석 쪽(겉면)을 보게 뒤집는다. 면 위 세로 자리는 바닥 base에서 잰 높이 */
  tri(a: Vec3, b: Vec3, c: Vec3, seed: number, kind: number, base = 0, na?: Vec3, nb?: Vec3, nc?: Vec3): void {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (kind === KIND_TERRAIN ? n[1] < 0 : n[2] > 0) n = [-n[0], -n[1], -n[2]];
    for (const [p, pn] of [[a, na], [b, nb], [c, nc]] as [Vec3, Vec3 | undefined][]) {
      const m = pn ?? n;
      this.v.push(p[0], p[1], p[2], m[0], m[1], m[2], p[0] + p[2], p[1] - base, seed, kind);
    }
  }

  /** 높이 함수 f(x, z)로 만든 땅. 높이가 거의 0인 칸(평지)은 빼서 물과 땅 그림을 가리지 않는다 */
  surface(f: (x: number, z: number) => number, x0: number, x1: number, nx: number, z0: number, z1: number, nz: number): void {
    const dx = (x1 - x0) / nx;
    const dz = (z1 - z0) / nz;
    const H: number[] = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) H.push(f(x0 + i * dx, z0 + j * dz));
    const h = (i: number, j: number) => H[Math.max(0, Math.min(nz, j)) * (nx + 1) + Math.max(0, Math.min(nx, i))];
    const P = (i: number, j: number): Vec3 => [x0 + i * dx, h(i, j), z0 + j * dz];
    const N = (i: number, j: number): Vec3 => norm([(h(i - 1, j) - h(i + 1, j)) / (2 * dx), 1, (h(i, j - 1) - h(i, j + 1)) / (2 * dz)]);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        if (Math.max(h(i, j), h(i + 1, j), h(i, j + 1), h(i + 1, j + 1)) < 0.5) continue;
        this.tri(P(i, j), P(i + 1, j), P(i + 1, j + 1), 0, KIND_TERRAIN, 0, N(i, j), N(i + 1, j), N(i + 1, j + 1));
        this.tri(P(i, j), P(i + 1, j + 1), P(i, j + 1), 0, KIND_TERRAIN, 0, N(i, j), N(i + 1, j + 1), N(i, j + 1));
      }
    }
  }

  /** 다각기둥을 층층이 쌓는다 (층마다 아래·위 반지름이 달라 가늘어진다). 꼭대기는 덮는다 */
  prism(cx: number, cz: number, sides: number, rot: number, tiers: [number, number, number, number][], seed: number, kind: number, base = 0): void {
    const at = (r: number, k: number, y: number): Vec3 => {
      const a = rot + (2 * Math.PI * k) / sides;
      return [cx + r * Math.sin(a), y, cz - r * Math.cos(a)];
    };
    for (const [y0, y1, r0, r1] of tiers) {
      for (let k = 0; k < sides; k++) {
        const mid = rot + (2 * Math.PI * (k + 0.5)) / sides;
        const n: Vec3 = [Math.sin(mid), 0, -Math.cos(mid)];
        this.quad(at(r0, k, y0), at(r0, k + 1, y0), at(r1, k + 1, y1), at(r1, k, y1), n, seed, kind);
      }
      // 층 사이 턱 (위층이 좁아지면 보이는 지붕)
      for (let k = 0; k < sides; k++) this.tri([cx, y1, cz], at(r1, k, y1), at(r1, k + 1, y1), seed, kind === KIND_BUILDING ? KIND_BRIDGE : kind, base);
    }
  }

  /** xy 평면(같은 z)에서 a에서 b로 비스듬히 놓인 막대 (트러스·아치 부재) */
  rod(a: Vec3, b: Vec3, t: number, seed: number, kind = KIND_BRIDGE): void {
    const d = norm(sub(b, a));
    const p: Vec3 = [(-d[1] * t) / 2, (d[0] * t) / 2, 0];
    const h = t / 2;
    const c = (q: Vec3, s: number, dz: number): Vec3 => [q[0] + p[0] * s, q[1] + p[1] * s, q[2] + dz];
    for (const dz of [-h, h]) this.quad(c(a, -1, dz), c(b, -1, dz), c(b, 1, dz), c(a, 1, dz), [0, 0, dz < 0 ? -1 : 1], seed, kind);
    for (const s of [-1, 1]) this.quad(c(a, s, -h), c(b, s, -h), c(b, s, h), c(a, s, h), norm([p[0] * s, p[1] * s, 0]), seed, kind);
  }

  lamp(p: Vec3, rgb: Vec3, size: number, bright: number): void {
    this.lamps.push(p[0], p[1], p[2], size, rgb[0], rgb[1], rgb[2], bright);
  }

  /**
   * 가로등이 비춘 땅의 빛 웅덩이: 땅 위에 납작하게 깐 사각형 (점으로 그리면 낮은 시점에서 공처럼 떠 보인다).
   * 빛깔×밝기는 법선 자리에, 가운데로부터의 자리(−1..1)는 면 위 자리에 담는다
   */
  pool(x: number, z: number, r: number, rgb: Vec3, bright: number): void {
    const n: Vec3 = [rgb[0] * bright, rgb[1] * bright, rgb[2] * bright];
    const put = (dx: number, dz: number) => this.pools.push(x + dx * r, 0.4, z + dz * r, n[0], n[1], n[2], dx, dz, 0, KIND_POOL);
    put(-1, -1); put(1, -1); put(1, 1);
    put(-1, -1); put(1, 1); put(-1, 1);
  }

  /** 관람석 눈앞의 등은 뺀다 (바로 옆 가로등이 화면을 덮는 큰 빛 덩어리가 된다) */
  clearLampsNear(eyes: Vec3[], r: number): void {
    const keep: number[] = [];
    for (let i = 0; i < this.lamps.length; i += RENDER_STRIDE) {
      const near = eyes.some((e) => Math.hypot(this.lamps[i] - e[0], this.lamps[i + 1] - e[1], this.lamps[i + 2] - e[2]) < r);
      if (!near) for (let k = 0; k < RENDER_STRIDE; k++) keep.push(this.lamps[i + k]);
    }
    this.lamps = keep;
  }

  done(): CityMesh {
    const vertices = new Float32Array(this.v.length + this.pools.length);
    vertices.set(this.v);
    vertices.set(this.pools, this.v.length);
    return {
      vertices,
      count: (this.v.length + this.pools.length) / CITY_STRIDE,
      poolStart: this.v.length / CITY_STRIDE,
      lamps: new Float32Array(this.lamps),
      lampCount: this.lamps.length / RENDER_STRIDE,
    };
  }
}

const WARM: Vec3 = [1, 0.78, 0.5];

function addBridge(b: Builder, br: BridgeShape): void {
  if (br.kind === 'none') return;
  const { z, deckY } = br;
  const deckDepth = 22;
  // 상판 (차도 폭 22m)과 상판을 따라 양쪽 가로등 (30m마다)
  b.box(br.x0, br.x1, z - deckDepth / 2, z + deckDepth / 2, deckY - 3, deckY, 1, KIND_BRIDGE);
  for (let x = br.x0 + 15; x < br.x1; x += 30) {
    b.lamp([x, deckY + 7, z - deckDepth / 2], WARM, 1.8, 1);
    b.lamp([x + 15, deckY + 7, z + deckDepth / 2], WARM, 1.8, 0.7);
  }
  if (br.kind === 'girder') {
    for (const x of br.piers) b.box(x - 3, x + 3, z - 6, z + 6, 0, deckY - 3, 2, KIND_BRIDGE);
    return;
  }
  if (br.kind === 'truss') {
    // 교각 사이마다 W자 트러스: 위·아래 줄, 비스듬한 부재가 번갈아 (양쪽 면)
    for (const x of br.piers) b.box(x - 3, x + 3, z - 7, z + 7, 0, deckY - 3, 2, KIND_BRIDGE);
    // 나가오카 오하시 사진처럼 경간마다 윗줄이 둥글게 솟은 낙타등 트러스
    for (let i = 0; i + 1 < br.piers.length; i++) {
      const xa = br.piers[i];
      const xb = br.piers[i + 1];
      const n = 6;
      const step = (xb - xa) / n;
      const top = (x: number) => deckY + br.trussH * (0.55 + 0.45 * Math.sin((Math.PI * (x - xa)) / (xb - xa)));
      for (const side of [-deckDepth / 2, deckDepth / 2]) {
        const zz = z + side;
        for (let k = 0; k < n; k++) {
          const x0 = xa + k * step;
          const m = x0 + step / 2;
          b.rod([x0, top(x0), zz], [x0 + step, top(x0 + step), zz], 1.4, 2);
          b.rod([x0, deckY, zz], [m, top(m), zz], 1, 2);
          b.rod([m, top(m), zz], [x0 + step, deckY, zz], 1, 2);
        }
      }
      for (let x = xa + 10; x < xb; x += 20) b.lamp([x, top(x) + 1, z - deckDepth / 2], WARM, 2.6, 0.7);
    }
    return;
  }
  if (br.kind === 'arch') {
    // 시드니 하버 브리지처럼: 물가에서 솟는 강철 아치(위·아래 줄과 그 사이 트러스)가 상판을 뚫고 지나가고,
    // 아치 양 끝에 화강암 탑(파일런) 두 쌍이 선다 (밤에는 아래에서 비춘 따뜻한 빛). 상판은 아치에 매달린다.
    // 파일런이 없는 작은 아치(스미다강)는 아치 윤곽 조명이 촘촘하다.
    const half = br.span / 2;
    const topY = deckY + br.rise;
    const upper = (x: number) => topY - (topY - (deckY + (br.pylons ? 14 : 2))) * (x / half) ** 2;
    const lower = (x: number) => (br.pylons ? topY - 16 : topY - 5) * (1 - (x / half) ** 2) + (br.pylons ? 0 : deckY - 3) * (x / half) ** 2;
    const stone = GLOWS.indexOf('stone');
    if (br.pylons) {
      for (const sgn of [-1, 1]) {
        for (const off of [8, 62]) {
          const x0 = sgn > 0 ? half + off : -half - off - 26;
          b.box(x0, x0 + 26, z - 24, z + 24, 0, deckY + 40, stone, KIND_GLOW);
          b.box(x0 + 3, x0 + 23, z - 20, z + 20, deckY + 40, deckY + 46, stone, KIND_GLOW);
        }
      }
      // 양쪽 접속 다리의 교각
      for (let x = br.x0 + 30; x < -half - 100; x += 60) b.box(x - 4, x + 4, z - 9, z + 9, 0, deckY - 3, 2, KIND_BRIDGE);
      for (let x = half + 120; x < br.x1; x += 60) b.box(x - 4, x + 4, z - 9, z + 9, 0, deckY - 3, 2, KIND_BRIDGE);
    } else {
      for (const x of [-half, half]) b.box(x - 5, x + 5, z - 12, z + 12, 0, deckY, 2, KIND_BRIDGE);
    }
    const n = br.pylons ? 20 : 14;
    const step = br.span / n;
    const t = br.pylons ? 1 : 0.6;
    for (const side of [-13, 13]) {
      const zz = z + side;
      for (let k = 0; k < n; k++) {
        const xa = -half + k * step;
        const xb = xa + step;
        b.rod([xa, upper(xa), zz], [xb, upper(xb), zz], 3 * t, 4);
        b.rod([xa, lower(xa), zz], [xb, lower(xb), zz], 4 * t, 4);
        b.rod([xb, lower(xb), zz], [xb, upper(xb), zz], 1.6 * t, 4);
        b.rod(k % 2 ? [xa, lower(xa), zz] : [xa, upper(xa), zz], k % 2 ? [xb, upper(xb), zz] : [xb, lower(xb), zz], 1.2 * t, 4);
        // 상판을 매다는 줄 (아래 줄이 상판보다 높은 곳만)
        if (lower(xb) > deckY + 2) b.rod([xb, deckY, zz], [xb, lower(xb), zz], 0.8 * t, 5);
      }
      // 아치 윗줄을 따라 줄지은 조명
      const m = br.pylons ? n * 3 : n * 4;
      for (let k = 0; k <= m; k++) {
        const x = -half + (k * br.span) / m;
        b.lamp([x, upper(x) + 2, zz], br.pylons ? [1, 0.88, 0.7] : [0.85, 0.92, 1], br.pylons ? 3 : 2.4, br.pylons ? 0.8 : 0.9);
      }
    }
    return;
  }
  // 현수교: 주탑과 늘어진 케이블, 주탑 꼭대기 항공등.
  // 광안대교(lit)는 사진에서처럼 주탑이 하얗게 빛나고, 2층 상판 옆면이 긴 빛띠가 되며,
  // 케이블을 따라 자주·분홍 조명 알이 촘촘히 늘어선다.
  const [t0, t1] = br.towers;
  const top = deckY + br.towerH;
  const lit = !!br.lit;
  const towerSeed = lit ? GLOWS.indexOf('white') : 6;
  const towerKind = lit ? KIND_GLOW : KIND_BRIDGE;
  if (br.doubleDeck) b.box(br.x0, br.x1, z - deckDepth / 2, z + deckDepth / 2, deckY - 14, deckY - 11, 1, KIND_BRIDGE);
  for (const x of br.towers) {
    b.box(x - 6, x + 6, z - 14, z - 8, 0, top, towerSeed, towerKind);
    b.box(x - 6, x + 6, z + 8, z + 14, 0, top, towerSeed, towerKind);
    b.box(x - 6, x + 6, z - 14, z + 14, top - 8, top, towerSeed, towerKind);
    b.box(x - 6, x + 6, z - 14, z + 14, deckY + (top - deckY) * 0.55, deckY + (top - deckY) * 0.55 + 5, towerSeed, towerKind);
    if (br.doubleDeck) b.box(x - 6, x + 6, z - 14, z + 14, deckY - 20, deckY - 14, towerSeed, towerKind);
    b.lamp([x, top + 3, z], [1, 0.15, 0.1], 2.4, 0.7);
  }
  if (lit) {
    // 상판 옆면의 빛띠 (위층·아래층)
    const band = GLOWS.indexOf('blue');
    b.box(br.x0, br.x1, z - deckDepth / 2 - 0.6, z - deckDepth / 2, deckY - 4, deckY, band, KIND_GLOW);
    if (br.doubleDeck) b.box(br.x0, br.x1, z - deckDepth / 2 - 0.6, z - deckDepth / 2, deckY - 15, deckY - 11, band, KIND_GLOW);
    // 상판을 따라 늘어선 흰 조명 알
    for (let x = br.x0; x < br.x1; x += 12) b.lamp([x, deckY + 1, z - deckDepth / 2 - 1], [0.8, 0.9, 1], 2.6, 0.7);
  }
  const mid = (t0 + t1) / 2;
  const halfSpan = (t1 - t0) / 2;
  const sag = (x: number) => {
    if (x >= t0 && x <= t1) return deckY + 6 + (br.towerH - 6) * ((x - mid) / halfSpan) ** 2;
    const out = x < t0 ? t0 - x : x - t1;
    return Math.max(deckY + 2, top - out * 0.25);
  };
  const step = 25;
  const PURPLE: Vec3 = [0.9, 0.45, 1];
  for (let x = t0 - 450; x < t1 + 450; x += step) {
    for (const side of [-11, 11]) {
      b.rod([x, sag(x), z + side], [x + step, sag(x + step), z + side], 1.2, 7);
      if (Math.abs(x - t0) > 10 && Math.abs(x - t1) > 10) b.rod([x, deckY, z + side], [x, sag(x), z + side], 0.4, 7);
      if (lit) {
        // 조명 알: 케이블을 따라 5m마다
        for (let k = 0; k < 5; k++) {
          const xx = x + (k * step) / 5;
          b.lamp([xx, sag(xx) + 0.8, z + side], PURPLE, 3.2, side < 0 ? 1 : 0.6);
        }
      } else {
        // 케이블 따라 조명 (밤 다리의 빛줄)
        b.lamp([x, sag(x) + 1, z + side], [0.75, 0.85, 1], 1.1, 0.35);
      }
    }
  }
}

/** 멀리 둘러싼 산줄기: 능선 점을 따라 앞뒤로 부풀린 3D 지형 (잔주름은 자리만으로 정해진다) */
function addRidge(b: Builder, ridge: [number, number][], z: number, depth: number, seed: number): void {
  const x0 = ridge[0][0];
  const x1 = ridge[ridge.length - 1][0];
  const top = (x: number): number => {
    for (let i = 0; i + 1 < ridge.length; i++) {
      const [ax, ay] = ridge[i];
      const [bx, by] = ridge[i + 1];
      if (x <= bx) {
        const t = (x - ax) / (bx - ax || 1);
        // 매끄럽게 이어서 꺾인 선이 보이지 않게
        return ay + (by - ay) * (t * t * (3 - 2 * t));
      }
    }
    return ridge[ridge.length - 1][1];
  };
  const f = (x: number, zz: number): number => {
    const s = (zz - z) / depth;
    if (Math.abs(s) >= 1) return 0;
    const ends = Math.min(1, (x - x0) / 300, (x1 - x) / 300);
    if (ends <= 0) return 0;
    const h = top(x) * ends;
    // 잔주름: 격자(45m)보다 훨씬 긴 물결만 써서 톱니처럼 보이지 않게
    const rough = 1 + 0.1 * Math.sin(x / 260 + seed) * Math.sin(zz / 190 + seed * 2) + 0.05 * Math.sin(x / 140 + zz / 170);
    return h * (1 - s * s) ** 0.9 * rough;
  };
  const span = x1 - x0;
  b.surface(f, x0, x1, Math.min(220, Math.ceil(span / 45)), z - depth, z + depth, 16);
}

function addHill(b: Builder, h: Hill): void {
  const f = (x: number, z: number): number => {
    const r = Math.hypot((x - h.x) / h.rx, (z - h.z) / h.rz);
    if (r >= 1) return 0;
    const bump = (Math.cos(Math.PI * r) + 1) / 2;
    return h.height * bump * (1 + 0.08 * Math.sin(x / 41 + z / 57) * (1 - bump));
  };
  b.surface(f, h.x - h.rx, h.x + h.rx, 40, h.z - h.rz, h.z + h.rz, 40);
}

/** 언덕 위에 선 탑은 언덕 높이에서 시작한다 */
function groundAt(hills: Hill[], x: number, z: number): number {
  let y = 0;
  for (const h of hills) {
    const r = Math.hypot((x - h.x) / h.rx, (z - h.z) / h.rz);
    if (r < 1) y = Math.max(y, (h.height * (Math.cos(Math.PI * r) + 1)) / 2);
  }
  return y;
}

function addLandmark(b: Builder, lm: Landmark, hills: Hill[], index: number): void {
  if (lm.kind === 'tower') {
    const g = groundAt(hills, lm.x, lm.z);
    const glow = lm.glow ? GLOWS.indexOf(lm.glow) : -1;
    const from = lm.glowFrom ?? 0;
    // glowFrom 아래 층은 창문 건물, 그 위는 조명받는 겉면
    const lower = lm.tiers.filter((t) => t[0] < from || glow < 0).map((t): [number, number, number, number] => [g + t[0], g + Math.min(t[1], glow < 0 ? t[1] : from), t[2], t[3]]);
    const upper = glow < 0 ? [] : lm.tiers.filter((t) => t[1] > from).map((t): [number, number, number, number] => [g + Math.max(t[0], from), g + t[1], t[2], t[3]]);
    // 랜드마크 번호는 음수: 셰이더가 늘 불이 켜진 사무실 건물로 그린다 (사진에서 63빌딩·IFC는 꺼진 적이 없다)
    if (lower.length) b.prism(lm.x, lm.z, lm.sides, lm.rot ?? 0, lower, -1 - index, KIND_BUILDING, g);
    if (upper.length) b.prism(lm.x, lm.z, lm.sides, lm.rot ?? 0, upper, glow, KIND_GLOW, g);
    const h = g + lm.tiers[lm.tiers.length - 1][1];
    if (lm.topLamp !== false) b.lamp([lm.x, h + 2, lm.z], RED_LAMP, 4.5, 0.9);
    return;
  }
  if (lm.kind === 'trees') {
    const rnd = mulberry32(500 + index);
    for (let i = 0; i < lm.count; i++) {
      const x = lm.x0 + rnd() * (lm.x1 - lm.x0);
      const z = lm.z0 + rnd() * (lm.z1 - lm.z0);
      const g = groundAt(hills, x, z);
      const h = lm.height * (0.6 + rnd() * 0.7);
      const r = h * 0.28;
      const apex: Vec3 = [x, g + h, z];
      for (let k = 0; k < 5; k++) {
        const a0 = (2 * Math.PI * k) / 5;
        const a1 = (2 * Math.PI * (k + 1)) / 5;
        b.tri([x + r * Math.sin(a0), g + h * 0.15, z - r * Math.cos(a0)], [x + r * Math.sin(a1), g + h * 0.15, z - r * Math.cos(a1)], apex, 0, KIND_TERRAIN);
      }
    }
    return;
  }
  // 조개껍데기 지붕: 뒤쪽 반원 바닥에서 앞으로 기운 뾰족한 꼭대기까지 휘어진 껍데기
  const glow = GLOWS.indexOf(lm.glow);
  const fx = Math.sin(lm.facing);
  const fz = -Math.cos(lm.facing);
  if (lm.podium) {
    const [x0, x1, z0, z1, h] = lm.podium;
    b.box(x0, x1, z0, z1, 0, h, 7, KIND_BRIDGE);
  }
  const base = lm.podium?.[4] ?? 0;
  for (const [cx, cz, h, w] of lm.shells) {
    const U = 10;
    const V = 8;
    const P = (u: number, v: number): Vec3 => {
      const a = Math.PI * u;
      // 바닥: 옆으로 −w/2..w/2, 뒤로 볼록
      const side = -Math.cos(a) * (w / 2);
      const back = Math.sin(a) * w * 0.55;
      const bx = cx + side * -fz - back * fx;
      const bz = cz + side * fx - back * fz;
      // 꼭대기: 앞쪽으로 기울어져 있다
      const ax = cx + fx * w * 0.35;
      const az = cz + fz * w * 0.35;
      const bulge = Math.sin(Math.PI * v) * Math.sin(a) * w * 0.12;
      return [bx + (ax - bx) * v - fx * bulge, base + h * (1 - (1 - v) ** 1.6), bz + (az - bz) * v - fz * bulge];
    };
    for (let i = 0; i < U; i++) {
      for (let j = 0; j < V; j++) {
        const a = P(i / U, j / V);
        const bb = P((i + 1) / U, j / V);
        const c = P((i + 1) / U, (j + 1) / V);
        const d = P(i / U, (j + 1) / V);
        b.tri(a, bb, c, glow, KIND_GLOW, base);
        b.tri(a, c, d, glow, KIND_GLOW, base);
      }
    }
  }
}

/** 강을 가로지르는 다리 (남북 방향): 상판·교각, 철교는 트러스, 아치교는 아치. 양쪽 가로등 */
function addCrossing(b: Builder, c: Crossing): void {
  const { x, z0, z1, deckY } = c;
  const half = c.kind === 'truss' ? 8 : 13;
  b.box(x - half, x + half, z0, z1, deckY - 3, deckY, 21, KIND_BRIDGE);
  // 한강 다리들은 밤에 교각을 아래에서 비춘다 (사진에서 물 위로 하얀 기둥이 줄지어 보인다)
  const pierLit = c.kind === 'girder';
  for (let z = z0 + 60; z < z1; z += 120) {
    if (pierLit) b.prism(x, z, 4, Math.PI / 4, [[0, deckY - 3, 6, 9]], GLOWS.indexOf('white'), KIND_GLOW);
    else b.box(x - 4, x + 4, z - 4, z + 4, 0, deckY - 3, 22, KIND_BRIDGE);
  }
  for (let z = z0 + 15; z < z1; z += 30) {
    b.lamp([x - half, deckY + 7, z], WARM, 1.8, 0.9);
    b.lamp([x + half, deckY + 7, z + 15], WARM, 1.8, 0.65);
  }
  if (c.kind === 'truss') {
    // 철교: 양쪽 위 줄과 15m마다 세로 부재
    for (const side of [-half, half]) {
      b.box(x + side - 0.8, x + side + 0.8, z0, z1, deckY + 11, deckY + 12.5, 23, KIND_BRIDGE);
      for (let z = z0; z < z1; z += 15) b.box(x + side - 0.6, x + side + 0.6, z - 0.6, z + 0.6, deckY, deckY + 12, 23, KIND_BRIDGE);
    }
  } else if (c.kind === 'arch') {
    // 한강대교처럼 경간마다 낮은 아치
    for (let z = z0; z < z1; z += 120) {
      const step = 12;
      for (let s = 0; s < 120; s += step) {
        const y = (t: number) => deckY + 22 * Math.sin((Math.PI * t) / 120);
        for (const side of [-half, half]) b.beamZ([x + side, y(s), z + s], [x + side, y(s + step), z + s + step], 1.2, 1.2, 24);
      }
    }
  }
}

const RED_LAMP: Vec3 = [1, 0.1, 0.06];
const SODIUM: Vec3 = [1, 0.6, 0.28];
const LED: Vec3 = [0.92, 0.94, 1];

/** 무대의 건물과 다리로 3D 모형을 만든다. 무대가 바뀔 때만 부른다. */
export function buildCityMesh(venue: Venue): CityMesh {
  const b = new Builder();
  venue.buildings.forEach((bd, i) => {
    const width = bd.x1 - bd.x0;
    // 깊이는 폭에 맞춰 (가늘고 높은 탑도 너무 얇지 않게)
    const depth = Math.max(12, Math.min(45, width * 0.9));
    // 120m 넘는 고층은 늘 불 켜진 사무실로 (음수 번호). 야경 사진에서 꺼진 초고층은 드물다
    b.box(bd.x0, bd.x1, bd.z, bd.z + depth, 0, bd.height, bd.height > 120 ? -11 - i : 11 + i, KIND_BUILDING);
    // 항공 장애등: 높은 건물은 지붕 모서리에 빨간 등을 켠다 (항공법은 60m부터지만, 여의도 야경 사진에서
    // 멀리서도 뚜렷한 건 고층 몇 동의 꼭대기 귀퉁이 정도라 90m 넘는 건물만 대각선 두 귀퉁이에 둔다).
    // 150m 넘으면 중간 높이에도 하나.
    if (bd.height > 90) {
      const top = bd.height + 1;
      b.lamp([bd.x0, top, bd.z], RED_LAMP, 4.5, 0.9);
      b.lamp([bd.x1, top, bd.z + depth], RED_LAMP, 4.5, 0.9);
      if (bd.height > 150) b.lamp([bd.x1, bd.height * 0.5, bd.z], RED_LAMP, 4, 0.6);
    }
  });
  addBridge(b, venue.bridge);
  for (const c of venue.crossings ?? []) addCrossing(b, c);
  const hills = venue.hills ?? [];
  venue.mountains?.forEach((m, i) => {
    const peak = Math.max(...m.ridge.map((p) => p[1]));
    addRidge(b, m.ridge, m.z, m.depth ?? Math.max(250, peak * 2.2), 7 + i);
  });
  for (const h of hills) addHill(b, h);
  venue.landmarks?.forEach((lm, i) => addLandmark(b, lm, hills, i));
  // 거리 가로등: 서울 사진에서 길은 주황 나트륨등과 흰 LED등이 섞여 줄지어 빛난다. 땅에 비친 빛까지 한 점으로
  const lrnd = mulberry32(77);
  for (const [x, z] of venue.streetLamps ?? []) {
    const rgb = lrnd() < 0.55 ? SODIUM : LED;
    b.lamp([x, 8, z], rgb, 2.5, 0.55 + lrnd() * 0.25);
    // 등이 비춘 길바닥: 넓고 옅은 빛 웅덩이 (위에서 보면 길이 불빛 띠로 보인다)
    b.pool(x, z, 18, rgb, 0.35);
  }
  for (const row of venue.lampRows ?? []) {
    const [ax, az] = row.from;
    const [bx, bz] = row.to;
    const n = Math.max(1, Math.floor(Math.hypot(bx - ax, bz - az) / row.gap));
    for (let i = 0; i <= n; i++) b.lamp([ax + ((bx - ax) * i) / n, row.y, az + ((bz - az) * i) / n], row.rgb, row.size, row.bright);
  }
  b.clearLampsNear(Object.values(venue.seats).filter((s) => !s.plan).map((s) => s.eye), 25);
  return b.done();
}

/**
 * 강변도로의 차 불빛 (건너편 강가와 가까운 강가 도로). 시각만으로 정해진다.
 * out에 RENDER_STRIDE개씩 채우고 개수를 돌려준다.
 */
export function writeCityTraffic(venue: Venue, t: number, out: Float32Array): number {
  const roads: { z: number; y: number }[] = venue.roads ? [...venue.roads] : [];
  if (!venue.roads && venue.farShoreZ !== null) roads.push({ z: venue.farShoreZ + 25, y: 4 });
  const L = 6000;
  let k = 0;
  for (const road of roads) {
    for (const dir of [1, -1]) {
      for (let i = 0; i < 70 && k + 2 * RENDER_STRIDE <= out.length; i++) {
        // 차마다 빠르기와 간격이 조금씩 다르다
        const speed = 14 + ((i * 37) % 11);
        const x = ((((i * 97.3 + dir * t * speed) % L) + L) % L) - L / 2;
        const z = road.z + (dir > 0 ? -3 : 3);
        // 이쪽으로 오는 차는 흰 전조등, 멀어지는 차는 빨간 미등
        const rgb: Vec3 = dir > 0 ? [1, 0.95, 0.85] : [1, 0.18, 0.12];
        for (const dx of [-0.8, 0.8]) {
          out[k++] = x + dx;
          out[k++] = road.y;
          out[k++] = z;
          out[k++] = 0.9;
          out[k++] = rgb[0];
          out[k++] = rgb[1];
          out[k++] = rgb[2];
          out[k++] = dir > 0 ? 0.5 : 0.35;
        }
      }
    }
  }
  return k / RENDER_STRIDE;
}
