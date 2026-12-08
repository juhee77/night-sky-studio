import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SKIES, cityGlow } from '../src/weather.ts';
import { buildCityMesh } from '../src/render/city.ts';
import { VENUES } from '../src/venues.ts';

test('도시 불빛이 비친 하늘: 큰 도시는 별이 거의 묻히고 지평선이 밝아진다, 산속은 그대로', () => {
  const night = SKIES.night;
  const seoul = cityGlow(night, VENUES.hangang.skyglow ?? 0);
  assert.ok(seoul.stars < night.stars * 0.2);
  const lum = (h: string) => [1, 3, 5].reduce((s, i) => s + parseInt(h.slice(i, i + 2), 16), 0);
  assert.ok(lum(seoul.horizon) > lum(night.horizon));
  assert.match(seoul.horizon, /^#[0-9a-f]{6}$/);
  assert.deepEqual(cityGlow(night, VENUES['mountain-lake'].skyglow ?? 0), night);
});

test('높은 건물에는 빨간 항공 장애등이 있다', () => {
  const v = VENUES.hangang;
  const tall = v.buildings.filter((b) => b.height > 90).length;
  const mesh = buildCityMesh(v);
  let red = 0;
  for (let i = 0; i < mesh.lampCount; i++) {
    const o = i * 8;
    if (mesh.lamps[o + 4] === 1 && mesh.lamps[o + 5] < 0.2) red++;
  }
  assert.ok(tall > 0 && red >= tall * 2);
});

test('도시를 채운 블록 앞 길가에는 가로등이 있고, 물 위에는 없다', () => {
  for (const v of Object.values(VENUES)) {
    const lamps = v.streetLamps ?? [];
    assert.ok(lamps.length > 50, v.id);
    if (v.farShoreZ === null) continue;
    for (const [, z] of lamps) assert.ok(z < v.nearShoreZ || z > v.farShoreZ, `${v.id} z=${z}`);
  }
});
