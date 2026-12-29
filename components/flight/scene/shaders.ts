/**
 * Light, material and paper.
 *
 * There are no lights in the scene graph. The evening is a handful of closed
 * forms — sky above, five sconces along the pilasters, three lit shop windows
 * on the paving — modelled on the owners' own dusk photographs of the house.
 * That costs one draw call and no shadow maps, so it holds 60 fps on a phone.
 *
 * Colours in here are linear; `film()` maps them to the screen. The drawing and
 * the room photographs are already display-referred and bypass it.
 */
import { DRAWING, HOUSE } from './calibration';

const f = (n: number) => n.toFixed(4);

const COMMON = /* glsl */ `
precision highp float;
vec3 film(vec3 c) {
  c = max(c, 0.0);
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
/** The evening sky in a direction, linear. */
vec3 sky(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(vec3(0.090, 0.112, 0.175), vec3(0.034, 0.060, 0.132), smoothstep(0.0, 0.24, h));
  c = mix(c, vec3(0.007, 0.014, 0.040), smoothstep(0.12, 0.75, h));
  float west = pow(max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(-0.75, 0.0, -0.65))), 0.0), 3.0);
  return c + vec3(0.150, 0.060, 0.024) * west * exp(-h * 9.0);
}
`;

export const houseVertex = /* glsl */ `
attribute vec2 info;
uniform mat4 uDrawView;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec2 vInfo;
varying vec3 vDraw;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(modelMatrix) * normal;
  vUv = uv;
  vInfo = info;
  // Where this point falls on the drawing, seen from the drawing's own camera.
  vec3 q = (uDrawView * world).xyz;
  vDraw = vec3(
    ${f(DRAWING.focal / DRAWING.width)} * q.x - ${f(DRAWING.cx / DRAWING.width)} * q.z,
    ${f(DRAWING.focal / DRAWING.height)} * q.y + ${f((DRAWING.cy - DRAWING.height) / DRAWING.height)} * q.z,
    -q.z);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const lampX = HOUSE.pilasters.map(([a, b]) => f((a + b) / 2));

export const houseFragment = /* glsl */ `
${COMMON}
uniform sampler2D tDraw;
uniform sampler2D tShop;
uniform vec3 uPaper;
uniform float uColour;   // 0 pencil → 1 building
uniform float uNight;    // 0 paper → 1 dusk
uniform float uLights;   // 0 off → 1 all lit
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec2 vInfo;
varying vec3 vDraw;

float lampAt(int i) {
  if (i == 0) return ${lampX[0]};
  if (i == 1) return ${lampX[1]};
  if (i == 2) return ${lampX[2]};
  if (i == 3) return ${lampX[3]};
  return ${lampX[4]};
}
float shopSpan(float x, float soft) {
  float s = 0.0;
  ${HOUSE.shops.map(([a, b]) => `s += smoothstep(${f(a)} - soft, ${f(a)} + soft, x) * (1.0 - smoothstep(${f(b)} - soft, ${f(b)} + soft, x));`).join('\n  ')}
  return s;
}

