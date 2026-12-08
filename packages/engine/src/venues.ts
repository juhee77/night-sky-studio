// 무대. 세계의 불꽃축제 장소를 본뜬 곳들 (한강 여의도, 시드니 항구, 부산 광안리, 도쿄 스미다강, 나가오카 시나노강, 초고층 도심, 산 호수).
// 그 장소를 알아보게 하는 지형지물(아치 다리, 오페라하우스, 광안대교, 스카이트리, 남산타워, 둔치와 둑, 산줄기)은
// 실제 크기를 따라 단순한 입체로 만든다. 나머지 건물은 자리만으로 정해지는 덩어리이고, 거리는 손으로 줄여 옮긴 것이다.

import type { Camera } from './camera.ts';
import { mulberry32 } from './rng.ts';
import type { Launcher, Vec3 } from './show.ts';

export interface Building {
  x0: number;
  x1: number;
  z: number;
  height: number;
  /** 남북 깊이 (m). 없으면 폭에 맞춰 12~45m */
  depth?: number;
  /** 불 켜진 창문 [x, y] */
  windows: [number, number][];
}

/** 건물의 남북 깊이: 정한 값이 없으면 폭에 맞춰 (가늘고 높은 탑도 너무 얇지 않게) */
export function buildingDepth(b: Building): number {
  return b.depth ?? Math.max(12, Math.min(45, (b.x1 - b.x0) * 0.9));
}

export interface Seat extends Camera {
  label: string;
  /** 위에서 내려다보는 평면도 (소리 지연 없음, 발사 위치 표시) */
  plan?: boolean;
}

/** 다리 모양: 교각 위 상판, 강철 아치, 주탑과 늘어진 케이블 */
export type BridgeShape =
  | { kind: 'girder'; z: number; deckY: number; x0: number; x1: number; piers: number[] }
  /** 강철 아치. pylons면 양 끝에 돌탑(시드니), 아니면 아치 윤곽을 따라 흰 조명(스미다강 다리처럼) */
  | { kind: 'arch'; z: number; deckY: number; x0: number; x1: number; span: number; rise: number; pylons?: boolean }
  | { kind: 'suspension'; z: number; deckY: number; x0: number; x1: number; towers: number[]; towerH: number; doubleDeck?: boolean; /** 밤 조명: 하얀 주탑, 상판 빛띠, 케이블 조명 알 (광안대교) */ lit?: boolean }
  /** 철골 트러스 다리: 교각 사이마다 높이 trussH의 W자 트러스 (나가오카 오하시처럼) */
  | { kind: 'truss'; z: number; deckY: number; x0: number; x1: number; piers: number[]; trussH: number }
  /** 다리 없음 (지도에서 고른 무대) */
  | { kind: 'none'; z: number; deckY: number; x0: number; x1: number };

export interface Venue {
  id: string;
  label: string;
  /** 본뜬 곳 */
  place: string;
  /** 건너편 물가 (북쪽). null이면 수평선까지 바다 */
  farShoreZ: number | null;
  /** 관람석 쪽 물가 (남쪽) */
  nearShoreZ: number;
  /** 관람석 쪽 땅 색 (해변은 모래색) */
  nearGround: string;
  buildings: Building[];
  bridge: BridgeShape;
  seats: Record<string, Seat>;
  /** 새 쇼를 만들 때 놓는 발사 위치 */
  launchers: Launcher[];
  /** 실전 모드의 허가: 바지선을 묶어 둘 수 있는 물 위 구역 [x0, z0, x1, z1]과 띄울 수 있는 척수 */
  permit: { zones: [number, number, number, number][]; maxBarges: number };
  /** 멀리 둘러싼 산 능선: z 거리와 [x, 높이] 점들. 3D 지형으로 앞뒤 depth m 폭의 산줄기가 된다 */
  mountains?: { z: number; ridge: [number, number][]; depth?: number }[];
  /** 둥근 언덕·산 하나 (남산처럼 꼭대기에 탑을 세울 수 있다) */
  hills?: Hill[];
  /** 그 장소를 알아보게 하는 건물과 탑 */
  landmarks?: Landmark[];
  /** 물 위로 튀어나온 땅 (시드니 오페라하우스가 선 곶처럼): 평면도 꼭짓점 [x, z] */
  land?: [number, number][][];
  /** 물가와 둑 사이 둔치처럼 땅 색이 다른 띠: z0부터 z1까지 */
  banks?: { z0: number; z1: number; color: string }[];
  /** 늘어선 불빛 (강변 산책로 가로등, 등불 줄) */
  lampRows?: LampRow[];
  /** 차가 다니는 길 (차 불빛). 없으면 건너편 강가 도로 하나 */
  roads?: { z: number; y: number }[];
  /** 모래사장에 밀려오는 파도 거품 */
  surf?: boolean;
  /**
   * 도시를 채운 범위 [x0, z0, x1, z1]. 이 안의 땅은 건물로 차 있고,
   * 3D 자유 시점 카메라는 이 범위 밖으로 나가지 못한다.
   */
  bounds?: [number, number, number, number];
  /**
   * 도시 불빛이 밤하늘을 밝히는 정도 (0~1, 빛 공해). 서울·도쿄 같은 큰 도시는 1에 가깝다:
   * 하늘이 별 없이 보랏빛·갈색으로 뿌옇다. 산속 호수는 0이라 별이 잘 보인다.
   */
  skyglow?: number;
  /** 거리 가로등 [x, z] (도시를 채울 때 블록 앞뒤 길가에 하나씩 세운다) */
  streetLamps?: [number, number][];
  /** 강을 가로지르는 다리들 (남북 방향, 3D 도시로만 그린다) */
  crossings?: Crossing[];
}

export interface Hill {
  x: number;
  z: number;
  /** 동서·남북 반지름 (m) */
  rx: number;
  rz: number;
  height: number;
}

/** 빛깔: 조명을 받는 건물 겉면 (셰이더의 색표와 같은 순서) */
export const GLOWS = ['warm', 'gold', 'white', 'skytree', 'red', 'cyan', 'amber', 'blue', 'stone'] as const;
export type Glow = (typeof GLOWS)[number];

/** 층을 쌓은 탑: 아래에서 위로 [바닥 높이, 꼭대기 높이, 아래 반지름, 위 반지름] */
export type Tier = [number, number, number, number];

