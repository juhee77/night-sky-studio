import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeShow, encodeShow } from '../src/share.ts';
import type { Show } from '../src/show.ts';
import { allowedSizeAt, inPermitZone, siteCheck } from '../src/site.ts';
import { buildCityMesh } from '../src/render/city.ts';
import { GRAND_RIVER, MOUNTAIN_LAKE, NARROW_RIVER, SKYSCRAPER, VENUES, type Landmark } from '../src/venues.ts';

const showAt = (id: string): Show => ({
  version: 1, seed: 1, venue: { preset: id }, launchers: structuredClone(VENUES[id].launchers),
  cues: [{ t: 6, at: 'barge-1', type: 'peony', size: 3 }],
});

test('세계의 무대는 여덟 곳이고, 기본 발사 위치는 모두 허가 구역 안·물 위에 있다', () => {
  assert.equal(Object.keys(VENUES).length, 8);
  for (const id of Object.keys(VENUES)) {
    const s = showAt(id);
    for (const l of s.launchers.filter((x) => x.kind === 'barge')) assert.ok(inPermitZone(s, l), `${id} ${l.id}`);
    assert.ok(s.launchers.filter((x) => x.kind === 'barge').length <= VENUES[id].permit.maxBarges, id);
    assert.equal(siteCheck(s).filter((w) => w.level === 'error').length, 0, `${id}: ${siteCheck(s).map((w) => w.message)}`);
    assert.ok(VENUES[id].seats['front-near'] && VENUES[id].seats.top?.plan, id);
  }
});

test('무대마다 성격이 다르다: 좁은 강은 작은 알만, 초대형 강변은 큰 알과 긴 줄, 호수는 다리 대신 산', () => {
  const narrow = showAt(NARROW_RIVER.id);
  assert.ok((allowedSizeAt(narrow, narrow.launchers[0]) ?? 0) <= 5, '좁은 강은 관람석이 가까워 5호까지');
  const grand = showAt(GRAND_RIVER.id);
  assert.equal(allowedSizeAt(grand, grand.launchers[0]), 10);
  assert.equal(grand.launchers.filter((l) => l.kind === 'barge').length, 6);
  const top = (lm: Landmark) => (lm.kind === 'tower' ? lm.tiers[lm.tiers.length - 1][1] : 0);
  assert.ok(Math.max(...(SKYSCRAPER.landmarks ?? []).map(top)) > 800, '하늘을 찌르는 탑');
  assert.equal(MOUNTAIN_LAKE.bridge.kind, 'none');
  assert.ok(!MOUNTAIN_LAKE.launchers.some((l) => l.kind === 'bridge'));
  assert.ok((MOUNTAIN_LAKE.mountains ?? []).length >= 2);
});

test('새 무대의 쇼도 공유 링크로 열린다', async () => {
  for (const id of [NARROW_RIVER.id, GRAND_RIVER.id, SKYSCRAPER.id, MOUNTAIN_LAKE.id]) {
    const back = await decodeShow(await encodeShow(showAt(id)));
    assert.equal(back.venue.preset, id);
    assert.deepEqual(back.launchers, VENUES[id].launchers);
  }
});

test('한강 무대: 원효대교에 나이아가라, 강을 가로지르는 다리 넷, 남산타워, 3D 모형이 만들어진다', () => {
  const v = VENUES.hangang;
  assert.equal(Object.keys(VENUES)[0], 'hangang');
  const br = v.launchers.find((l) => l.kind === 'bridge')!;
  // 다리는 남북 방향 (원효대교 위)
  assert.equal(br.from![0], br.to![0]);
  assert.ok(Math.abs(br.to![2] - br.from![2]) > 600);
  assert.deepEqual((v.crossings ?? []).map((c) => c.name), ['마포대교', '원효대교', '한강철교', '한강대교']);
  const tower = v.landmarks?.find((l) => l.name === 'N서울타워');
  assert.ok(tower && tower.kind === 'tower' && v.hills?.some((h) => h.height + tower.tiers[tower.tiers.length - 1][1] >= 470), 'N서울타워는 남산 위');
  assert.ok(v.seats.ichon && v.seats.bridge && v.seats.tower);
  const mesh = buildCityMesh(v);
  assert.ok(mesh.count > 1000 && mesh.lampCount > 100, `${mesh.count} ${mesh.lampCount}`);
});