void main() {
  int mat = int(vInfo.x + 0.5);
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  vec3 p = vWorld;
  float dist = length(cameraPosition - p);
  // Pattern detail fades before it can alias.
  float near = 1.0 - smoothstep(18.0, 48.0, dist);

  vec3 paper = uPaper;
  vec3 colour;

  if (mat == ${8}) {
    // ── Paving ──
    vec2 g = p.xz * vec2(4.2, 5.6);
    g.x += 0.5 * mod(floor(g.y), 2.0) + 0.25 * noise(vec2(floor(g.y), 3.0));
    vec2 cell = floor(g), q = fract(g) - 0.5;
    float stone = 1.0 - smoothstep(0.36, 0.5, max(abs(q.x), abs(q.y)));
    float tone = 0.75 + 0.5 * hash(cell);
    stone = mix(0.72, stone * tone, near);
    vec3 albedo = vec3(0.22, 0.215, 0.215) * (0.35 + 0.65 * stone);
    colour = albedo * vec3(0.14, 0.20, 0.35);
    float front = max(p.z, 0.0);
    float inFront = step(0.0, p.z);
    float pool = shopSpan(p.x, 0.5 + front * 0.42) * exp(-front * 0.24) * inFront;
    colour += albedo * vec3(1.0, 0.66, 0.33) * pool * 2.1 * uLights;
    // Wet sheen: the shopfront drawn out towards the viewer.
    float graze = pow(1.0 - max(V.y, 0.0), 5.0);
    vec3 R = reflect(-V, vec3(0.0, 1.0, 0.0));
    float hitT = -p.z / min(R.z, -1e-3);
    vec3 at = p + R * hitT;
    float pane = shopSpan(at.x, 0.35) * smoothstep(0.2, 1.2, at.y) * (1.0 - smoothstep(3.4, 4.8, at.y));
    colour += vec3(1.0, 0.68, 0.36) * pane * graze * (0.25 + 0.75 * stone) * 0.5 * inFront * uLights;
    // Contact shadow along the house.
    vec2 o = max(max(vec2(-p.x, -8.64 - p.z), vec2(p.x - 22.97, p.z)), 0.0);
    float contact = exp(-length(o) * 1.5);
    colour *= 1.0 - 0.45 * contact * (1.0 - 0.8 * pool * uLights);
    float away = length(p.xz - vec2(9.4, 0.0));
    vec3 horizon = sky(normalize(vec3(p.x - cameraPosition.x, 0.001, p.z - cameraPosition.z)));
    colour = mix(colour, horizon, smoothstep(6.0, 58.0, away));
    colour = film(colour * 1.25);
    gl_FragColor = vec4(mix(paper, colour, uNight), 1.0);
    return;
  }

  // ── Surfaces ──
  vec3 albedo = vec3(0.8);
  if (mat == ${0}) {
    float grain = noise(p.xy * 9.0 + p.z * 5.0) * 0.6 + noise((p.xy + p.zz) * 34.0) * 0.4;
    albedo = vec3(0.80, 0.785, 0.755) * mix(1.0, 0.92 + 0.13 * grain, near);
  } else if (mat == ${1}) {
    float row = floor(p.y / 0.44);
    float along = abs(N.x) > 0.5 ? p.z : p.x;
    vec2 q = vec2(along / 0.92 + 0.5 * mod(row, 2.0), p.y / 0.44);
    vec2 e = abs(fract(q) - 0.5);
    float joint = max(smoothstep(0.465, 0.5, e.y), smoothstep(0.485, 0.5, e.x));
    float block = hash(floor(q) + 7.0);
    float grain = noise(vec2(along, p.y * 1.7) * 6.0) * 0.5 + noise(vec2(along, p.y) * 46.0) * 0.5;
    albedo = mix(vec3(0.54, 0.46, 0.35), vec3(0.72, 0.65, 0.53), block) * mix(1.0, 0.84 + 0.30 * grain, near);
    albedo *= 1.0 - 0.45 * joint * mix(0.4, 1.0, near);
  } else if (mat == ${2}) {
    albedo = vec3(0.045, 0.052, 0.065);
  } else if (mat == ${3}) {
    albedo = vec3(0.74, 0.73, 0.70);
  } else if (mat == ${4}) {
    float along = abs(N.x) > 0.5 ? p.z : p.x;
    vec2 q = vec2(along / 0.26, p.y / 0.17);
    q.x += 0.5 * mod(floor(q.y), 2.0);
    float tile = hash(floor(q));
    float lip = smoothstep(0.0, 0.22, fract(q.y)) * smoothstep(0.0, 0.07, min(fract(q.x), 1.0 - fract(q.x)) + 0.02);
    albedo = vec3(0.115, 0.125, 0.145) * mix(1.0, (0.7 + 0.6 * tile) * (0.5 + 0.5 * lip), near);
  } else if (mat == ${5}) {
    albedo = vec3(0.60, 0.575, 0.53) * (0.92 + 0.12 * noise(p.xy * 12.0));
  }

  // Dusk: a blue dome, brightest overhead and out in the street.
  vec3 up = vec3(0.150, 0.215, 0.370), side = vec3(0.086, 0.114, 0.188), down = vec3(0.030, 0.036, 0.055);
  vec3 ambient = N.y > 0.0 ? mix(side, up, N.y) : mix(side, down, -N.y);
  ambient *= 0.80 + 0.32 * N.z - 0.16 * N.x;

  // Occlusion where the eaves, cornice and reveals close the sky off.
  float ao = 1.0;
  if (p.z < 0.14) {
    ao *= 1.0 - 0.52 * smoothstep(${f(HOUSE.eave - 1.7)}, ${f(HOUSE.eave - 0.3)}, p.y) * step(p.y, ${f(HOUSE.eave)});
    ao *= 1.0 - 0.45 * smoothstep(4.3, 5.2, p.y) * step(p.y, 5.3);
    ao *= 1.0 - 0.22 * (1.0 - smoothstep(0.0, 0.5, p.y - ${f(HOUSE.cornice + 0.08)})) * step(${f(HOUSE.cornice)}, p.y);
  }
  if (p.z < -0.02 && p.z > -0.8) ao *= mix(1.0, 0.45, smoothstep(0.0, 0.3, -p.z) * step(abs(N.z), 0.9));
  colour = albedo * ambient * ao;

  // Sconces: warm light climbing each pilaster.
  if (p.z > -0.35 && p.y < ${f(HOUSE.eave + 0.2)} && p.y > ${f(HOUSE.cornice)}) {
    float wash = 0.0;
    for (int i = 0; i < 5; i++) {
      vec2 d = p.xy - vec2(lampAt(i), ${f(HOUSE.cornice + 0.36)});
      float spread = 0.20 + 0.155 * max(d.y, 0.0);
      wash += step(0.0, d.y) * exp(-(d.x * d.x) / (spread * spread)) * exp(-d.y * 0.36) * 1.0;
      wash += 0.22 * exp(-dot(d, d) * 1.6);
    }
    float facing = N.z > 0.5 ? 1.0 : (abs(N.x) > 0.5 ? 0.35 : (N.y < -0.5 ? 0.9 : 0.12));
    float inside = p.z < -0.02 ? 0.25 : 1.0;
    colour += albedo * vec3(1.0, 0.62, 0.27) * wash * 3.1 * facing * inside * smoothstep(0.15, 0.6, uLights);
  }
  // Lamplight from the lit storeys caught in their reveals and frames.
  if (p.y > 10.2 && p.z < -0.02 && p.z > -0.9 && (mat == ${3} || (mat == ${0} && p.y < 14.0 && p.x < ${f(HOUSE.width - 0.2)}))) {
    colour += albedo * vec3(1.0, 0.60, 0.29) * (abs(N.z) > 0.5 ? 0.05 : 0.17) * smoothstep(-0.02, -0.3, p.z) * smoothstep(0.4, 1.0, uLights);
  }
  // Shop light caught on the plinth, frames and frieze.
  if (p.y < 5.3 && p.z > -0.8) {
    float s = shopSpan(p.x, 0.5) * smoothstep(5.4, 3.6, p.y);
    colour += albedo * vec3(1.0, 0.64, 0.32) * s * (N.z > 0.5 ? 0.10 : 0.55) * uLights;
  }

  if (mat == ${6}) {
    // ── A room behind glass ──
    float seed = abs(vInfo.y);
    vec2 q = vUv;
    float edge = min(q.x, 1.0 - q.x);
    float folds = 0.78 + 0.22 * sin(q.x * 95.0 + 3.0 * sin(q.y * 2.0));
    float curtain = 1.0 - smoothstep(0.13, 0.17, edge);
    float lamp = exp(-dot(vec2(q.x - 0.32 - seed * 0.4, q.y - 0.62) * vec2(1.5, 1.2), vec2(q.x - 0.32 - seed * 0.4, q.y - 0.62) * vec2(1.5, 1.2)) * 7.0);
    vec3 warm = mix(vec3(0.42, 0.19, 0.065), vec3(1.0, 0.60, 0.26), 0.25 + 0.55 * q.y);
    warm = warm * 0.62 + vec3(1.0, 0.70, 0.36) * lamp * 1.1;
    warm = mix(warm, vec3(0.75, 0.42, 0.19) * folds * (0.45 + 0.5 * q.y), curtain * 0.85);
    vec3 refl = sky(normalize(reflect(-V, vec3(0.0, 0.0, 1.0)) + vec3(0.0, 0.25, 0.0)));
    vec3 dark = vec3(0.012, 0.016, 0.026) + refl * 0.34;
    float on = vInfo.y > 0.0 ? smoothstep(seed * 0.55, seed * 0.55 + 0.35, uLights) : 0.0;
    colour = dark + warm * on * (0.85 + 0.35 * seed);
  } else if (mat == ${7}) {
    vec3 t = pow(texture2D(tShop, vUv).rgb, vec3(2.2));
    float on = smoothstep(0.05 + vInfo.y * 0.12, 0.35 + vInfo.y * 0.12, uLights);
    colour = mix(vec3(0.02, 0.027, 0.045), t * vec3(1.12, 1.0, 0.86) * 1.45, on);
    colour += sky(normalize(reflect(-V, vec3(0.0, 0.0, 1.0)))) * 0.05;
  }

  vec3 lit = film(colour * 1.35);

  // ── Pencil ──
  vec2 duv = vDraw.xy / vDraw.z;
  vec3 pencil = texture2D(tDraw, duv).rgb;
  float inside = step(0.0, duv.x) * step(duv.x, 1.0) * step(0.0, duv.y) * step(duv.y, 1.0);
  pencil = mix(uPaper, pencil, inside);
  pencil *= mix(vec3(1.0), vec3(0.30, 0.38, 0.56), uNight);

  // Colour rises through the drawing from the street upwards.
  float front = p.y / 21.0 + (noise(p.xy * 0.9 + p.z) - 0.5) * 0.22;
  float reveal = smoothstep(front - 0.02, front + 0.24, uColour * 1.36 - 0.12);
  gl_FragColor = vec4(mix(pencil, lit, reveal), 1.0);
}
`;

export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}
`;