export type Landmark =
  /** 다각기둥을 쌓은 탑·빌딩. glow가 있으면 조명을 받은 겉면, 없으면 창문 */
  | { kind: 'tower'; name: string; x: number; z: number; sides: number; rot?: number; tiers: Tier[]; glow?: Glow; glowFrom?: number; topLamp?: boolean }
  /** 오페라하우스처럼 조개껍데기 지붕: 껍데기마다 [x, z, 높이, 폭], facing은 열린 쪽 방향(라디안, 0이면 관람석 쪽 −z) */
  | { kind: 'shells'; name: string; shells: [number, number, number, number][]; facing: number; glow: Glow; podium?: [number, number, number, number, number] }
  /** 숲: 범위 안에 뾰족한 나무를 count그루 */
  | { kind: 'trees'; name: string; x0: number; x1: number; z0: number; z1: number; count: number; height: number };

export interface LampRow {
  from: [number, number];
  to: [number, number];
  y: number;
  gap: number;
  rgb: Vec3;
  size: number;
  bright: number;
}

/** 강을 가로지르는 다리: x 자리에서 z0부터 z1까지 */
export interface Crossing {
  name: string;
  x: number;
  z0: number;
  z1: number;
  deckY: number;
  /** girder: 상판과 교각, truss: 철골 트러스(철교), arch: 아치 */
  kind: 'girder' | 'truss' | 'arch';
}

interface Row {
  z: number;
  min: number;
  max: number;
  gap: number;
  /** 이 x 범위에만 건물을 세운다 */
  from?: number;
  to?: number;
  tallChance?: number;
}

function buildSkyline(seed: number, rows: Row[]): Building[] {
  const rnd = mulberry32(seed);
  const out: Building[] = [];
  for (const row of rows) {
    let x = row.from ?? -2600;
    while (x < (row.to ?? 2600)) {
      const w = 26 + rnd() * 50;
      const tall = rnd() < (row.tallChance ?? 0.08) ? 1.8 : 1;
      const h = (row.min + rnd() * (row.max - row.min)) * tall;
      const windows: [number, number][] = [];
      const lit = Math.floor(rnd() * (6 + h / 40));
      for (let k = 0; k < lit; k++) windows.push([x + 3 + rnd() * (w - 6), 4 + rnd() * (h - 8)]);
      out.push({ x0: x, x1: x + w, z: row.z, height: h, windows });
      x += w + row.gap * (0.3 + rnd());
    }
  }
  return out;
}

const plan = (eyeZ: number, targetZ: number): Seat => ({
  label: '위에서 보기', eye: [0, 900, eyeZ], target: [0, 0, targetZ], fovY: 50, plan: true,
});

/** 강가를 따라 늘어선 불빛 한 줄 */
const lamps = (x0: number, x1: number, z: number, y: number, gap: number, rgb: Vec3, size = 1.4, bright = 0.5): LampRow => ({
  from: [x0, z], to: [x1, z], y, gap, rgb, size, bright,
});
const WARM_LAMP: Vec3 = [1, 0.78, 0.5];
const SQ = Math.PI / 4;

const barges = (pos: Vec3[]): Launcher[] => pos.map((p, i) => ({ id: `barge-${i + 1}`, kind: 'barge', pos: p }));

export const RIVER_CITY: Venue = {
  id: 'river-bridge-city',
  label: '강변 도시와 다리',
  place: '서울 한강',
  farShoreZ: 820,
  // 관람석 바로 앞까지 물이 온다. 그래야 물에 비친 불꽃이 보인다.
  nearShoreZ: -640,
  nearGround: '#04050b',
  buildings: buildSkyline(7, [
    { z: 880, min: 18, max: 70, gap: 6 },
    { z: 1150, min: 40, max: 160, gap: 30 },
  ]),
  bridge: { kind: 'girder', z: 260, deckY: 18, x0: -2000, x1: 2000, piers: Array.from({ length: 31 }, (_, i) => -1800 + i * 120) },
  // 도시를 둘러싼 산 (강변 도시는 멀리 산이 겹겹이 보인다)
  mountains: [{ z: 4500, ridge: [[-6000, 150], [-3000, 450], [-1000, 300], [1500, 550], [4000, 350], [6500, 120]] }],
  seats: {
    'front-near': { label: '정면 강가', eye: [0, 8, -650], target: [0, 170, 0], fovY: 50 },
    'front-far': { label: '정면 멀리', eye: [0, 8, -1500], target: [0, 150, 0], fovY: 50 },
    bridge: { label: '다리 위', eye: [-900, 26, 250], target: [0, 170, 0], fovY: 50 },
    tower: { label: '높은 전망대', eye: [-350, 230, -1300], target: [0, 150, 0], fovY: 50 },
    top: plan(-380, 40),
  },
  launchers: [
    ...barges([[-220, 0, 0], [0, 0, -80], [220, 0, 60]]),
    { id: 'bridge', kind: 'bridge', pos: [0, 18, 258], from: [-500, 18, 258], to: [500, 18, 258] },
    { id: 'ground', kind: 'frame', pos: [0, 0, -330] },
  ],
  // 강 가운데, 다리에서 80m 넘게 떨어진 곳
  permit: { zones: [[-900, -450, 900, 180]], maxBarges: 5 },
};

