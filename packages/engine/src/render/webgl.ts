// WebGL2 렌더러. 배경 그림을 깔고, 그 위에 입자를 빛처럼 더해서(가산 혼합) 그린다.
// 물에 비친 불꽃은 입자를 수면 아래로 뒤집어 한 번 더 흐리게 그린다.
// 화질이 「높음·보통」이면 밝기 범위가 넓은 화면(HDR, 반정밀도 실수)에 그린 뒤
// 밝은 부분만 뽑아 반씩 줄여 가며 번지게(블룸) 하고, 밝은 쪽만 부드럽게 눌러(톤 매핑) 화면에 낸다.
// 실수 화면을 못 쓰는 기기는 예전처럼 바로 그린다.

import type { Mat4 } from '../camera.ts';
import { CITY_STRIDE, type CityMesh } from './city.ts';
import { RENDER_STRIDE } from '../sim.ts';
import type { Vec3 } from '../show.ts';

const QUAD_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const QUAD_FS = `#version 300 es
precision mediump float;
uniform sampler2D uBackdrop;
uniform vec3 uSkyLight;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 c = texture(uBackdrop, vUv).rgb;
  c += uSkyLight * (0.2 + 0.8 * vUv.y);
  outColor = vec4(c, 1.0);
}`;

const POINT_VS = `#version 300 es
layout(location = 0) in vec4 aPos;   // x, y, z, 크기(m)
layout(location = 1) in vec4 aColor; // r, g, b, 밝기
uniform mat4 uViewProj;
uniform float uPxPerMeter;
uniform float uMaxPoint;
uniform float uMirror;   // 1: 그대로, -1: 수면 아래로 뒤집기
uniform float uFade;
uniform vec3 uEye;
uniform vec2 uShore;     // 물이 있는 북쪽 범위 (가까운 강가 z, 먼 강가 z)
uniform float uFog;      // 안개: 이 거리마다 빛이 1/e로 줄어든다 (0이면 안개 없음)
out vec4 vColor;
out float vMirror;
void main() {
  vec3 p = vec3(aPos.x, aPos.y * uMirror, aPos.z);
  vec4 clip = uViewProj * vec4(p, 1.0);
  gl_Position = clip;
  float px = aPos.w * uPxPerMeter / max(clip.w, 1.0);
  float size = clamp(px, 1.5, uMaxPoint);
  // 최소 크기로 키운 점은 그만큼 어둡게 해서, 멀리 있는 작은 불티가 과하게 밝지 않게 한다.
  float energy = min(1.0, (px * px) / (size * size));
  float a = aColor.a * energy * uFade;
  if (uFog > 0.0) a *= exp(-clip.w / uFog);
  if (uMirror < 0.0) {
    // 비친 모습이 실제로 물 위에 떨어지는지 확인한다. 강가 땅 위라면 그리지 않는다.
    float t = uEye.y / max(uEye.y - p.y, 0.001);
    float hitZ = uEye.z + (p.z - uEye.z) * t;
    if (hitZ < uShore.x || hitZ > uShore.y) a = 0.0;
  }
  vColor = vec4(aColor.rgb, a);
  vMirror = uMirror;
  // 물에 비친 불빛은 잔물결에 세로로 길게 늘어진다 (한강 야경 사진의 빛기둥). 점을 키우고 가는 세로 줄로 그린다
  gl_PointSize = uMirror < 0.0 ? min(size * 4.0, uMaxPoint) : size;
}`;

const POINT_FS = `#version 300 es
precision mediump float;
in vec4 vColor;
in float vMirror;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  // 비친 모습: 점을 4배로 키우고 폭은 1/4로, 위아래로 긴 빛기둥 (점 하나보다 길이만큼 빛이 넓게 퍼진다)
  if (vMirror < 0.0) d.x *= 4.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float core = exp(-r2 * 10.0);
  float halo = (1.0 - r2) * (1.0 - r2) * 0.5;
  float a = (core + halo) * vColor.a * (vMirror < 0.0 ? 0.5 : 1.0);
  outColor = vec4(vColor.rgb * a, a);
}`;

