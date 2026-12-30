/**
 * The renderer behind the flight. Loaded on demand; knows nothing about React.
 *
 * It draws only when asked: `render(t)` is called while the scroll position is
 * moving and not otherwise, so a page at rest costs no battery.
 */
import * as THREE from 'three';
import { ARRIVAL, DRAWING } from './calibration';
import { buildGround, buildHalos, buildHouse, buildLeaves, buildPortals, PORTAL_Z, type Leaf } from './building';
import {
  haloFragment, houseFragment, houseVertex, portalFragment, portalVertex, roomFragment, roomVertex, skyFragment, skyVertex,
} from './shaders';
import { clamp01, lookAt, shotAt } from './timeline';

/** Straight edges of a photographed room, as offsets from its vanishing point. */
export interface RoomPlan {
  /** Vanishing point, 0..1 from the top left of the picture. */
  vanish: [number, number];
  /** Focal length in picture widths. */
  focal: number;
  /** Distances to the room's faces as seen from the lens, in metres. */
  left: number;
  right: number;
  floor: number;
  ceiling: number;
  back: number;
}

export interface RoomSource {
  src: string;
  /** Height over width of the picture. */
  ratio: number;
  /** object-position of the full-bleed picture, 0..1. */
  focus: [number, number];
  plan: RoomPlan;
}

export interface FlightSources {
  drawing: string;
  shop: string;
  ii: RoomSource;
  i: RoomSource;
}

/** Where the drawing sits on screen, in CSS pixels. */
export interface SheetRect {
  left: number;
  top: number;
  width: number;
}

/**
 * Rooms are drawn deeper than they are. The opening masks them, so nothing
 * shows outside it, and the deeper they lie the more of the photograph fills a
 * window that is still some way off.
 */
const DEPTH_SCALE = 2.3;
/** Nothing in a room is closer to the arrival point than this, in metres. */
const NEAREST = 0.9;
const ARRIVAL_ZOOM = 0.86;

/**
 * On the last metres the room deepens further and the lens opens only as the
 * camera arrives, so the screen never shows more than the photograph holds.
 * At the arrival point neither has any effect on the picture.
 */
const deepAt = (distance: number) => DEPTH_SCALE + 6 * distance * Math.exp(-((distance / 2.2) ** 2));
const zoomAt = (distance: number) =>
  Math.min(1, ARRIVAL_ZOOM * (1 + distance / (NEAREST * deepAt(distance))));
const OVERSCAN = 0.55;