export const HARBOUR: Venue = {
  id: 'harbour-arch',
  label: '항구와 아치 다리',
  place: '시드니 항구',
  farShoreZ: 1100,
  nearShoreZ: -700,
  nearGround: '#05060c',
  // 건너편 도심: 가운데 왼쪽에 높은 건물이 몰려 있다.
  buildings: buildSkyline(23, [
    { z: 1160, min: 20, max: 60, gap: 10 },
    { z: 1400, min: 60, max: 220, gap: 26, from: -1600, to: 200, tallChance: 0.2 },
    { z: 1500, min: 30, max: 90, gap: 40, from: 200, to: 2600 },
  ]),
  // 크게 휜 강철 아치. 새해 쇼에서 다리 위 나이아가라가 흘러내린다.
  // 시드니 하버 브리지: 경간 503m, 아치 꼭대기 물 위 134m, 상판 49m, 양 끝 화강암 탑 89m.
  bridge: { kind: 'arch', z: 520, deckY: 50, x0: -1100, x1: 900, span: 500, rise: 85, pylons: true },
  // 다리 왼쪽 앞으로 튀어나온 곶(베넬롱 포인트)에 오페라하우스, 건너편 도심에 시드니 타워
  land: [[[-1000, 1100], [-200, 1100], [-230, 480], [-280, 270], [-380, 225], [-510, 260], [-620, 440], [-1000, 600]]],
  landmarks: [
    {
      kind: 'shells', name: '오페라하우스', facing: 0, glow: 'white', podium: [-470, -290, 280, 480, 9],
      shells: [
        [-420, 340, 30, 36], [-420, 385, 52, 50], [-420, 435, 64, 58], [-420, 475, 40, 44],
        [-340, 335, 24, 30], [-340, 375, 42, 42], [-340, 418, 52, 48], [-340, 455, 32, 36],
      ],
    },
    { kind: 'tower', name: '시드니 타워', x: -700, z: 1480, sides: 10, tiers: [[0, 250, 4, 4], [250, 262, 15, 17], [262, 280, 17, 15], [280, 309, 1.8, 0.3]], glow: 'gold', glowFrom: 250 },
  ],
  lampRows: [lamps(-1600, 2200, 1110, 5, 14, WARM_LAMP)],
  seats: {
    'front-near': { label: '정면 물가', eye: [0, 10, -710], target: [0, 170, 80], fovY: 50 },
    'front-far': { label: '정면 멀리', eye: [0, 10, -1600], target: [0, 150, 80], fovY: 50 },
    bridge: { label: '다리 위', eye: [-950, 58, 518], target: [0, 160, 100], fovY: 50 },
    tower: { label: '높은 전망대', eye: [600, 250, -1400], target: [0, 150, 100], fovY: 50 },
    top: plan(-400, 120),
  },
  launchers: [
    ...barges([[-380, 0, 120], [-120, 0, 40], [120, 0, 40], [380, 0, 120]]),
    { id: 'bridge', kind: 'bridge', pos: [0, 50, 518], from: [-250, 50, 518], to: [250, 50, 518] },
    { id: 'ground', kind: 'frame', pos: [0, 0, -380] },
  ],
  // 항구 안쪽, 아치 다리 앞 (오페라하우스 곶은 빼고)
  permit: { zones: [[-200, -350, 1000, 420], [-1000, -350, -200, 150]], maxBarges: 6 },
};

export const BEACH: Venue = {
  id: 'beach-bridge',
  label: '해변과 바다 위 다리',
  place: '부산 광안리',
  farShoreZ: null,
  nearShoreZ: -620,
  nearGround: '#16130e',
  // 멀리 양옆 해안에 높은 건물들. 가운데는 수평선까지 바다다.
  buildings: buildSkyline(41, [
    { z: 2600, min: 60, max: 260, gap: 30, from: -3400, to: -1300, tallChance: 0.25 },
    { z: 2900, min: 50, max: 200, gap: 40, from: 1200, to: 3400, tallChance: 0.2 },
  ]),
  // 광안대교: 2층 현수교, 주경간 500m, 주탑 물 위 116m. 밤에는 하얀 주탑, 상판 옆 빛띠, 케이블의 자주빛 조명 알.
  bridge: { kind: 'suspension', z: 900, deckY: 30, x0: -2600, x1: 2600, towers: [-250, 250], towerH: 86, doubleDeck: true, lit: true },
  surf: true,
  // 왼쪽 멀리 해운대 마린시티 초고층 숲, 그 뒤 장산. 오른쪽은 숲이 덮인 이기대 언덕
  landmarks: [
    { kind: 'tower', name: '마린시티 1', x: -2250, z: 2450, sides: 8, tiers: [[0, 300, 24, 20]] },
    { kind: 'tower', name: '마린시티 2', x: -2080, z: 2520, sides: 8, tiers: [[0, 292, 22, 19]] },
    { kind: 'tower', name: '마린시티 3', x: -2420, z: 2560, sides: 8, tiers: [[0, 256, 22, 18]] },
    { kind: 'tower', name: '엘시티', x: -3300, z: 3000, sides: 6, tiers: [[0, 411, 26, 20]] },
    { kind: 'trees', name: '이기대 숲', x0: 1300, x1: 3100, z0: 1300, z1: 2000, count: 260, height: 16 },
  ],
  hills: [{ x: 2200, z: 1650, rx: 950, rz: 450, height: 110 }],
  mountains: [{ z: 5200, ridge: [[-6500, 80], [-4800, 420], [-3800, 634], [-2800, 420], [-1600, 120]] }],
  seats: {
    'front-near': { label: '모래사장', eye: [0, 3, -640], target: [0, 170, 120], fovY: 50 },
    'front-far': { label: '해변 뒤 거리', eye: [0, 12, -1300], target: [0, 150, 120], fovY: 50 },
    tower: { label: '해변 앞 높은 건물', eye: [-500, 180, -1100], target: [0, 150, 150], fovY: 50 },
    top: plan(-420, 160),
  },
  launchers: [
    ...barges([[-300, 0, 150], [0, 0, 80], [300, 0, 150]]),
    { id: 'bridge', kind: 'bridge', pos: [0, 30, 898], from: [-420, 30, 898], to: [420, 30, 898] },
    { id: 'ground', kind: 'frame', pos: [0, 0, -280] },
  ],
  // 모래사장 앞바다, 해상 다리 앞
  permit: { zones: [[-900, -250, 900, 750]], maxBarges: 4 },
};