/** 3D 도시: 건물·다리 상자. 물에 비친 모습은 아래로 뒤집어 물 위에 떨어지는 곳만 그린다 */
const CITY_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec2 aInfo;  // 건물 번호(조명 겉면은 빛깔 번호), 종류(0 건물, 1 다리, 2 땅, 3 조명 겉면)
uniform mat4 uViewProj;
uniform float uMirror;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
out vec2 vInfo;
out float vDist;
void main() {
  vec3 p = vec3(aPos.x, aPos.y * uMirror, aPos.z);
  vWorld = p;
  vNormal = aNormal;
  vUv = aUv;
  vInfo = aInfo;
  vec4 clip = uViewProj * vec4(p, 1.0);
  vDist = clip.w;
  gl_Position = clip;
}`;

const CITY_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in vec2 vInfo;
in float vDist;
uniform vec3 uSkyLight;  // 지금 터진 불꽃이 비추는 빛
uniform float uWindows;  // 창문 불빛 세기 (하늘 모습마다)
uniform float uMirror;
uniform float uFade;
uniform vec3 uEye;
uniform vec2 uShore;
uniform float uFog;
out vec4 outColor;
// sin을 쓰지 않는 해시 (Dave Hoskins). sin(큰 수)는 GPU마다 정밀도가 무너져, 번호가 큰 건물(수천 번째)은
// 창이 모두 꺼진 값만 나왔다
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
void main() {
  if (uMirror < 0.0) {
    // 비친 모습이 실제로 물 위에 떨어지는 곳만 (강가 땅 위는 그리지 않는다)
    float t = uEye.y / max(uEye.y - vWorld.y, 0.001);
    float hitZ = uEye.z + (vWorld.z - uEye.z) * t;
    if (hitZ < uShore.x || hitZ > uShore.y) discard;
  }
  if (vInfo.y > 3.5) {
    // 가로등이 비춘 길바닥: 가운데가 밝고 가장자리로 부드럽게 사라지는 빛 (빛으로 더해 그린다)
    float r2 = dot(vUv, vUv);
    vec3 pool = vNormal * exp(-r2 * 3.0) * max(0.0, 1.0 - r2 * 0.5) * uWindows * 3.0;
    if (uFog > 0.0) pool *= exp(-vDist / uFog);
    outColor = vec4(pool * uFade, 1.0);
    return;
  }
  bool bridge = vInfo.y > 0.5 && vInfo.y < 1.5;
  bool terrain = vInfo.y > 1.5 && vInfo.y < 2.5;
  bool glowing = vInfo.y > 2.5 && vInfo.y < 3.5;
  float up = max(vNormal.y, 0.0);
  vec3 base = bridge ? vec3(0.035, 0.04, 0.085) : vec3(0.02, 0.022, 0.042);
  if (terrain) {
    // 산과 숲: 하늘빛을 받는 비탈은 조금 밝고, 멀수록 공기에 묻혀 하늘빛으로 옅어진다 (겹겹이 선 능선)
    base = vec3(0.012, 0.016, 0.022) + vec3(0.02, 0.024, 0.045) * up;
  }
  // 불꽃 빛을 받는다: 지붕은 하늘을 보고, 앞면은 강(불꽃) 쪽을 본다
  float facing = max(-vNormal.z, 0.0) * 0.8 + up * 0.5 + 0.15;
  vec3 c = base + uSkyLight * 0.55 * facing;
  if (terrain) c = mix(vec3(0.06, 0.066, 0.12), c, exp(-max(vDist - 800.0, 0.0) / 3500.0));
  if (glowing) {
    // 조명받는 겉면: 아래에서 비추는 투광등이라 밑동이 밝고 위로 갈수록 옅어진다. 세로 창틀 무늬가 살짝 보인다
    int k = int(vInfo.x + 0.5);
    vec3 tone = k == 0 ? vec3(1.0, 0.78, 0.5)      // warm
      : k == 1 ? vec3(1.0, 0.72, 0.28)             // gold
      : k == 2 ? vec3(1.0, 0.92, 0.78)             // white (투광등의 크림빛)
      : k == 3 ? vec3(0.75, 1.15, 1.6)             // skytree (사진처럼 밝은 하늘빛)
      : k == 4 ? vec3(1.0, 0.2, 0.15)              // red
      : k == 5 ? vec3(0.4, 0.9, 1.0)               // cyan
      : k == 6 ? vec3(1.0, 0.55, 0.15)             // amber
      : k == 7 ? vec3(0.35, 0.5, 1.0)              // blue
      : vec3(0.5, 0.42, 0.32);                     // stone (아래에서 비춘 화강암)
    float lift = 0.55 + 0.45 * exp(-vUv.y / 150.0);
    float mull = 0.85 + 0.15 * step(0.5, fract(vUv.x / 3.0));
    float shade = 0.6 + 0.4 * max(-vNormal.z, 0.0) + 0.2 * up;
    vec3 g = tone * 0.42 * lift * mull * shade;
    if (uMirror < 0.0) g *= 0.6;
    c += g;
  }
  if (!bridge && !terrain && !glowing && abs(vNormal.y) < 0.5) {
    // 창문: 가로 4m, 층 높이 3.6m 격자. 실제 야경 사진처럼 건물마다 성격이 다르다.
    //   아파트(약 45%): 집(창 2개)마다 따로 켜진 따뜻한 빛, 밝기·색온도가 집마다 다르고 가끔 TV의 푸른빛.
    //   사무실(약 40%): 한 층의 한 칸(창 6개)이 통째로 켜진 흰 형광·LED 빛, 늦은 밤이라 꺼진 층이 많다.
    //   잠든 건물(약 15%): 거의 다 꺼져 있다.
    // 멀어서 창이 작아지면 창 무늬 없이 띠로만, 띠가 2화소보다 얇아지면 층 묶음을 두 배씩 키운다
    // (화소보다 작은 무늬가 카메라 움직임에 반짝이지 않게).
    float id = vInfo.x * 17.13;
    float kind = hash(vec2(vInfo.x * 3.71, 1.37));
    bool landmark = vInfo.x < 0.0; // 랜드마크와 초고층
    bool office = landmark || (kind > 0.45 && kind < 0.85);
    bool sleepy = !landmark && kind >= 0.85;
    float px = max(fwidth(vUv.x) / 4.0, fwidth(vUv.y) / 3.6);
    float k = exp2(max(0.0, ceil(log2(px * 2.0))));
    vec2 cell = floor(vUv / vec2(4.0, 3.6));
    vec2 f = fract(vUv / vec2(4.0, 3.6));
    float unitW = office ? 6.0 : 2.0;
    vec2 group = vec2(floor(cell.x / unitW), floor(cell.y / k));
    vec2 gf = fract(vec2(cell.x / unitW, vUv.y / (3.6 * k)));
    // 불꽃놀이를 하는 저녁 8~9시 무렵: 사무실은 절반 넘게 켜져 있다 (여의도 야경 사진에서 오피스 창은 거의 빽빽한 흰 격자)
    float rate = uWindows * (office ? 1.9 : sleepy ? 0.3 : 1.7);
    float on = step(1.0 - rate, hash(group + id + k));
    float lit = on * step(office ? 0.12 : 0.3, hash(cell + 5.3 + id));
    float h1 = hash(group * 1.7 + id);
    vec3 warm = mix(vec3(1.0, 0.58, 0.28), vec3(1.0, 0.82, 0.58), h1);
    vec3 cool = mix(vec3(0.76, 0.85, 1.0), vec3(0.96, 0.97, 0.9), h1);
    vec3 tone = office
      ? mix(cool, warm, step(0.85, hash(group + 9.1)))
      : mix(warm, vec3(0.55, 0.68, 1.0), step(0.94, hash(cell + id + 2.2)));
    // 커튼과 조명 차이: 집마다 밝기가 크게 다르다
    // 사진에서 켜진 창은 하얗게 날아갈 만큼 밝다 (블룸 문턱을 넘어 살짝 번진다)
    float bright = office ? 0.95 + 0.4 * h1 : 0.4 + 0.9 * hash(cell * 1.31 + id) * (0.4 + 0.6 * hash(group + 4.4));
    vec3 dark = vec3(0.012, 0.016, 0.03);
    float win = office
      ? step(0.1, f.x) * step(f.x, 0.9) * step(0.2, f.y) * step(f.y, 0.86)
      : step(0.22, f.x) * step(f.x, 0.78) * step(0.28, f.y) * step(f.y, 0.78);
    vec3 near = win * (lit * tone * bright + (1.0 - lit) * dark);
    // 띠: 칸 가장자리를 조금 비워 묶음끼리 붙지 않게, 창 면적과 켜진 비율만큼 어둡게
    float strip = step(0.06, gf.x) * step(gf.x, 0.94) * step(0.3, gf.y) * step(gf.y, 0.75);
    vec3 band = strip * (on * tone * bright * (office ? 0.8 : 0.65) + (1.0 - on) * dark);
    vec3 glow = mix(near, band, smoothstep(0.12, 0.25, px));
    // 1층 상가·로비 불빛 (건물 몇 곳)
    float shop = step(vUv.y, 4.2) * step(0.45, hash(vec2(floor(vUv.x / 9.0), id)));
    glow += shop * uWindows * (office ? vec3(0.9, 0.88, 0.8) * 0.5 : vec3(1.0, 0.66, 0.35) * 0.35);
    // 멀수록 공기에 묻혀 흐려지고 빛깔이 바랜다
    float air = exp(-vDist / 9000.0);
    glow = mix(vec3(dot(glow, vec3(0.3, 0.45, 0.25))) * vec3(1.0, 0.86, 0.72), glow, 0.4 + 0.6 * air) * (0.6 + 0.4 * air);
    // 물에 비친 모습은 잔물결에 번져 창 무늬 대신 세로로 늘어진 빛줄기가 된다
    if (uMirror < 0.0) {
      // 켜진 창이 있는 세로 줄만 빛기둥이 되고, 잔물결이 그 줄을 가로로 잘게 끊는다 (사진의 흔들리는 빛줄기).
      // 물결은 화면 줄과 세계 x로 정해 카메라가 서 있으면 가만히 있다
      float col = step(0.45, hash(vec2(floor(vWorld.x / 5.0), vInfo.x)));
      float ripple = step(0.4, hash(vec2(floor(gl_FragCoord.y / 2.0), floor(vWorld.x / 2.5))));
      glow = uWindows * tone * (office ? 1.1 : 0.8) * col * ripple * (0.5 + 0.5 * exp(-vUv.y / 120.0));
    }
    c += glow;
    // 벽은 완전한 검정이 아니다: 도시 불빛이 비친 하늘빛, 아래쪽은 가로등이 비춘다
    c += vec3(0.008, 0.009, 0.016) + vec3(0.045, 0.032, 0.018) * exp(-vUv.y / 16.0) * uWindows * 2.0;
  }
  // 물에 비친 모습은 잔물결로 가로 줄이 흔들린다
  if (uMirror < 0.0) c *= 0.65 + 0.35 * sin(gl_FragCoord.y * 0.9 + vWorld.x * 0.04);
  if (uFog > 0.0) c = mix(vec3(0.18, 0.19, 0.27), c, exp(-vDist / uFog));
  outColor = vec4(c * uFade, 1.0);
}`;