export const skyFragment = /* glsl */ `
${COMMON}
uniform vec3 uPaper;
uniform float uNight;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = film(sky(d) * 1.25);
  c += (hash(gl_FragCoord.xy) - 0.5) / 160.0;
  gl_FragColor = vec4(mix(uPaper, c, uNight), 1.0);
}
`;

export const haloFragment = /* glsl */ `
precision highp float;
uniform float uLights;
uniform float uColour;
varying vec2 vUv;
varying vec2 vInfo;
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r = 1.0 - min(length(q), 1.0);
  float a = r * r * (3.0 - 2.0 * r) * r;
  gl_FragColor = vec4(vec3(1.0, 0.66, 0.32) * a * vInfo.y * 0.55 * uLights * uColour, 1.0);
}
`;

/**
 * A room photograph with depth.
 *
 * The mesh is a grid over the picture. Each vertex sits on the ray it was
 * photographed along — seen from the arrival point, the mesh IS the photograph,
 * to the pixel. Seen from anywhere before that, floor, walls and ceiling lie at
 * their own distances and move against each other.
 */
export const roomVertex = /* glsl */ `
attribute float depth;
uniform vec2 uTan;      // tangent of the half field of view at arrival, x / y
uniform vec2 uCover;    // how much of the picture the screen shows, x / y
uniform vec2 uFocus;    // object-position, 0..1 from the top left
uniform vec3 uArrival;
uniform float uDeep;    // how deep the room is drawn
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  // position.xy is the picture coordinate, 0..1 from the top left, overscanned.
  vec2 pic = position.xy;
  vec2 screen = (pic - uFocus * (1.0 - uCover)) / uCover;
  vec2 ndc = vec2(screen.x * 2.0 - 1.0, 1.0 - screen.y * 2.0);
  vec3 ray = vec3(ndc * uTan, -1.0);
  vWorld = uArrival + ray * depth * uDeep;
  vUv = vec2(pic.x, 1.0 - pic.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;

/** Pushes everything already drawn inside an opening to infinity. */
export const portalVertex = /* glsl */ `
uniform float uFar;
void main() {
  vec4 p = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_Position = uFar > 0.5 ? p.xyww : p;
}
`;

export const portalFragment = /* glsl */ `
void main() { gl_FragColor = vec4(0.0); }
`;

export const roomFragment = /* glsl */ `
precision highp float;
uniform sampler2D tRoom;
uniform float uGrade;   // 0 lamplight, seen from outside → 1 the photograph
uniform float uOn;      // the room's own light
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vec3 c = texture2D(tRoom, vUv).rgb;
  // Past the edge of the picture the room falls into shade.
  vec2 beyond = max(max(-vUv, vUv - 1.0), 0.0);
  c *= exp(-9.0 * (beyond.x + beyond.y));
  vec3 lamp = pow(c, vec3(1.12)) * vec3(1.10, 0.84, 0.58);
  gl_FragColor = vec4(mix(vec3(0.10, 0.12, 0.17), mix(lamp, c, uGrade), uOn), 1.0);
}
`;