export const NARROW_RIVER: Venue = {
  id: 'narrow-river',
  label: '좁은 강과 빽빽한 동네',
  place: '도쿄 스미다강',
  // 강폭이 400m뿐이라 관람석이 아주 가깝다. 큰 알은 쏠 수 없다.
  farShoreZ: 160,
  nearShoreZ: -240,
  nearGround: '#05060c',
  buildings: buildSkyline(61, [
    { z: 190, min: 12, max: 40, gap: 3 },
    { z: 320, min: 25, max: 70, gap: 8 },
    { z: 520, min: 40, max: 120, gap: 20, tallChance: 0.12 },
  ]),
  // 강을 한 번에 건너는 낮은 강철 아치 다리: 밤에는 아치 윤곽을 따라 흰 조명이 줄지어 물에 길게 비친다
  bridge: { kind: 'arch', z: 120, deckY: 12, x0: -500, x1: 500, span: 300, rise: 34 },
  // 낮은 동네 위로 솟은 도쿄 스카이트리(634m, 전망대 350m·450m, 밤에는 옅은 하늘빛),
  // 강가에 금빛 아사히 맥주 빌딩, 강둑을 따라 등불(초롱) 줄
  landmarks: [
    {
      kind: 'tower', name: '도쿄 스카이트리', x: 650, z: 1250, sides: 12, glow: 'skytree',
      tiers: [[0, 50, 34, 30], [50, 340, 30, 14], [340, 375, 22, 22], [375, 445, 12, 11], [445, 455, 15, 15], [455, 495, 9, 7], [495, 634, 5, 1.2]],
    },
    // 아사히 맥주 빌딩: 맥주잔 모양 탑(창이 켜진 사무실), 꼭대기는 거품처럼 흰 층.
    // 옆 낮은 검은 홀(슈퍼 드라이 홀) 지붕 위에 누운 금색 불꽃 조형물
    { kind: 'tower', name: '아사히 맥주 빌딩', x: -230, z: 240, sides: 4, rot: SQ, tiers: [[0, 92, 22, 22], [92, 100, 25, 25], [100, 104, 23, 23]], glow: 'white', glowFrom: 92, topLamp: false },
    { kind: 'tower', name: '슈퍼 드라이 홀', x: -165, z: 240, sides: 4, rot: SQ, tiers: [[0, 30, 18, 18], [30, 38, 14, 14], [38, 46, 24, 5]], glow: 'gold', glowFrom: 30, topLamp: false },
  ],
  lampRows: [lamps(-1400, 1400, 166, 4, 6, [1, 0.5, 0.2], 1.6, 0.55)],
  seats: {
    'front-near': { label: '강둑 바로 앞', eye: [0, 6, -250], target: [0, 110, -10], fovY: 55 },
    'front-far': { label: '동네 골목 끝', eye: [120, 8, -520], target: [0, 100, -10], fovY: 50 },
    bridge: { label: '다리 위', eye: [-500, 18, 118], target: [0, 100, -20], fovY: 55 },
    top: plan(-200, -20),
  },
  launchers: [
    ...barges([[-160, 0, -40], [160, 0, -40]]),
    { id: 'bridge', kind: 'bridge', pos: [0, 12, 118], from: [-300, 12, 118], to: [300, 12, 118] },
    { id: 'ground', kind: 'frame', pos: [0, 0, -180] },
  ],
  permit: { zones: [[-500, -140, 500, 60]], maxBarges: 2 },
};

export const GRAND_RIVER: Venue = {
  id: 'grand-river',
  label: '넓은 강변 초대형 축제',
  place: '일본 나가오카 시나노강',
  // 둑과 둑 사이가 2km를 넘는다. 물길은 1km쯤이고 양쪽은 넓은 풀밭 둔치다 (관람석은 이쪽 둔치).
  // 바지선(실제로는 둔치와 물가)에 길게 늘어세우고 아주 큰 알을 쏜다.
  farShoreZ: 380,
  nearShoreZ: -700,
  nearGround: '#06090a',
  banks: [{ z0: 380, z1: 1400, color: '#06090a' }],
  buildings: buildSkyline(73, [
    { z: 1450, min: 10, max: 35, gap: 25 },
    { z: 1800, min: 20, max: 60, gap: 60 },
  ]),
  // 나가오카 오하시처럼 W자 철골 트러스가 이어진 긴 다리
  bridge: { kind: 'truss', z: 900, deckY: 20, x0: -1300, x1: 1300, piers: Array.from({ length: 27 }, (_, i) => -1300 + i * 100), trussH: 13 },
  mountains: [
    // 양쪽 둑 (둔치 끝을 따라 길게)
    { z: 1420, ridge: [[-7000, 9], [7000, 9]], depth: 28 },
    { z: -1680, ridge: [[-7000, 9], [7000, 9]], depth: 28 },
    // 동쪽 히가시야마 산줄기와 멀리 에치고 산맥
    { z: 4200, ridge: [[-1500, 60], [800, 220], [2600, 380], [4200, 520], [6500, 420], [9000, 120]] },
    { z: 11000, ridge: [[-14000, 300], [-9000, 900], [-4000, 1200], [1000, 1500], [6000, 1100], [12000, 1700], [16000, 400]], depth: 2400 },
  ],
  lampRows: [lamps(-3000, 3000, -1680, 12, 30, WARM_LAMP, 1.4, 0.4), lamps(-3000, 3000, 1420, 12, 30, WARM_LAMP, 1.4, 0.4)],
  seats: {
    'front-near': { label: '강변 둔치', eye: [0, 8, -910], target: [0, 220, 0], fovY: 55 },
    'front-far': { label: '둑 위 멀리', eye: [0, 18, -1700], target: [0, 200, 0], fovY: 50 },
    bridge: { label: '다리 위', eye: [-1400, 28, 898], target: [0, 220, 0], fovY: 50 },
    tower: { label: '언덕 전망대', eye: [-900, 160, -1900], target: [0, 200, 0], fovY: 50 },
    top: plan(-700, 0),
  },
  launchers: [
    ...barges([[-1000, 0, 0], [-600, 0, 0], [-200, 0, 0], [200, 0, 0], [600, 0, 0], [1000, 0, 0]]),
    { id: 'bridge', kind: 'bridge', pos: [0, 20, 898], from: [-800, 20, 898], to: [800, 20, 898] },
    { id: 'ground', kind: 'frame', pos: [0, 0, -330] },
  ],
  permit: { zones: [[-1600, -350, 1600, 350]], maxBarges: 8 },
};