function roomGeometry(plan: RoomPlan, ratio: number): THREE.BufferGeometry {
  const n = 80;
  const position: number[] = [];
  const depth: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= n; j += 1) {
    for (let k = 0; k <= n; k += 1) {
      const u = -OVERSCAN + ((1 + 2 * OVERSCAN) * k) / n;
      const v = -OVERSCAN + ((1 + 2 * OVERSCAN) * j) / n;
      const x = (u - plan.vanish[0]) / plan.focal;
      const y = ((v - plan.vanish[1]) * ratio) / plan.focal;
      const side = x < 0 ? plan.left / -x : plan.right / Math.max(x, 1e-4);
      const level = y > 0 ? plan.floor / y : plan.ceiling / Math.max(-y, 1e-4);
      position.push(u, v, 0);
      depth.push(Math.max(NEAREST, Math.min(side, level, plan.back)));
    }
  }
  for (let j = 0; j < n; j += 1) {
    for (let k = 0; k < n; k += 1) {
      const a = j * (n + 1) + k;
      index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('depth', new THREE.Float32BufferAttribute(depth, 1));
  g.setIndex(index);
  return g;
}

async function loadTexture(src: string, anisotropy: number): Promise<THREE.Texture> {
  const texture = await new THREE.TextureLoader().loadAsync(src);
  // Every shader here works on the stored values; nothing converts them.
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

export class FlightEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly exterior = new THREE.Group();
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly shared: Record<string, THREE.IUniform>;
  private readonly rooms: Record<'ii' | 'i', THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>>;
  private readonly hinges: Record<'ii' | 'i', { mesh: THREE.Mesh; swing: number }[]>;
  private readonly portals: Record<'ii' | 'i', THREE.Mesh[]>;
  private readonly textures: THREE.Texture[];
  private size = { width: 1, height: 1 };
  private sheet: SheetRect = { left: 0, top: 0, width: 1 };

  static async create(canvas: HTMLCanvasElement, sources: FlightSources): Promise<FlightEngine> {
    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: false, stencil: true, powerPreference: 'high-performance',
    });
    try {
      const a = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      const textures = await Promise.all([
        loadTexture(sources.drawing, a),
        loadTexture(sources.shop, a),
        loadTexture(sources.ii.src, a),
        loadTexture(sources.i.src, a),
      ]);
      const engine = new FlightEngine(renderer, textures, sources);
      textures.forEach((texture) => renderer.initTexture(texture));
      await renderer.compileAsync(engine.scene, engine.camera);
      return engine;
    } catch (error) {
      renderer.dispose();
      throw error;
    }
  }

  private constructor(renderer: THREE.WebGLRenderer, textures: THREE.Texture[], sources: FlightSources) {
    this.renderer = renderer;
    this.textures = textures;
    // Shaders write final screen values themselves.
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;

    const drawn = new THREE.Object3D();
    drawn.position.set(...DRAWING.position);
    drawn.rotation.set(...DRAWING.rotation, 'YXZ');
    drawn.updateMatrixWorld(true);

    this.shared = {
      uDrawView: { value: drawn.matrixWorld.clone().invert() },
      tDraw: { value: textures[0] },
      tShop: { value: textures[1] },
      uPaper: { value: new THREE.Vector3(249 / 255, 248 / 255, 246 / 255) },
      uColour: { value: 0 },
      uNight: { value: 0 },
      uLights: { value: 0 },
    };
    const house = new THREE.ShaderMaterial({
      uniforms: this.shared, vertexShader: houseVertex, fragmentShader: houseFragment, side: THREE.DoubleSide,
    });
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, order = 0) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.exterior.add(mesh);
      return mesh;
    };
    add(buildHouse(), house);
    add(buildGround(), house, 1);
    add(new THREE.SphereGeometry(1, 24, 16), new THREE.ShaderMaterial({
      uniforms: this.shared, vertexShader: skyVertex, fragmentShader: skyFragment,
      side: THREE.BackSide, depthWrite: false, depthFunc: THREE.LessEqualDepth,
    }), 2);
    add(buildHalos(), new THREE.ShaderMaterial({
      uniforms: this.shared, vertexShader: houseVertex, fragmentShader: haloFragment,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }), 4);

    const leaves = buildLeaves();
    const hang = (list: Leaf[]) => list.map((item) => {
      // After the rooms: the leaves swing into them.
      const mesh = add(item.geometry, house, 5);
      this.scene.add(mesh);
      mesh.position.set(...item.hinge);
      return { mesh, swing: item.swing };
    });
    this.hinges = { ii: hang(leaves.ii), i: hang(leaves.i) };

    // Each opening: mark its visible pixels, clear the depth behind them, then
    // let the room draw there and nowhere else.
    const openings = buildPortals();
    const cut = (geometry: THREE.BufferGeometry, id: number) => [false, true].map((far) => {
      const mesh = add(geometry, new THREE.ShaderMaterial({
        uniforms: { uFar: { value: far ? 1 : 0 } },
        vertexShader: portalVertex, fragmentShader: portalFragment,
        colorWrite: false, depthWrite: far, depthFunc: far ? THREE.AlwaysDepth : THREE.LessEqualDepth,
        stencilWrite: true, stencilRef: id,
        stencilFunc: far ? THREE.EqualStencilFunc : THREE.AlwaysStencilFunc,
        stencilZPass: far ? THREE.KeepStencilOp : THREE.ReplaceStencilOp,
      }), far ? 2.2 : 2.1);
      return mesh;
    });
    this.portals = { ii: cut(openings.ii, 1), i: cut(openings.i, 2) };

    const room = (source: RoomSource, texture: THREE.Texture, arrival: readonly number[], id: number) => {
      const material = new THREE.ShaderMaterial({
        uniforms: {
          tRoom: { value: texture },
          uTan: { value: new THREE.Vector2(1, 1) },
          uCover: { value: new THREE.Vector2(1, 1) },
          uFocus: { value: new THREE.Vector2(...source.focus) },
          uArrival: { value: new THREE.Vector3(arrival[0], arrival[1], arrival[2]) },
          uDeep: { value: DEPTH_SCALE },
          uGrade: { value: 0 },
          uOn: { value: 0 },
        },
        vertexShader: roomVertex, fragmentShader: roomFragment, side: THREE.DoubleSide,
        stencilWrite: true, stencilRef: id, stencilFunc: THREE.EqualStencilFunc,
      });
      const mesh = new THREE.Mesh(roomGeometry(source.plan, source.ratio), material);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      mesh.userData.ratio = source.ratio;
      this.scene.add(mesh);
      return mesh;
    };
    this.rooms = {
      ii: room(sources.ii, textures[2], ARRIVAL.ii, 1),
      i: room(sources.i, textures[3], ARRIVAL.i, 2),
    };
    this.scene.add(this.exterior);
    this.camera.matrixAutoUpdate = true;
  }

  resize(width: number, height: number, sheet: SheetRect, pixelRatio: number) {
    this.size = { width, height };
    this.sheet = sheet;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
  }

  /** Focal length in CSS pixels at which the drawing has its size on screen. */
  private focal(zoom: number) {
    return DRAWING.focal * (this.sheet.width / DRAWING.width) * zoom;
  }

  /**
   * A projection with the lens shifted: the drawing's vertical lines stay
   * vertical, and the house starts exactly where the page put the drawing.
   */
  private project(zoom: number, shift: number) {
    const { width: w, height: h } = this.size;
    const s = this.sheet.width / DRAWING.width;
    const focal = this.focal(zoom);
    const cx = w / 2 + (this.sheet.left + DRAWING.cx * s - w / 2) * shift;
    const cy = h / 2 + (this.sheet.top + DRAWING.cy * s - h / 2) * shift;
    const near = 0.05;
    const far = 400;
    this.camera.projectionMatrix.set(
      (2 * focal) / w, 0, 1 - (2 * cx) / w, 0,
      0, (2 * focal) / h, (2 * cy) / h - 1, 0,
      0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near),
      0, 0, -1, 0
    );
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
  }

  /** `drift` is the pointer, -1..1; it only moves the camera out in the open. */
  render(t: number, drift: [number, number] = [0, 0]) {
    const shot = shotAt(t);
    const look = lookAt(t);
    const [x, y, z] = shot.position;
    const outside = clamp01((z - 1.5) / 8);

    this.camera.position.set(x + drift[0] * 0.5 * outside, y - drift[1] * 0.3 * outside, z);
    this.camera.rotation.set(shot.pitch, shot.yaw, DRAWING.rotation[2] * shot.shift, 'YXZ');
    this.camera.updateMatrixWorld(true);
    const upper = y > 14;
    const ahead = Math.max(0, z - (upper ? ARRIVAL.i : ARRIVAL.ii)[2]);
    this.project(zoomAt(ahead), shot.shift);

    this.shared.uColour.value = look.colour;
    this.shared.uNight.value = look.night;
    this.shared.uLights.value = look.lights;
    for (const [key, open] of [['ii', look.windowII], ['i', look.windowI]] as const) {
      for (const { mesh, swing } of this.hinges[key]) mesh.rotation.y = swing * open * 1.72;
    }

    // Past the glass there is only the room.
    const indoors = z < (upper ? PORTAL_Z.i : PORTAL_Z.ii) + 0.06;
    this.exterior.visible = !indoors;
    const arrivalFocal = this.focal(ARRIVAL_ZOOM);
    for (const key of ['ii', 'i'] as const) {
      const mesh = this.rooms[key];
      const u = mesh.material.uniforms;
      const { width: w, height: h } = this.size;
      const ratio = mesh.userData.ratio as number;
      const scale = Math.max(w, h / ratio);
      u.uCover.value.set(w / scale, h / (scale * ratio));
      u.uTan.value.set(w / 2 / arrivalFocal, h / 2 / arrivalFocal);
      u.uDeep.value = deepAt(ahead);
      u.uGrade.value = key === 'ii' ? look.gradeII : look.gradeI;
      u.uOn.value = clamp01(look.lights * 1.6 - 0.3);
      const here = (key === 'i') === upper;
      mesh.material.stencilWrite = !indoors;
      mesh.visible = look.colour > 0.3 && (!indoors || here);
      this.portals[key].forEach((portal) => { portal.visible = mesh.visible; });
      for (const { mesh: hinge } of this.hinges[key]) hinge.visible = !indoors || here;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** `release` also ends the WebGL context; its canvas can then never draw again. */
  dispose(release = false) {
    this.scene.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose();
        (node.material as THREE.Material).dispose();
      }
    });
    this.textures.forEach((texture) => texture.dispose());
    this.renderer.dispose();
    if (release) this.renderer.forceContextLoss();
  }
}