/** 연기: 가운데가 짙고 가장자리로 부드럽게 옅어지는 덩어리. 받은 빛깔로 물들고 뒤를 조금 가린다 */
const SMOKE_FS = `#version 300 es
precision mediump float;
in vec4 vColor;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float a = vColor.a * (1.0 - r2) * (1.0 - r2);
  outColor = vec4(vColor.rgb * a, a);
}`;

/** 블룸: 줄이며 번지기. 처음 한 번은 밝은 부분만 뽑는다 (부드러운 문턱) */
const DOWN_FS = `#version 300 es
precision mediump float;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uThreshold; // 0보다 작으면 문턱 없이 줄이기만
in vec2 vUv;
out vec4 outColor;
vec3 pick(vec2 uv) {
  vec3 c = texture(uSrc, uv).rgb;
  if (uThreshold < 0.0) return c;
  // 별이 빽빽이 겹친 곳은 밝기가 몇 배로 쌓이므로, 먼저 부드럽게 눌러야 덩어리로 번지지 않는다.
  c = c / (1.0 + max(c.r, max(c.g, c.b)) * 0.5);
  float b = max(c.r, max(c.g, c.b));
  float knee = uThreshold * 0.5;
  float soft = clamp(b - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  return c * max(soft, b - uThreshold) / max(b, 1e-4);
}
void main() {
  vec2 h = uTexel * 0.5;
  vec3 c = pick(vUv) * 4.0 + pick(vUv - h) + pick(vUv + h) + pick(vUv + vec2(h.x, -h.y)) + pick(vUv - vec2(h.x, -h.y));
  outColor = vec4(c / 8.0, 1.0);
}`;