export const SKYSCRAPER: Venue = {
  id: 'skyscraper-bay',
  label: '초고층 빌딩',
  place: '두바이·타이베이',
  // 가운데 뒤로 아주 높은 탑과 빽빽한 고층 건물. 불꽃이 건물 높이와 겨룬다.
  farShoreZ: 700,
  nearShoreZ: -520,
  nearGround: '#05060c',
  buildings: [
    ...buildSkyline(89, [
      { z: 760, min: 40, max: 140, gap: 14, tallChance: 0.25 },
      { z: 980, min: 90, max: 260, gap: 30, from: -1400, to: 1400, tallChance: 0.3 },
    ]),
  ],
  // 부르즈 할리파처럼 층마다 물러나며 가늘어지는 828m 탑. 위쪽 첨탑은 조명으로 빛난다.
  landmarks: [
    {
      kind: 'tower', name: '초고층 탑', x: 0, z: 930, sides: 6, glow: 'white', glowFrom: 600,
      tiers: [[0, 160, 48, 42], [160, 300, 40, 34], [300, 420, 32, 26], [420, 520, 24, 19], [520, 600, 17, 13], [600, 680, 11, 7], [680, 828, 5, 0.8]],
    },
  ],
  lampRows: [lamps(-1400, 1400, 705, 3, 12, [0.4, 0.9, 1], 1.4, 0.5)],
  bridge: { kind: 'girder', z: 450, deckY: 16, x0: -1400, x1: 1400, piers: Array.from({ length: 21 }, (_, i) => -1200 + i * 120) },
  seats: {
    'front-near': { label: '수변 산책로', eye: [0, 6, -530], target: [0, 230, 300], fovY: 55 },
    'front-far': { label: '공원 언덕', eye: [0, 30, -1300], target: [0, 230, 300], fovY: 50 },
    tower: { label: '호텔 꼭대기', eye: [-700, 260, -800], target: [0, 200, 200], fovY: 50 },
    top: plan(-350, 150),
  },
  launchers: [
    ...barges([[-260, 0, 100], [0, 0, 60], [260, 0, 100]]),
    { id: 'bridge', kind: 'bridge', pos: [0, 16, 448], from: [-300, 16, 448], to: [300, 16, 448] },
    { id: 'ground', kind: 'frame', pos: [0, 0, -300] },
  ],
  permit: { zones: [[-800, -260, 800, 380]], maxBarges: 4 },
};

export const MOUNTAIN_LAKE: Venue = {
  id: 'mountain-lake',
  label: '산으로 둘러싼 호수',
  place: '여러 호수 축제',
  // 다리 대신 산 능선. 물결 없는 호수에 불꽃이 또렷하게 비친다.
  farShoreZ: 1600,
  nearShoreZ: -500,
  nearGround: '#06070a',
  buildings: buildSkyline(97, [{ z: 1650, min: 6, max: 18, gap: 120, from: -1500, to: 1500 }]),
  bridge: { kind: 'none', z: 0, deckY: 0, x0: 0, x1: 0 },
  mountains: [
    // 호수 양옆으로 물가까지 내려오는 산, 건너편 산, 멀리 높은 산
    { z: 1000, ridge: [[-6000, 500], [-3500, 560], [-2200, 380], [-1300, 140], [-900, 20]], depth: 700 },
    { z: 1100, ridge: [[900, 20], [1400, 180], [2400, 420], [4000, 600], [6000, 480]], depth: 700 },
    { z: 2600, ridge: [[-6000, 120], [-3600, 420], [-2400, 260], [-1200, 640], [-200, 380], [900, 720], [2100, 330], [3300, 560], [6000, 160]] },
    { z: 5200, ridge: [[-8000, 300], [-4200, 900], [-1800, 620], [600, 1100], [2600, 700], [5200, 980], [8000, 280]], depth: 1800 },
  ],
  // 건너편 물가 숲과 마을 불빛
  landmarks: [{ kind: 'trees', name: '물가 숲', x0: -1600, x1: 1600, z0: 1700, z1: 2000, count: 420, height: 18 }],
  lampRows: [lamps(-1200, 1200, 1630, 5, 28, WARM_LAMP, 2.6, 0.7)],
  seats: {
    'front-near': { label: '호숫가 잔디밭', eye: [0, 5, -510], target: [0, 170, 100], fovY: 55 },
    'front-far': { label: '호숫가 마을', eye: [200, 12, -1100], target: [0, 160, 100], fovY: 50 },
    tower: { label: '산 중턱 쉼터', eye: [-900, 220, -1300], target: [0, 150, 100], fovY: 50 },
    top: plan(-350, 150),
  },
  launchers: [
    ...barges([[-220, 0, 120], [220, 0, 120]]),
    { id: 'ground', kind: 'frame', pos: [0, 0, -260] },
  ],
  permit: { zones: [[-900, -200, 900, 800]], maxBarges: 3 },
};

/**
 * 한강 (여의도): 서울세계불꽃축제처럼 여의도 한강공원에서 북쪽 강 건너(이촌·용산)를 바라본다.
 * 바지선은 원효대교와 한강철교 사이 강 위, 나이아가라는 원효대교에 건다.
 * 실제 자리를 손으로 줄여 옮긴 것이다 (동쪽 +x, 북쪽 +z, 여의도 한강공원 앞 강가가 z −500).
 */
