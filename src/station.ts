// The station in 3D: platforms under canopies, trains arriving and leaving on each one, crowds
// walking from the trains to the stalls and out, signals, the station building with its
// clock. It only draws: the core decides how many platforms, coaches and stalls there are.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export interface Look {
  platforms: number;
  coachCount: number;
  interval: number;
  stalls: Array<{ id: string; level: number }>;
  station: number;
  rush: boolean;
}

type G = THREE.BufferGeometry;
function col(g: G, c: string): G {
  const geo = g.index ? g.toNonIndexed() : g;
  const cc = new THREE.Color(c);
  const n = geo.getAttribute("position").count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) (a[i * 3] = cc.r), (a[i * 3 + 1] = cc.g), (a[i * 3 + 2] = cc.b);
  geo.setAttribute("color", new THREE.BufferAttribute(a, 3));
  geo.deleteAttribute("uv");
  return geo;
}
const B = (w: number, h: number, d: number, c: string, x = 0, y = h / 2, z = 0) => col(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const C = (rt: number, rb: number, h: number, c: string, x = 0, y = h / 2, z = 0, s = 10) => col(new THREE.CylinderGeometry(rt, rb, h, s).translate(x, y, z), c);
const merge = (parts: G[]) => {
  const g = mergeGeometries(parts, false)!;
  g.computeVertexNormals();
  return g;
};

const LIVERY = ["#C0392B", "#1F6FB2", "#2E8B57", "#7D3C98", "#D35400", "#1C2833"];
const STALL_COLORS: Record<string, string> = { chai: "#E67E22", samosa: "#F1C40F", books: "#2E86C1", juice: "#27AE60", sweets: "#E84393", dining: "#8E44AD" };

const PLAT_GAP = 5.6;
const LEN = 34;

interface Train {
  group: THREE.Group;
  platform: number;
  phase: "wait" | "in" | "dwell" | "out";
  t: number;
  next: number;
  coaches: number;
}

interface Walker {
  active: boolean;
  path: THREE.Vector3[];
  seg: number;
  pos: THREE.Vector3;
  speed: number;
  color: THREE.Color;
}

export class StationView {
  renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(36, 1, 0.1, 400);
  private ro: ResizeObserver;
  private w = 1;
  private h = 1;
  private world = new THREE.Group();
  private trains: Train[] = [];
  private walkers: Walker[] = [];
  private people!: THREE.InstancedMesh;
  private stallGroups: THREE.Group[] = [];
  private signals: THREE.Mesh[] = [];
  private clockHand!: THREE.Mesh;
  private look: Look | null = null;
  private key = "";
  private time = 0;
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, flatShading: true });
  private sun!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private coinFx: Array<{ m: THREE.Mesh; v: THREE.Vector3; life: number }> = [];
  private coinGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.07, 16).rotateX(Math.PI / 2);
  private coinMat = new THREE.MeshStandardMaterial({ color: "#FFC531", metalness: 0.6, roughness: 0.3, emissive: "#7a5200", emissiveIntensity: 0.3 });
  private ray = new THREE.Raycaster();
  /** Space reserved at the bottom of the canvas (CSS px) for the panel. */
  bottomInset = 0;
  topInset = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    this.scene.background = new THREE.Color("#BFE3F2");
    this.scene.fog = new THREE.Fog("#BFE3F2", 70, 160);
    this.hemi = new THREE.HemisphereLight("#ffffff", "#8a7a5a", 1.0);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight("#fff0d8", 2.4);
    this.sun.position.set(-18, 30, 20);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -30;
    sc.right = 30;
    sc.top = 30;
    sc.bottom = -30;
    sc.far = 120;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.world);
    // people pool
    const person = merge([C(0.18, 0.22, 0.55, "#ffffff", 0, 0.5), C(0.08, 0.08, 0.25, "#3a3a50", -0.08, 0.12), C(0.08, 0.08, 0.25, "#3a3a50", 0.08, 0.12), col(new THREE.IcosahedronGeometry(0.15, 0).translate(0, 0.92, 0), "#E8B48C")]);
    this.people = new THREE.InstancedMesh(person, this.mat, 220);
    this.people.castShadow = true;
    this.people.frustumCulled = false;
    this.scene.add(this.people);
    const palette = ["#E74C3C", "#3498DB", "#F1C40F", "#2ECC71", "#9B59B6", "#E67E22", "#1ABC9C", "#ECF0F1", "#F78FB3"];
    for (let i = 0; i < 220; i++) {
      this.walkers.push({ active: false, path: [], seg: 0, pos: new THREE.Vector3(), speed: 2.2, color: new THREE.Color(palette[i % palette.length]) });
      this.people.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
      this.people.setColorAt(i, this.walkers[i].color);
    }
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
  }

  dispose(): void {
    this.ro.disconnect();
    this.renderer.dispose();
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.renderer.setSize(this.w, this.h, false);
    this.frame();
  }

  /** Rebuilds the station when platforms, coaches or stall levels change. */
  setLook(l: Look): void {
    const key = JSON.stringify([l.platforms, l.coachCount, l.stalls.map((s) => s.level), l.station]);
    this.look = l;
    this.hemi.color.set(l.rush ? "#ffe2b0" : "#ffffff");
    if (key === this.key) return;
    const firstBuild = !this.key;
    this.key = key;
    this.build(l, firstBuild);
    this.frame();
  }

  private build(l: Look, first: boolean): void {
    this.world.clear();
    this.signals = [];
    this.stallGroups = [];
    const P = l.platforms;
    const backZ = -P * PLAT_GAP - 2;
    const livery = LIVERY[l.station % LIVERY.length];
    // ground: yard gravel behind, concourse paving in front, grass round about
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), new THREE.MeshStandardMaterial({ color: "#9CCB7E", roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.world.add(ground);
    const yard = new THREE.Mesh(new THREE.BoxGeometry(LEN + 8, 0.2, -backZ + 1.5), new THREE.MeshStandardMaterial({ color: "#B9AE9C", roughness: 1 }));
    yard.position.set(0, 0.0, backZ / 2 + 0.2);
    yard.receiveShadow = true;
    this.world.add(yard);
    const conc = new THREE.Mesh(new THREE.BoxGeometry(LEN + 8, 0.35, 9), new THREE.MeshStandardMaterial({ color: "#E8DCC4", roughness: 0.9 }));
    conc.position.set(0, 0.17, 5.2);
    conc.receiveShadow = true;
    this.world.add(conc);

    const parts: G[] = [];
    // platforms and tracks
    for (let i = 0; i < P; i++) {
      const z = -i * PLAT_GAP;
      parts.push(B(LEN, 0.9, 2.6, "#D5CCBB", 0, 0.45, z - 0.2));
      parts.push(B(LEN, 0.06, 0.25, "#F4D03F", 0, 0.92, z - 1.4));
      // track
      const tz = z - 2.9;
      parts.push(B(LEN + 8, 0.12, 0.12, "#7f8c8d", 0, 0.32, tz - 0.55), B(LEN + 8, 0.12, 0.12, "#7f8c8d", 0, 0.32, tz + 0.55));
      for (let x = -LEN / 2 - 4; x < LEN / 2 + 4; x += 1.1) parts.push(B(0.3, 0.12, 1.6, "#6E4B2A", x, 0.2, tz));
      // canopy on pillars
      // canopy over the end by the station building only, so trains stay in view
      for (let x = -16; x <= -6; x += 5) parts.push(C(0.12, 0.12, 3.2, "#5D6D7E", x, 2.4, z - 0.2, 8));
      parts.push(B(12, 0.18, 3.0, i % 2 ? "#A04000" : "#922B21", -11, 4.05, z - 0.2), B(12, 0.25, 0.2, "#F5F5F5", -11, 3.9, z + 1.3));
      // benches and lamps
      for (let x = -10; x <= 10; x += 10) parts.push(B(1.2, 0.12, 0.4, "#8E6E4E", x + 3, 1.35, z + 0.5), B(1.2, 0.4, 0.08, "#8E6E4E", x + 3, 1.6, z + 0.7));
      // signal at the far end of each track
      parts.push(C(0.08, 0.08, 3.0, "#34495E", -LEN / 2 - 1.5, 1.5, tz + 1.2, 6), B(0.4, 0.9, 0.3, "#1C2833", -LEN / 2 - 1.5, 3.1, tz + 1.2));
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), new THREE.MeshStandardMaterial({ color: "#e74c3c", emissive: "#e74c3c", emissiveIntensity: 1.5 }));
      light.position.set(-LEN / 2 - 1.5, 3.25, tz + 1.36);
      this.world.add(light);
      this.signals.push(light);
      // platform number board
      parts.push(B(1.4, 0.8, 0.08, "#1F3A93", 12, 3.4, z + 1.55));
    }
    // station building at the left end, facing the concourse
    const bx = -LEN / 2 - 6;
    const bz = 5.6;
    parts.push(B(8, 6, 7, "#E5C9A1", bx, 3, bz), B(8.6, 0.5, 7.6, "#A04000", bx, 6.25, bz), B(5, 3, 5, "#E5C9A1", bx, 7.5, bz), B(5.6, 0.4, 5.6, "#A04000", bx, 9.2, bz));
    for (let i = 0; i < 3; i++) parts.push(B(0.05, 1.6, 1.0, "#3c5a78", bx + 4.03, 2.4, bz - 2.2 + i * 2.2));
    parts.push(B(0.05, 2.4, 1.6, "#5D4037", bx + 4.03, 1.2, bz + 2.6));
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.0, 5), new THREE.MeshStandardMaterial({ color: "#F4D03F", roughness: 0.5 }));
    sign.position.set(bx + 4.1, 5.0, bz);
    this.world.add(sign);
    // clock on the tower
    const face = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.1, 28), new THREE.MeshStandardMaterial({ color: "#ffffff" }));
    face.rotation.z = Math.PI / 2;
    face.position.set(bx + 2.56, 7.6, bz);
    this.world.add(face);
    this.clockHand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, 0.12), new THREE.MeshStandardMaterial({ color: "#222" }));
    this.clockHand.geometry.translate(0, 0.4, 0);
    this.clockHand.position.set(bx + 2.63, 7.6, bz);
    this.world.add(this.clockHand);
    // trees and lamps along the front
    for (let x = -LEN / 2; x <= LEN / 2; x += 6) {
      parts.push(C(0.15, 0.2, 1.4, "#7B5232", x, 0.7, 10.6), col(new THREE.IcosahedronGeometry(1.1, 0).translate(x, 2.2, 10.6), "#4FA94D"));
      parts.push(C(0.06, 0.08, 3.2, "#4a4f5a", x + 3, 1.6, 9.4, 6), B(0.5, 0.15, 0.25, "#FFE9A8", x + 3, 3.25, 9.4));
    }
    const statics = new THREE.Mesh(merge(parts), this.mat);
    statics.castShadow = true;
    statics.receiveShadow = true;
    this.world.add(statics);

    // stalls along the concourse
    l.stalls.forEach((s, i) => {
      const g = this.makeStall(s.id, s.level);
      g.position.set(-14 + i * 5.6, 0.35, 4.6);
      this.world.add(g);
      this.stallGroups.push(g);
    });

    // trains: one per platform
    const keep = this.trains;
    this.trains = [];
    for (let i = 0; i < P; i++) {
      const g = this.makeTrain(l.coachCount, livery);
      g.position.set(80, 0, -i * PLAT_GAP - 2.9);
      this.world.add(g);
      const old = keep[i];
      this.trains.push({ group: g, platform: i, phase: old ? old.phase : "wait", t: old ? old.t : 0, next: old ? old.next : first ? i * 2.5 + 0.5 : 1.5, coaches: l.coachCount });
    }
  }

  private makeTrain(coaches: number, livery: string): THREE.Group {
    const g = new THREE.Group();
    const parts: G[] = [];
    // locomotive at the front (-x end, it leaves that way)
    parts.push(B(5, 2.2, 2.3, livery, 0, 1.6, 0), B(1.6, 1.2, 2.32, "#F4D03F", -1.8, 2.2, 0), B(0.8, 0.8, 2.34, "#3c5a78", -2.1, 2.3, 0), B(5.2, 0.3, 2.4, "#2C3E50", 0, 0.55, 0));
    for (const x of [-1.6, 1.6]) parts.push(C(0.4, 0.4, 2.0, "#2b2b30", x, 0.45, 0, 10).rotateX(Math.PI / 2).translate(0, 0, 0));
    const n = Math.min(6, coaches);
    for (let c = 0; c < n; c++) {
      const x = 5.4 + c * 5.2;
      parts.push(B(5, 2.3, 2.2, c % 2 ? livery : "#F4F1EA", x, 1.65, 0), B(5.02, 0.2, 2.22, livery, x, 2.9, 0), B(4.4, 0.6, 2.24, "#3c5a78", x, 2.1, 0), B(5.1, 0.25, 2.3, "#2C3E50", x, 0.5, 0));
    }
    const m = new THREE.Mesh(merge(parts), this.mat);
    m.castShadow = true;
    g.add(m);
    g.userData.len = 5 + n * 5.2;
    return g;
  }

  private makeStall(id: string, level: number): THREE.Group {
    const g = new THREE.Group();
    const c = STALL_COLORS[id] ?? "#E67E22";
    const parts: G[] = [];
    if (level === 0) {
      // an empty pitch: posts, a covered counter in the stall's colours, a sign
      parts.push(B(3.6, 0.9, 1.6, "#C8B89A", 0, 0.45, 0.2), B(3.7, 0.5, 1.7, c, 0, 0.95, 0.2));
      for (const x of [-1.7, 1.7]) for (const z of [-0.8, 1.0]) parts.push(B(0.1, 2.4, 0.1, "#8D6E63", x, 1.2, z));
      parts.push(B(3.6, 0.08, 2.0, "#D7CCC8", 0, 2.4, 0.1));
      parts.push(B(1.8, 0.7, 0.06, "#ffffff", 0, 1.9, 1.05), B(1.6, 0.14, 0.07, c, 0, 2.05, 1.06), B(1.2, 0.1, 0.07, "#B0A69A", 0, 1.8, 1.06));
    } else {
      const big = level >= 10;
      const huge = level >= 25;
      parts.push(B(3.6, 1.1, 1.8, "#8E6E4E", 0, 0.55, 0.2), B(3.8, 0.12, 2.0, "#F5F5F5", 0, 1.16, 0.2));
      parts.push(B(3.6, 2.2, 0.3, c, 0, 1.4, -0.9));
      for (const x of [-1.7, 1.7]) parts.push(B(0.12, 2.2, 0.12, "#5D4037", x, 1.1 + 1.1, 1.0));
      // striped awning
      for (let i = 0; i < 6; i++) parts.push(B(0.62, 0.12, 2.4, i % 2 ? "#ffffff" : c, -1.55 + i * 0.62, 2.85, 0.1));
      parts.push(B(2.8, 0.6, 0.1, "#2C3E50", 0, 3.35, 1.0));
      if (big) parts.push(B(3.8, 0.9, 0.12, c, 0, 3.9, 1.0), B(3.4, 0.5, 0.13, "#ffffff", 0, 3.9, 1.01));
      if (huge) for (const x of [-1.5, 0, 1.5]) parts.push(col(new THREE.IcosahedronGeometry(0.16, 0).translate(x, 4.55, 1.0), "#FFE066"));
      // goods on the counter
      for (let i = 0; i < Math.min(5, 1 + Math.floor(level / 3)); i++) parts.push(C(0.15, 0.13, 0.3, ["#E74C3C", "#F1C40F", "#2ECC71", "#ECF0F1", "#E67E22"][i], -1.4 + i * 0.7, 1.35, 0.5, 8));
    }
    const m = new THREE.Mesh(merge(parts), this.mat);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    g.userData.id = id;
    return g;
  }

  /** Frames the whole station in the space between the top bar and the panel, looking down
   *  the tracks from the end the trains come in at. */
  private frame(): void {
    if (!this.look) return;
    const P = this.look.platforms;
    this.camera.aspect = this.w / this.h;
    this.camera.clearViewOffset();
    const backZ = -(P - 1) * PLAT_GAP - 4;
    const pts: THREE.Vector3[] = [];
    for (const x of [-LEN / 2 - 9, LEN / 2 + 2]) for (const z of [backZ, 11]) for (const y of [0, x < 0 ? 9 : 4.5]) pts.push(new THREE.Vector3(x, y, z));
    const dir = new THREE.Vector3(1.0, 0.95, 0.42).normalize();
    const target = new THREE.Vector3(-3, 0, (backZ + 11) / 2);
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const yTop = 1 - (2 * this.topInset) / this.h;
    const yBot = -1 + (2 * this.bottomInset) / this.h;
    const cy = (yTop + yBot) / 2;
    const hy = Math.max(0.2, (yTop - yBot) / 2);
    let dist = 60;
    const v = new THREE.Vector3();
    for (let it = 0; it < 5; it++) {
      this.camera.position.copy(target).addScaledVector(dir, dist);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld();
      this.camera.updateProjectionMatrix();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of pts) {
        v.copy(p).project(this.camera);
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      }
      const halfH = Math.tan(fov / 2) * dist;
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      target.addScaledVector(right, ((x0 + x1) / 2) * halfH * this.camera.aspect).addScaledVector(up, ((y0 + y1) / 2 - cy) * halfH);
      dist *= Math.max((x1 - x0) / 2 / 0.96, (y1 - y0) / 2 / (hy * 0.96));
    }
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
    (this.scene.fog as THREE.Fog).near = dist * 1.4;
    (this.scene.fog as THREE.Fog).far = dist * 3.2;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -38;
    sc.right = sc.top = 38;
    sc.updateProjectionMatrix();
  }

  setInsets(top: number, bottom: number): void {
    this.topInset = top;
    this.bottomInset = bottom;
    this.frame();
  }

  // ---- animation ----

  private spawnWalkers(t: Train): void {
    const look = this.look!;
    const z = -t.platform * PLAT_GAP;
    const n = Math.min(14, 3 + t.coaches + (look.rush ? 6 : 0));
    const open = look.stalls.map((s, i) => ({ s, i })).filter((x) => x.s.level > 0);
    for (let k = 0; k < n; k++) {
      const w = this.walkers.find((x) => !x.active);
      if (!w) return;
      const x = t.group.position.x + 2 + Math.random() * (t.group.userData.len - 4);
      const route: THREE.Vector3[] = [new THREE.Vector3(x, 0.9, z - 1.1), new THREE.Vector3(x + (Math.random() - 0.5) * 3, 0.9, z + 0.8)];
      // down the ramp to the concourse, visiting a stall on the way out
      route.push(new THREE.Vector3(THREE.MathUtils.clamp(x, -16, 16), 0.35, 1.6 + Math.random()));
      if (open.length && Math.random() < 0.85) {
        const st = open[Math.floor(Math.random() * open.length)];
        const sx = -14 + st.i * 5.6;
        route.push(new THREE.Vector3(sx + (Math.random() - 0.5) * 2.4, 0.35, 6.1 + Math.random() * 0.6));
      }
      route.push(new THREE.Vector3((Math.random() - 0.5) * 30, 0.35, 13 + Math.random() * 4));
      w.active = true;
      w.path = route;
      w.seg = 0;
      w.pos.copy(route[0]);
      w.speed = 1.8 + Math.random() * 1.2;
    }
  }

  step(dt: number): void {
    this.time += dt;
    const look = this.look;
    if (look) {
      const interval = Math.max(7, look.interval);
      for (const t of this.trains) {
        const g = t.group;
        const len = g.userData.len as number;
        const stopX = -LEN / 2 + 1;
        t.t += dt;
        if (t.phase === "wait") {
          g.position.x = 90;
          if (t.t >= t.next) {
            t.phase = "in";
            t.t = 0;
          }
        } else if (t.phase === "in") {
          const k = Math.min(1, t.t / 3.2);
          const e = 1 - Math.pow(1 - k, 3);
          g.position.x = THREE.MathUtils.lerp(stopX + 60, stopX, e);
          if (k >= 1) {
            t.phase = "dwell";
            t.t = 0;
            this.spawnWalkers(t);
          }
        } else if (t.phase === "dwell") {
          if (t.t > Math.min(4, interval - 6.5)) {
            t.phase = "out";
            t.t = 0;
          }
        } else {
          const k = Math.min(1, t.t / 3.2);
          g.position.x = stopX - k * k * (len + 40);
          if (k >= 1) {
            t.phase = "wait";
            t.t = 0;
            t.next = Math.max(0.3, interval - 10.4);
          }
        }
        const sig = this.signals[t.platform];
        if (sig) {
          const green = t.phase === "out";
          (sig.material as THREE.MeshStandardMaterial).color.set(green ? "#2ecc71" : "#e74c3c");
          (sig.material as THREE.MeshStandardMaterial).emissive.set(green ? "#2ecc71" : "#e74c3c");
        }
      }
    }
    // walkers
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    this.walkers.forEach((w, i) => {
      if (!w.active) return;
      const target = w.path[w.seg + 1];
      if (!target) {
        w.active = false;
        this.people.setMatrixAt(i, m.makeScale(0, 0, 0));
        return;
      }
      const d = target.clone().sub(w.pos);
      const len = d.length();
      const stepLen = w.speed * dt;
      if (len <= stepLen) {
        w.pos.copy(target);
        w.seg++;
      } else w.pos.addScaledVector(d, stepLen / len);
      q.setFromAxisAngle(up, Math.atan2(d.x, d.z));
      const bob = Math.abs(Math.sin(this.time * 9 + i)) * 0.06;
      m.compose(new THREE.Vector3(w.pos.x, w.pos.y + bob, w.pos.z), q, new THREE.Vector3(1, 1, 1));
      this.people.setMatrixAt(i, m);
    });
    this.people.instanceMatrix.needsUpdate = true;
    // stalls bob gently when busy
    this.stallGroups.forEach((g, i) => (g.children[0].position.y = Math.max(0, Math.sin(this.time * 3 + i) * 0.02)));
    if (this.clockHand) this.clockHand.rotation.x = -this.time * 0.5;
    // coin bursts
    for (let i = this.coinFx.length - 1; i >= 0; i--) {
      const c = this.coinFx[i];
      c.life -= dt;
      c.v.y -= 14 * dt;
      c.m.position.addScaledVector(c.v, dt);
      c.m.rotation.y += dt * 10;
      if (c.life <= 0) {
        c.m.removeFromParent();
        this.coinFx.splice(i, 1);
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** A tap: coins burst from the nearest stall (or where you tapped). Returns screen point. */
  tapAt(x: number, y: number): { x: number; y: number } | null {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((x - r.left) / this.w) * 2 - 1, -((y - r.top) / this.h) * 2 + 1), this.camera);
    const hit = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.4), hit)) return null;
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(this.coinGeo, this.coinMat);
      m.position.copy(hit).add(new THREE.Vector3(0, 0.6, 0));
      const a = Math.random() * Math.PI * 2;
      this.coinFx.push({ m, v: new THREE.Vector3(Math.cos(a) * 2, 6 + Math.random() * 3, Math.sin(a) * 2), life: 0.9 });
      this.scene.add(m);
    }
    return { x: x - r.left, y: y - r.top };
  }
}