/** 블룸: 늘리며 위 단계에 더하기 */
const UP_FS = `#version 300 es
precision mediump float;
uniform sampler2D uSrc;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 h = uTexel * 0.5;
  vec3 c = texture(uSrc, vUv + vec2(-h.x * 2.0, 0.0)).rgb + texture(uSrc, vUv + vec2(h.x * 2.0, 0.0)).rgb
    + texture(uSrc, vUv + vec2(0.0, -h.y * 2.0)).rgb + texture(uSrc, vUv + vec2(0.0, h.y * 2.0)).rgb
    + (texture(uSrc, vUv + vec2(-h.x, h.y)).rgb + texture(uSrc, vUv + vec2(h.x, h.y)).rgb
    + texture(uSrc, vUv + vec2(-h.x, -h.y)).rgb + texture(uSrc, vUv + vec2(h.x, -h.y)).rgb) * 2.0;
  outColor = vec4(c / 12.0, 1.0);
}`;

/** 합치기: 장면 + 번짐, 어두운 곳은 그대로 두고 밝은 쪽만 부드럽게 눌러 색이 하얗게 타지 않게 */
const COMPOSE_FS = `#version 300 es
precision mediump float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomAmount;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 c = texture(uScene, vUv).rgb + texture(uBloom, vUv).rgb * uBloomAmount;
  float m = max(c.r, max(c.g, c.b));
  const float k = 0.72;
  if (m > k) {
    float t = k + (1.0 - k) * (1.0 - exp(-(m - k) / (1.0 - k)));
    // 가장 밝은 빛깔로 줄이되, 아주 밝으면 조금 하얘진다 (실제 불꽃 한가운데처럼)
    c = c * (t / m);
    c = mix(c, vec3(t), clamp((m - 1.5) / 6.0, 0.0, 0.6));
  }
  outColor = vec4(c, 1.0);
}`;