export const HANGANG: Venue = {
  id: 'hangang',
  label: '한강 (여의도)',
  place: '서울 여의도 한강공원',
  farShoreZ: 560,
  nearShoreZ: -500,
  nearGround: '#04050b',
  buildings: [
    // 강 건너 이촌동 아파트, 그 뒤 용산 고층 건물, 더 뒤 도심
    ...buildSkyline(31, [
      { z: 660, min: 45, max: 95, gap: 18, from: -1600, to: 2600 },
      { z: 1500, min: 90, max: 200, gap: 40, from: -300, to: 1400, tallChance: 0.25 },
      { z: 2400, min: 40, max: 120, gap: 20, from: -3000, to: 3500 },
    ]),
    // 여의도 (관람석 뒤) 아파트
    ...buildSkyline(37, [{ z: -1450, min: 40, max: 110, gap: 25, from: -1800, to: 700 }]),
  ],
  // 여의도: 금빛 63빌딩(249m), 모서리에 붉은 기둥이 선 파크원 두 동(333m·318m), IFC 세 동.
  // 강 건너 남산(262m) 꼭대기에 N서울타워(236m).
  landmarks: [
    { kind: 'tower', name: '63빌딩', x: 892, z: 1010 * -1, sides: 4, rot: SQ, tiers: [[0, 249, 34, 21]], glow: 'gold' },
    { kind: 'tower', name: '파크원 A', x: -515, z: -1535, sides: 4, rot: SQ, tiers: [[0, 333, 30, 30]] },
    { kind: 'tower', name: '파크원 B', x: -440, z: -1500, sides: 4, rot: SQ, tiers: [[0, 318, 27, 27]] },
    ...[[-515, -1535, 21], [-440, -1500, 19]].flatMap(([x, z, r]) =>
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz], k): Landmark => ({
        kind: 'tower', name: `파크원 붉은 기둥 ${k + 1}`, x: x + sx * r, z: z + sz * r, sides: 4, rot: SQ, tiers: [[0, r > 20 ? 336 : 321, 3, 3]], glow: 'red', topLamp: false,
      })),
    ),
    { kind: 'tower', name: 'IFC 1', x: -918, z: -1358, sides: 4, rot: SQ, tiers: [[0, 284, 26, 24]] },
    { kind: 'tower', name: 'IFC 2', x: -1010, z: -1300, sides: 4, rot: SQ, tiers: [[0, 220, 24, 22]] },
    { kind: 'tower', name: 'IFC 3', x: -850, z: -1280, sides: 4, rot: SQ, tiers: [[0, 180, 24, 22]] },
    {
      kind: 'tower', name: 'N서울타워', x: 1500, z: 3600, sides: 8, glow: 'white',
      tiers: [[0, 30, 14, 10], [30, 150, 6, 5], [150, 172, 14, 15], [172, 184, 11, 10], [184, 236, 2.5, 0.5]],
    },
  ],
  hills: [{ x: 1500, z: 3600, rx: 1100, rz: 650, height: 243 }],
  lampRows: [lamps(-1600, 2600, 566, 3, 20, WARM_LAMP, 1.3, 0.4)],
  bridge: { kind: 'none', z: 0, deckY: 18, x0: 0, x1: 0 },
  crossings: [
    { name: '마포대교', x: -1400, z0: -520, z1: 580, deckY: 18, kind: 'girder' },
    { name: '원효대교', x: 1000, z0: -520, z1: 580, deckY: 18, kind: 'girder' },
    { name: '한강철교', x: 1750, z0: -520, z1: 580, deckY: 14, kind: 'truss' },
    { name: '한강대교', x: 2500, z0: -520, z1: 580, deckY: 16, kind: 'arch' },
  ],
  mountains: [
    // 멀리 북한산
    { z: 9000, ridge: [[-6000, 200], [-3500, 520], [-2000, 760], [-800, 640], [600, 830], [2200, 600], [4000, 700], [6500, 300]], depth: 1600 },
  ],
  seats: {
    'front-near': { label: '여의도 한강공원', eye: [0, 8, -560], target: [150, 170, 0], fovY: 50 },
    'front-far': { label: '여의도 공원 안쪽', eye: [-200, 8, -950], target: [150, 150, 0], fovY: 50 },
    ichon: { label: '이촌 한강공원', eye: [600, 8, 585], target: [0, 170, 0], fovY: 50 },
    bridge: { label: '원효대교 위', eye: [1000, 34, -150], target: [0, 160, 0], fovY: 50 },
    // 63빌딩 북쪽 벽 바로 바깥, 전망대 높이
    tower: { label: '63빌딩 전망대', eye: [892, 240, -985], target: [0, 140, 0], fovY: 50 },
    top: plan(-300, 0),
  },
  launchers: [
    ...barges([[-220, 0, 0], [220, 0, 40], [0, 0, -60]]),
    { id: 'bridge', kind: 'bridge', pos: [1000, 18, 0], from: [1000, 18, -420], to: [1000, 18, 420] },
    { id: 'ground', kind: 'frame', pos: [0, 0, -440] },
  ],
  // 원효대교 서쪽 강 가운데 (다리에서 80m 넘게)
  permit: { zones: [[-700, -380, 880, 400]], maxBarges: 5 },
};

/** 거리 블록으로 채울 구역: 범위 [x0, z0, x1, z1]와 건물 높이 */
interface FillZone {
  rect: [number, number, number, number];
  min: number;
  max: number;
  /** 아주 높은 건물이 나올 비율 */
  tall?: number;
  /** 건물 사이 간격 배수 (빽빽한 동네는 작게) */
  gap?: number;
}

/**
 * 범위 안 땅을 거리 블록처럼 채운다. 120m 블록마다 20m 길을 남기고, 블록 안에 건물을 줄줄이 세운다.
 * 이미 있는 건물·랜드마크·언덕·관람석 둘레·물가 산책로·물 위로 튀어나온 땅은 비워 둔다.
 * 범위 가장자리로 갈수록 낮아져 도시 끝이 절벽처럼 끊기지 않는다. 자리만으로 정해진다.
 */