test('무대마다 그 장소를 알아보게 하는 지형지물이 있고, 3D 모형에 빈 값이 없다', () => {
  const names = (id: string) => (VENUES[id].landmarks ?? []).map((l) => l.name);
  assert.ok(names('harbour-arch').includes('오페라하우스') && names('harbour-arch').includes('시드니 타워'));
  assert.equal(VENUES['harbour-arch'].bridge.kind, 'arch');
  const gwangan = VENUES['beach-bridge'].bridge;
  assert.ok(gwangan.kind === 'suspension' && gwangan.doubleDeck && gwangan.lit, '광안대교는 2층에 조명');
  assert.ok(names('narrow-river').includes('도쿄 스카이트리'));
  assert.equal(GRAND_RIVER.bridge.kind, 'truss');
  assert.ok((GRAND_RIVER.banks ?? []).length > 0, '나가오카는 넓은 둔치');
  assert.ok(names('hangang').includes('63빌딩') && names('hangang').includes('N서울타워'));
  for (const id of Object.keys(VENUES)) {
    const v = VENUES[id];
    assert.ok((v.landmarks?.length ?? 0) + (v.mountains?.length ?? 0) + (v.hills?.length ?? 0) > 0, `${id}: 지형지물 없음`);
    const mesh = buildCityMesh(v);
    assert.ok(mesh.vertices.every(Number.isFinite) && mesh.lamps.every(Number.isFinite), `${id}: NaN`);
  }
});

test('무대마다 도시를 채운 범위가 있고, 관람석·발사 위치·랜드마크가 그 안에 있다', () => {
  for (const [id, v] of Object.entries(VENUES)) {
    assert.ok(v.bounds, `${id}: 범위 없음`);
    const [x0, z0, x1, z1] = v.bounds!;
    const inside = (x: number, z: number) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
    for (const [sid, s] of Object.entries(v.seats)) if (!s.plan) assert.ok(inside(s.eye[0], s.eye[2]), `${id} ${sid}`);
    for (const l of v.launchers) assert.ok(inside(l.pos[0], l.pos[2]), `${id} ${l.id}`);
    // 범위 안 땅이 채워져 있다: 건물이 수백 채
    assert.ok(v.buildings.length > 150, `${id}: 건물 ${v.buildings.length}채`);
    // 강·호수 무대의 건물은 물 위에 서지 않는다 (바다 무대는 양옆 먼 해안에 도시가 있다)
    if (v.farShoreZ !== null) {
      const [near, far] = [v.nearShoreZ, v.farShoreZ];
      assert.ok(v.buildings.every((b) => b.z > far || b.z + 10 < near), `${id}: 물 위 건물`);
    }
    // 범위 밖 먼 도시까지 채워도 꼭짓점 32만 개 아래 (먼 블록은 큰 덩어리라 화소 비용도 작다)
    assert.ok(buildCityMesh(v).count < 320_000, `${id}: 모형이 너무 크다`);
  }
});

test('범위 밖에도 먼 도시가 이어지고, 연출 카메라는 건물 속이나 불꽃이 가리는 자리에 서지 않는다', async () => {
  const { planShots, eyeClear, sightClear } = await import('../src/index.ts');
  const v = VENUES.hangang;
  const [x0, , x1] = v.bounds!;
  assert.ok(v.buildings.filter((b) => b.x1 < x0 || b.x0 > x1).length > 100);
  // 63빌딩 바로 안쪽은 막히고, 강 위 하늘은 열려 있다
  assert.equal(eyeClear(v, [892, 100, -1010]), false);
  assert.equal(eyeClear(v, [0, 100, 0]), true);
  const launches = Array.from({ length: 60 }, (_, i) => ({ burstAt: i * 2, size: i % 9 === 0 ? 10 : 3, type: 'peony', origin: [0, 0, 0], angle: 0 })) as never[];
  const center: [number, number, number] = [0, 170, 0];
  const clear = (e: [number, number, number]) => eyeClear(v, e) && sightClear(v, e, center);
  const seatEyes = Object.values(v.seats).map((st) => st.eye);
  const atSeat = (e: number[]) => seatEyes.some((g) => Math.hypot(g[0] - e[0], g[1] - e[1], g[2] - e[2]) < 1);
  const shots = planShots(launches, Object.values(v.seats), 120, 7, center, clear);
  assert.ok(shots.length > 5);
  // 움직이는 샷은 길 전체가 건물 밖이다 (막히면 관람석에 가만히 선 샷이 된다)
  for (const s of shots) {
    if (s.from.eye === s.to.eye) continue;
    for (const k of [0, 0.25, 0.5, 0.75, 1]) {
      const e = s.from.eye.map((a, i) => a + (s.to.eye[i] - a) * k) as [number, number, number];
      assert.ok(atSeat(e) || clear(e), `${s.kind} ${e}`);
    }
  }
});

test('땅 위 관람석마다 불꽃 쪽 시선이 건물에 가리지 않는다', async () => {
  const { sightClear, showCenter } = await import('../src/index.ts');
  for (const v of Object.values(VENUES)) {
    const [cx, cz] = showCenter(v);
    for (const [id, st] of Object.entries(v.seats)) {
      if (st.plan) continue;
      assert.ok(sightClear(v, st.eye, [cx, 120, cz]), `${v.id} ${id}`);
    }
  }
});