/** 화질: 높음(블룸 여섯 단), 보통(네 단), 낮음(블룸 없이 바로 그리기) */
export type RenderQuality = 'high' | 'medium' | 'low';

interface Target {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  return p;
}

export interface FrameInput {
  buffer: Float32Array;
  count: number;
  viewProj: Mat4;
  pxPerMeter: number;
  eye: Vec3;
  skyLight: readonly [number, number, number];
  reflection: boolean;
  /** [가까운 강가 z, 먼 강가 z] */
  shore: [number, number];
  /** 안개 거리(m). 0이면 없음 */
  fog?: number;
  /** 연기 덩어리 (Simulation.writeSmoke). 없으면 그리지 않는다 */
  smoke?: { buffer: Float32Array; count: number };
  /** 도시의 움직이는 불빛 (차 불빛, writeCityTraffic). 물에도 비친다 */
  lights?: { buffer: Float32Array; count: number };
  /** 창문 불빛 세기 (SkyLook.windows) */
  windows?: number;
}

/** 블룸 세기 */
const BLOOM = { high: { levels: 6, amount: 0.95, threshold: 0.3 }, medium: { levels: 4, amount: 0.8, threshold: 0.34 } };

export class StageRenderer {
  readonly gl: WebGL2RenderingContext;
  private readonly pointProg: WebGLProgram;
  private readonly quadProg: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly backdrop: WebGLTexture;
  private readonly maxPoint: number;
  private capacityFloats = 0;
  private readonly u: Record<string, WebGLUniformLocation | null>;
  private readonly downProg: WebGLProgram;
  private readonly smokeProg: WebGLProgram;
  private readonly cityProg: WebGLProgram;
  private readonly cityVao: WebGLVertexArrayObject;
  private readonly cityVbo: WebGLBuffer;
  private cityCount = 0;
  private poolStart = 0;
  private readonly lampVao: WebGLVertexArrayObject;
  private readonly lampVbo: WebGLBuffer;
  private lampCount = 0;
  private lightCapacity = 0;
  private readonly lightVao: WebGLVertexArrayObject;
  private readonly lightVbo: WebGLBuffer;
  private readonly cu: Record<string, WebGLUniformLocation | null>;
  private readonly smokeVao: WebGLVertexArrayObject;
  private readonly smokeVbo: WebGLBuffer;
  private smokeCapacity = 0;
  private readonly su: Record<string, WebGLUniformLocation | null>;
  private readonly upProg: WebGLProgram;
  private readonly composeProg: WebGLProgram;
  /** 반정밀도 실수 화면에 그릴 수 있는지 (없으면 화질을 낮음으로) */
  private readonly hdr: boolean;
  private scene: Target | null = null;
  private mips: Target[] = [];
  /** 화질. 바꾸면 다음 프레임부터 */
  quality: RenderQuality;