function furnish(v: Venue, seed: number, bounds: [number, number, number, number], zones: FillZone[], clear: [number, number, number, number][] = []): void {
  v.bounds = bounds;
  const rnd = mulberry32(seed);
  // 차지한 땅: 10m 격자
  const taken = new Set<string>();
  const cell = 10;
  const mark = (x0: number, x1: number, z0: number, z1: number, on: boolean): boolean => {
    for (let x = Math.floor(x0 / cell); x <= Math.floor(x1 / cell); x++) {
      for (let z = Math.floor(z0 / cell); z <= Math.floor(z1 / cell); z++) {
        if (!on && taken.has(`${x},${z}`)) return false;
        if (on) taken.add(`${x},${z}`);
      }
    }
    return true;
  };
  const depthOf = (w: number) => Math.max(12, Math.min(45, w * 0.9));
  for (const b of v.buildings) mark(b.x0 - 4, b.x1 + 4, b.z - 4, b.z + buildingDepth(b) + 4, true);
  for (const lm of v.landmarks ?? []) {
    if (lm.kind === 'tower') {
      const r = Math.max(...lm.tiers.map((t) => t[2])) + 25;
      mark(lm.x - r, lm.x + r, lm.z - r, lm.z + r, true);
    } else if (lm.kind === 'trees') mark(lm.x0, lm.x1, lm.z0, lm.z1, true);
    else if (lm.podium) mark(lm.podium[0] - 30, lm.podium[1] + 30, lm.podium[2] - 30, lm.podium[3] + 30, true);
  }
  for (const h of v.hills ?? []) mark(h.x - h.rx * 0.8, h.x + h.rx * 0.8, h.z - h.rz * 0.8, h.z + h.rz * 0.8, true);
  for (const seat of Object.values(v.seats)) if (!seat.plan) mark(seat.eye[0] - 90, seat.eye[0] + 90, seat.eye[2] - 90, seat.eye[2] + 90, true);
  for (const [x0, z0, x1, z1] of clear) mark(x0, x1, z0, z1, true);
  const [near, far] = waterSpan(v);
  const onLand = (z0: number, z1: number) => z1 < near - 120 || z0 > far + 30;
  const inLand = (x: number, z: number) =>
    (v.land ?? []).some((poly) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, zi] = poly[i];
        const [xj, zj] = poly[j];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      return inside;
    });
  const [bx0, bz0, bx1, bz1] = bounds;
  // 관람석에서 불꽃 쪽 시선: 그 길목의 건물은 시선보다 낮게 (낮게 터지는 80m 불꽃까지 보이게)
  const [cx, cz] = showCenter(v);
  const sights = Object.values(v.seats).filter((st) => !st.plan).map((st) => st.eye);
  const sightCap = (x0: number, x1: number, z0: number, z1: number): number => {
    let cap = Infinity;
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    const half = Math.hypot(x1 - x0, z1 - z0) / 2;
    for (const e of sights) {
      const dx = cx - e[0];
      const dz = cz - e[2];
      const len2 = dx * dx + dz * dz || 1;
      const f = Math.max(0, Math.min(1, ((mx - e[0]) * dx + (mz - e[2]) * dz) / len2));
      const off = Math.hypot(mx - (e[0] + dx * f), mz - (e[2] + dz * f));
      // 바지선이 여러 척이라 터지는 곳이 가운데에서 조금씩 벗어난다: 길목을 좌우 100m로 넉넉히
      if (off < half + 100) cap = Math.min(cap, e[1] + (80 - e[1]) * f - 5);
    }
    return cap;
  };
  const added: Building[] = [];
  const lamps: [number, number][] = [];
  for (const zone of zones) {
    const [zx0, zz0, zx1, zz1] = zone.rect;
    const gap = zone.gap ?? 1;
    for (let z = zz0; z < zz1; z += (60 * gap + 10) * (1 + Math.max(0, Math.abs(z) - 1200) / 2400)) {
      let x = zx0 + rnd() * 20;
      while (x < zx1) {
        // 블록 사이 길
        if (((x - zx0) % 140) > 120) {
          x += 20;
          continue;
        }
        // 멀리 있는 블록은 큰 덩어리로 (보이는 모습은 같고 꼭짓점은 준다)
        const w = (22 + rnd() * 40) * Math.min(1.6, gap) * (1 + Math.max(0, Math.abs(z) - 1200) / 1800);
        const d = depthOf(w);
        if (onLand(z, z + d) && !inLand(x + w / 2, z + d / 2) && mark(x, x + w, z, z + d, false)) {
          // 가장자리로 갈수록 낮게
          const edge = Math.min(1, (x - bx0) / 600, (bx1 - x - w) / 600, (z - bz0) / 600, (bz1 - z - d) / 600);
          const tall = rnd() < (zone.tall ?? 0.06) ? 1.8 : 1;
          const h = Math.min(sightCap(x, x + w, z, z + d), Math.max(6, (zone.min + rnd() * (zone.max - zone.min)) * tall * (0.35 + 0.65 * Math.max(0, edge))));
          if (h < 6) {
            x += w + (6 + rnd() * 14) * gap;
            continue;
          }
          added.push({ x0: x, x1: x + w, z, height: Math.round(h), windows: [] });
          // 블록 앞뒤 길가 가로등 (위에서 보면 길이 불빛 줄로 이어진다)
          lamps.push([x + rnd() * w, z - 6], [x + rnd() * w, z + d + 6]);
          mark(x, x + w, z, z + d, true);
        }
        x += w + (6 + rnd() * 14) * gap;
      }
    }
  }
  v.buildings = [...v.buildings, ...added];
  v.streetLamps = lamps;
}

furnish(HANGANG, 101, [-3200, -2600, 3600, 4300], [
  { rect: [-3200, 600, 3600, 4300], min: 30, max: 110, tall: 0.1 },
  { rect: [-3200, -2600, 2400, -640], min: 25, max: 90, tall: 0.08 },
]);
furnish(RIVER_CITY, 102, [-3000, -2300, 3000, 3400], [
  { rect: [-3000, 860, 3000, 3400], min: 30, max: 130, tall: 0.1 },
  { rect: [-3000, -2300, 3000, -760], min: 15, max: 60 },
]);
furnish(HARBOUR, 103, [-2600, -2300, 2600, 3100], [
  { rect: [-2600, 1140, 2600, 3100], min: 20, max: 90, tall: 0.08 },
  { rect: [-2600, -2300, 2600, -820], min: 10, max: 45 },
]);
furnish(BEACH, 104, [-3800, -2300, 3800, 3600], [
  // 광안리 해변 뒤 거리 (관람석 뒤)
  { rect: [-3800, -2300, 3800, -740], min: 15, max: 70, tall: 0.1 },
  // 해운대 쪽과 용호동 쪽 해안 도시
  { rect: [-3800, 2300, -1300, 3600], min: 40, max: 160, tall: 0.15 },
  { rect: [1200, 2600, 3800, 3600], min: 30, max: 140, tall: 0.12 },
]);
furnish(NARROW_RIVER, 105, [-1800, -1600, 1800, 2300], [
  { rect: [-1800, 190, 1800, 2300], min: 8, max: 40, tall: 0.04, gap: 0.6 },
  { rect: [-1800, -1600, 1800, -360], min: 8, max: 35, tall: 0.03, gap: 0.6 },
]);
furnish(GRAND_RIVER, 106, [-3500, -3000, 3500, 3600], [
  // 둑 너머 낮은 시가지 (둔치와 둑은 비운다)
  { rect: [-3500, 1480, 3500, 3000], min: 8, max: 30, tall: 0.04, gap: 1.2 },
  { rect: [-3500, -3000, 3500, -1760], min: 8, max: 25, tall: 0.03, gap: 1.2 },
]);
furnish(SKYSCRAPER, 107, [-2500, -2100, 2500, 2700], [
  { rect: [-2500, 740, 2500, 2700], min: 60, max: 220, tall: 0.2 },
  { rect: [-2500, -2100, 2500, -640], min: 20, max: 80, tall: 0.08 },
]);
furnish(MOUNTAIN_LAKE, 108, [-1900, -1700, 1900, 2400], [
  // 호숫가 작은 마을
  { rect: [-1100, 1660, 1100, 2300], min: 6, max: 14, gap: 2 },
  { rect: [-800, -1700, 800, -620], min: 5, max: 12, gap: 2 },
]);

/**
 * 범위 밖 먼 도시: 카메라는 범위 안에만 있지만, 강을 따라 보면 지평선까지 도시가 이어져 보여야 한다.
 * 멀리서는 작게 보이니 거리에 따라 큰 덩어리(150~900m)로 채운다 (꼭짓점이 적다).
 * 물·산줄기·언덕은 비우고, 동서 12km, 남쪽 7km, 북쪽 9km까지.
 */
function farFill(v: Venue, seed: number, min: number, max: number): void {
  const b = v.bounds;
  if (!b) return;
  const rnd = mulberry32(seed);
  const [near, far] = waterSpan(v);
  const sea = v.farShoreZ === null;
  const blocked = (x: number, z0: number, z1: number) =>
    (v.mountains ?? []).some((m) => {
      const d = m.depth ?? 600;
      return z1 > m.z - d * 0.6 && z0 < m.z + d * 0.6;
    }) || (v.hills ?? []).some((h) => ((x - h.x) / h.rx) ** 2 + (((z0 + z1) / 2 - h.z) / h.rz) ** 2 < 1.2);
  const added: Building[] = [];
  const X = 12000;
  const sizeAt = (d: number) => Math.max(150, Math.min(900, d / 14));
  for (let z = -7000; z < 9000; ) {
    const rowStep = sizeAt(Math.hypot(z, 2500));
    const onLand = z + rowStep < near - 150 || (!sea && z > far + 150);
    if (onLand) {
      for (let x = -X, step = rowStep; x < X; x += step) {
        // 옆으로 멀어질수록 덩어리를 키운다 (줄 높이는 그대로)
        step = Math.max(rowStep, sizeAt(Math.abs(x)));
        const inside = x + step > b[0] && x < b[2] && z + step > b[1] && z < b[3];
        if (inside || blocked(x + step / 2, z, z + step)) continue;
        const w = step * (0.55 + rnd() * 0.3);
        const d = rowStep * (0.5 + rnd() * 0.3);
        const h = min + rnd() * (max - min) * (rnd() < 0.12 ? 1.6 : 1);
        const ox = x + rnd() * (step - w);
        added.push({ x0: ox, x1: ox + w, z: z + rnd() * (rowStep - d), depth: d, height: Math.round(h), windows: [] });
      }
    }
    z += rowStep;
  }
  v.buildings = [...v.buildings, ...added];
}

farFill(HANGANG, 201, 25, 90);
farFill(RIVER_CITY, 202, 20, 80);
farFill(HARBOUR, 203, 15, 60);
farFill(BEACH, 204, 15, 70);
farFill(NARROW_RIVER, 205, 10, 35);
farFill(GRAND_RIVER, 206, 6, 20);
farFill(SKYSCRAPER, 207, 30, 120);

// 실제 야경 사진에서 본 하늘 밝기: 서울·도쿄 도심은 별이 거의 안 보이고, 나가오카 강가는 덜하고, 산속은 어둡다
HANGANG.skyglow = 1;
NARROW_RIVER.skyglow = 1;
SKYSCRAPER.skyglow = 0.9;
RIVER_CITY.skyglow = 0.85;
HARBOUR.skyglow = 0.8;
BEACH.skyglow = 0.8;
GRAND_RIVER.skyglow = 0.45;
MOUNTAIN_LAKE.skyglow = 0;

export const VENUES: Record<string, Venue> = {
  [HANGANG.id]: HANGANG,
  [RIVER_CITY.id]: RIVER_CITY,
  [HARBOUR.id]: HARBOUR,
  [BEACH.id]: BEACH,
  [NARROW_RIVER.id]: NARROW_RIVER,
  [GRAND_RIVER.id]: GRAND_RIVER,
  [SKYSCRAPER.id]: SKYSCRAPER,
  [MOUNTAIN_LAKE.id]: MOUNTAIN_LAKE,
};

/** 불꽃이 터지는 가운데 (바지선들의 가운데, 없으면 발사 위치 전체의 가운데) [x, z] */
export function showCenter(v: Venue): [number, number] {
  const barges = v.launchers.filter((l) => l.kind === 'barge');
  const ls = barges.length ? barges : v.launchers;
  if (!ls.length) return [0, 0];
  return [ls.reduce((a, l) => a + l.pos[0], 0) / ls.length, ls.reduce((a, l) => a + l.pos[2], 0) / ls.length];
}

/** 두 점 사이 시선이 건물·탑에 가리지 않는가 (20m마다 확인) */
export function sightClear(v: Venue, a: Vec3, b: Vec3): boolean {
  const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 20));
  for (let i = 1; i < n; i++) {
    const k = i / n;
    if (!eyeClear(v, [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k], 0)) return false;
  }
  return true;
}

/**
 * 카메라가 이 자리에 있어도 되는가: 건물·탑 속이거나 벽에서 margin(m)보다 가까우면 false.
 * 연출 카메라가 건물 속으로 들어가 창 무늬만 화면 가득 보이지 않게 한다.
 */
export function eyeClear(v: Venue, eye: Vec3, margin = 15): boolean {
  const [x, y, z] = eye;
  for (const b of v.buildings) {
    if (y > b.height + margin) continue;
    const depth = buildingDepth(b);
    if (x > b.x0 - margin && x < b.x1 + margin && z > b.z - margin && z < b.z + depth + margin) return false;
  }
  for (const lm of v.landmarks ?? []) {
    if (lm.kind !== 'tower') continue;
    const top = lm.tiers[lm.tiers.length - 1][1];
    const r = Math.max(...lm.tiers.map((t) => Math.max(t[2], t[3]))) + margin;
    if (y < top + margin && Math.hypot(x - lm.x, z - lm.z) < r) return false;
  }
  return true;
}

/** 물이 있는 북쪽 범위 [가까운 물가, 먼 물가] (바다면 아주 멀리까지) */
export function waterSpan(v: Venue): [number, number] {
  return [v.nearShoreZ, v.farShoreZ ?? 9000];
}