  /** preserve: 그린 화면을 다음 프레임까지 남긴다 (사진·영상처럼 그린 뒤 바로 복사할 때) */
  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, options: { preserve?: boolean; quality?: RenderQuality } = {}) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: options.preserve ?? false,
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('이 브라우저에서는 WebGL2를 쓸 수 없습니다.');
    this.gl = gl;
    this.pointProg = compile(gl, POINT_VS, POINT_FS);
    this.quadProg = compile(gl, QUAD_VS, QUAD_FS);
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array;
    this.maxPoint = Math.min(256, range[1]);

    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, RENDER_STRIDE * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, RENDER_STRIDE * 4, 16);
    gl.bindVertexArray(null);

    this.backdrop = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.backdrop);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const names = ['uViewProj', 'uPxPerMeter', 'uMaxPoint', 'uMirror', 'uFade', 'uEye', 'uShore', 'uFog'];
    this.u = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(this.pointProg, n)]));
    this.u.uSkyLight = gl.getUniformLocation(this.quadProg, 'uSkyLight');
    this.u.uBackdrop = gl.getUniformLocation(this.quadProg, 'uBackdrop');

    // 연기: 점 위치·크기 계산은 별과 같고, 그리는 방식(가리며 섞기)만 다르다.
    this.smokeProg = compile(gl, POINT_VS, SMOKE_FS);
    this.su = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(this.smokeProg, n)]));
    this.smokeVao = gl.createVertexArray()!;
    this.smokeVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.smokeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.smokeVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, RENDER_STRIDE * 4, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, RENDER_STRIDE * 4, 16);
    gl.bindVertexArray(null);

    // 3D 도시
    this.cityProg = compile(gl, CITY_VS, CITY_FS);
    this.cu = Object.fromEntries(
      ['uViewProj', 'uMirror', 'uFade', 'uEye', 'uShore', 'uFog', 'uSkyLight', 'uWindows'].map((n) => [n, gl.getUniformLocation(this.cityProg, n)]),
    );
    this.cityVao = gl.createVertexArray()!;
    this.cityVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.cityVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cityVbo);
    const cs = CITY_STRIDE * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, cs, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, cs, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, cs, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, cs, 32);
    // 늘 켜진 등(다리 가로등·항공등)과 움직이는 차 불빛은 별과 같은 점으로 그린다.
    const pointVao = (): [WebGLVertexArrayObject, WebGLBuffer] => {
      const vao = gl.createVertexArray()!;
      const vbo = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, RENDER_STRIDE * 4, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, RENDER_STRIDE * 4, 16);
      return [vao, vbo];
    };
    [this.lampVao, this.lampVbo] = pointVao();
    [this.lightVao, this.lightVbo] = pointVao();
    gl.bindVertexArray(null);

    this.hdr = !!gl.getExtension('EXT_color_buffer_float');
    this.downProg = compile(gl, QUAD_VS, DOWN_FS);
    this.upProg = compile(gl, QUAD_VS, UP_FS);
    this.composeProg = compile(gl, QUAD_VS, COMPOSE_FS);
    // 그래픽 카드 없이 CPU로 그리는 기기(소프트웨어 렌더러)는 번짐 단계가 너무 무거워 낮음으로 시작한다.
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    this.software = /swiftshader|llvmpipe|softpipe|software/i.test(name);
    this.quality = this.hdr ? (options.quality ?? (this.software ? 'low' : 'high')) : 'low';
  }

  /** CPU로 그리는 기기인지 */
  readonly software: boolean;

  /** 지금 쓰는 화질 (실수 화면을 못 쓰면 늘 낮음) */
  get effectiveQuality(): RenderQuality {
    return this.hdr ? this.quality : 'low';
  }

  private makeTarget(w: number, h: number, depth = false): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (depth) {
      // 3D 도시가 서로 앞뒤를 가리도록 깊이 버퍼
      const rb = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    return { fb, tex, w, h };
  }

  private freeTarget(t: Target): void {
    this.gl.deleteFramebuffer(t.fb);
    this.gl.deleteTexture(t.tex);
  }

  /** 화면 크기와 화질에 맞게 실수 화면과 블룸 단을 만든다 */
  private ensureTargets(levels: number): void {
    const gl = this.gl;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (!this.scene || this.scene.w !== w || this.scene.h !== h || this.mips.length !== levels) {
      if (this.scene) this.freeTarget(this.scene);
      for (const m of this.mips) this.freeTarget(m);
      this.scene = this.makeTarget(w, h, true);
      this.mips = [];
      for (let i = 1; i <= levels; i++) this.mips.push(this.makeTarget(Math.max(1, w >> i), Math.max(1, h >> i)));
    }
  }

  private pass(prog: WebGLProgram, src: WebGLTexture, srcW: number, srcH: number, dst: Target | null, extra?: (p: WebGLProgram) => void): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
    gl.viewport(0, 0, dst ? dst.w : gl.drawingBufferWidth, dst ? dst.h : gl.drawingBufferHeight);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(gl.getUniformLocation(prog, 'uSrc'), 0);
    gl.uniform2f(gl.getUniformLocation(prog, 'uTexel'), 1 / srcW, 1 / srcH);
    extra?.(prog);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** 3D 도시 모형을 올린다 (무대가 바뀔 때만). null이면 도시를 그리지 않는다 */
  setCity(mesh: CityMesh | null): void {
    const gl = this.gl;
    this.cityCount = mesh?.count ?? 0;
    this.poolStart = mesh?.poolStart ?? this.cityCount;
    this.lampCount = mesh?.lampCount ?? 0;
    if (!mesh) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cityVbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lampVbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.lamps.length ? mesh.lamps : new Float32Array(RENDER_STRIDE), gl.STATIC_DRAW);
  }

  /** 배경 그림을 올린다. 관람석이나 화면 크기가 바뀔 때만 부른다. */
  setBackdrop(source: TexImageSource): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.backdrop);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  render(f: FrameInput): void {
    const gl = this.gl;
    const q = this.effectiveQuality;
    const bloom = q === 'low' ? null : BLOOM[q];
    if (bloom) {
      this.ensureTargets(bloom.levels);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene!.fb);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    this.drawScene(f);
    if (bloom) this.postProcess(bloom);
  }

  /** 밝은 부분을 뽑아 반씩 줄였다가 다시 늘리며 더하고, 장면과 합쳐 화면에 낸다 */
  private postProcess(b: { levels: number; amount: number; threshold: number }): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    let src = this.scene!;
    this.mips.forEach((dst, i) => {
      this.pass(this.downProg, src.tex, src.w, src.h, dst, (p) => gl.uniform1f(gl.getUniformLocation(p, 'uThreshold'), i === 0 ? b.threshold : -1));
      src = dst;
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.mips.length - 1; i > 0; i--) this.pass(this.upProg, this.mips[i].tex, this.mips[i].w, this.mips[i].h, this.mips[i - 1]);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(this.composeProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.scene!.tex);
    gl.uniform1i(gl.getUniformLocation(this.composeProg, 'uScene'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.mips[0].tex);
    gl.uniform1i(gl.getUniformLocation(this.composeProg, 'uBloom'), 1);
    gl.uniform1f(gl.getUniformLocation(this.composeProg, 'uBloomAmount'), b.amount);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  }

  private drawScene(f: FrameInput): void {
    const gl = this.gl;

    gl.disable(gl.BLEND);
    gl.useProgram(this.quadProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.backdrop);
    gl.uniform1i(this.u.uBackdrop, 0);
    gl.uniform3f(this.u.uSkyLight, f.skyLight[0], f.skyLight[1], f.skyLight[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.DEPTH_TEST);
    this.drawCity(f);
    // 건물 깊이가 남아 있으면 불꽃·불빛·연기는 건물 뒤에서 가려진다 (깊이는 쓰지 않고 검사만)
    try {
      this.drawParticles(f);
    } finally {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(true);
    }
  }

  private drawParticles(f: FrameInput): void {
    const gl = this.gl;
    if (f.count === 0) {
      this.drawLights(f);
      this.drawSmoke(f);
      return;
    }
    const floats = f.count * RENDER_STRIDE;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    if (floats > this.capacityFloats) {
      this.capacityFloats = f.buffer.length;
      gl.bufferData(gl.ARRAY_BUFFER, this.capacityFloats * 4, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.buffer, 0, floats);

    gl.useProgram(this.pointProg);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniformMatrix4fv(this.u.uViewProj, false, f.viewProj);
    gl.uniform1f(this.u.uPxPerMeter, f.pxPerMeter);
    gl.uniform1f(this.u.uMaxPoint, this.maxPoint);
    gl.uniform3f(this.u.uEye, f.eye[0], f.eye[1], f.eye[2]);
    gl.uniform2f(this.u.uShore, f.shore[0], f.shore[1]);
    gl.uniform1f(this.u.uFog, f.fog ?? 0);

    if (f.reflection) {
      gl.uniform1f(this.u.uMirror, -1);
      gl.uniform1f(this.u.uFade, 0.22);
      gl.drawArrays(gl.POINTS, 0, f.count);
    }
    gl.uniform1f(this.u.uMirror, 1);
    gl.uniform1f(this.u.uFade, 1);
    gl.drawArrays(gl.POINTS, 0, f.count);
    gl.bindVertexArray(null);
    this.drawLights(f);
    this.drawSmoke(f);
  }

  /** 3D 도시: 물에 비친 모습을 먼저, 그 위에 건물·다리. 깊이로 서로 가린다 */
  private drawCity(f: FrameInput): void {
    if (!this.cityCount) return;
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.cityProg);
    gl.bindVertexArray(this.cityVao);
    gl.uniformMatrix4fv(this.cu.uViewProj, false, f.viewProj);
    gl.uniform3f(this.cu.uEye, f.eye[0], f.eye[1], f.eye[2]);
    gl.uniform2f(this.cu.uShore, f.shore[0], f.shore[1]);
    gl.uniform1f(this.cu.uFog, f.fog ?? 0);
    gl.uniform3f(this.cu.uSkyLight, f.skyLight[0], f.skyLight[1], f.skyLight[2]);
    gl.uniform1f(this.cu.uWindows, f.windows ?? 0.35);
    // 그래픽 카드 없는 기기는 건물의 물 반사와 길바닥 빛 웅덩이를 뺀다 (도시를 두 번 그리는 셈이라 가장 무겁다)
    if (f.reflection && !this.software) {
      // 비친 모습은 물빛과 반쯤 섞여 건물 그림자가 검은 상자처럼 박히지 않는다
      gl.uniform1f(this.cu.uMirror, -1);
      gl.uniform1f(this.cu.uFade, 0.5);
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, 0.5);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      gl.drawArrays(gl.TRIANGLES, 0, this.poolStart);
      gl.disable(gl.BLEND);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    gl.uniform1f(this.cu.uMirror, 1);
    gl.uniform1f(this.cu.uFade, 1);
    gl.drawArrays(gl.TRIANGLES, 0, this.poolStart);
    if (this.cityCount > this.poolStart && !this.software) {
      // 길바닥 빛 웅덩이: 건물에 가려지되(깊이 검사) 서로 겹치면 더해진다
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.drawArrays(gl.TRIANGLES, this.poolStart, this.cityCount - this.poolStart);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
    // 깊이 검사는 켜 둔 채 쓰기만 끈다: 이어서 그리는 불꽃이 건물 뒤에서 가려지게
    gl.depthMask(false);
  }

  /** 다리 가로등·항공등과 차 불빛: 별처럼 빛으로 더하고 물에도 비친다 */
  private drawLights(f: FrameInput): void {
    const gl = this.gl;
    const sets: [WebGLVertexArrayObject, number][] = [];
    if (this.lampCount) sets.push([this.lampVao, this.lampCount]);
    if (f.lights && f.lights.count) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lightVbo);
      const floats = f.lights.count * RENDER_STRIDE;
      if (floats > this.lightCapacity) {
        this.lightCapacity = f.lights.buffer.length;
        gl.bufferData(gl.ARRAY_BUFFER, this.lightCapacity * 4, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.lights.buffer, 0, floats);
      sets.push([this.lightVao, f.lights.count]);
    }
    if (!sets.length) return;
    gl.useProgram(this.pointProg);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniformMatrix4fv(this.u.uViewProj, false, f.viewProj);
    gl.uniform1f(this.u.uPxPerMeter, f.pxPerMeter);
    // 가로등·항공등은 가까워도 화면에서 작은 빛점이다 (등 크기가 아니라 눈부심 크기로 보인다). 14화소에서 멈춘다
    gl.uniform1f(this.u.uMaxPoint, Math.min(this.maxPoint, 14));
    gl.uniform3f(this.u.uEye, f.eye[0], f.eye[1], f.eye[2]);
    gl.uniform2f(this.u.uShore, f.shore[0], f.shore[1]);
    gl.uniform1f(this.u.uFog, f.fog ?? 0);
    for (const [vao, count] of sets) {
      gl.bindVertexArray(vao);
      if (f.reflection) {
        // 물에 비친 불빛은 길게 흔들려 보이니 조금 더 밝게
        gl.uniform1f(this.u.uMirror, -1);
        gl.uniform1f(this.u.uFade, 0.45);
        gl.drawArrays(gl.POINTS, 0, count);
      }
      gl.uniform1f(this.u.uMirror, 1);
      gl.uniform1f(this.u.uFade, 1);
      gl.drawArrays(gl.POINTS, 0, count);
    }
    gl.bindVertexArray(null);
  }

  /** 연기: 별 위에 덮어 그린다 (앞을 조금 가리고, 받은 빛깔로 빛난다) */
  private drawSmoke(f: FrameInput): void {
    const s = f.smoke;
    if (!s || s.count === 0) return;
    const gl = this.gl;
    const floats = s.count * RENDER_STRIDE;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.smokeVbo);
    if (floats > this.smokeCapacity) {
      this.smokeCapacity = s.buffer.length;
      gl.bufferData(gl.ARRAY_BUFFER, this.smokeCapacity * 4, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, s.buffer, 0, floats);
    gl.useProgram(this.smokeProg);
    gl.bindVertexArray(this.smokeVao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix4fv(this.su.uViewProj, false, f.viewProj);
    gl.uniform1f(this.su.uPxPerMeter, f.pxPerMeter);
    gl.uniform1f(this.su.uMaxPoint, this.maxPoint);
    gl.uniform3f(this.su.uEye, f.eye[0], f.eye[1], f.eye[2]);
    gl.uniform2f(this.su.uShore, f.shore[0], f.shore[1]);
    gl.uniform1f(this.su.uFog, f.fog ?? 0);
    gl.uniform1f(this.su.uMirror, 1);
    gl.uniform1f(this.su.uFade, 1);
    gl.drawArrays(gl.POINTS, 0, s.count);
    gl.bindVertexArray(null);
  }
}
