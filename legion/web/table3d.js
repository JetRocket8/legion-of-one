/* Legion of One — the 3D sand table (three.js). DESIGN.md §4.
 *
 * Draws only. The engine (app.js) decides what happens and calls figure.setPose(),
 * figure.moveTo(), table.setPost() ... Everything here is procedural and original.
 */
import * as THREE from "./vendor/three.module.min.js";
import { softShadows, studio, wood, groundMaterial, plateauMaterial, earthMaterial, waterMaterial, contact, Batch, fuse, polish, PAINT } from "./craft.js?v=1";

const C = {
  plastic: 0x5f8f3e, plasticCool: 0x8d9288, sand: 0xd9c49a, sandDark: 0xc8b083, grass: 0x9aa865,
  cliff: [0xa88a62, 0x96784f, 0xb69a70, 0x8b6e48], wood: 0x6b4a2b, woodLight: 0x8a6239,
  water: 0x5b9bb0, canvas: 0x6f7d45, canvasDark: 0x5c6939, metal: 0x6f6c64, paper: 0xf4efe4,
  pad: 0xe9dcc0, padEdge: 0xcdb98e, road: 0xc4a978, leaf: [0x5e8a3a, 0x6f9a44, 0x4f7a32, 0x7d9a3e],
  pine: [0x3f6b3a, 0x4c7a40], rock: [0x9d9383, 0xb2a895, 0x8c8272], ink: 0x141413, heat: 0xd4402b,
};

// ------------------------------------------------------------------ small helpers
const mats = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...opts }));
  return mats.get(key);
}
function mesh(geo, material, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
  m.castShadow = cast; m.receiveShadow = receive;
  return m;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

// Outer wooden frame: the board runs x ∈ [-16, 16], z ∈ [Z0, Z1] (the last strip toward the viewer is sea);
// rails add 1.2 on every side. Top of the rail is y≈0.33.
const BOARD_W = 32, Z0 = -9, Z1 = 11.4, BOARD_D = Z1 - Z0, BOARD_CZ = (Z0 + Z1) / 2;
const FRAME_BOX = new THREE.Box3(new THREE.Vector3(-17.2, 0, Z0 - 1.2), new THREE.Vector3(17.2, 0.4, Z1 + 1.2));
const OVERVIEW_AT = new THREE.Vector3(0.4, 0.4, BOARD_CZ + 0.4);
// Portrait phones: the board turns a quarter and is allowed to bleed past the screen's sides
// (the last of the sea and the foot of the range), so the posts get the room instead of the rails.
const PORTRAIT_BOX = new THREE.Box3(new THREE.Vector3(-17.2, 0, Z0 + 0.9), new THREE.Vector3(17.2, 0.4, Z1 - 1.9));
const PORTRAIT_AT = PORTRAIT_BOX.getCenter(new THREE.Vector3()).setY(0.4);

/** Distance along the camera's current view ray so `box` fits in the frustum.
 *  The camera must already be looking at `target` (any distance). Screen axes come from the
 *  camera matrix: column 0 right, column 1 up, column 2 backward (local +Z). */
function fitDistance(cam, target, box, margin, sx = 1, sy = 1) {
  cam.updateMatrixWorld();
  const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
  const back = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 2);
  const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * sy;
  const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * Math.max(0.05, cam.aspect) * sx;
  let dist = 0.05;
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        const dx = x - target.x, dy = y - target.y, dz = z - target.z;
        const xCam = dx * right.x + dy * right.y + dz * right.z;
        const yCam = dx * up.x + dy * up.y + dz * up.z;
        const along = dx * back.x + dy * back.y + dz * back.z;
        const span = Math.max(Math.abs(xCam) / tanH, Math.abs(yCam) / tanV);
        dist = Math.max(dist, along + span * margin);
      }
    }
  }
  return dist;
}

function blobShape(cx, cz, rx, rz, r, wobble = 0.12, n = 28) {
  const s = new THREE.Shape();
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2, k = 1 + (r() - 0.5) * wobble * 2;
    const x = cx + Math.cos(a) * rx * k, z = cz + Math.sin(a) * rz * k;
    i === 0 ? s.moveTo(x, -z) : s.lineTo(x, -z);
  }
  return s;
}
function roundedRectShape(cx, cz, w, d, rad) {
  const s = new THREE.Shape(), x = cx - w / 2, z = -(cz + d / 2);
  s.moveTo(x + rad, z); s.lineTo(x + w - rad, z); s.quadraticCurveTo(x + w, z, x + w, z + rad);
  s.lineTo(x + w, z + d - rad); s.quadraticCurveTo(x + w, z + d, x + w - rad, z + d);
  s.lineTo(x + rad, z + d); s.quadraticCurveTo(x, z + d, x, z + d - rad);
  s.lineTo(x, z + rad); s.quadraticCurveTo(x, z, x + rad, z);
  return s;
}

/** A plateau: an extruded blob standing on the sand, turf on top, bands of earth and stone down the sides. */
function plateau(shape, height, r) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.18, bevelSegments: 2, curveSegments: 6 });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  for (let i = 0, n = geo.attributes.normal; i < n.count; i++) if (n.getY(i) <= 0.6) r();   // keeps the seeded layout of everything planted later
  const m = mesh(geo, TURF, { cast: true, receive: true }); m.userData.rim = shape.getPoints(6).map((q) => [q.x, -q.y]);
  return m;
}
const TURF = plateauMaterial(), EARTH = earthMaterial();

// ------------------------------------------------------------------ terrain: three theatres on one board
// A snow massif rises inside the back of the board (mountain posts sit on ledges cut into it),
// the plain runs through the middle, and the sea fills the front and right (a warship, a harbour).
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function hash2(ix, iz) { let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, o = 4) { let s = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < o; i++) { s += a * vnoise(x * f + i * 31.7, z * f - i * 17.3); n += a; a *= 0.5; f *= 2.03; } return s / n; }
/** Ridged noise: sharp crests and gullies, the look of eroded rock. */
function ridged(x, z, o = 5) {
  let s = 0, a = 0.5, f = 1, n = 0, w = 1;
  for (let i = 0; i < o; i++) { let v = 1 - Math.abs(vnoise(x * f + i * 17.3, z * f - i * 9.1) * 2 - 1); v *= v; s += a * v * w; w = Math.min(1, v * 1.7); n += a; a *= 0.5; f *= 2.1; }
  return s / n;
}
// the massif's spine and spurs: x, z, height, radius x, radius z
const MASSIF = [[-12.2, -5.9, 2.6, 2.3, 2.0], [-8.7, -5.7, 3.6, 2.3, 2.2], [-5.3, -6.1, 4.7, 2.4, 2.3], [-1.8, -5.6, 3.9, 2.2, 2.1],
  [1.7, -6.1, 3.0, 2.0, 1.9], [-7.2, -3.2, 2.3, 1.9, 1.6], [-2.4, -2.9, 1.9, 1.7, 1.4], [3.0, -3.7, 1.5, 1.4, 1.2]];
const HILLS = [[9.2, -7.9, 1.3, 3.0, 1.6], [13.6, -7.7, 1.1, 2.6, 1.5], [6.6, -8.2, 0.9, 1.6, 1.2]];
// coastline, walked with the sea on the left-hand side of travel (front and right of the board)
const coastline = (inlet) => new THREE.CatmullRomCurve3([[-9.4, 14], [-7.4, 11.0], [-5.0, 9.4], [-2.0, 8.7], [0.8, 8.2], [2.4, 7.7], ...inlet, [9.4, 5.6],
  [11.0, 5.85], [12.6, 5.0], [13.3, 3.4], [13.45, 1.4], [14.0, -0.6], [15.0, -2.0], [16.6, -3.0], [19, -4.5]].map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal").getSpacedPoints(110).map((q) => [q.x, q.z]);
// where the river comes in, the coast opens as wide as the river, banks flaring into the bay
const COAST = coastline([[3.05, 7.25], [3.5, 6.6], [3.66, 5.8], [3.82, 4.9], [4.15, 4.0], [5.2, 3.6], [6.15, 4.0], [6.35, 4.8], [6.6, 5.5], [7.5, 5.75]]);
/** The line things were first planted by; the woods keep their places whatever the shore does. */
const PLANTED = coastline([[3.6, 7.0], [4.3, 6.3], [4.65, 5.4], [4.9, 4.8], [5.32, 4.5], [5.75, 4.8], [5.75, 5.45], [5.95, 6.0], [7.6, 5.6]]);
/** Signed distance to the coast: positive out at sea. */
function coastDist(x, z, line = COAST) {
  let best = Infinity, sgn = -1;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, az] = line[i], [bx, bz] = line[i + 1], dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) { best = d; sgn = dx * (z - az) - dz * (x - ax) >= 0 ? 1 : -1; }
  }
  return best * sgn;
}
const SEA_LEVEL = -0.1;

/** Raw rock of the massif and the back hills, before any post or river is cut into it. */
function massifRaw(x, z) {
  const wx = x + (fbm(x * 0.22 + 3, z * 0.22) - 0.5) * 2.4, wz = z + (fbm(x * 0.22, z * 0.22 + 7) - 0.5) * 1.5;
  let env = 0, hill = 0;
  for (const [px, pz, h, rx, rz] of MASSIF) env = Math.max(env, h * Math.exp(-(((wx - px) / rx) ** 2 + ((wz - pz) / rz) ** 2)));
  for (const [px, pz, h, rx, rz] of HILLS) hill = Math.max(hill, h * Math.exp(-(((wx - px) / rx) ** 2 + ((wz - pz) / rz) ** 2)));
  const rg = ridged(wx * 0.38, wz * 0.38);
  let hgt = env * 1.45 * (0.42 + 0.78 * rg) + Math.max(0, env - 0.5) * (fbm(wx * 1.4, wz * 1.4) - 0.5) * 0.55;
  hgt = Math.max(hgt, hill * (0.75 + 0.35 * fbm(wx * 0.6, wz * 0.6)));
  return hgt * sstep(-9.15, -7.9, z) * sstep(-16.2, -15.0, x) * sstep(16.1, 14.7, x);
}

/** Ground height of the sand board: the massif with ledges cut for its posts, the river valley, the sea floor. */
function makeGround(posts, riverX, channel = () => 0) {
  const all = Object.values(posts);
  const keep = all.filter((p) => p.theater !== "mountain").map((p) => [p.x, p.z, p.kind === "hq" || p.kind === "audit" ? 3.0 : p.kind === "delivery" ? 2.5 : p.kind === "ship" ? 0 : p.r + 0.25]);
  const ledges = all.filter((p) => p.theater === "mountain");
  for (const p of ledges) p.y = Math.max(1.1, Math.min(2.1, massifRaw(p.x, p.z) * 0.85));
  function mountain(x, z) {
    let h = massifRaw(x, z);
    if (h <= 0.001) return 0;
    h *= sstep(0.5, 2.4, Math.abs(x - riverX(z)));                     // the river's valley
    for (const [kx, kz, kr] of keep) if (kr > 0) h *= sstep(kr, kr + 1.5, Math.hypot(x - kx, z - kz));
    for (const p of ledges) {                                            // a shelf cut into the slope
      const d = Math.hypot(x - p.x, (z - p.z) * 1.05), k = 1 - sstep(p.r + 0.15, p.r + 2.5, d);
      if (k > 0) h = h + (p.y - 0.05 - h) * k;
    }
    return h;
  }
  const noise = (x, z) => Math.sin(x * 0.9) * Math.cos(z * 1.1) + Math.sin(x * 2.7 + z * 1.9) * 0.4;
  return {
    mountain,
    noise,
    height(x, z) {
      const sd = coastDist(x, z);
      return noise(x, z) * 0.035 + mountain(x, z) - Math.max(sstep(-0.25, 2.6, sd) * 0.54, channel(x, z) * 0.2);
    },
  };
}

// ------------------------------------------------------------------ props
const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 16),
  disc: new THREE.CylinderGeometry(0.5, 0.5, 1, 72),
  cyl8: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  trunk: new THREE.CylinderGeometry(0.3, 0.5, 1, 7),
  cone4: new THREE.ConeGeometry(0.5, 1, 4),
  cone7: new THREE.ConeGeometry(0.5, 1, 7),
  ico: new THREE.IcosahedronGeometry(0.5, 0),
  dodec: new THREE.DodecahedronGeometry(0.5, 0),
  sphere: new THREE.SphereGeometry(0.5, 20, 14),
};
/** Foliage: the plain solids with a little irregularity, painted dark underneath and light on top. */
function foliage(geo, jag, low, high) {
  const p = geo.attributes.position, col = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); jag(v); p.setXYZ(i, v.x, v.y, v.z);
    const k = low + (high - low) * sstep(-0.5, 0.5, v.y); col.set([k, k, k], i * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  return geo;
}
const LEAF = {
  // a pine tier: every other point of the skirt hangs lower and further out
  tier: foliage(new THREE.ConeGeometry(0.5, 1, 14), (v) => {
    const r = Math.hypot(v.x, v.z); if (r < 0.1) return;
    const odd = Math.round(Math.atan2(v.x, v.z) / (Math.PI / 7)) & 1, k = odd ? 0.76 : 1.04; v.x *= k; v.z *= k; v.y += odd ? 0.1 : -0.04;
  }, 0.52, 1.16),
  crown: [1, 2, 3].map((n) => foliage(new THREE.IcosahedronGeometry(0.5, 1), (v) => {
    const h = hash2(Math.round(v.x * 40) + n * 91, Math.round(v.y * 40) * 57 + Math.round(v.z * 40)); v.multiplyScalar(0.86 + h * 0.26); v.y *= 0.92;
  }, 0.5, 1.18)),
};
const leaf = (color) => mat(color, { flatShading: true, vertexColors: true, roughness: 0.9 });

function tree(r, x, y, z, s = 1, pine = false, snowy = false) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(s);
  g.add(mesh(G.trunk, mat(C.wood, { flatShading: true }), { y: 0.35, sx: 0.16, sy: 0.7, sz: 0.16 }));
  if (pine || r() < 0.45) {
    const c = pick(r, C.pine);
    for (let i = 0; i < 3; i++) {
      const ry = r();
      // the top tier is drybrushed a step lighter, so the cone stack reads as two-tone
      const tc = i === 2 ? new THREE.Color(c).lerp(new THREE.Color(0xdfe8b8), 0.14).getHex() : c;
      g.add(mesh(LEAF.tier, leaf(tc), { y: 0.85 + i * 0.42, sx: 1.12 - i * 0.3, sy: 0.78, sz: 1.12 - i * 0.3, ry: ry * 3 }));
      if (snowy) g.add(mesh(LEAF.tier, leaf(0xf2f4f2), { y: 1.02 + i * 0.42, sx: 0.8 - i * 0.22, sy: 0.46, sz: 0.8 - i * 0.22, ry: ry * 3 }));
    }
  } else {
    const blobs = 2 + Math.floor(r() * 3);
    for (let i = 0; i < blobs; i++) g.add(mesh(LEAF.crown[i % 3], leaf(pick(r, C.leaf)),
      { x: (r() - 0.5) * 0.5, y: 0.95 + r() * 0.45, z: (r() - 0.5) * 0.5, sx: 0.8 + r() * 0.4, sy: 0.75 + r() * 0.35, sz: 0.8 + r() * 0.4, ry: r() * 3 }));
    // drybrushed crown: a smaller, sun-caught blob sits on top for a two-tone canopy
    g.add(mesh(LEAF.crown[0], leaf(0x8fa956), { y: 1.42, sx: 0.55, sy: 0.42, sz: 0.55, ry: (x * 3.7 + z * 1.3) % 3, cast: false }));
  }
  return g;
}
function rock(r, x, y, z, s = 1) {
  const m = mesh(G.dodec, mat(pick(r, C.rock), { flatShading: true }), { x, y: y + 0.12 * s, z, sx: s * (0.7 + r() * 0.6), sy: s * (0.45 + r() * 0.3), sz: s * (0.7 + r() * 0.5), ry: r() * 3, rx: r() * 0.4 });
  // faint lichen cap: a flattened, rotated facet set that only breaks the surface near the top
  const h = Math.abs(Math.sin(x * 12.99 + z * 78.23)); // position hash, so the seeded stream is not consumed
  m.add(mesh(G.dodec, mat(h < 0.5 ? 0xa3a07c : 0x9a9a78, { flatShading: true }), { y: 0.27, sx: 0.66, sy: 0.32, sz: 0.6, ry: 0.7 + h, cast: false }));
  return m;
}
function crate(x, y, z, s = 1, ry = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; g.scale.setScalar(s);
  g.add(mesh(G.box, mat(0xa8743d), { y: 0.25, sx: 0.5, sy: 0.5, sz: 0.5 }));
  for (const sgn of [-1, 1]) g.add(mesh(G.box, mat(0x7a5129), { y: 0.25, z: sgn * 0.252, sx: 0.52, sy: 0.08, sz: 0.01 }));
  // drybrushed lid (lighter) and a shaded skid underneath, the way a painted miniature reads
  g.add(mesh(G.box, mat(0xbf8c52), { y: 0.503, sx: 0.47, sy: 0.008, sz: 0.47, cast: false }));
  g.add(mesh(G.box, mat(0x5e3f20), { y: 0.02, sx: 0.52, sy: 0.04, sz: 0.52, cast: false }));
  return g;
}
function barrel(x, y, z, color = 0x7d8846) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  g.add(mesh(G.cyl, mat(color, { roughness: 0.6 }), { y: 0.3, sx: 0.36, sy: 0.6, sz: 0.36 }));
  for (const h of [0.14, 0.46]) g.add(mesh(G.cyl, mat(0x4d5428), { y: h, sx: 0.37, sy: 0.04, sz: 0.37 }));
  // lighter drybrushed lid with a small bung, same hue as the body
  g.add(mesh(G.cyl, mat(new THREE.Color(color).lerp(new THREE.Color(0xf2ead8), 0.22).getHex(), { roughness: 0.6 }), { y: 0.603, sx: 0.32, sy: 0.008, sz: 0.32, cast: false }));
  g.add(mesh(G.cyl8, mat(0x4d5428), { x: 0.08, y: 0.615, z: 0.05, sx: 0.06, sy: 0.025, sz: 0.06, cast: false }));
  return g;
}
function sandbags(x, y, z, n = 4, ry = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry;
  const geo = new THREE.CapsuleGeometry(0.13, 0.32, 4, 8);
  for (let row = 0; row < 2; row++) for (let i = 0; i < n - row; i++)
    g.add(mesh(geo, mat([0xcdb889, 0xc3ad7d, 0xd6c295][(i * 2 + row) % 3], { roughness: 1 }), { x: (i - (n - row - 1) / 2) * 0.44, y: 0.12 + row * 0.2, rz: Math.PI / 2, sy: 1, sz: 0.85 }));
  return g;
}
function fence(x, y, z, len = 2, ry = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry;
  for (let i = 0; i <= len * 2; i++) g.add(mesh(G.box, mat(C.wood), { x: -len / 2 + i * 0.5, y: 0.22, sx: 0.06, sy: 0.44, sz: 0.06 }));
  for (const h of [0.16, 0.34]) g.add(mesh(G.box, mat(C.woodLight), { y: h, sx: len + 0.1, sy: 0.05, sz: 0.04 }));
  return g;
}
function jeep(x, y, z, ry = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry;
  const body = mat(0x56703a, { roughness: 0.55 });
  g.add(mesh(G.box, body, { y: 0.32, sx: 1.5, sy: 0.32, sz: 0.8 }));
  g.add(mesh(G.box, body, { x: 0.45, y: 0.52, sx: 0.55, sy: 0.12, sz: 0.78 }));
  g.add(mesh(G.box, mat(0xbcd8e0, { roughness: 0.2 }), { x: 0.12, y: 0.62, sx: 0.04, sy: 0.24, sz: 0.7 }));
  g.add(mesh(G.cyl, mat(0x3a3a34), { x: -0.8, y: 0.38, rz: Math.PI / 2, sx: 0.36, sy: 0.12, sz: 0.36 }));
  // painted-miniature shading: drybrushed hood panel above, shaded chassis below
  g.add(mesh(G.box, mat(0x6f8a4c, { roughness: 0.55 }), { x: 0.45, y: 0.583, sx: 0.5, sy: 0.006, sz: 0.7, cast: false }));
  g.add(mesh(G.box, mat(0x2f3326), { y: 0.15, sx: 1.3, sy: 0.06, sz: 0.6, cast: false }));
  for (const [wx, wz] of [[-0.48, 0.42], [0.5, 0.42], [-0.48, -0.42], [0.5, -0.42]])
    g.add(mesh(G.cyl, mat(0x2b2a26), { x: wx, y: 0.18, z: wz, rx: Math.PI / 2, sx: 0.36, sy: 0.14, sz: 0.36 }));
  return g;
}
function tank(x, y, z, ry = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry;
  const hull = mat(0x5f7a3c, { roughness: 0.6 });
  g.add(mesh(G.box, mat(0x3e3a30), { y: 0.18, sx: 2.0, sy: 0.34, sz: 1.2 }));
  g.add(mesh(G.box, hull, { y: 0.45, sx: 1.8, sy: 0.24, sz: 1.0 }));
  g.add(mesh(G.cyl, hull, { x: -0.1, y: 0.68, sx: 0.8, sy: 0.24, sz: 0.8 }));
  g.add(mesh(G.cyl, hull, { x: 0.75, y: 0.7, rz: Math.PI / 2, sx: 0.1, sy: 1.1, sz: 0.1 }));
  // turret hatch and an engine-deck panel, both a drybrushed step lighter than the hull
  g.add(mesh(G.cyl8, mat(0x738f4a, { roughness: 0.6 }), { x: -0.25, y: 0.815, sx: 0.26, sy: 0.04, sz: 0.26, cast: false }));
  g.add(mesh(G.box, mat(0x6d8845, { roughness: 0.6 }), { x: -0.6, y: 0.573, sx: 0.45, sy: 0.006, sz: 0.8, cast: false }));
  for (let i = -3; i <= 3; i++) for (const sz of [-0.6, 0.6]) g.add(mesh(G.cyl8, mat(0x55524a), { x: i * 0.26, y: 0.17, z: sz, rx: Math.PI / 2, sx: 0.2, sy: 0.08, sz: 0.2 }));
  return g;
}
function truck(x, y, z, ry = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry;
  const body = mat(0x56703a, { roughness: 0.55 });
  g.add(mesh(G.box, body, { x: 0.75, y: 0.45, sx: 0.65, sy: 0.6, sz: 0.85 }));
  g.add(mesh(G.box, mat(0xbcd8e0, { roughness: 0.2 }), { x: 1.08, y: 0.55, sx: 0.02, sy: 0.25, sz: 0.7 }));
  g.add(mesh(G.box, mat(0x4f6235), { x: -0.35, y: 0.55, sx: 1.5, sy: 0.75, sz: 0.9 }));
  // canvas hoops (shaded bands) and a drybrushed cab roof
  for (const hx of [-0.9, -0.35, 0.2]) g.add(mesh(G.box, mat(0x435430), { x: hx, y: 0.56, sx: 0.05, sy: 0.76, sz: 0.91, cast: false }));
  g.add(mesh(G.box, mat(0x6f8a4c, { roughness: 0.55 }), { x: 0.75, y: 0.753, sx: 0.6, sy: 0.006, sz: 0.8, cast: false }));
  for (const wx of [-0.75, 0.1, 0.75]) for (const wz of [-0.45, 0.45]) g.add(mesh(G.cyl, mat(0x2b2a26), { x: wx, y: 0.17, z: wz, rx: Math.PI / 2, sx: 0.34, sy: 0.12, sz: 0.34 }));
  return g;
}
function grassTufts(r, x, y, z, n = 6, spread = 0.8) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  for (let i = 0; i < n; i++) g.add(mesh(G.cone4, mat(pick(r, [0x8fa25a, 0x7d9447, 0xa2b067]), { flatShading: true }),
    { x: (r() - 0.5) * spread, z: (r() - 0.5) * spread, y: 0.08, sx: 0.08, sy: 0.18 + r() * 0.12, sz: 0.08, ry: r() * 3, cast: false }));
  return g;
}

function stripeTexture() {
  const c = document.createElement("canvas"); c.width = 128; c.height = 8;
  const x = c.getContext("2d");
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? "#f4efe2" : "#c0392b"; x.fillRect(i * 16, 0, 16, 8); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function mapTexture(seed) {
  const c = document.createElement("canvas"); c.width = 256; c.height = 160;
  const x = c.getContext("2d"), r = rng(seed);
  x.fillStyle = "#efe2b5"; x.fillRect(0, 0, 256, 160);
  x.strokeStyle = "rgba(150,120,60,.55)"; x.lineWidth = 1.2;
  for (let k = 0; k < 6; k++) { x.beginPath(); const cx = r() * 256, cy = r() * 160; for (let rr = 10; rr < 60; rr += 10) { x.ellipse(cx, cy, rr * 1.5, rr, r(), 0, 7); } x.stroke(); }
  x.strokeStyle = "#5b9bb0"; x.lineWidth = 4; x.beginPath(); x.moveTo(180, 0); x.bezierCurveTo(150, 60, 210, 100, 170, 160); x.stroke();
  x.strokeStyle = "#141413"; x.lineWidth = 2; x.setLineDash([6, 5]); x.beginPath(); x.moveTo(30, 120); x.bezierCurveTo(80, 60, 130, 110, 200, 40); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function boardTexture() {
  const c = document.createElement("canvas"); c.width = 512; c.height = 320;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return { canvas: c, texture: t };
}

// ------------------------------------------------------------------ posts (stations)
function buildPost(kind, color, ctx) {
  const g = new THREE.Group(), parts = {};
  const roleMat = mat(color, { roughness: 0.5 });
  if (kind === "hq") {
    // tent (a prism) + map table + radio mast
    const tentShape = new THREE.Shape(); tentShape.moveTo(-1.3, 0); tentShape.lineTo(0, 1.25); tentShape.lineTo(1.3, 0); tentShape.lineTo(-1.3, 0);
    const tg = new THREE.ExtrudeGeometry(tentShape, { depth: 1.9, bevelEnabled: false });
    tg.translate(0, 0, -0.95);
    g.add(mesh(tg, mat(C.canvas, { flatShading: true, roughness: 0.9 }), { z: -1.1 }));
    g.add(mesh(G.box, mat(0x2c2a1f), { z: -0.14, y: 0.38, sx: 0.5, sy: 0.76, sz: 0.02 }));
    g.add(mesh(G.box, mat(C.canvasDark), { x: -0.32, y: 0.3, z: -0.08, rz: 0.5, sx: 0.5, sy: 0.7, sz: 0.02 }));
    g.add(mesh(G.cyl8, mat(C.wood), { y: 1.35, z: -1.1, sx: 0.05, sy: 0.3, sz: 0.05 }));
    const table = new THREE.Group(); table.position.set(0, 0, 0.95);
    table.add(mesh(G.box, mat(C.woodLight, { roughness: 0.7 }), { y: 0.42, sx: 1.8, sy: 0.08, sz: 0.95 }));
    for (const [lx, lz] of [[-0.8, -0.4], [0.8, -0.4], [-0.8, 0.4], [0.8, 0.4]]) table.add(mesh(G.box, mat(C.wood), { x: lx, y: 0.2, z: lz, sx: 0.07, sy: 0.4, sz: 0.07 }));
    table.add(mesh(new THREE.PlaneGeometry(1.6, 0.8), new THREE.MeshStandardMaterial({ map: mapTexture(7), roughness: 0.9 }), { y: 0.465, rx: -Math.PI / 2, cast: false }));
    parts.pins = new THREE.Group(); parts.pins.position.y = 0.47; table.add(parts.pins);
    parts.pile = new THREE.Group(); parts.pile.position.set(0.65, 0.47, 0.25); table.add(parts.pile);
    g.add(table);
    g.add(mesh(G.cyl8, mat(C.metal), { x: 1.55, y: 1.3, z: -0.6, sx: 0.05, sy: 2.6, sz: 0.05 }));
    parts.beacon = mesh(G.sphere, new THREE.MeshStandardMaterial({ color: 0xff5a4a, emissive: 0xff2a1a, emissiveIntensity: 1 }), { x: 1.55, y: 2.65, z: -0.6, sx: 0.12, sy: 0.12, sz: 0.12 });
    g.add(parts.beacon);
    g.add(crate(-1.6, 0, 0.2, 0.9, 0.3)); g.add(crate(-1.55, 0.45, 0.25, 0.8, -0.2)); g.add(barrel(1.6, 0, 0.7));
    g.add(contact(3.6, 2.9, { z: -1.05, strength: 0.5 }), contact(2.5, 1.6, { z: 0.95 }), contact(1.0, 1.0, { x: -1.58, z: 0.2, strength: 0.5 }), contact(0.75, 0.75, { x: 1.6, z: 0.7, strength: 0.5 }));
    parts.workSlots = [[-0.35, 1.75], [0.45, 1.8], [-1.05, 1.6]];
  } else if (kind === "audit") {
    // booth + boom gate + stamp desk
    const booth = new THREE.Group(); booth.position.set(-1.25, 0, -0.6);
    booth.add(mesh(G.box, mat(0x8f9a6a, { roughness: 0.8 }), { y: 0.7, sx: 1.1, sy: 1.4, sz: 1.0 }));
    booth.add(mesh(G.box, mat(0xbcd8e0, { roughness: 0.15 }), { y: 0.95, z: 0.51, sx: 0.75, sy: 0.4, sz: 0.02 }));
    booth.add(mesh(G.cone4, mat(C.canvasDark, { flatShading: true }), { y: 1.65, ry: Math.PI / 4, sx: 1.75, sy: 0.55, sz: 1.6 }));
    g.add(booth);
    g.add(mesh(G.box, mat(C.metal), { x: -0.45, y: 0.4, z: -0.2, sx: 0.18, sy: 0.8, sz: 0.18 }));
    parts.boom = new THREE.Group(); parts.boom.position.set(-0.45, 0.72, -0.2);
    parts.boom.add(mesh(G.box, new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.6 }), { x: 1.1, sx: 2.2, sy: 0.1, sz: 0.1 }));
    g.add(parts.boom);
    const desk = new THREE.Group(); desk.position.set(0.9, 0, 0.75);
    desk.add(mesh(G.box, mat(C.woodLight, { roughness: 0.7 }), { y: 0.42, sx: 1.4, sy: 0.08, sz: 0.7 }));
    for (const [lx, lz] of [[-0.6, -0.28], [0.6, -0.28], [-0.6, 0.28], [0.6, 0.28]]) desk.add(mesh(G.box, mat(C.wood), { x: lx, y: 0.2, z: lz, sx: 0.07, sy: 0.4, sz: 0.07 }));
    parts.pile = new THREE.Group(); parts.pile.position.set(-0.3, 0.47, 0); desk.add(parts.pile);
    parts.stampPad = mesh(G.box, mat(C.heat, { roughness: 0.7 }), { x: 0.35, y: 0.48, sx: 0.28, sy: 0.03, sz: 0.2, cast: false });
    desk.add(parts.stampPad);
    g.add(desk);
    g.add(sandbags(1.6, 0, -1.1, 4, 0.4));
    g.add(contact(1.9, 1.8, { x: -1.25, z: -0.6, strength: 0.5 }), contact(2.0, 1.3, { x: 0.9, z: 0.75 }), contact(2.5, 0.9, { x: 1.6, z: -1.1, ry: 0.4, strength: 0.5 }), contact(0.5, 0.5, { x: -0.45, z: -0.2, strength: 0.5 }));
    parts.workSlots = [[0.9, 1.5], [1.6, 1.4], [0.2, 1.5]];
  } else if (kind === "delivery") {
    g.add(mesh(G.cyl, mat(0x9d9383, { roughness: 0.9 }), { y: 0.1, sx: 0.9, sy: 0.2, sz: 0.9 }));
    g.add(mesh(G.cyl8, mat(0xd6d0c1, { roughness: 0.4, metalness: 0.3 }), { y: 2.2, sx: 0.07, sy: 4.2, sz: 0.07 }));
    g.add(mesh(G.sphere, mat(0xe0a526, { roughness: 0.3, metalness: 0.4 }), { y: 4.35, sx: 0.16, sy: 0.16, sz: 0.16 }));
    const fg = new THREE.PlaneGeometry(1.3, 0.8, 12, 1); fg.translate(0.65, 0, 0);
    parts.flagMat = new THREE.MeshStandardMaterial({ color: 0xe9e3d3, side: THREE.DoubleSide, roughness: 0.9 });
    parts.flag = mesh(fg, parts.flagMat, { x: 0.05, y: 0.75 });
    parts.flagBase = fg.attributes.position.array.slice();
    g.add(parts.flag);
    g.add(crate(-1.3, 0, 0.6, 1, 0.2)); g.add(crate(-1.1, 0, 1.3, 0.9, -0.3)); g.add(crate(-1.2, 0.5, 0.9, 0.8, 0.5));
    parts.pile = new THREE.Group(); parts.pile.position.set(0.9, 0.05, 0.8); g.add(parts.pile);
    g.add(contact(1.5, 1.5, { strength: 0.5 }), contact(1.5, 1.9, { x: -1.2, z: 0.95, strength: 0.5 }));
    parts.workSlots = [];
  } else if (kind === "depot") {
    // field report board (canvas texture) + supply truck + crates
    const board = new THREE.Group(); board.position.set(-0.3, 0, -0.6);
    board.add(mesh(G.box, mat(C.wood), { x: -1.1, y: 0.75, sx: 0.08, sy: 1.5, sz: 0.08 }));
    board.add(mesh(G.box, mat(C.wood), { x: 1.1, y: 0.75, sx: 0.08, sy: 1.5, sz: 0.08 }));
    board.add(mesh(G.box, mat(C.wood), { y: 1.05, sx: 2.5, sy: 1.25, sz: 0.08 }));
    const bt = boardTexture();
    parts.boardCanvas = bt.canvas; parts.boardTexture = bt.texture;
    board.add(mesh(new THREE.PlaneGeometry(2.3, 1.1), new THREE.MeshStandardMaterial({ map: bt.texture, roughness: 0.95 }), { y: 1.05, z: 0.045, cast: false }));
    g.add(board);
    if (!ctx.full) g.add(truck(1.9, 0, 0.9, -0.4));
    g.add(crate(-1.8, 0, 0.9, 1, 0.1)); g.add(crate(-1.3, 0, 1.2, 0.9, -0.4)); g.add(barrel(-0.7, 0, 1.3)); g.add(barrel(-0.35, 0, 1.45, 0x6f6c64));
    g.add(contact(2.9, 0.9, { x: -0.3, z: -0.6, y: 0.05 }), contact(ctx.full ? 0.01 : 3.0, 1.6, { x: 1.9, z: 0.9, y: 0.05, ry: -0.4, strength: 0.5 }), contact(1.4, 1.1, { x: -1.55, z: 1.05, y: 0.05, strength: 0.5 }), contact(1.1, 0.8, { x: -0.52, z: 1.38, y: 0.05, strength: 0.5 }));
    parts.workSlots = [];
  } else if (kind === "ship") {
    // a small warship at anchor; the deck is the post (y = 0 here), the hull sits in the water
    const hs = new THREE.Shape();
    hs.moveTo(-2.8, -0.72); hs.lineTo(1.3, -0.84); hs.quadraticCurveTo(2.75, -0.62, 3.3, 0); hs.quadraticCurveTo(2.75, 0.62, 1.3, 0.84);
    hs.lineTo(-2.8, 0.72); hs.quadraticCurveTo(-3.0, 0, -2.8, -0.72);
    const hullGeo = new THREE.ExtrudeGeometry(hs, { depth: 0.6, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.05, bevelSegments: 2, curveSegments: 12 });
    hullGeo.rotateX(Math.PI / 2);
    const grey = mat(0x737d86, { roughness: 0.45, metalness: 0.15 }), light = mat(0xb8bec2, { roughness: 0.5 }), dark = mat(0x2a3138, { roughness: 0.4 });
    g.add(mesh(hullGeo, grey, { y: -0.02 }));
    const boot = new THREE.ExtrudeGeometry(hs, { depth: 0.08, bevelEnabled: false, curveSegments: 12 }); boot.rotateX(Math.PI / 2);
    g.add(mesh(boot, mat(0x7c2f29, { roughness: 0.6 }), { y: -0.4, sx: 1.015, sz: 1.03, cast: false }));
    const deck = new THREE.ShapeGeometry(hs, 12); deck.rotateX(Math.PI / 2);
    g.add(mesh(deck, mat(0x8f9188, { roughness: 0.8 }), { y: 0.025, sx: 0.97, sz: 0.93, cast: false, receive: true }));
    // superstructure, bridge with its window band, funnel, mast and the radar
    g.add(mesh(G.box, light, { x: -0.35, y: 0.36, sx: 1.7, sy: 0.7, sz: 1.05 }));
    g.add(mesh(G.box, light, { x: -0.05, y: 0.88, sx: 1.05, sy: 0.38, sz: 0.9 }));
    g.add(mesh(G.box, dark, { x: -0.05, y: 0.93, sx: 1.07, sy: 0.09, sz: 0.92, cast: false }));
    g.add(mesh(G.box, light, { x: 0.05, y: 1.1, sx: 0.7, sy: 0.06, sz: 1.2 }));
    g.add(mesh(G.cyl, grey, { x: -1.0, y: 0.95, rz: 0.12, sx: 0.42, sy: 0.6, sz: 0.36 }));
    g.add(mesh(G.cyl, dark, { x: -1.04, y: 1.28, rz: 0.12, sx: 0.43, sy: 0.08, sz: 0.37, cast: false }));
    g.add(mesh(G.cyl8, dark, { x: -0.25, y: 1.65, sx: 0.05, sy: 1.1, sz: 0.05 }));
    g.add(mesh(G.box, dark, { x: -0.25, y: 1.82, sx: 0.04, sy: 0.04, sz: 0.62 }));
    parts.radar = new THREE.Group(); parts.radar.position.set(-0.25, 2.25, 0); g.add(parts.radar);
    parts.radar.add(mesh(G.box, light, { sx: 0.7, sy: 0.09, sz: 0.06 }));
    parts.radar.add(mesh(G.box, dark, { y: -0.08, sx: 0.06, sy: 0.12, sz: 0.06 }));
    const flag = new THREE.PlaneGeometry(0.5, 0.3); flag.translate(-0.25, 0, 0);
    g.add(mesh(flag, new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.8 }), { x: -0.3, y: 2.0, z: 0 , ry: 0 }));
    // the forward gun and a small one aft
    const tur = new THREE.Group(); tur.position.set(1.85, 0.05, 0); g.add(tur);
    tur.add(mesh(G.cyl, light, { y: 0.12, sx: 0.62, sy: 0.22, sz: 0.62 }));
    tur.add(mesh(G.sphere, light, { y: 0.22, sx: 0.5, sy: 0.24, sz: 0.5 }));
    tur.add(mesh(G.cyl8, dark, { x: 0.45, y: 0.25, rz: Math.PI / 2 - 0.06, sx: 0.06, sy: 0.7, sz: 0.06 }));
    // life rafts, rails, the anchor chain
    for (const sz of [-1, 1]) g.add(mesh(G.cyl, mat(0xe9e3d3, { roughness: 0.6 }), { x: -0.7, y: 0.6, z: sz * 0.56, rx: Math.PI / 2, sx: 0.16, sy: 0.3, sz: 0.16 }));
    for (const sz of [-1, 1]) g.add(mesh(G.box, dark, { x: -0.4, y: 0.2, z: sz * 0.78, sx: 4.4, sy: 0.025, sz: 0.025, cast: false }));
    g.add(mesh(G.cyl8, dark, { x: 3.05, y: -0.25, z: 0.3, rz: 0.5, sx: 0.03, sy: 0.6, sz: 0.03, cast: false }));
    for (const [w, d, k] of [[7.6, 3.0, 0.5], [6.8, 2.1, 0.7]]) { const b = contact(w, d, { x: 0.25, y: -0.37, z: 0.12, strength: k }); b.renderOrder = 4; g.add(b); }
    parts.workSlots = [[1.0, 0.42], [1.05, -0.42], [-2.05, 0.38], [-2.2, -0.36]];
  } else {
    // worker posts
    if (kind === "scout") {
      const tw = new THREE.Group(); tw.position.set(0, 0, -0.7);
      for (const [lx, lz] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) tw.add(mesh(G.box, mat(C.wood), { x: lx * 0.85, y: 1.0, z: lz * 0.85, sx: 0.09, sy: 2.0, sz: 0.09, rz: -lx * 0.06, rx: lz * 0.06 }));
      tw.add(mesh(G.box, mat(C.woodLight), { y: 2.0, sx: 1.15, sy: 0.1, sz: 1.15 }));
      for (const s of [-1, 1]) tw.add(mesh(G.box, mat(C.woodLight), { y: 2.2, z: s * 0.55, sx: 1.15, sy: 0.05, sz: 0.04 }));
      tw.add(mesh(G.cone4, mat(C.canvas, { flatShading: true }), { y: 2.75, ry: Math.PI / 4, sx: 1.6, sy: 0.55, sz: 1.6 }));
      tw.add(mesh(G.cyl8, mat(C.metal), { x: 0.5, y: 3.1, sx: 0.03, sy: 1.1, sz: 0.03 }));
      g.add(tw);
      parts.waves = new THREE.Group(); parts.waves.position.set(0.5, 3.6, -0.7);
      for (let i = 0; i < 3; i++) {
        const ring = mesh(new THREE.TorusGeometry(0.3, 0.025, 6, 24, Math.PI * 0.8), new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0 }), { rz: Math.PI * 0.1, cast: false });
        parts.waves.add(ring);
      }
      g.add(parts.waves);
    } else if (kind === "analyst") {
      const easel = new THREE.Group(); easel.position.set(-0.8, 0, -0.6);
      for (const s of [-1, 1]) easel.add(mesh(G.box, mat(C.wood), { x: s * 0.35, y: 0.6, sx: 0.06, sy: 1.25, sz: 0.06, rz: -s * 0.12 }));
      easel.add(mesh(G.box, mat(C.paper, { roughness: 0.95 }), { y: 1.05, z: 0.05, sx: 1.0, sy: 0.75, sz: 0.04 }));
      parts.bars = [];
      [0.5, 0.8, 0.35, 0.65].forEach((h, i) => { const b = mesh(G.box, mat([0x4fa89a, 0x8a9a3c, 0xe8a55a, 0xc64545][i], { roughness: 0.6 }), { x: -0.3 + i * 0.2, y: 0.75, z: 0.08, sx: 0.12, sy: 0.5, sz: 0.02, cast: false }); b.userData.h = h; parts.bars.push(b); easel.add(b); });
      g.add(easel);
      g.add(desk(0.6, -0.5));
    } else if (kind === "writer") {
      g.add(desk(0, -0.55));
      const tw = new THREE.Group(); tw.position.set(0, 0.47, -0.55);
      tw.add(mesh(G.box, mat(0x3b3a35, { roughness: 0.4, metalness: 0.2 }), { y: 0.07, sx: 0.5, sy: 0.14, sz: 0.36 }));
      parts.paper = mesh(G.box, mat(C.paper), { y: 0.22, z: -0.08, sx: 0.36, sy: 0.3, sz: 0.01, rx: -0.2 });
      tw.add(parts.paper);
      g.add(tw);
      for (let i = 0; i < 5; i++) g.add(mesh(G.box, mat(i % 2 ? 0xeee8d8 : C.paper), { x: 0.6, y: 0.5 + i * 0.015, z: -0.5, sx: 0.32, sy: 0.012, sz: 0.42, ry: (i % 3 - 1) * 0.08 }));
    } else if (kind === "engineer") {
      g.add(desk(0, -0.55));
      parts.gear = new THREE.Group(); parts.gear.position.set(-0.25, 0.72, -0.55);
      parts.gear.add(mesh(new THREE.TorusGeometry(0.17, 0.06, 6, 10), mat(C.metal, { metalness: 0.5, roughness: 0.4 })));
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; parts.gear.add(mesh(G.box, mat(C.metal, { metalness: 0.5, roughness: 0.4 }), { x: Math.cos(a) * 0.25, y: Math.sin(a) * 0.25, rz: a, sx: 0.08, sy: 0.07, sz: 0.06 })); }
      g.add(parts.gear);
      g.add(mesh(G.box, mat(C.heat), { x: 0.35, y: 0.5, z: -0.5, sx: 0.4, sy: 0.04, sz: 0.06, ry: 0.4 }));
    } else {
      g.add(desk(0, -0.55));
      for (let i = 0; i < 4; i++) g.add(mesh(G.box, mat(C.paper), { y: 0.5 + i * 0.015, z: -0.55, sx: 0.32, sy: 0.012, sz: 0.42, ry: (i % 3 - 1) * 0.08 }));
    }
    g.add(kind === "scout" ? contact(1.8, 1.8, { y: 0.03, z: -0.7 }) : contact(2.0, 1.2, { y: 0.03, x: kind === "analyst" ? 0.6 : 0, z: -0.55 }));
    // role pennant
    g.add(mesh(G.cyl8, mat(C.wood), { x: -1.6, y: 0.7, z: -0.9, sx: 0.04, sy: 1.4, sz: 0.04 }));
    g.add(mesh(new THREE.PlaneGeometry(0.55, 0.32), new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.8 }), { x: -1.32, y: 1.22, z: -0.9 }));
    parts.workSlots = [[-0.55, 0.55], [0.55, 0.6], [0, 1.05], [-1.05, 0.9]];
  }
  void roleMat; void ctx;
  return { group: g, parts };
}
function desk(x, z) {
  const d = new THREE.Group(); d.position.set(x, 0, z);
  d.add(mesh(G.box, mat(C.woodLight, { roughness: 0.7 }), { y: 0.42, sx: 1.3, sy: 0.08, sz: 0.65 }));
  for (const [lx, lz] of [[-0.55, -0.25], [0.55, -0.25], [-0.55, 0.25], [0.55, 0.25]]) d.add(mesh(G.box, mat(C.wood), { x: lx, y: 0.2, z: lz, sx: 0.07, sy: 0.4, sz: 0.07 }));
  return d;
}

// ------------------------------------------------------------------ figures (painted miniatures)
/* One body plan, six kits. Each role reads at a glance from its silhouette (headgear, coat, gear)
 * and its colour (the accents use the role's material, which the portrait keeps in colour). */
const FG = {
  base: new THREE.CylinderGeometry(0.3, 0.33, 0.06, 40),
  baseRim: new THREE.TorusGeometry(0.315, 0.012, 6, 40),
  leg: new THREE.CapsuleGeometry(0.075, 0.3, 5, 12),
  boot: new THREE.BoxGeometry(0.13, 0.08, 0.21),
  torso: new THREE.CapsuleGeometry(0.15, 0.16, 6, 16),
  belt: new THREE.CylinderGeometry(0.155, 0.155, 0.05, 14),
  buckle: new THREE.BoxGeometry(0.05, 0.04, 0.02),
  arm: new THREE.CapsuleGeometry(0.06, 0.26, 5, 12),
  hand: new THREE.SphereGeometry(0.06, 10, 8),
  band: new THREE.CylinderGeometry(0.068, 0.068, 0.06, 10, 1, true),
  head: new THREE.SphereGeometry(0.112, 16, 12),
  eye: new THREE.SphereGeometry(0.014, 6, 5),
  helmet: new THREE.SphereGeometry(0.16, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2),
  brim: new THREE.CylinderGeometry(0.185, 0.19, 0.022, 20),
  hband: new THREE.TorusGeometry(0.157, 0.02, 6, 20),
  capCrown: new THREE.CylinderGeometry(0.152, 0.122, 0.1, 18),
  capBand: new THREE.CylinderGeometry(0.126, 0.126, 0.042, 18),
  visor: new THREE.CylinderGeometry(0.13, 0.13, 0.016, 16, 1, false, -Math.PI / 2, Math.PI),
  skirt: new THREE.CylinderGeometry(0.155, 0.235, 0.36, 16, 1, true),
  epaulet: new THREE.BoxGeometry(0.11, 0.03, 0.12),
  boonie: new THREE.CylinderGeometry(0.118, 0.142, 0.11, 16),
  wideBrim: new THREE.CylinderGeometry(0.25, 0.27, 0.018, 22),
  beret: new THREE.SphereGeometry(0.16, 16, 10),
  scarf: new THREE.TorusGeometry(0.1, 0.034, 8, 18),
  lens: new THREE.TorusGeometry(0.03, 0.008, 6, 14),
  radio: new THREE.BoxGeometry(0.25, 0.29, 0.13),
  whip: new THREE.CylinderGeometry(0.006, 0.009, 0.66, 5),
  roll: new THREE.CylinderGeometry(0.06, 0.06, 0.28, 10),
  satchel: new THREE.BoxGeometry(0.17, 0.14, 0.06),
  strap: new THREE.BoxGeometry(0.03, 0.5, 0.012),
  hardHat: new THREE.SphereGeometry(0.158, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2),
  ridge: new THREE.BoxGeometry(0.036, 0.03, 0.3),
  goggle: new THREE.CylinderGeometry(0.034, 0.034, 0.04, 10),
  pouch: new THREE.BoxGeometry(0.075, 0.085, 0.05),
  rifle: new THREE.BoxGeometry(0.04, 0.56, 0.035),
  pack: new THREE.BoxGeometry(0.2, 0.22, 0.1),
  bino: new THREE.CylinderGeometry(0.035, 0.035, 0.12, 8),
  clip: new THREE.BoxGeometry(0.16, 0.2, 0.015),
  stick: new THREE.CylinderGeometry(0.012, 0.012, 0.5, 6),
  stamp: new THREE.CylinderGeometry(0.05, 0.05, 0.12, 10),
  wrench: new THREE.BoxGeometry(0.028, 0.3, 0.02),
  wrenchHead: new THREE.TorusGeometry(0.045, 0.016, 6, 12, Math.PI * 1.5),
  hit: new THREE.CylinderGeometry(0.38, 0.38, 1.4, 8),
};
const UNIFORM = { strategist: 0x8e8757, auditor: 0x6f7c69, scout: 0x92a262, analyst: 0x71894f, writer: 0xa69672, engineer: 0x8e7a57, other: 0x6f9a48 };
const uniformMats = new Map();
function uniformMat(hex) {
  if (!uniformMats.has(hex)) uniformMats.set(hex, new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.48, clearcoat: 0.3, clearcoatRoughness: 0.5 }));
  return uniformMats.get(hex);
}
// a slim chamfered foot under each base, painted a deeper tone of its enamel
const FIG_BASE_BEVEL = new THREE.CylinderGeometry(0.332, 0.346, 0.022, 40);
/** A thin painted waterline that follows a hull outline, standing just proud of its bevelled sides. */
function hullStripe(shape, rx, y, color) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.022, bevelEnabled: true, bevelThickness: 0, bevelSize: 0.037, bevelSegments: 1 });
  geo.rotateX(rx); geo.computeBoundingBox(); geo.translate(0, y - geo.boundingBox.min.y, 0);
  return mesh(geo, mat(color, { roughness: 0.5 }), { cast: false });
}
const SKIN =new THREE.MeshStandardMaterial({ color: 0xd7a57f, roughness: 0.6 });
const BOOT = new THREE.MeshStandardMaterial({ color: 0x2b2621, roughness: 0.45 });
const BRASS = new THREE.MeshStandardMaterial({ color: 0xc9a04a, roughness: 0.3, metalness: 0.7 });
const WEBBING = new THREE.MeshStandardMaterial({ color: 0xe9e3d3, roughness: 0.55 });
const INK = new THREE.MeshStandardMaterial({ color: 0x1d1b18, roughness: 0.5 });
const LEATHER = new THREE.MeshStandardMaterial({ color: 0x5b3d24, roughness: 0.6 });
const PLASTIC_COOL = new THREE.MeshPhysicalMaterial({ color: C.plasticCool, roughness: 0.55, clearcoat: 0.15 });
const HIT = new THREE.MeshBasicMaterial({ visible: false });
const homeMat = new WeakMap();   // mesh -> its painted material, while the figure is greyed out

function hashSeed(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

/* Idle life. A figure with nothing to do still keeps busy at its post: breathes, looks about,
   shifts its weight, checks its notes, rubs its hands. Each runs on its own clock (seeded), so the
   squad never moves in step. Small amplitudes only; none under reduced motion. */
const REDUCED = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)");
const bump = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x) ** 2);   // 0 → 1 → 0, soft at both ends
function idle(J, t, s) {
  J.hx = Math.sin(t * 0.7 + s) * 0.05; J.hy = Math.sin(t * 0.4 + s) * 0.12;
  if (REDUCED && REDUCED.matches) return;
  J.tx = Math.sin(t * 1.7 + s) * 0.025;                                     // breathing
  const si = Math.floor(s * 997), period = 9 + (si % 6), k = (t + s * 3.1) / period, n = Math.floor(k), ph = k - n;
  const e = bump((ph - 0.12) / 0.5);                                         // the chore takes half the cycle
  if (!e) return;
  switch ((n * 7 + si) % 5) {
    case 0: J.hy += Math.sin(ph * 9) * 0.55 * e; J.hx -= 0.08 * e; break;                         // looks about
    case 1: J.tz = Math.sin(ph * 6) * 0.09 * e; J.llx = 0.12 * e; J.rlx = -0.05 * e; break;        // shifts its weight
    case 2: J.lx = -1.05 * e; J.lz = 0.12 - 0.2 * e; J.hx += 0.32 * e; J.hy -= 0.15 * e; break;     // checks its notes
    case 3: { const r = Math.sin(t * 9 + s) * 0.08; J.lx = (-0.6 + r) * e; J.rx = (-0.6 - r) * e; J.lz = 0.12 - 0.3 * e; J.rz = -0.12 + 0.3 * e; J.hx += 0.12 * e; break; }   // rubs its hands
    default: J.rx = -0.35 * e; J.rz = -0.12 - 0.25 * e; J.tz = -0.04 * e;                            // hand on hip, at ease
  }
}

export class Figure {
  constructor(id, info) {
    this.id = id; this.info = info;
    this.group = new THREE.Group();
    this.pose = "stand"; this.prop = null;
    const r = rng(hashSeed(id)); this.seed = r() * 10;
    this.target = new THREE.Vector3(); this.facing = 0; this.speed = 3.2; this.moving = false;
    const kit = ["strategist", "auditor", "scout", "analyst", "writer", "engineer"].includes(info.avatar) ? info.avatar
      : ["strategist", "auditor", "scout", "analyst", "writer", "engineer"].includes(info.role) ? info.role : "other";
    this.kit = kit;
    const roleMat = new THREE.MeshStandardMaterial({ color: info.color, roughness: 0.5 });
    this.roleMat = roleMat;
    // the theatre dresses the uniform: snow smocks up the mountain, navy blue aboard ship
    // each miniature is hand-mixed: a seeded step lighter or darker, same hue, so the role colour still reads
    const shade = 0.88 + (hashSeed(id + "/paint") % 9) * 0.03;
    const U = uniformMat(new THREE.Color(info.theater === "mountain" ? 0xdfe2dc : info.theater === "sea" ? 0x35506f : UNIFORM[kit]).multiplyScalar(shade).getHex());
    this.theater = info.theater || "land";
    const g = this.group;
    const add = (parent, geo, m, o) => { const x = mesh(geo, m, o); parent.add(x); return x; };
    const enamel = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(info.color).lerp(new THREE.Color(0x1b1d1a), 0.38), roughness: 0.32, clearcoat: 0.6 });
    this.baseMesh = add(g, FG.base, enamel, { y: 0.03, receive: true });
    add(g, FIG_BASE_BEVEL, new THREE.MeshPhysicalMaterial({ color: enamel.color.clone().multiplyScalar(0.55), roughness: 0.4, clearcoat: 0.45 }), { y: 0.011, receive: true });
    add(g, FG.baseRim, BRASS, { y: 0.06, rx: Math.PI / 2, cast: false });
    const body = new THREE.Group(); body.position.y = 0.52; g.add(body); this.body = body;
    this.legs = [-1, 1].map((s) => {
      const hip = new THREE.Group(); hip.position.set(s * 0.085, 0, 0); body.add(hip);
      add(hip, FG.leg, U, { y: -0.22 });
      add(hip, FG.boot, BOOT, { y: -0.43, z: 0.03 });
      return hip;
    });
    const torso = new THREE.Group(); body.add(torso); this.torso = torso;
    add(torso, FG.torso, U, { y: 0.2, sz: 0.72 });
    add(torso, FG.belt, LEATHER, { y: 0.06, sz: 0.74 });
    add(torso, FG.buckle, BRASS, { y: 0.06, z: 0.115 });
    this.arms = [-1, 1].map((s) => {
      const sh = new THREE.Group(); sh.position.set(s * 0.19, 0.36, 0); torso.add(sh);
      add(sh, FG.arm, U, { y: -0.17 });
      add(sh, FG.hand, SKIN, { y: -0.34 });
      if (s < 0) add(sh, FG.band, roleMat, { y: -0.08 });
      return sh;
    });
    const head = new THREE.Group(); head.position.y = 0.52; torso.add(head); this.head = head;
    add(head, FG.head, SKIN, {});
    for (const s of [-1, 1]) add(head, FG.eye, INK, { x: s * 0.038, y: 0.015, z: 0.104, cast: false });
    // ---- the kit
    if (kit === "strategist") {
      add(torso, FG.skirt, U, { y: -0.1, sz: 0.8 });
      for (const s of [-1, 1]) add(torso, FG.epaulet, BRASS, { x: s * 0.17, y: 0.355 });
      add(torso, FG.scarf, roleMat, { y: 0.4, rx: Math.PI / 2, sx: 0.95, sy: 0.85 });
      add(head, FG.capCrown, U, { y: 0.1 });
      add(head, FG.capBand, roleMat, { y: 0.065 });
      add(head, FG.visor, INK, { y: 0.045, z: 0.02, rx: 0.12 });
      add(head, G.box, BRASS, { y: 0.11, z: 0.142, sx: 0.06, sy: 0.06, sz: 0.02, rz: Math.PI / 4 });
      add(head, G.box, INK, { y: -0.035, z: 0.1, sx: 0.07, sy: 0.016, sz: 0.02, cast: false });   // moustache
    } else if (kit === "auditor") {
      add(head, FG.helmet, U, { y: 0.02 });
      add(head, FG.brim, U, { y: 0.02 });
      add(head, FG.hband, roleMat, { y: 0.07, rx: Math.PI / 2, sz: 2.2 });
      add(torso, FG.strap, WEBBING, { y: 0.22, z: 0.1, rz: 0.62, rx: -0.1 });
      add(torso, FG.strap, WEBBING, { y: 0.22, z: -0.1, rz: 0.62, rx: 0.1 });
      add(torso, FG.belt, WEBBING, { y: 0.06, sx: 1.03, sy: 0.9, sz: 0.77 });
      add(torso, FG.pouch, WEBBING, { x: 0.1, y: 0.02, z: 0.1 });
    } else if (kit === "scout") {
      add(head, FG.boonie, U, { y: 0.09 });
      add(head, FG.wideBrim, U, { y: 0.045, rx: 0.08 });
      add(head, FG.capBand, roleMat, { y: 0.075, sx: 1.12, sz: 1.12, sy: 0.6 });
      add(torso, FG.scarf, roleMat, { y: 0.4, rx: Math.PI / 2 });
      add(torso, FG.pack, U, { y: 0.24, z: -0.13 });
      add(torso, FG.roll, LEATHER, { y: 0.39, z: -0.15, rz: Math.PI / 2 });
      add(torso, FG.bino, INK, { x: -0.035, y: 0.25, z: 0.12, rx: Math.PI / 2, sy: 0.7 });
      add(torso, FG.bino, INK, { x: 0.035, y: 0.25, z: 0.12, rx: Math.PI / 2, sy: 0.7 });
    } else if (kit === "analyst") {
      add(head, FG.beret, roleMat, { y: 0.085, x: -0.02, sy: 0.36, rz: 0.22 });
      add(head, G.sphere, BRASS, { x: 0.11, y: 0.1, sx: 0.03, sy: 0.03, sz: 0.03, cast: false });
      for (const s of [-1, 1]) add(head, FG.lens, BRASS, { x: s * 0.042, y: 0.015, z: 0.108, cast: false });
      add(torso, FG.radio, U, { y: 0.22, z: -0.15 });
      add(torso, G.box, INK, { y: 0.28, z: -0.08, sx: 0.12, sy: 0.05, sz: 0.012, cast: false });
      add(torso, FG.whip, INK, { x: 0.08, y: 0.62, z: -0.17, rz: -0.08 });
      add(torso, G.sphere, roleMat, { x: 0.106, y: 0.95, z: -0.17, sx: 0.035, sy: 0.035, sz: 0.035, cast: false });
    } else if (kit === "writer") {
      add(head, G.box, roleMat, { y: 0.1, sx: 0.17, sy: 0.085, sz: 0.27, rz: 0.12 });
      add(head, G.box, U, { y: 0.06, sx: 0.2, sy: 0.03, sz: 0.27, rz: 0.12 });
      add(head, G.cyl8, BRASS, { x: 0.12, y: 0.04, z: 0.02, rx: 0.3, sx: 0.016, sy: 0.16, sz: 0.016, cast: false });  // pencil
      add(torso, FG.strap, LEATHER, { y: 0.2, z: 0.1, rz: -0.6 });
      add(torso, FG.satchel, LEATHER, { x: 0.17, y: -0.02, z: 0.04, rz: 0.1 });
      add(torso, G.box, roleMat, { x: 0.17, y: 0.04, z: 0.075, sx: 0.17, sy: 0.05, sz: 0.012, rz: 0.1, cast: false });
      add(torso, FG.scarf, U, { y: 0.4, rx: Math.PI / 2, sx: 0.9, sy: 0.9 });
    } else if (kit === "engineer") {
      add(head, FG.hardHat, roleMat, { y: 0.02 });
      add(head, FG.ridge, roleMat, { y: 0.17 });
      add(head, FG.brim, roleMat, { y: 0.02, sx: 1.08, sz: 1.08 });
      for (const s of [-1, 1]) add(head, FG.goggle, INK, { x: s * 0.05, y: 0.1, z: 0.13, rx: Math.PI / 2 - 0.4, cast: false });
      add(head, G.box, LEATHER, { y: 0.1, z: 0.1, sx: 0.2, sy: 0.02, sz: 0.06, rx: -0.4, cast: false });
      for (const s of [-1, 1]) add(torso, FG.pouch, LEATHER, { x: s * 0.13, y: 0.03, z: 0.08, ry: s * 0.4 });
      add(torso, FG.pack, U, { y: 0.24, z: -0.13, sx: 1.1 });
    } else {
      add(head, FG.helmet, U, { y: 0.02 });
      add(head, FG.brim, U, { y: 0.02 });
      add(head, FG.hband, roleMat, { y: 0.055, rx: Math.PI / 2 });
      add(torso, FG.pack, U, { y: 0.24, z: -0.13 });
    }
    if (this.theater === "mountain") {
      // skis and an ice axe on the pack
      for (const sx of [-0.045, 0.045]) add(torso, G.box, sx < 0 ? roleMat : WEBBING, { x: sx, y: 0.3, z: -0.2, sx: 0.035, sy: 0.82, sz: 0.012, rz: 0.05 });
      add(torso, G.box, INK, { x: 0.12, y: 0.12, z: -0.17, sx: 0.016, sy: 0.32, sz: 0.016, rz: -0.35 });
    } else if (this.theater === "sea") {
      // a sailor's collar and a life jacket strap
      add(torso, G.box, WEBBING, { y: 0.36, z: -0.1, sx: 0.27, sy: 0.15, sz: 0.02, rx: 0.25 });
      add(torso, G.box, roleMat, { y: 0.33, z: -0.112, sx: 0.27, sy: 0.018, sz: 0.012, rx: 0.25, cast: false });
    }
    // seeded variety within a role: a slung rifle for some, height for all
    if (kit !== "strategist" && kit !== "analyst" && this.theater !== "mountain" && r() < 0.5) add(torso, FG.rifle, INK, { x: -0.05, y: 0.2, z: -0.2, rz: 0.5 });
    this.size = 0.96 + r() * 0.08; g.scale.setScalar(this.size);
    // everything that moves together is drawn together; the role's colour stays a part of its own
    for (const joint of [g, ...this.legs, torso, ...this.arms, head]) {
      const parts = joint.children.filter((o) => o.isMesh && o !== this.baseMesh);
      fuse(joint, parts.filter((o) => o.material !== roleMat));
      const band = fuse(joint, parts.filter((o) => o.material === roleMat), roleMat); if (band && joint !== head) band.castShadow = false;
    }
    this.baseMesh.receiveShadow = true;
    g.add(contact(1.0, 1.0, { y: 0.008, strength: 0.45 }));
    // hand props
    this.props = {
      bino: new THREE.Group(), clip: mesh(FG.clip, WEBBING, { y: -0.36, z: 0.08, rx: -0.4 }),
      stick: mesh(FG.stick, LEATHER, { y: -0.55 }), stamp: new THREE.Group(), wrench: new THREE.Group(),
    };
    this.props.bino.add(mesh(FG.bino, INK, { x: -0.04, rx: Math.PI / 2 })); this.props.bino.add(mesh(FG.bino, INK, { x: 0.04, rx: Math.PI / 2 }));
    this.props.bino.position.set(0, 0, 0.14);
    this.props.stamp.add(mesh(FG.stamp, LEATHER, { y: -0.42 })); this.props.stamp.add(mesh(G.box, mat(C.heat), { y: -0.49, sx: 0.14, sy: 0.03, sz: 0.1 }));
    this.props.wrench.add(mesh(FG.wrench, BRASS, { y: -0.45, z: 0.04 })); this.props.wrench.add(mesh(FG.wrenchHead, BRASS, { y: -0.62, z: 0.04 }));
    // Only a plain id on userData: Object3D.clone() JSON-copies userData, so no object references here.
    const hit = new THREE.Mesh(FG.hit, HIT); hit.position.y = 0.7; hit.userData.figureId = id; g.add(hit); this.hit = hit;
        this.cool = false;
    this.j = { lx: 0, rx: 0, lz: 0.1, rz: -0.1, llx: 0, rlx: 0, tx: 0, tz: 0, hx: 0, hy: 0, roll: 0, lift: 0 };
  }

  setCool(on) {
    if (this.cool === on) return; this.cool = on;
    const swap = (o) => {
      if (!o.isMesh || o === this.hit || o === this.baseMesh || o.userData.contact) return;
      if (on) { if (!homeMat.has(o)) homeMat.set(o, o.material); o.material = PLASTIC_COOL; }
      else if (homeMat.has(o)) { o.material = homeMat.get(o); homeMat.delete(o); }
    };
    this.group.traverse(swap);
    Object.values(this.props).forEach((p) => p.traverse(swap));
  }
  setProp(name) {
    for (const p of Object.values(this.props)) p.parent && p.parent.remove(p);
    this.prop = name;
    if (name === "bino") this.head.add(this.props.bino);
    else if (name === "clip") this.arms[0].add(this.props.clip);
    else if (name === "stick") this.arms[1].add(this.props.stick);
    else if (name === "stamp") this.arms[1].add(this.props.stamp);
    else if (name === "wrench") this.arms[1].add(this.props.wrench);
  }
  setPose(p) { this.pose = p; this.poseAt = performance.now() / 1000; }
  place(x, y, z) { this.group.position.set(x, y, z); this.target.set(x, y, z); }
  moveTo(x, y, z) { this.target.set(x, y, z); }
  faceToward(x, z) { this.facing = Math.atan2(x - this.group.position.x, z - this.group.position.z); }

  targets(t) {
    const s = this.seed, P = this.pose, J = { lx: 0, rx: 0, lz: 0.12, rz: -0.12, llx: 0, rlx: 0, tx: 0, tz: 0, hx: 0, hy: 0, roll: 0, lift: 0 };
    const walk = this.moving;
    if (walk || P === "dash") {
      const f = P === "dash" ? 14 : 10, a = P === "dash" ? 0.9 : 0.55, w = Math.sin(t * f + s);
      J.llx = w * a; J.rlx = -w * a; J.lx = -w * a * 0.9; J.rx = w * a * 0.9;
      J.tx = P === "dash" ? 0.35 : 0.06; J.lift = Math.abs(Math.cos(t * f + s)) * 0.04;
    }
    if (!walk) switch (P) {
      case "work": J.tx = 0.18; J.rx = -1.15 + Math.sin(t * 11 + s) * 0.22; J.lx = -0.75 + Math.cos(t * 9 + s) * 0.12; J.hx = 0.2; break;
      case "look": J.rx = -2.3; J.lx = -2.3; J.rz = 0.45; J.lz = -0.45; J.hx = -0.1; break;
      case "point": J.rx = -1.65; J.rz = -0.15; J.lx = -0.25; J.lz = 0.65; J.tz = -0.05; J.hy = -0.25; J.llx = 0.25; J.rlx = -0.18; break;
      case "raise": J.rx = -3.05 + Math.sin(t * 6) * 0.06; J.rz = -0.1; J.hx = -0.25; J.tz = 0.08; break;
      case "fist": J.rx = -2.75; J.rz = -0.35; J.lx = 0.35; J.lz = 0.35; J.tx = -0.18; J.hx = -0.3; J.llx = 0.35; J.rlx = -0.25; break;
      case "slam": { const k = Math.max(0, Math.sin(t * 6.5)); J.rx = -2.9 + k * 2.3; J.tx = 0.1 + k * 0.3; J.lx = -0.4; J.lz = 0.4; J.llx = 0.3; J.rlx = -0.3; break; }
      case "salute": J.rx = -2.25; J.rz = -0.95; J.lz = 0.05; J.hx = -0.05; break;
      case "knocked": J.roll = 1.45; J.rx = -2.6; J.lx = 0.6; J.llx = 0.5; J.rlx = -0.4; J.lift = 0.15; break;
      case "hero": J.rx = -1.95; J.rz = -0.2; J.lx = 0.3; J.lz = 0.55; J.tx = -0.12; J.hx = -0.15; J.hy = -0.2; J.llx = 0.42; J.rlx = -0.3; break;
      default: idle(J, t, s);
    }
    return J;
  }

  update(dt, t) {
    const g = this.group, d = new THREE.Vector3().subVectors(this.target, g.position); d.y = 0;
    const dist = d.length(), sp = (this.pose === "dash" ? this.speed * 1.6 : this.speed) * dt;
    this.moving = dist > 0.02 && this.pose !== "knocked";
    if (this.moving) {
      g.position.addScaledVector(d.normalize(), Math.min(sp, dist));
      this.facing = Math.atan2(d.x, d.z);
    }
    g.position.y = damp(g.position.y, this.target.y, 10, dt);
    let df = this.facing - g.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
    g.rotation.y += df * (1 - Math.exp(-10 * dt));
    const T = this.targets(t), J = this.j, k = this.pose === "knocked" ? 14 : 12;
    for (const key in T) J[key] = damp(J[key], T[key], k, dt);
    this.applyJoints();
  }
  applyJoints() {
    const J = this.j;
    this.legs[0].rotation.x = J.llx; this.legs[1].rotation.x = J.rlx;
    this.arms[0].rotation.set(J.lx, 0, -J.lz); this.arms[1].rotation.set(J.rx, 0, -J.rz);
    this.torso.rotation.set(J.tx, 0, J.tz);
    this.head.rotation.set(J.hx, J.hy, 0);
    this.body.rotation.z = J.roll; this.body.position.y = 0.52 + J.lift - J.roll * 0.26;
  }
  /** Runs fn with the figure held in a pose (for portraits), then puts it back as it was. */
  withPose(p, fn) {
    const keep = { pose: this.pose, poseAt: this.poseAt, j: { ...this.j }, moving: this.moving };
    this.pose = p; this.moving = false; this.j = this.targets(performance.now() / 1000); this.applyJoints();
    try { return fn(); } finally { Object.assign(this, keep); this.applyJoints(); }
  }
}

// ------------------------------------------------------------------ layout
/** Posts in world units. Board x ∈ [-16,16], z ∈ [-9,11.4] (z grows toward the viewer).
 *  Workers go to a theatre that suits the job: scouts and engineers up the mountain,
 *  analysts aboard the warship in the bay, writers and the rest on the plain. */
export const SLOTS = {
  mountain: [{ x: -6.2, z: -4.3, r: 2.0 }, { x: -0.4, z: -3.8, r: 1.9 }],
  sea: [{ x: 8.0, z: 9.0, r: 2.4 }],
  land: [{ x: -3.6, z: 3.9 }, { x: -0.3, z: 4.5 }, { x: -4.4, z: 6.4 }, { x: -9.2, z: 7.4, yard: true }],   // the last one is where the trucks park
};
const PREFER = { scout: ["mountain", "land", "sea"], engineer: ["mountain", "land", "sea"], analyst: ["sea", "land", "mountain"] };
export function layoutPosts(workers) {
  const posts = {
    strategist: { kind: "hq", theater: "land", x: -11.4, z: -1.2, y: 1.0, r: 3.1 },
    auditor: { kind: "audit", theater: "land", x: 11.0, z: -4.2, y: 1.0, r: 3.0 },
    depot: { kind: "depot", theater: "land", x: -12.0, z: 6.4, y: 0, r: 2.8 },
    delivery: { kind: "delivery", theater: "land", x: 10.9, z: 2.7, y: 0.45, r: 2.2 },
  };
  const free = { mountain: [...SLOTS.mountain], sea: [...SLOTS.sea], land: [...SLOTS.land] };
  const many = workers.length >= 5;
  workers.slice(0, 7).forEach((w) => {
    const kind = ["scout", "analyst", "writer", "engineer"].includes(w.avatar) ? w.avatar : "desk";
    const order = PREFER[kind] || ["land", "mountain", "sea"];
    const theater = order.find((t) => free[t].length);
    if (!theater) return;
    const s = free[theater].shift();
    if (theater === "sea") posts[w.role] = { kind: "ship", job: kind, theater, x: s.x, z: s.z, y: SEA_LEVEL + 0.42, r: s.r };
    else posts[w.role] = { kind, theater, x: s.x, z: s.z, y: theater === "mountain" ? 1.8 : 0.14, r: s.r || (many ? 2.3 : 2.6) };
    if (s.yard) posts.depot.full = true;
  });
  return posts;
}

// ------------------------------------------------------------------ the table
/** One renderer for the life of the page: the next mission lays its board on the same canvas, so no graphics
 *  context, shader or shared shape is made twice. */
let studioKit = null;
function takeStudio() {
  if (studioKit && studioKit.renderer.getContext().isContextLost()) dropStudio();
  if (studioKit) return studioKit;
  softShadows();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
  return (studioKit = { renderer, room: studio(renderer), ratio: 0 });
}
function dropStudio() { if (!studioKit) return; easel = null; try { studioKit.renderer.dispose(); } catch (e) { /* already lost */ } studioKit = null; }

export function createTable(host, { roster = [], onPick, onHover, onLost, insets: room0 = null } = {}) {
  const kit = takeStudio(), { renderer } = kit; let { room } = kit;
  const sharpest = () => Math.min(2, window.devicePixelRatio || 1);
  // a machine that cannot keep up gets fewer pixels, not fewer frames
  let screenRatio = window.devicePixelRatio || 1, ratio = Math.min(kit.ratio || 2, sharpest()), slow = 0, seen = 0, tried = false, tuned = false;
  renderer.setPixelRatio(ratio);
  host.appendChild(renderer.domElement);
  const untie = new AbortController(), listen = (type, fn, opts = {}) => renderer.domElement.addEventListener(type, fn, { ...opts, signal: untie.signal });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 16 / 9, 1, 400);
  const view = { tx: 0.4, tz: 0.6, dist: 39, az: 0.0, el: 0.8, goal: null };
  // HUD chrome floating over the stage (CSS px): the overview fits the board into what is left.
  // framing: "overview" (the whole board, refitted on resize), "focus" (on a soldier) or "user" (wherever the hand left it).
  let framing = "overview";
  // `aside` is room an open panel takes on the left: the board glides over, but keeps the proportions it has without it
  let insets = { top: 0, right: 0, bottom: 0, left: 0, ...room0 }, aside = 0, laidOut = false;
  const room4 = () => ({ ...insets, left: insets.left + aside });
  // Portrait stages turn the board a quarter so its long side runs down the screen, seen from higher up.
  // The board also stretches to the room it has: when the free area is taller than the board looks, the
  // eye climbs a little and the ground is drawn out along the screen's vertical (see `span`).
  const EL_TALL = 1.02, EL_WIDE = 0.78, SPAN_MAX = 2.4;
  let plain = 0.74, fitted = 0.74;         // the overview's eye height, before and after it is fitted
  const near0 = () => (upright ? 0.74 : 0.6);          // close-ups: down among the soldiers
  // How far the ground is drawn out along each board axis: `now` is on screen, `goal` is eased to.
  // Board coordinates never change; everything that stands on the ground cancels the stretch (see `rigid`).
  const span = { x: 1, z: 1, goal: { x: 1, z: 1 } };
  // Turning between the two layouts is one timed quarter turn. The overview is fitted afresh on every frame
  // of it, so the whole board stays in view; `pads` are the insets as eased on screen.
  // The soldiers carry the story, so they are drawn larger than the scenery, more so where the board is small.
  const hero = { now: 1.22, goal: 1.22 };
  const TURN = 0.8;
  let upright = false, turn = null, pads = { ...insets }, settling = true, pace = 6;
  // What the camera is on in a close-up, how far it still is from there, and the view it goes back to afterwards.
  let subject = null, held = null, far = 57;
  const gone = { x: 0, z: 0, d: 0, e: 0, vx: 0, vz: 0, vd: 0, ve: 0 };
  const zoom = { to: 0, at: null, px: 0, py: 0 }, coast = { x: 0, z: 0 };
  // The hand turns the board like a model on a stand: `pitch` is how far the eye was moved off its usual height.
  const orbit = { vaz: 0, pitch: 0, held: false };
  const home = () => (upright ? -Math.PI / 2 : 0);
  const off = () => { const d = view.az - home(); return Math.atan2(Math.sin(d), Math.cos(d)); };     // turned away from the front, -PI..PI
  const eye = (base) => Math.max(0.3, Math.min(1.5, base + orbit.pitch));
  /** The usual eye height for how the board is framed now; by hand, the eye comes down as the camera comes in. */
  const usual = () => (framing === "overview" ? fitted : framing === "focus" ? near0() : near0() + (fitted - near0()) * sstep(18, far, view.dist));
  function faceFront() {
    const to = home(), from = to + off();                 // the short way round
    orbit.vaz = 0; settling = true;
    if (reducedMotion.matches) { view.az = to; orbit.pitch = 0; turn = null; } else turn = { from, to, t: 0, pitch: orbit.pitch };
  }
  // Seen from the side, the drawn-out ground eases back to its true proportions, so the board never looks tiny.
  let drawn = 1;
  const aim = () => {
    if (framing === "overview") { const c = Math.cos(off()); drawn = c * c; }
    return { x: 1 + (span.goal.x - 1) * drawn, z: 1 + (span.goal.z - 1) * drawn };
  };
  function orient(w, h) {
    const portrait = h > w * (upright ? 1.02 : 1.12);     // a little apart, so a drag along the edge does not flip back and forth
    const az = portrait ? -Math.PI / 2 : 0;  // HQ at the bottom, the work rising toward audit and the flag
    const turned = portrait !== upright; upright = portrait;
    if (!laidOut) view.az = az;
    else if (turned) faceFront();
    plain = portrait ? 0.9 : 0.74;           // upright boards sit in tall side panels: a lower eye keeps the relief
    hero.goal = portrait || w < 700 ? 1.5 : 1.22; if (!laidOut) { hero.now = hero.goal; setYaw(home()); }
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const at = (k) => (portrait ? { x: k, z: 1 } : { x: 1, z: k });
    // fit, see how much height is left over, climb or stretch by that much, fit again
    fitted = plain;
    let k = 1, room = overviewFit(at(1), insets, az, plain).room;
    if (room > 1) fitted = Math.min(portrait ? EL_TALL : EL_WIDE, Math.asin(Math.min(1, Math.sin(plain) * room)));
    for (let i = 0; i < 6 && room > 1; i++) {
      const left = overviewFit(at(k), insets, az, fitted).room / (portrait ? 1 : 1.2);     // a wide window may keep some dark room above the peaks
      if (Math.abs(left - 1) < 0.01) break;
      k = Math.min(SPAN_MAX, Math.max(1, k * left));
    }
    span.goal = at(k);
    if (!laidOut) { view.el = fitted; pads = { ...insets }; setSpan(span.goal.x, span.goal.z); }
  }
  const groundRight = () => [Math.cos(view.az), -Math.sin(view.az)];   // screen-right on the ground
  const groundAway = () => [-Math.sin(view.az), -Math.cos(view.az)];   // screen-up (away) on the ground

  // light: warm key with soft shadows, sky/sand fill, a cool rim from the right
  scene.add(new THREE.HemisphereLight(0xd3deee, 0x96805c, 0.8));    // a cooler sky fill, so shadows read slightly blue against the warm key
  const key = new THREE.DirectionalLight(0xffd7a4, 3.3);
  key.position.set(-16, 26, -6); key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -21, right: 21, top: 14, bottom: -14, near: 1, far: 80 });
  key.shadow.bias = -0.0005; key.shadow.normalBias = 0.03; key.shadow.radius = 1.5;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xbfd6ff, 0.6); rim.position.set(18, 10, 12); scene.add(rim);

  const r = rng(20261201);
  const world = new THREE.Group(); scene.add(world);

  // ---- a board that stretches while the things on it keep their shape
  // `world` carries the stretch, so terrain, water and roads draw out. Whatever stands on the board goes
  // in through put(): its own matrix takes the stretch back out, so only its place moves.
  const drawnOut = new THREE.Vector2(1, 1), still = new Batch(world);
  // Posts and soldiers face the viewer. When the board turns its long side upright, they turn with it.
  let yaw = 0;
  const round = (x, z, a = yaw) => [x * Math.cos(a) + z * Math.sin(a), z * Math.cos(a) - x * Math.sin(a)];
  const HOLD = [];                                    // posts: { x, z, r } around which places keep their distances
  /** Where a board point is drawn, still in board units: near a post it keeps its true distance from it. */
  function settle(x, z) {
    if (span.x === 1 && span.z === 1) return [x, z];
    let best = null, d = Infinity;
    for (const p of HOLD) { const q = Math.hypot(x - p.x, z - p.z) - p.r; if (q < d) { d = q; best = p; } }
    const k = best ? 1 - sstep(0, 0.9, d) : 0;
    return k ? [x - k * (1 - 1 / span.x) * (x - best.x), z - k * (1 - 1 / span.z) * (z - best.z)] : [x, z];
  }
  /** keep: an axis along which the thing is part of the ground (a bridge spans its river). at: moves its place. */
  function put(o, { keep = "", at = null } = {}) {
    o.updateMatrix = function () {
      THREE.Object3D.prototype.updateMatrix.call(this);
      if (this.parent !== world || (span.x === 1 && span.z === 1)) return;
      const e = this.matrix.elements;
      if (keep !== "x") { e[0] /= span.x; e[4] /= span.x; e[8] /= span.x; }
      if (keep !== "z") { e[2] /= span.z; e[6] /= span.z; e[10] /= span.z; }
      if (at) [e[12], e[14]] = at(e[12], e[14]);
    };
    world.add(o); polish(o, room.texture);
    return o;
  }
  /** put() for things that never move: they are handed to the batch once the table is laid. */
  const laid = [], fix = (o, foot = 0, dark = 0.4) => {
    put(o); laid.push(o);
    if (foot) {                                        // a soft shadow at its foot, lying along the slope
      const { x, z } = o.position, e = 0.25, h = (a, b) => ground.height(a, b), c = contact(foot, foot, { strength: dark }), on = o.position.y > 0.8 && ground.mountain(x, z) < 0.05;
      c.position.set(x, on ? o.position.y + 0.012 : h(x, z) + 0.03, z);
      if (!on) c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(h(x - e, z) - h(x + e, z), 2 * e, h(x, z - e) - h(x, z + e)).normalize());
      put(c); laid.push(c);
    }
    return o;
  };
  const heading = (t) => Math.atan2(t.x * span.x, t.z * span.z);   // yaw along a path as it is drawn
  // the frame grows in length only: rails keep their thickness, corners stay square
  const rails = [];
  const edge = (v, lo, hi, k) => (v > hi ? hi * k + v - hi : v < lo ? lo * k + v - lo : v * k);
  const railX = (v, k = span.x) => edge(v, -BOARD_W / 2, BOARD_W / 2, k), railZ = (v, k = span.z) => edge(v, Z0, Z1, k);
  /** Looking into the sun (only by hand, from behind): the water and the polished rails would wash out to white. */
  function shade() {
    const p = key.position, facing = -(Math.sin(view.az) * p.x + Math.cos(view.az) * p.z) / Math.hypot(p.x, p.z), g = sstep(0.4, 0.95, facing);
    for (const w of waters) w.uniforms.uGlare.value = g;
    for (const q of rails) q.m.material.roughness = q.rough + (0.85 - q.rough) * g;
  }
  function rail(m) {
    rails.push({ m, rough: m.material.roughness, x0: m.position.x - m.scale.x / 2, x1: m.position.x + m.scale.x / 2, z0: m.position.z - m.scale.z / 2, z1: m.position.z + m.scale.z / 2 });
    world.add(m); polish(m, room.texture);
  }
  const spanBox = (box, k) => new THREE.Box3(new THREE.Vector3(railX(box.min.x, k.x), box.min.y, railZ(box.min.z, k.z)), new THREE.Vector3(railX(box.max.x, k.x), box.max.y, railZ(box.max.z, k.z)));
  function setSpan(x, z) {
    for (const v of [framing === "user" ? view : null, held]) if (v) { v.tx *= x / span.x; v.tz *= z / span.z; }   // a view set by hand stays on its place
    span.x = x; span.z = z; world.scale.set(x, 1, z); drawnOut.set(x, z); still.stretch(x, z, yaw);
    for (const q of rails) {
      const x0 = railX(q.x0), x1 = railX(q.x1), z0 = railZ(q.z0), z1 = railZ(q.z1);
      q.m.position.x = (x0 + x1) / 2 / x; q.m.scale.x = (x1 - x0) / x;
      q.m.position.z = (z0 + z1) / 2 / z; q.m.scale.z = (z1 - z0) / z;
    }
    for (const w of waters) w.uniforms.uMouth.value.set(MOUTH[0] * x, (MOUTH[1] + 0.2) * z, 1);
    // the sun's shadow covers the longer board
    const c = key.shadow.camera, m = new THREE.Matrix4().lookAt(key.position, key.target.position, key.up).setPosition(key.position).invert(), v = new THREE.Vector3();
    Object.assign(c, { left: -21, right: 21, top: 14, bottom: -14, near: 1, far: 80 });
    if (x !== 1 || z !== 1) for (const cx of [-1, 1]) for (const cz of [Z0, Z1]) for (const cy of [-1, 3]) {
      v.set(cx * BOARD_W / 2 * x, cy, cz * z).applyMatrix4(m);
      c.left = Math.min(c.left, v.x); c.right = Math.max(c.right, v.x); c.bottom = Math.min(c.bottom, v.y); c.top = Math.max(c.top, v.y);
      c.near = Math.min(c.near, -v.z - 1); c.far = Math.max(c.far, -v.z + 1);
    }
    c.updateProjectionMatrix();
  }

  // posts first: the ground is shaped around them
  const workers = roster.filter((x) => x.role !== "strategist" && x.role !== "auditor");
  const posts = layoutPosts(workers);
  for (const p of Object.values(posts)) HOLD.push({ x: p.x, z: p.z, r: p.kind === "ship" ? 3.2 : ["hq", "audit"].includes(p.kind) ? 2.9 : p.r });
  const colorOf = (role) => (roster.find((x) => x.role === role) || {}).color || "#7b8794";
  // the river runs from a gorge beside the massif down to the bay
  const riverPts = [[5.0, -8.95], [4.6, -6.0], [5.7, -3.0], [4.9, 0.2], [5.5, 3.0], [4.8, 6.9]];
  const riverSamples = new THREE.CatmullRomCurve3(riverPts.map(([x, z]) => new THREE.Vector3(x, 0, z))).getSpacedPoints(160);
  const riverX = (z) => { let best = riverSamples[0]; for (const q of riverSamples) if (Math.abs(q.z - z) < Math.abs(best.z - z)) best = q; return best.x; };
  // where the river meets the sea: it widens into the estuary cut in the coast and its water runs out into the bay
  const MOUTH = [5.32, 4.55];
  const riverHW = (z) => 0.66 + sstep(2.6, MOUTH[1] + 0.6, z) * 0.5;
  const channel = (x, z) => { const hw = riverHW(z); return (1 - sstep(hw * 0.5, hw + 0.55, Math.abs(x - riverX(z)))) * (1 - sstep(MOUTH[1] + 0.8, MOUTH[1] + 2.0, z)); };
  const ground = makeGround(posts, riverX, channel);
  const waters = [];
  const solid = [];                                   // meshes couriers ride over (plateaus, ramps, bridges, pads, piers)

  // table frame (walnut, a brass inlay on the rails) + the sand board
  const W = BOARD_W, D = BOARD_D, CZ = BOARD_CZ;
  // a bar with rounded edges, one unit long: only its length ever changes, so the rounding stays round
  const bar = (() => {
    const q = roundedRectShape(0, 0, 1, 1, 0.055), g = new THREE.ExtrudeGeometry(q, { depth: 1, bevelEnabled: false, curveSegments: 5 });
    g.translate(0, 0, -0.5); return { z: g, x: g.clone().rotateY(Math.PI / 2) };
  })();
  rail(mesh(G.box, wood(0x3a2517, { roughness: 0.6 }), { y: -1.25, z: CZ, sx: W + 2.2, sy: 1.1, sz: D + 2.2, receive: true }));
  for (const [x, z, sx, sz, col] of [[0, Z0 - 0.6, W + 2.4, 1.2, 0x5b3a22], [0, Z1 + 0.6, W + 2.4, 1.2, 0x5f3d24], [-W / 2 - 0.6, CZ, 1.2, D, 0x56361f], [W / 2 + 0.6, CZ, 1.2, D, 0x593821]]) {
    const along = sx > sz ? "x" : "z";
    rail(mesh(bar[along], wood(col, { roughness: 0.36 }, along), { x, y: -0.17, z, sx, sy: 1.0, sz, receive: true }));   // each rail a touch different, like real boards
  }
  // inner moulding: a dark shadow line where the frame meets the sand, then a lighter raised lip
  for (const [o, w, h, m] of [[0.035, 0.07, 0.012, mat(0x22160d, { roughness: 0.9 })], [0.18, 0.22, 0.045, mat(0x765032, { roughness: 0.48 })]]) {
    const y = 0.33 + h / 2, opt = { y, sy: h, cast: false, receive: true };
    rail(mesh(G.box, m, { ...opt, z: Z0 - o, sx: W + 2 * o + w, sz: w }));
    rail(mesh(G.box, m, { ...opt, z: Z1 + o, sx: W + 2 * o + w, sz: w }));
    rail(mesh(G.box, m, { ...opt, x: -W / 2 - o, z: CZ, sx: w, sz: D + 2 * o + w }));
    rail(mesh(G.box, m, { ...opt, x: W / 2 + o, z: CZ, sx: w, sz: D + 2 * o + w }));
  }
  const inlay = mat(0xd2a650, { roughness: 0.24, metalness: 1 });
  for (const [x, z, sx, sz] of [[0, Z0 - 0.6, W + 1.25, 0.05], [0, Z1 + 0.6, W + 1.25, 0.05], [-W / 2 - 0.6, CZ, 0.05, D + 1.25], [W / 2 + 0.6, CZ, 0.05, D + 1.25]])
    rail(mesh(G.box, inlay, { x, y: 0.335, z, sx, sy: 0.012, sz, cast: false }));
  for (const sx of [-1, 1]) for (const z of [Z0 - 0.6, Z1 + 0.6])   // small square brass caps where the inlay lines meet
    rail(mesh(G.box, inlay, { x: sx * (W / 2 + 0.6), y: 0.342, z, sx: 0.34, sy: 0.024, sz: 0.34, cast: false }));
  put(plaque(Z1 + 1.205), { at: (x, z) => [x, railZ(z) / span.z] });
  const side = plaque(CZ); side.position.x = -W / 2 - 1.205; side.rotation.y = -Math.PI / 2;        // the edge that is nearest when the board stands upright
  put(side, { at: (x, z) => [railX(x) / span.x, z] });
  // it stands on a dark plinth, set back, and throws a soft shadow on the floor
  rail(mesh(G.box, mat(0x14100c, { roughness: 0.8 }), { y: -1.95, z: CZ, sx: W + 0.8, sy: 0.4, sz: D + 0.8, cast: false }));
  const floorShade = new THREE.Mesh(new THREE.PlaneGeometry(W + 13, D + 13), new THREE.MeshBasicMaterial({ map: footprintTexture(), transparent: true, depthWrite: false }));
  floorShade.rotation.x = -Math.PI / 2; floorShade.position.set(0.7, -2.14, CZ + 0.5); world.add(floorShade);
  // the lamp's pool on the floor around the table
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(W + 44, D + 44), new THREE.MeshBasicMaterial({ map: glowTexture(), color: 0x5a6654, transparent: true, depthWrite: false, opacity: 0.75, toneMapped: false }));
  pool.rotation.x = -Math.PI / 2; pool.position.set(-2, -2.16, CZ); pool.renderOrder = -2; floorShade.renderOrder = -1; world.add(pool);

  // the ground: sand and meadow on the plain; forest, rock strata and snow on the massif
  const cover = new Float32Array(257 * 165);            // snow
  const sandGeo = new THREE.PlaneGeometry(W, D, 256, 164); sandGeo.rotateX(-Math.PI / 2); sandGeo.translate(0, 0, CZ);
  {
    const p = sandGeo.attributes.position, mount = new Float32Array(p.count), sds = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      mount[i] = ground.mountain(x, z); sds[i] = coastDist(x, z);
      p.setY(i, ground.height(x, z));
    }
    sandGeo.computeVertexNormals();
    const nrm = sandGeo.attributes.normal, col = new Float32Array(p.count * 3), tmp = new THREE.Color(), rockC = new THREE.Color();
    const sand = new THREE.Color(C.sand), sandD = new THREE.Color(C.sandDark), wet = new THREE.Color(0xb49d76), bed = new THREE.Color(0x86a59a);
    const meadow = new THREE.Color(0x98a25c), forest = new THREE.Color(0x5c6d3f), alpine = new THREE.Color(0x8a9160), scree = new THREE.Color(0xa9a091);
    const rockA = new THREE.Color(0x918d86), rockB = new THREE.Color(0x5b5753), snowShade = new THREE.Color(0xb9c0c2);
    const GW = sandGeo.parameters.widthSegments + 1, GH = sandGeo.parameters.heightSegments + 1;   // vertex grid, for baked occlusion
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), n = ground.noise(x, z), m = mount[i], sd = sds[i], ny = nrm.getY(i);
      tmp.copy(sand).lerp(sandD, 0.5 + n * 0.35);
      if (sd > -1.2) {
        // damp sand creeps up the beach unevenly; a darker line where the last wave soaked in
        tmp.lerp(wet, sstep(-0.8 - n * 0.22, 0.35, sd) * 0.85);
        tmp.multiplyScalar(1 - 0.1 * sstep(-0.3, 0.08, sd) * (1 - sstep(0.25, 0.7, sd)));
        tmp.lerp(bed, sstep(0.35, 2.2, sd) * 0.7);
      }
      if (z > -9.2 && z < MOUTH[1] + 2) {
        const dr = Math.abs(x - riverX(z)), hw = riverHW(z);
        tmp.lerp(wet, (1 - sstep(hw - 0.1, hw + 0.9, dr)) * 0.75 * (1 - sstep(MOUTH[1] + 0.8, MOUTH[1] + 2.0, z)));
        tmp.lerp(bed, (1 - sstep(hw * 0.4, hw, dr)) * 0.6);
      }
      if (m > 0.02) {
        const n2 = fbm(x * 0.9, z * 0.9), n3 = fbm(x * 3.1, z * 3.1);
        tmp.lerp(meadow, sstep(0.02, 0.3, m) * 0.9);
        tmp.lerp(forest, sstep(0.35, 0.9, m) * (1 - sstep(1.7, 2.3, m)) * (0.65 + 0.3 * n3));
        tmp.lerp(alpine, sstep(1.7, 2.3, m) * 0.85);
        rockC.copy(rockA).lerp(rockB, (0.5 + 0.5 * Math.sin(m * 8.5 + n2 * 6)) * 0.75);       // strata
        const steep = sstep(0.84 + (n3 - 0.5) * 0.12, 0.58, ny) * sstep(0.3, 0.8, m);   // rock breaks through unevenly
        tmp.lerp(rockC, Math.max(steep, sstep(2.4, 3.0, m) * 0.8));
        tmp.lerp(scree, sstep(0.8, 0.62, ny) * sstep(1.2, 1.9, m) * 0.35 * n3);
        // snow lies where it can settle: thick on ledges and crests, thin on steep faces, a ragged edge
        const n4 = fbm(x * 5.3 + 11.0, z * 5.3 - 4.0), line = 2.25 + (n2 - 0.5) * 1.0 + (n4 - 0.5) * 0.4;
        const flat = sstep(0.4 + (n3 - 0.5) * 0.16, 0.76, ny);
        const snowK = sstep(line - 0.2, line + 0.42, m) * flat * (0.8 + 0.2 * sstep(0.3, 0.7, n4));
        cover[i] = snowK;
        tmp.lerp(snowShade, sstep(line + 0.1, line + 0.8, m) * (1 - snowK) * 0.6 * (0.7 + 0.3 * n4));    // dusted rock faces
      }
      {
        // baked occlusion: hollows, gullies and valley floors sit a little darker than the ground around them
        const gx = i % GW, gz = (i / GW) | 0, hc = p.getY(i);
        let around = 0, cnt = 0;
        for (const [ox, oz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
          const jx = gx + ox, jz = gz + oz;
          if (jx >= 0 && jx < GW && jz >= 0 && jz < GH) { around += p.getY(jz * GW + jx); cnt++; }
        }
        const cav = cnt ? around / cnt - hc : 0;
        tmp.multiplyScalar(1 - Math.min(0.2, Math.max(0, cav) * 0.9) + Math.min(0.03, Math.max(0, -cav) * 0.2));
      }
      col.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    sandGeo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  }
  world.add(mesh(sandGeo, groundMaterial(drawnOut), { cast: true, receive: true }));

  // the sea: one water sheet; the sea floor hides it on land
  const seaGeo = new THREE.PlaneGeometry(30, 16.6, 180, 100); seaGeo.rotateX(-Math.PI / 2); seaGeo.translate(2.0, 0, Z1 - 8.3);
  {
    const p = seaGeo.attributes.position, sd = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      p.setX(i, Math.min(p.getX(i), BOARD_W / 2 + 0.2));      // ends under the rail, also on a stretched board
      sd[i] = coastDist(p.getX(i), p.getZ(i));
    }
    seaGeo.setAttribute("sd", new THREE.BufferAttribute(sd, 1));
  }
  const sea = new THREE.Mesh(seaGeo, waterMaterial(false)); sea.position.y = SEA_LEVEL; sea.renderOrder = 2;
  world.add(sea); waters.push(sea.material);

  // plateaus under HQ and the checkpoint, each with a ramp down to the road; a headland under the flag
  const plat = (m) => { world.add(m); solid.push(m); return m; };
  const ramps = {};
  // a bank of earth: a crowned way up that ends in a rounded toe sinking into the sand, and two flanks
  const rampGeo = (() => {
    const p = [], idx = [], N = 14, M = 8;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= M; j++) {
      const u = i / N, v = (j / M) * 2 - 1, out = Math.abs(v) > 0.8, w = Math.min(1, Math.abs(v) / 0.8) * Math.sign(v);
      const half = 0.6 + 0.14 * u, y = 0.93 * (1 - u) ** 1.12 + 0.03 - 0.05 * u * u - 0.16 * w * w * u ** 3;
      p.push(-1.35 + 2.62 * u + 0.4 * (1 - w * w) * u ** 3, out ? -0.14 : y, out ? Math.sign(v) * (0.92 + 0.1 * u) : w * half);
      if (i < N && j < M) { const k = i * (M + 1) + j, d = k + M + 1; idx.push(k, k + 1, d, k + 1, d + 1, d); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  })();
  for (const [role, dx, dz] of [["strategist", 1, 0.25], ["auditor", -0.6, 0.8]]) {
    const p = posts[role], k = Math.hypot(dx, dz), ux = dx / k, uz = dz / k;
    plat(plateau(blobShape(p.x, p.z, 4.1, 4.0, r, 0.09), 0.86, r));
    const top = [p.x + ux * 3.7, p.z + uz * 3.7], bot = [p.x + ux * 6.1, p.z + uz * 6.1];
    plat(mesh(rampGeo, EARTH, { x: (top[0] + bot[0]) / 2, z: (top[1] + bot[1]) / 2, ry: Math.atan2(-uz, ux), receive: true }));
    ramps[role] = { top, bot, inner: [p.x + ux * 2.2, p.z + uz * 2.2] };
  }
  plat(plateau(blobShape(posts.delivery.x, posts.delivery.z, 2.6, 2.4, r, 0.12), 0.32, r));

  // river with banks and a plank bridge where the main road crosses
  const river = (() => {
    const pts = [...riverPts.slice(0, -1), [4.9, 6.4], [4.62, 7.6]];
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal");
    const n = 260, L = curve.getLength(), pos = [], uv = [], sdA = [], idx = [];
    let sM = L;
    for (let i = 0; i <= n; i++) { const q = curve.getPointAt(i / n); if (q.z >= MOUTH[1]) { sM = (i / n) * L; break; } }
    for (let i = 0; i <= n; i++) {
      const u = i / n, sAl = u * L, q = curve.getPointAt(u), t = curve.getTangentAt(u), nx = -t.z, nz = t.x;
      const hw = riverHW(q.z) * (1 + sstep(sM - 1, sM + 2.2, sAl) * 0.16) + 0.45;
      const y = -0.02 + (SEA_LEVEL + 0.012 + 0.02) * sstep(sM - 2.6, sM, sAl);
      for (const sd of [-1, 1]) { pos.push(q.x + nx * sd * hw, y, q.z + nz * sd * hw); uv.push(sd < 0 ? 0 : 1, sAl); sdA.push(coastDist(q.x + nx * sd * hw, q.z + nz * sd * hw)); }
      if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute("sd", new THREE.Float32BufferAttribute(sdA, 1)); geo.setIndex(idx); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, waterMaterial(true, { fade: [sM + 0.2, sM + 2.4] })); m.receiveShadow = true;
    return { mesh: m };
  })();
  river.mesh.renderOrder = 3; world.add(river.mesh); waters.push(river.mesh.material);
  setSpan(1, 1);                                       // tells the water where the mouth is
  for (const tz of [0.25]) {
    const bridge = new THREE.Group(); bridge.position.set(riverX(tz), 0.1, tz);
    for (let i = 0; i < 9; i++) bridge.add(mesh(G.box, mat(i % 2 ? C.woodLight : 0x7d5832, { roughness: 0.8 }), { x: -1.2 + i * 0.3, y: 0.06, sx: 0.27, sy: 0.08, sz: 1.3, receive: true }));
    for (const s of [-1, 1]) bridge.add(mesh(G.box, mat(C.wood), { y: 0.25, z: s * 0.62, sx: 2.8, sy: 0.06, sz: 0.06 }));
    put(bridge, { keep: "x" }); solid.push(bridge);
  }

  // ---- the network couriers use: one main road, a branch to every post, trails up the massif, a pier
  const ROAD = [ramps.strategist.bot, [-3.0, 0.2], [0.0, 0.2], [2.6, 0.2], [4.9, 0.25], ramps.auditor.bot];
  const PIER = { root: [2.1, 7.6], tip: [2.1, 9.8] };
  function gates(p) {
    if (p.kind === "hq") return [ramps.strategist.inner, ramps.strategist.top, ramps.strategist.bot];
    if (p.kind === "audit") return [ramps.auditor.inner, ramps.auditor.top, ramps.auditor.bot];
    if (p.kind === "delivery") return [[p.x - 1.3, p.z - 0.3], [8.6, 1.5], ramps.auditor.bot];
    if (p.kind === "depot") return [[p.x + 1.5, p.z - 0.7], [-8.6, 3.9], ramps.strategist.bot];
    if (p.kind === "ship") return [PIER.tip, PIER.root, [2.7, 4.6], [2.6, 0.2]];
    if (p.theater === "mountain") {
      // switchbacks down the slope to the road
      const x = p.x, z = p.z + p.r - 0.35;
      return [[x + 0.3, z - 0.15], [x + 1.9, z + 0.7], [x + 0.2, z + 1.5], [x + 1.8, z + 2.3], [x + 1.0, 0.2]];
    }
    return [[p.x + 0.6, p.z - (p.r - 0.35)], [p.x + 0.6, 0.2]];
  }
  const nearRoad = (q) => ROAD.reduce((bi, n, i) => (Math.hypot(n[0] - q[0], n[1] - q[1]) < Math.hypot(ROAD[bi][0] - q[0], ROAD[bi][1] - q[1]) ? i : bi), 0);
  function route(A, B) {
    const ga = gates(A), gb = gates(B);
    const ia = nearRoad(ga.at(-1)), ib = nearRoad(gb.at(-1));
    const mid = ia <= ib ? ROAD.slice(ia, ib + 1) : ROAD.slice(ib, ia + 1).reverse();
    const out = [];
    for (const q of [...ga, ...mid, ...gb.slice().reverse()]) if (!out.length || Math.hypot(q[0] - out.at(-1)[0], q[1] - out.at(-1)[1]) > 0.6) out.push(q);
    return out;
  }
  const lanes = [ROAD], worn = [[ROAD, 0.5, 0]];         // worn: the roads as the ground draws them (points, half width, mountain trail)

  const P = {};
  for (const [role, p] of Object.entries(posts)) {
    const g = new THREE.Group(); g.position.set(p.x, p.y, p.z); put(g);
    if (!["hq", "audit", "depot", "delivery", "ship"].includes(p.kind)) {
      // round plinth; up the mountain it is cut stone with a dusting of snow
      const alp = p.theater === "mountain";
      g.add(mesh(G.disc, mat(alp ? 0x9c958a : C.padEdge, { roughness: 0.9 }), { y: alp ? -0.3 : -0.07, sx: p.r * 2 + 0.25, sy: alp ? 0.6 : 0.14, sz: p.r * 2 + 0.25, receive: true }));
      const pad = mesh(G.disc, mat(alp ? 0xc9c5bb : 0xdccba6, { roughness: 0.95 }), { y: -0.02, sx: p.r * 2, sy: 0.08, sz: p.r * 2, receive: true, cast: false });
      g.add(pad); solid.push(pad);
      if (!alp) g.add(contact(p.r * 2 + 1.5, p.r * 2 + 1.5, { y: -0.1, strength: 0.5 }));
    }
    const post = buildPost(p.kind, colorOf(role), { job: p.job, theater: p.theater, full: p.full });
    g.add(post.group);
    P[role] = { ...p, role, group: g, parts: post.parts, state: {} };
    if (p.kind === "ship") P[role].dock = [p.x - 2.0, p.z + 1.15];
    const gt = gates(p);
    if (p.kind === "hq" || p.kind === "audit") continue;
    if (p.kind === "ship") { const land = gt.slice(1); worn.push([land, 0.46, 0]); lanes.push(land); continue; }
    const lane = [...gt, ROAD[nearRoad(gt.at(-1))]];
    worn.push(p.theater === "mountain" ? [lane, 0.33, 1] : [[[p.x, p.z], ...lane], 0.44, 0]);   // the road runs in under the pad
    lanes.push(lane);
  }

  // hulls darken the water around them
  const afloat = (o, w, d) => { const c = contact(w, d, { y: 0.035, strength: 0.55 }); c.renderOrder = 4; o.add(c); };
  // ---- the sea: a pier for the launch, the warship's anchorage, the harbour under the flag, a lighthouse
  const pier = new THREE.Group(); pier.position.set(PIER.root[0], 0.13, PIER.root[1] - 0.2);
  for (let i = 0; i < 10; i++) pier.add(mesh(G.box, mat(i % 2 ? C.woodLight : 0x7d5832, { roughness: 0.8 }), { z: i * 0.28, sx: 0.8, sy: 0.05, sz: 0.25, receive: true }));
  for (const [px, pz] of [[-0.36, 0.9], [0.36, 0.9], [-0.36, 2.4], [0.36, 2.4]]) pier.add(mesh(G.cyl8, mat(C.wood), { x: px, y: -0.3, z: pz, sx: 0.07, sy: 0.75, sz: 0.07 }));
  put(pier, { keep: "z" }); solid.push(pier);
  const boat = buildBoat(); boat.position.set(1.2, SEA_LEVEL, 9.5); boat.rotation.y = 1.3; put(boat); afloat(boat, 1.9, 0.75);
  const buoy = new THREE.Group(); buoy.position.set(4.4, SEA_LEVEL, 10.9);
  buoy.add(mesh(G.cyl, mat(0xc0392b, { roughness: 0.5 }), { y: 0.08, sx: 0.22, sy: 0.22, sz: 0.22 }));
  buoy.add(mesh(G.cyl, mat(0xf4efe2, { roughness: 0.5 }), { y: 0.24, sx: 0.16, sy: 0.12, sz: 0.16 }));
  buoy.add(mesh(G.cone4, mat(0xc0392b), { y: 0.38, sx: 0.12, sy: 0.16, sz: 0.12 }));
  put(buoy); afloat(buoy, 0.6, 0.6);
  const islet = new THREE.Group(); islet.position.set(-2.6, SEA_LEVEL, 10.5);
  islet.add(plateau(blobShape(0, 0, 1.15, 0.8, r, 0.25), 0.34, r));
  for (let i = 0; i < 5; i++) islet.add(rock(r, (r() - 0.5) * 1.8, 0.1, (r() - 0.5) * 1.0, 0.3 + r() * 0.3));
  const tower = new THREE.Group(); tower.position.set(0.15, 0.46, -0.1); islet.add(tower);
  for (let i = 0; i < 4; i++) tower.add(mesh(G.cyl, mat(i % 2 ? 0x2f5f74 : 0xf3efe4, { roughness: 0.55 }), { y: 0.2 + i * 0.36, sx: 0.46 - i * 0.05, sy: 0.36, sz: 0.46 - i * 0.05 }));
  tower.add(mesh(G.cyl, mat(0x2b2621), { y: 1.62, sx: 0.42, sy: 0.05, sz: 0.42 }));
  const lamp = mesh(G.cyl, new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffd98a, emissiveIntensity: 1.2, roughness: 0.3 }), { y: 1.78, sx: 0.24, sy: 0.26, sz: 0.24 });
  tower.add(lamp);
  tower.add(mesh(G.cone7, mat(0x2b2621), { y: 2.02, sx: 0.36, sy: 0.24, sz: 0.36 }));
  fix(islet);
  // the harbour: a jetty off the flag's headland, a dock crane, and the transport that carries the result out
  const DV = posts.delivery;
  const jetty = new THREE.Group(); jetty.position.set(DV.x + 2.2, 0.36, DV.z + 0.1);
  jetty.add(mesh(G.box, mat(0xa49b8b, { roughness: 0.9 }), { x: 0.55, y: -0.22, sx: 1.5, sy: 0.5, sz: 1.5, receive: true }));
  for (let i = 0; i < 3; i++) jetty.add(mesh(G.cyl8, mat(0x2b2621), { x: 1.18, y: 0.06, z: -0.55 + i * 0.55, sx: 0.09, sy: 0.12, sz: 0.09 }));
  jetty.add(crate(0.2, 0.03, -0.4, 0.7, 0.3)); jetty.add(crate(0.35, 0.03, 0.35, 0.6, -0.2));
  const crane = new THREE.Group(); crane.position.set(0.9, 0.03, 0.45); jetty.add(crane);
  crane.add(mesh(G.box, mat(0xd9a23a, { roughness: 0.5 }), { y: 0.8, sx: 0.16, sy: 1.6, sz: 0.16 }));
  crane.add(mesh(G.box, mat(0xd9a23a, { roughness: 0.5 }), { x: 0.45, y: 1.6, sx: 1.4, sy: 0.1, sz: 0.1 }));
  crane.add(mesh(G.cyl8, mat(0x2b2621), { x: 1.05, y: 1.3, sx: 0.015, sy: 0.6, sz: 0.015 }));
  crane.add(mesh(G.box, mat(C.canvasDark), { x: 1.05, y: 0.95, sx: 0.22, sy: 0.14, sz: 0.22 }));
  fix(jetty);
  const transport = buildTransport(); const TR_HOME = new THREE.Vector3(DV.x + 4.2, SEA_LEVEL, DV.z + 0.2);
  transport.position.copy(TR_HOME); put(transport, { at: (x, z) => {               // alongside the jetty while docked, then out to sea
    const k = 1 - sstep(0, 0.4, trip.u), jx = jetty.position.x, jz = jetty.position.z;
    return [x - k * (1 - 1 / span.x) * (x - jx), z - k * (1 - 1 / span.z) * (z - jz)];
  } });
  const trPath = new THREE.CatmullRomCurve3([[DV.x + 4.2, DV.z + 0.2], [DV.x + 4.25, DV.z + 3.6], [DV.x + 3.3, DV.z + 6.4], [DV.x + 2.0, DV.z + 8.9]].map(([x, z]) => new THREE.Vector3(x, SEA_LEVEL, z)));
  const trip = { u: 0 };
  // a patrol boat circling the warship, so the bay is never still
  const patrol = buildLaunch(0x9aa3ab, false); put(patrol.group, { at: settle }); afloat(patrol.group, 0.7, 1.5);
  const ship = Object.values(posts).find((p) => p.kind === "ship");
  const pc = ship ? [ship.x, ship.z] : [8, 9.2];
  const patrolPath = new THREE.CatmullRomCurve3(Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return new THREE.Vector3(pc[0] + Math.cos(a) * 4.4, SEA_LEVEL, pc[1] + Math.sin(a) * 1.9); }), true);

  // fill: lowland woods, pine forest up the slopes (snow-dusted near the line), rocks and scree, tufts
  const occupied = Object.values(P).map((p) => [p.x, p.z, p.kind === "ship" ? 3.2 : p.r + 0.6]);
  occupied.push([pier.position.x, PIER.root[1] + 1, 1.6], [jetty.position.x + 0.8, jetty.position.z, 1.4]);
  const laneD = (x, z) => { let d = Infinity; for (const ln of lanes) for (let i = 0; i < ln.length - 1; i++) { const [ax, az] = ln[i], [bx, bz] = ln[i + 1], dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t)); } return d; };
  const free = (x, z, pad = 0.5) => occupied.every(([ox, oz, or]) => Math.hypot(x - ox, z - oz) > or + pad)
    && Math.abs(x - riverX(z)) > 1.6 && coastDist(x, z, PLANTED) < -0.8 && laneD(x, z) > 0.75;
  const plant = (fn, tries, ok) => { for (let i = 0; i < tries; i++) { const x = -15.4 + r() * 30.8, z = -8.6 + r() * 19.4; if (free(x, z) && ok(x, z)) { fn(x, z, ground.height(x, z)); occupied.push([x, z, 0.45]); return; } } };
  const low = (x, z) => ground.mountain(x, z) < 0.12;
  const slope = (x, z) => { const e = 0.2, h = ground.height(x, z); return Math.hypot(ground.height(x + e, z) - h, ground.height(x, z + e) - h) / e; };
  for (let i = 0; i < 26; i++) plant((x, z, y) => fix(tree(r, x, y, z, 0.75 + r() * 0.5), 1.5), 30, low);
  for (let i = 0; i < 70; i++) plant((x, z, y) => fix(tree(r, x, y - 0.05, z, 0.42 + r() * 0.3, true, ground.mountain(x, z) > 1.75), 0.85), 60,
    (x, z) => { const m = ground.mountain(x, z); return m > 0.25 && m < 2.25 && slope(x, z) < 1.5; });
  for (let i = 0; i < 26; i++) plant((x, z, y) => fix(rock(r, x, y - 0.05, z, 0.35 + r() * 0.45), 0.8), 30, (x, z) => { const m = ground.mountain(x, z); return m > 0.6 && m < 2.6; });
  for (let i = 0; i < 10; i++) plant((x, z, y) => fix(rock(r, x, y, z, 0.4 + r() * 0.4), 0.95), 30, low);
  for (let i = 0; i < 34; i++) plant((x, z, y) => fix(grassTufts(r, x, y, z)), 10, low);
  for (const p of [P.strategist, P.auditor]) for (let i = 0; i < 4; i++) {
    const a = -Math.PI * (0.2 + r() * 0.6), d = 3.0 + r() * 0.6;
    fix(tree(r, p.x + Math.cos(a) * d * (p.role === "auditor" ? -1 : 1), 0.98, p.z + Math.sin(a) * d, 0.8 + r() * 0.3), 1.5);
  }
  if (!posts.depot.full) fix(jeep(-8.0, 0, 7.2, 0.5), 2.1);
  fix(sandbags(-3.6, 0, -0.6, 4, 0.1), 1.8); fix(sandbags(3.4, 0, 1.6, 3, -0.3), 1.5);
  fix(fence(-14.2, 0, 2.6, 2, Math.PI / 2));
  // mountain troops' kit beside each ledge: an alpine tent and a ski rack
  for (const p of Object.values(P)) if (p.theater === "mountain") {
    const t = new THREE.Group(); t.position.set(p.x - p.r - 0.2, p.y, p.z + 0.4); t.rotation.y = 0.5;
    const ts = new THREE.Shape(); ts.moveTo(-0.45, 0); ts.lineTo(0, 0.55); ts.lineTo(0.45, 0); ts.lineTo(-0.45, 0);
    const tg = new THREE.ExtrudeGeometry(ts, { depth: 0.8, bevelEnabled: false }); tg.translate(0, 0, -0.4);
    t.add(mesh(tg, mat(0xd2672d, { roughness: 0.8, flatShading: true })));
    for (let k = 0; k < 4; k++) t.add(mesh(G.box, mat(k % 2 ? 0x2f5f74 : 0xe9e3d3, { roughness: 0.5 }), { x: 0.75 + k * 0.08, y: 0.45, z: 0.1, rz: 0.12, sx: 0.04, sy: 0.95, sz: 0.06 }));
    t.add(contact(1.5, 1.3, { y: 0.02 })); fix(t);
  }

  // ---- worn into the ground: the roads, and the dark at the foot of the banks and the frame
  {
    const p = sandGeo.attributes.position, col = sandGeo.attributes.color, { widthSegments: nx, heightSegments: nz } = sandGeo.parameters;
    const lane = new Float32Array(p.count * 4), foot = new Float32Array(p.count).fill(9);
    for (let i = 0; i < p.count; i++) { lane[i * 4] = 9; lane[i * 4 + 3] = cover[i]; }
    /** Calls fn(vertex, distance) for the ground within `reach` of the segment a-b. */
    const along = ([ax, az], [bx, bz], reach, fn) => {
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach + W / 2) / W * nx)), i1 = Math.min(nx, Math.ceil((Math.max(ax, bx) + reach + W / 2) / W * nx));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - Z0) / D * nz)), j1 = Math.min(nz, Math.ceil((Math.max(az, bz) + reach - Z0) / D * nz));
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-6;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = -W / 2 + (i / nx) * W, z = Z0 + (j / nz) * D, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        fn(j * (nx + 1) + i, Math.hypot(x - ax - dx * t, z - az - dz * t));
      }
    };
    for (const [pts, half, trail] of worn) {
      const c = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal"), q = c.getSpacedPoints(Math.ceil(c.getLength() / 0.22)).map((v) => [v.x, v.z]);
      for (let k = 0; k < q.length - 1; k++) {
        const ex = q[k + 1][0] - q[k][0], ez = q[k + 1][1] - q[k][1], share = ez * ez / (ex * ex + ez * ez || 1);
        along(q[k], q[k + 1], half * 3, (i, d) => { if (d / half < lane[i * 4]) { lane[i * 4] = d / half; lane[i * 4 + 1] = share; lane[i * 4 + 2] = trail; } });
      }
    }
    for (const m of solid) if (m.userData.rim) for (let k = 0, q = m.userData.rim; k < q.length; k++) along(q[k], q[(k + 1) % q.length], 1.2, (i, d) => { if (d < foot[i]) foot[i] = d; });
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), rim = Math.min(W / 2 - Math.abs(x), z - Z0, Z1 - z);
      const k = (1 - 0.42 * Math.max(0, 1 - foot[i] / 1.1) ** 2) * (1 - 0.4 * Math.max(0, 1 - rim / 0.9) ** 2);
      col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
    }
    sandGeo.setAttribute("aLane", new THREE.BufferAttribute(lane, 4));
  }
  // the things that stay put are drawn together, a few hundred meshes in a few dozen draws
  for (const o of laid) still.take(o);
  for (const p of Object.values(P)) {
    const moving = new Set(solid);
    for (const v of Object.values(p.parts)) for (const o of Array.isArray(v) ? v : [v]) if (o && o.isObject3D) moving.add(o);
    still.take(p.group, moving, p.kind !== "ship");
  }
  still.build();

  const down = new THREE.Raycaster(), downDir = new THREE.Vector3(0, -1, 0), downFrom = new THREE.Vector3();
  /** Height a rider stands at: the board, or a plateau, ramp, bridge or pad above it. */
  function groundAt(bx, bz) {
    const [x, z] = settle(bx, bz);
    downFrom.set(x * span.x, 12, z * span.z); down.set(downFrom, downDir);
    const hit = down.intersectObjects(solid, true)[0];
    return Math.max(ground.height(x, z), hit ? hit.point.y : -Infinity, 0);
  }

  // figures
  const figures = new Map();
  /** A role's post. A squad with more roles than the board has places shares them. */
  const crews = Object.keys(P).filter((k) => !["strategist", "auditor", "depot", "delivery"].includes(k));
  const seat = (role) => P[role] || (crews.length && roster.some((x) => x.role === role) ? P[crews[hashSeed(role) % crews.length]] : null);
  /** Where a place at a post is, as the post stands now. */
  const spot = (p, [x, z]) => { const q = p.kind === "ship" ? [x, z] : round(x, z); return [p.x + q[0], p.y, p.z + q[1]]; };
  /** A reserve's place. Upright, the auditors gather on the other side of their desk, clear of the trees. */
  const AUDIT_TALL = [[2.35, 1.5], [1.65, 2.15], [0.75, 2.6], [2.9, 0.62], [-0.2, 2.85], [-1.15, 2.6]];
  const bench = (p, i) => {
    const [x, z] = benchSpot(p, i), k = p.kind === "audit" ? Math.sin(yaw) ** 2 : 0, [u, w] = AUDIT_TALL[i % 6];
    return spot(p, [x + (u - x) * k, z + (w - z) * k]);
  };
  const atEase = (f) => { const [x, z] = round(0, 6); f.faceToward(f.post.x + x, f.post.z + z); };
  function setYaw(a) {
    const d = a - yaw; if (!d) return;
    yaw = a; still.stretch(span.x, span.z, yaw);
    const about = (p, v) => { const [x, z] = round(v.x - p.x, v.z - p.z, d); v.x = p.x + x; v.z = p.z + z; };
    for (const p of Object.values(P)) if (p.kind !== "ship") p.group.rotation.y = a;
    figures.forEach((f) => {
      f.facing += d; f.group.rotation.y += d;
      if (!f.post || f.post.kind === "ship") return;
      about(f.post, f.group.position); about(f.post, f.target);
      const h = { x: f.home[0], z: f.home[2] }; about(f.post, h);
      const resting = Math.hypot(f.target.x - h.x, f.target.z - h.z) < 0.05;       // there, or on the way there
      f.home = bench(f.post, f.bench);
      if (resting) for (const v of [f.group.position, f.target]) { v.x += f.home[0] - h.x; v.z += f.home[2] - h.z; }
    });
  }
  for (const role of roster) {
    const p = seat(role.role); if (!p) continue;
    const from = [...figures.values()].filter((f) => f.post === p).length;
    (role.ready || []).forEach((m, k) => {
      const i = from + k;
      const id = `${role.role}|${m.provider}|${m.model}`;
      const f = new Figure(id, { role: role.role, roleName: role.name, avatar: role.avatar || role.role, color: role.color || "#7b8794", theater: p.theater, ...m });
      f.bench = i; f.home = bench(p, i); f.place(...f.home); f.post = p; f.workSlot = null; atEase(f);
      put(f.group, { at: settle }); figures.set(id, f);
    });
  }

  // Camera by hand. One finger or the left button turns the board all the way round and tilts it; the right button,
  // or Shift, moves it; the wheel zooms toward the pointer; two fingers zoom, move and turn at once, like a map.
  const el = renderer.domElement, fingers = new Map();
  let drag = null, pinch = null, gestures = 0, wasTurned = false;
  const clampX = (v) => Math.max(-12 * span.x, Math.min(12 * span.x, v)), clampZ = (v) => Math.max(-8 * span.z, Math.min(10 * span.z, v));
  const rayG = new THREE.Raycaster(), ndcG = new THREE.Vector2();
  /** The ground point under a screen point, or null near the horizon. Its height is that of the hill or the sand there,
   *  unless the caller keeps to one (a zoom does: the ground it holds on to must not change on the way). */
  function groundUnder(cx, cy, y) {
    const b = el.getBoundingClientRect();
    ndcG.set(((cx - b.left) / b.width) * 2 - 1, -((cy - b.top) / b.height) * 2 + 1);
    syncCamera(); rayG.setFromCamera(ndcG, camera);
    if (y === undefined) { const hit = rayG.intersectObjects(solid, true)[0]; y = hit ? hit.point.y : 0.4; }
    const o = rayG.ray.origin, d = rayG.ray.direction, k = (y - o.y) / d.y;
    return d.y < -0.02 && k > 0 && k < view.dist * 2.6 ? { x: o.x + d.x * k, y, z: o.z + d.z * k } : null;
  }
  /** Moves the view so that ground point p sits under a screen point again. */
  function pinTo(p, cx, cy) {
    const q = p && groundUnder(cx, cy, p.y);
    if (q) { view.tx = clampX(view.tx + p.x - q.x); view.tz = clampZ(view.tz + p.z - q.z); }
  }
  const reach = () => overviewFit(span.goal, room4(), view.az, fitted).dist;
  /** The view is the hand's from here on. */
  function takeOver() {
    if (framing !== "user") { far = reach(); framing = "user"; orbit.pitch = view.el - usual(); }
    subject = null; held = null; view.goal = null; zoom.to = 0;
  }
  /** Zoom by a factor, toward a screen point. Backing out past the whole board returns to the overview. */
  function zoomBy(k, cx, cy) {
    if (framing === "focus") { subject.dist = Math.max(10, Math.min(Math.min(44, reach()), subject.dist * k)); return; }
    if (framing === "overview") { if (k >= 1) return; takeOver(); }
    const to = Math.max(11, (zoom.to || view.dist) * k);
    if (k > 1 && to > far * 0.97) { overview(); return; }
    coast.x = coast.z = 0; view.goal = null;
    if (!zoom.to || Math.hypot(cx - zoom.px, cy - zoom.py) > 2) { zoom.at = groundUnder(cx, cy); zoom.px = cx; zoom.py = cy; }
    zoom.to = to;
    if (reducedMotion.matches) { view.dist = to; view.el = eye(usual()); pinTo(zoom.at, cx, cy); zoom.to = 0; }
  }
  const hoverOff = () => { if (onHover && hoverFig) { hoverFig = null; onHover(null); } };
  const slack = (e) => (e.pointerType === "touch" ? 10 : 4);
  listen("pointerdown", (e) => {
    wake();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); el.setPointerCapture(e.pointerId);
    orbit.vaz = 0; coast.x = coast.z = 0;
    if (fingers.size === 2) {
      const [p, q] = [...fingers.values()], mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
      drag = null; orbit.held = false; gestures++; turn = null; hoverOff();
      if (framing !== "focus") takeOver();
      pinch = { d: Math.max(20, Math.hypot(p.x - q.x, p.y - q.y)), a: Math.atan2(q.y - p.y, q.x - p.x), dist: framing === "focus" ? subject.dist : view.dist, at: groundUnder(mx, my) };
      return;
    }
    if (drag || pinch) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, pan: e.button !== 0 || e.shiftKey, at: performance.now(), grab: null };
  });
  listen("contextmenu", (e) => e.preventDefault());
  listen("dblclick", (e) => { if (!pickAt(e.clientX, e.clientY)) front(); });
  function overview() {
    if (framing !== "overview") pace = 0;              // sets off gently
    framing = "overview"; settling = true; subject = null; held = null; zoom.to = 0; coast.x = coast.z = 0;
  }
  function front() { wake(); faceFront(); if (framing === "user") overview(); }
  let hoverQueued = false, hoverFig = null, hoverXY = [0, 0];
  listen("pointermove", (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch) {
      if (fingers.size < 2) return;
      const [p, q] = [...fingers.values()], d = Math.max(20, Math.hypot(p.x - q.x, p.y - q.y)), a = Math.atan2(q.y - p.y, q.x - p.x);
      const da = Math.atan2(Math.sin(a - pinch.a), Math.cos(a - pinch.a)); pinch.a = a;
      view.az += da; shade();
      if (framing === "focus") { subject.dist = Math.max(10, Math.min(44, pinch.dist * pinch.d / d)); return; }
      view.dist = Math.max(11, Math.min(far * 1.12, pinch.dist * pinch.d / d)); view.el = eye(usual());
      pinTo(pinch.at, (p.x + q.x) / 2, (p.y + q.y) / 2);
      return;
    }
    if (!drag) {
      if (!onHover || e.pointerType === "touch") return;
      hoverXY = [e.clientX, e.clientY];
      if (!hoverQueued) {
        hoverQueued = true;
        requestAnimationFrame(() => {
          hoverQueued = false;
          if (drag) return;
          const f = pickAt(hoverXY[0], hoverXY[1]);
          el.style.cursor = f ? "pointer" : "";
          if (f !== hoverFig || f) { hoverFig = f; onHover(f, hoverXY[0], hoverXY[1]); }
        });
      }
      return;
    }
    if (e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now(), gap = Math.max(4, now - drag.at) / 1000;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) <= slack(e)) return;
      drag.moved = true; gestures++; el.style.cursor = "grabbing"; drag.x = e.clientX; drag.y = e.clientY; drag.at = now; hoverOff();
      if (drag.pan) { takeOver(); drag.grab = groundUnder(e.clientX, e.clientY); }
      else { orbit.held = true; turn = null; }
      return;                                          // the slack is not made up for: nothing jumps when the drag begins
    }
    drag.x = e.clientX; drag.y = e.clientY; drag.at = now;
    if (drag.pan) {                                    // the ground stays under the pointer, and glides on when let go
      const x = view.tx, z = view.tz; pinTo(drag.grab, e.clientX, e.clientY);
      coast.x += ((view.tx - x) / gap - coast.x) * 0.35; coast.z += ((view.tz - z) / gap - coast.z) * 0.35;
      return;
    }
    // the near edge follows the hand; one sweep across the panel is about half a turn
    const k = Math.PI / Math.max(340, Math.min(900, el.clientWidth));
    view.az -= dx * k; orbit.vaz += (-dx * k / gap - orbit.vaz) * 0.35;
    const base = usual(); orbit.pitch = Math.max(0.3, Math.min(1.5, base + orbit.pitch + dy * k * 0.7)) - base;
    if (framing !== "focus") view.el = eye(base);
    settling = true;
  });
  listen("pointerleave", () => { el.style.cursor = ""; hoverOff(); });
  function letGo(e, click) {
    fingers.delete(e.pointerId);
    if (pinch) {
      if (!fingers.size) { pinch = null; if (framing === "user" && view.dist > far * 0.97) overview(); }
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag, idle = performance.now() - d.at > 80 || reducedMotion.matches; drag = null; el.style.cursor = "";
    if (!orbit.held || idle) orbit.vaz = 0;
    if (!d.pan || !d.moved || idle) coast.x = coast.z = 0;
    orbit.vaz = Math.max(-5, Math.min(5, orbit.vaz)); orbit.held = false;
    if (click && !d.moved && !d.pan && onPick) onPick(pickAt(e.clientX, e.clientY, e.pointerType === "touch" ? 24 : 8));
  }
  listen("pointerup", (e) => letGo(e, true));
  listen("pointercancel", (e) => letGo(e, false));
  listen("wheel", (e) => {
    e.preventDefault(); if (!e.deltaY) return;
    wake();
    gestures++; turn = null;
    // in proportion to the wheel: a mouse notch is a clear step, a trackpad glides, a trackpad pinch follows the fingers
    const px = Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1)));
    zoomBy(Math.exp(px * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX, e.clientY);
  }, { passive: false });

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  /** The soldier under a screen point, or the nearest one within `near` px of it. */
  function pickAt(cx, cy, near = 8) {
    const b = el.getBoundingClientRect();
    ndc.set(((cx - b.left) / b.width) * 2 - 1, -((cy - b.top) / b.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects([...figures.values()].map((f) => f.hit), false);
    if (hits.length) return figures.get(hits[0].object.userData.figureId) || null;
    let best = null, d = near;
    figures.forEach((f) => { const p = onScreen(f, 0.8), q = Math.hypot(p.x + b.left - cx, p.y + b.top - cy); if (q < d) { d = q; best = f; } });
    return best;
  }

  let lostT = 0;
  listen("webglcontextlost", () => { clearTimeout(lostT); lostT = setTimeout(() => { if (renderer.getContext().isContextLost() && onLost) onLost(); }, 3000); });
  listen("webglcontextrestored", () => {
    clearTimeout(lostT);
    const was = room.texture; room = kit.room = studio(renderer);          // the painted room lived on the card: paint it again
    const paint = (x) => { for (const m of [].concat(x.material || [])) if (m.envMap === was) { m.envMap = room.texture; m.needsUpdate = true; } };
    scene.traverse(paint); figures.forEach((f) => Object.values(f.props).forEach((q) => q.traverse(paint)));
    wake();
  });
  let sized = "", undrawn = false;
  function resize() {
    const w = host.clientWidth || 800, h = host.clientHeight || 450;
    // another screen, or a zoomed page: as sharp as it can show
    if (screenRatio !== window.devicePixelRatio) { screenRatio = window.devicePixelRatio; ratio = sharpest(); tuned = tried = false; renderer.setPixelRatio(ratio); }
    // setting the size wipes the canvas, so only when it really changed
    if (sized !== `${w}x${h}x${ratio}`) { sized = `${w}x${h}x${ratio}`; renderer.setSize(w, h, false); undrawn = true; }
    wake();
    orient(w, h);
    settling = true;
    if (framing === "overview") {
      const g = overviewFit(span.goal, room4(), upright ? -Math.PI / 2 : 0, fitted);
      camera.far = Math.max(camera.far, g.dist * 2.5);
      if (!laidOut) Object.assign(view, { tx: g.tx, tz: g.tz, dist: g.dist });   // snap on the first layout, ease later
    } else if (framing === "user") far = reach();
    laidOut = true;
    camera.updateProjectionMatrix();
    if (typeof dustScale === "function") dustScale(h);
  }

  // elapsedTime is the board's own time: water, boats, flags and breathing follow it
  const clock = { _t: performance.now() / 1000, elapsedTime: 0, getDelta() { const n = performance.now() / 1000, d = n - this._t; this._t = n; return d; } };
  // Paused and left alone, the sea settles after a while and nothing more is drawn until something stirs.
  let resting = false, asleep = false, stirred = performance.now(), pulse = 1;
  function wake() {
    stirred = performance.now();
    if (asleep) { asleep = false; clock.getDelta(); raf = requestAnimationFrame(frame); }
  }
  const quiet = () => resting && !drag && !pinch && !turn && !zoom.to && !orbit.vaz && !coast.x && !coast.z && !papers.length && !couriers.length && ![...figures.values()].some((f) => f.moving);
  let raf = 0, hooks = [];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const papers = [];
  const paperGeo = new THREE.BoxGeometry(0.34, 0.02, 0.46);
  const stripeGeo = new THREE.BoxGeometry(0.34, 0.012, 0.09);
  function stepPapers(t) {
    for (let i = papers.length - 1; i >= 0; i--) {
      const p = papers[i], u = Math.min(1, (t - p.t0) / 0.9);
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      const arc = Math.sin(Math.PI * u) * 1.35;
      p.mesh.position.set(p.a[0] + (p.b[0] - p.a[0]) * e, p.a[1] + (p.b[1] - p.a[1]) * e + arc, p.a[2] + (p.b[2] - p.a[2]) * e);
      p.mesh.rotation.y = u * 1.4; p.mesh.rotation.z = -0.15 + u * 0.3;
      if (u >= 1) { world.remove(p.mesh); papers.splice(i, 1); if (p.onArrive) p.onArrive(); }
    }
  }
  const selection = createSelection({ add: (g) => put(g, { at: settle }) });
  const mark = createMark({ add: (g) => put(g, { at: settle }) });
  // puffs are placed like the riders that raise them; the offset behind a rider is not stretched
  const trail = (x, z, ox, oz) => { const q = settle(x, z); return [q[0] + ox / span.x, q[1] + oz / span.z]; };
  const dust = createDust(world, { place: trail });

  const foam = createDust(world, { place: trail, color: 0xf7f4ec, rise: 0.12, size: 0.16 });

  // ---- couriers: a rider takes the roads and trails; out to the warship a launch takes over at the pier
  const couriers = [];
  let courierSeed = 1;
  function addCourier(c, pts, kind, onArrive) {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal");
    const L = curve.getLength(), N = Math.max(8, Math.ceil(L / 0.3)), hs = [];
    for (let i = 0; i <= N; i++) { const q = curve.getPointAt(i / N); hs.push(kind === "boat" ? SEA_LEVEL : groundAt(q.x, q.z)); }
    const p0 = curve.getPointAt(0), t0 = curve.getTangentAt(0);
    c.group.position.set(p0.x, hs[0], p0.z); c.group.rotation.y = heading(t0); c.group.scale.setScalar(0.01);
    put(c.group, { at: settle });
    couriers.push({ ...c, kind, curve, L, hs, s: 0, age: 0, ph: 0, onArrive, done: false, endAge: 0, lastStep: 0 });
    while (couriers.length > 8) { const old = couriers.shift(); world.remove(old.group); if (!old.done && old.onArrive) old.onArrive(); }
  }
  const boatOut = (B) => [[PIER.tip[0] + 0.45, PIER.tip[1] + 0.35], [3.9, 10.55], [B.dock[0] - 1.0, B.dock[1] + 0.25], B.dock];
  function launchCourier(fromRole, toRole, colorHex, onArrive) {
    const A = seat(fromRole), B = seat(toRole);
    if (!A || !B || A === B || reducedMotion.matches) { if (onArrive) onArrive(); return; }
    let tint = 0xe0a526;
    try { tint = new THREE.Color(colorHex).getHex(); } catch (err) { /* keep brass */ }
    const legs = [];
    if (A.kind === "ship") legs.push(["boat", boatOut(A).reverse()]);
    legs.push(["horse", route(A, B)]);
    if (B.kind === "ship") legs.push(["boat", boatOut(B)]);
    const run = (i) => {
      if (i >= legs.length) { if (onArrive) onArrive(); return; }
      const [kind, pts] = legs[i];
      const c = kind === "boat" ? buildLaunch(tint, true) : buildCourier(tint, courierSeed++ * 7919);
      addCourier(c, pts, kind, () => run(i + 1));
    };
    run(0);
  }
  function stepCouriers(dt, t) {
    for (let i = couriers.length - 1; i >= 0; i--) {
      const c = couriers[i]; c.age += dt;
      const remain = c.L - c.s, boat = c.kind === "boat";
      const speed = c.done ? 0 : (boat ? 3.4 : 4.4) * Math.min(1, 0.3 + c.age * (boat ? 0.8 : 1.4)) * Math.min(1, 0.25 + remain / (boat ? 2.2 : 1.6));
      if (!c.hold) c.s = Math.min(c.L, c.s + speed * dt);
      const u = c.s / c.L, p = c.curve.getPointAt(u), tg = c.curve.getTangentAt(u);
      const fi = u * (c.hs.length - 1), i0 = Math.floor(fi), i1 = Math.min(i0 + 1, c.hs.length - 1);
      const y = c.hs[i0] + (c.hs[i1] - c.hs[i0]) * (fi - i0);
      const grp = c.group;
      grp.position.set(p.x, damp(grp.position.y, y, 14, dt), p.z);
      let dy = heading(tg) - grp.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      grp.rotation.y += dy * (1 - Math.exp(-(boat ? 4 : 8) * dt));
      const fa = c.flag.geometry.attributes.position;
      for (let k = 0; k < fa.count; k++) { const x = c.flagBase[k * 3]; fa.setZ(k, Math.sin(t * 12 + x * 14) * 0.05 * x * 3); }
      fa.needsUpdate = true;
      if (boat) {
        // a launch: bow up under way, a little roll, a foam wake
        c.body.rotation.x = -0.09 * Math.min(1, speed / 2.5); c.body.rotation.z = Math.sin(t * 2.3 + c.L) * 0.035;
        c.body.position.y = Math.sin(t * 2.8) * 0.015;
        if (speed > 0.4 && c.age - c.lastStep > 0.06) {
          c.lastStep = c.age; const b = grp.rotation.y;
          for (const sd of [-1, 1]) foam.puff(p.x, SEA_LEVEL - 0.03, p.z, 1, -Math.sin(b) * 0.42 + Math.cos(b) * sd * 0.12, -Math.cos(b) * 0.42 - Math.sin(b) * sd * 0.12);
        }
      } else {
        // gallop: a rotary four-beat, stride about 1.5 board units
        c.ph += dt * Math.PI * 2 * Math.max(0.6, speed / 1.5);
        const gait = Math.min(1, speed / 2.5);
        for (const L of c.legs) {
          const w = Math.sin(c.ph + L.off);
          L.hip.rotation.x = w * 0.7 * gait;
          L.knee.rotation.x = (L.front ? 1 : -1) * Math.max(0, Math.sin(c.ph + L.off + 1.3)) * 1.1 * gait;
        }
        c.body.position.y = 0.78 + Math.abs(Math.sin(c.ph)) * 0.06 * gait;
        c.body.rotation.x = Math.sin(c.ph) * 0.07 * gait + Math.max(-0.3, Math.min(0.3, -(c.hs[i1] - c.hs[i0]) * 0.8));
        c.head.rotation.x = Math.sin(c.ph + 0.6) * 0.12 * gait;
        c.tail.rotation.x = 0.5 + Math.sin(c.ph * 0.5) * 0.15 + 0.4 * gait;
        if (gait > 0.3 && c.ph - c.lastStep > Math.PI) {
          c.lastStep = c.ph;
          const back = grp.rotation.y;
          (y > 1.9 ? foam : dust).puff(p.x, y, p.z, 2, -Math.sin(back) * 0.3, -Math.cos(back) * 0.3);
        }
      }
      // in, hand over, out of sight
      let sc = Math.min(1, c.age / 0.25);
      if (c.s >= c.L && !c.done) { c.done = true; c.endAge = c.age; (boat ? foam : dust).puff(p.x, y, p.z, 6); if (c.onArrive) c.onArrive(); }
      if (c.done) { const k = (c.age - c.endAge - 0.35) / 0.3; sc = Math.max(0, 1 - Math.max(0, k)); }
      grp.scale.setScalar(Math.max(0.001, 1 - Math.pow(1 - sc, 3)) * (1 + (hero.now - 1) * 0.7));
      if (c.done && sc <= 0) { world.remove(grp); couriers.splice(i, 1); if (boat) grp.traverse((x) => { if (x.geometry && x.geometry.type === "ExtrudeGeometry") x.geometry.dispose(); }); }
    }
  }
  var dustScale = (h) => { const k = renderer.getPixelRatio() * h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))); dust.material.uniforms.uScale.value = k; foam.material.uniforms.uScale.value = k; };
  dustScale(host.clientHeight || 450);
  const boatBase = boat.position.clone(), buoyBase = buoy.position.clone(), wakes = { patrol: 0, tr: 0 };
  function syncCamera() {
    const target = new THREE.Vector3(view.tx, 0.4, view.tz);
    camera.position.set(target.x + Math.sin(view.az) * Math.cos(view.el) * view.dist, target.y + Math.sin(view.el) * view.dist, target.z + Math.cos(view.az) * Math.cos(view.el) * view.dist);
    camera.lookAt(target); camera.updateMatrixWorld();
  }
  /** Overview: the whole board fitted into the stage minus the HUD insets, centred in that area. */
  function overviewFit(k, pad, az, el) {
    const W = host.clientWidth || 800, H = host.clientHeight || 450;
    const ws = Math.max(80, W - pad.left - pad.right), hs = Math.max(80, H - pad.top - pad.bottom);
    const was = { ...view }; Object.assign(view, { az, el });       // measured from there, then put back
    syncCamera(); // orientation only; the axes do not depend on the target
    const portrait = Math.abs(Math.sin(az)) > 0.7, box = spanBox(FRAME_BOX, k);   // the whole table, frame included, edge to edge
    const at = (portrait ? PORTRAIT_AT : OVERVIEW_AT).clone(); at.x *= k.x; at.z *= k.z;
    const dist = Math.max(12, fitDistance(camera, at, portrait ? spanBox(PORTRAIT_BOX, k) : box, 1.03, ws / W, hs / H));
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), tanH = tanV * camera.aspect;
    const r = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const u = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    // put the board centre at the free area's centre: solve (C - T)·right = A, (C - T)·up = B on the ground
    const A = (((pad.left + ws / 2) / W) * 2 - 1) * dist * tanH;
    const B = (1 - ((pad.top + hs / 2) / H) * 2) * dist * tanV;
    const det = r.x * u.z - r.z * u.x || 1e-6;
    const a = (A * u.z - r.z * B) / det, b = (r.x * B - A * u.x) / det;
    // Perspective makes the near edge larger than the far one, so a fit that is symmetric about
    // the target leaves room at the far edge. Refine against the projected corners themselves:
    // scale to the free area and centre the projected box in it.
    let res = { tx: at.x - a, tz: at.z - b, dist };
    const corners = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
    const fx0 = (pad.left / W) * 2 - 1, fx1 = ((W - pad.right) / W) * 2 - 1;
    const fy0 = 1 - ((H - pad.bottom) / H) * 2, fy1 = 1 - (pad.top / H) * 2;
    const p = new THREE.Vector3();
    let room = 1;                                // free height over used height, once the width is filled
    for (let i = 0; i < 6; i++) {
      Object.assign(view, res); syncCamera();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const c of corners) { p.copy(c).project(camera); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
      room = ((x1 - x0) / (fx1 - fx0)) / ((y1 - y0) / (fy1 - fy0));
      const scale = Math.max((x1 - x0) / (fx1 - fx0), (y1 - y0) / (fy1 - fy0)) * 1.025;
      const A2 = ((x0 + x1) - (fx0 + fx1)) / 2 * res.dist * tanH, B2 = ((y0 + y1) - (fy0 + fy1)) / 2 * res.dist * tanV;
      res = { tx: res.tx + (A2 * u.z - r.z * B2) / det, tz: res.tz + (r.x * B2 - A2 * u.x) / det, dist: Math.max(12, res.dist * scale) };
    }
    Object.assign(view, was); syncCamera();
    return { ...res, el, room };
  }
  syncCamera();
  resize();
  // the observer runs after this frame was drawn: a canvas wiped now would show empty, so draw at once
  const ro = new ResizeObserver(() => { resize(); if (undrawn && shown) { undrawn = false; syncCamera(); renderer.render(scene, camera); } });
  ro.observe(host);
  // Draw only while the board is on screen: a collapsed sidebar or a scrolled-away page costs nothing.
  let shown = true, running = true;
  const io = typeof IntersectionObserver === "function" ? new IntersectionObserver((list) => {
    shown = list.some((x) => x.isIntersecting);
    if (shown && !running) { running = true; asleep = false; stirred = performance.now(); clock.getDelta(); raf = requestAnimationFrame(frame); }
  }) : null;
  if (io) io.observe(host);
  function frame() {
    if (!shown) { running = false; return; }                     // off screen: nothing is drawn
    const calm = reducedMotion.matches, idle = quiet() ? performance.now() - stirred : 0;
    if (pulse < 0.01 && idle > (calm ? 2500 : 24000)) { asleep = true; return; }
    raf = requestAnimationFrame(frame);
    const gap = clock.getDelta(), dt = Math.min(0.1, gap);
    pulse = calm ? 0 : damp(pulse, idle > 20000 ? 0 : 1, idle > 20000 ? 2 : 6, dt); clock.elapsedTime += dt * pulse;
    const t = clock.elapsedTime;
    if (gap < 0.25 && !tuned) {
      slow += gap > 0.024 ? 1 : 0;
      if (++seen >= 90) {
        const lag = slow > 60, set = (r) => { ratio = kit.ratio = r; renderer.setPixelRatio(r); dustScale(host.clientHeight || 450); };
        if (lag && tried) { set(sharpest()); tuned = true; }     // fewer pixels did not help (a battery saver, a throttled window): take them back
        else if (lag && ratio > 1) { tried = ratio <= 1.25; set(Math.max(1, ratio - 0.25)); }
        else if (!lag) tried = false;
        seen = slow = 0;
      }
    }
    if (turn) {
      turn.t = Math.min(1, turn.t + dt / TURN);
      view.az = turn.from + (turn.to - turn.from) * turn.t * turn.t * (3 - 2 * turn.t);
      if (!turn.keep) orbit.pitch = turn.pitch * (1 - turn.t * turn.t * (3 - 2 * turn.t));
      if (turn.t === 1) turn = null;
    } else if (!orbit.held && orbit.vaz) {
      view.az += orbit.vaz * dt; orbit.vaz *= Math.exp(-4.5 * dt); settling = true;      // it coasts a little after a push
      if (Math.abs(orbit.vaz) < 0.02) orbit.vaz = 0;
    }
    const near = (a, b, tol = 0.002) => (Math.abs(a - b) < tol ? b : damp(a, b, 7, dt));
    const to = aim(), spinning = !!turn || orbit.held || orbit.vaz !== 0;
    if (span.x !== to.x || span.z !== to.z) setSpan(near(span.x, to.x), near(span.z, to.z));
    if (yaw !== home()) setYaw(calm ? home() : near(yaw, home()));
    if (spinning) shade();
    if (framing === "overview") {
      if (settling) {
        const room = room4();
        for (const q in pads) pads[q] = near(pads[q], room[q], 0.3);
        view.el = near(view.el, eye(fitted), 0.001);
        view.goal = overviewFit(span, pads, view.az, view.el);
        settling = spinning || span.x !== to.x || span.z !== to.z || view.el !== eye(fitted) || Object.keys(pads).some((q) => pads[q] !== room[q]);
      }
      // coming back from a close-up it sets off gently; following its window it keeps right up
      const g = view.goal; pace = damp(pace, spinning ? 40 : 18, spinning ? 4 : 2.6, dt);
      if (g) { view.tx = damp(view.tx, g.tx, pace, dt); view.tz = damp(view.tz, g.tz, pace, dt); view.dist = damp(view.dist, g.dist, pace, dt); }
    } else if (framing === "focus" || view.goal) {
      // a close-up rides with its subject, also while the board turns or the soldier walks; only the way there is eased
      const g = framing === "focus" ? aimAt(subject) : view.goal, G = eye(framing === "focus" ? near0() : usual());
      if (subject && subject.x != null) { const jx = g.tx - subject.x, jz = g.tz - subject.z; if (Math.hypot(jx, jz) > 1.2) { gone.x -= jx; gone.z -= jz; } }
      if (subject) { subject.x = g.tx; subject.z = g.tz; }
      if (reducedMotion.matches) for (const k in gone) gone[k] = 0;
      spring(gone, "x", "vx", 6.5, dt); spring(gone, "z", "vz", 6.5, dt); spring(gone, "e", "ve", 6.5, dt);
      const L = subject ? (subject.shown = damp(subject.shown, subject.dist, 14, dt)) : g.dist; spring(gone, "d", "vd", 6.5, dt);
      view.tx = g.tx + gone.x; view.tz = g.tz + gone.z; view.dist = L * Math.exp(gone.d); view.el = G + gone.e;
      if (framing === "user" && Math.abs(gone.x) + Math.abs(gone.z) + Math.abs(gone.d) + Math.abs(gone.e) < 0.004) view.goal = null;
    } else {
      if (zoom.to) {
        view.dist = damp(view.dist, zoom.to, 15, dt); if (Math.abs(view.dist / zoom.to - 1) < 0.002) view.dist = zoom.to;
        view.el = eye(usual()); pinTo(zoom.at, zoom.px, zoom.py);
        if (view.dist === zoom.to) zoom.to = 0;
      } else if (!drag && (coast.x || coast.z)) {
        view.tx = clampX(view.tx + coast.x * dt); view.tz = clampZ(view.tz + coast.z * dt);
        const k = Math.exp(-6 * dt); coast.x *= k; coast.z *= k; if (Math.hypot(coast.x, coast.z) < 0.05) coast.x = coast.z = 0;
      }
      view.el = near(view.el, eye(usual()), 0.001);
    }
    syncCamera();
    hero.now = near(hero.now, hero.goal);
    figures.forEach((f) => { f.group.scale.setScalar(f.size * hero.now); f.update(dt, t); });
    selection.update(dt, t, hero.now);
    stepPapers(t);
    for (const w of waters) w.uniforms.uTime.value = t;
    stepCouriers(dt, t);
    dust.update(dt); foam.update(dt);
    {
      // the patrol boat's circuit, and the transport that sails once the flag is up
      const u = (t * 0.02) % 1, q = patrolPath.getPointAt(u), tg = patrolPath.getTangentAt(u), pg = patrol.group;
      pg.position.set(q.x, SEA_LEVEL, q.z); pg.rotation.y = heading(tg);
      patrol.body.rotation.x = -0.06; patrol.body.rotation.z = Math.sin(t * 2.1) * 0.035; patrol.body.position.y = Math.sin(t * 2.7) * 0.015;
      if (t - wakes.patrol > 0.08) { wakes.patrol = t; foam.puff(q.x, SEA_LEVEL - 0.03, q.z, 1, -Math.sin(pg.rotation.y) * 0.45, -Math.cos(pg.rotation.y) * 0.45); }
      const leaving = P.delivery && P.delivery.state.raised;
      trip.u = leaving ? Math.min(1, trip.u + dt / 10) : 0;
      if (!trip.u) {
        transport.position.set(TR_HOME.x, TR_HOME.y + Math.sin(t * 1.2) * 0.02, TR_HOME.z); transport.rotation.set(0, 0, Math.sin(t * 0.9) * 0.02);
        transport.scale.setScalar(1); transport.visible = true;
      } else {
        const e = trip.u * trip.u * (3 - 2 * trip.u), q2 = trPath.getPointAt(e), t2 = trPath.getTangentAt(e);
        transport.position.set(q2.x, SEA_LEVEL + Math.sin(t * 1.6) * 0.025, q2.z); transport.rotation.set(-0.03, heading(t2), Math.sin(t * 1.1) * 0.03);
        const k = 1 - sstep(0.78, 1, e); transport.scale.setScalar(Math.max(0.001, k)); transport.visible = k > 0.002;
        if (k > 0.2 && t - wakes.tr > 0.07) { wakes.tr = t; const b = transport.rotation.y; foam.puff(q2.x, SEA_LEVEL - 0.03, q2.z, 2, -Math.sin(b) * 1.5, -Math.cos(b) * 1.5); }
      }
    }
    mark.update(dt, t, hero.now);
    boat.position.y = boatBase.y + Math.sin(t * 1.3) * 0.03; boat.rotation.z = Math.sin(t * 1.1) * 0.05; boat.rotation.x = Math.sin(t * 0.9 + 1) * 0.03;
    buoy.position.y = buoyBase.y + Math.sin(t * 1.7 + 2) * 0.04; buoy.rotation.z = Math.sin(t * 1.4) * 0.1;
    lamp.material.emissiveIntensity = 0.9 + 0.6 * Math.max(0, Math.sin(t * 1.6));
    animatePosts(P, dt, t);
    hooks.forEach((h) => h(dt, t));
    renderer.render(scene, camera); undrawn = false;
  }
  raf = requestAnimationFrame(frame);

  const tmpV = new THREE.Vector3();
  /** Critically damped: moves o[p] to 0, keeping its speed o[v] when the target changes on the way. */
  function spring(o, p, v, w, dt) { const k = (o[v] + w * o[p]) * dt, e = Math.exp(-w * dt); o[p] = (o[p] + k) * e; o[v] = (o[v] - w * k) * e; }
  /** Where the camera looks for a subject: the soldier at `screenX` (-1..1) across the stage, a little below the middle. */
  function aimAt(q) {
    const p = q.f.group.position, [sx, sz] = settle(p.x, p.z), halfW = q.shown * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect * q.at;
    const [rx, rz] = groundRight(), [ax, az] = groundAway(), flat = Math.tan(view.el);
    // aimed at the soldier, not at the sand under the hill they stand on; with a sheet below, at the middle of their body, so head and base both show
    const low = (q.up ? -(p.y + 0.7 * hero.now) / flat : 0.8 - Math.max(0, p.y - 0.4) / flat) + q.up * q.shown * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.sin(view.el);
    return { tx: sx * span.x - halfW * rx - low * ax, tz: sz * span.z - halfW * rz - low * az };
  }
  function onScreen(f, h) {
    const p = f.group.position, q = settle(p.x, p.z);
    syncCamera();                       // valid even before the first frame (or in a throttled tab)
    tmpV.set(q[0] * span.x, p.y + h * hero.now, q[1] * span.z).project(camera);
    return { x: (tmpV.x + 1) / 2 * host.clientWidth, y: (1 - tmpV.y) / 2 * host.clientHeight };
  }
  /** How far the view is from a new target; it is eased to nothing from here. */
  function partFrom(tx, tz, dist, el) { Object.assign(gone, { x: view.tx - tx, z: view.tz - tz, d: Math.log(view.dist / dist), e: view.el - el }); }
  return {
    THREE, scene, camera, renderer, posts: P, figures,
    onFrame(fn) { hooks.push(fn); },
    /** Screen position (CSS px, relative to the host) of a world point. */
    screen(x, y, z) {
      syncCamera();                     // valid even before the first frame (or in a throttled tab)
      tmpV.set(x, y, z).project(camera);
      return { x: (tmpV.x + 1) / 2 * host.clientWidth, y: (1 - tmpV.y) / 2 * host.clientHeight };
    },
    figureScreen: (f, h = 1.3) => onScreen(f, h),
    /** Follow a soldier. screenX and screenY (-1..1, up is positive) are where they should stand on the stage, e.g.
     *  x -0.5 = the centre of the left half, clear of a dossier on the right. Following the same one again keeps the zoom the hand chose. */
    follow(f, dist = 19, screenX = 0, screenY = 0) {
      wake();
      const same = subject && subject.f === f;
      if (framing === "user") held = { tx: view.tx, tz: view.tz, dist: view.dist };
      if (framing !== "focus") for (const k of ["vx", "vz", "vd", "ve"]) gone[k] = 0;
      const keep = same && !!subject.up === !!screenY;      // a sheet that opens or closes brings its own distance
      subject = { f, dist: keep ? subject.dist : dist, shown: same ? subject.shown : dist, at: screenX, up: screenY };
      framing = "focus"; view.goal = null; zoom.to = 0; coast.x = coast.z = 0;
      const g = aimAt(subject); partFrom(g.tx, g.tz, subject.shown, eye(near0()));
    },
    /** Let go of the soldier: back to the view the hand had set, or to the whole board. */
    release() {
      if (framing !== "focus") return;
      wake();
      const h = held; subject = null; held = null;
      if (!h) { overview(); return; }
      framing = "user"; view.goal = h; partFrom(h.tx, h.tz, h.dist, eye(near0() + (fitted - near0()) * sstep(18, far, h.dist)));
    },
    overview,
    zoom: (k) => { wake(); const b = el.getBoundingClientRect(); gestures++; zoomBy(k, b.left + b.width / 2, b.top + b.height * 0.55); },
    turnBy(a) { wake(); gestures++; const to = (turn ? turn.to : view.az) + a; if (reducedMotion.matches) { view.az = to; settling = true; shade(); } else turn = { from: view.az, to, t: 0, pitch: orbit.pitch, keep: true }; },
    /** Room taken by HUD chrome over the stage, in CSS px; the overview refits around it. */
    setInsets(next, left = 0) { insets = { ...insets, ...next }; aside = left; resize(); },
    workSpot(p, i) { const s = p.parts.workSlots[i % Math.max(1, p.parts.workSlots.length)] || [0, 1.4]; return spot(p, s); },
    benchSpot: bench,
    pickAt,
    /** A spotlight and a ring dial under one figure (null clears it). */
    select(f) { selection.set(f || null, clock.elapsedTime); },
    get selected() { return selection.figure; },
    /** paused: the board may come to rest when nobody touches it. */
    rest(on) { resting = !!on; wake(); },
    wake, get asleep() { return asleep; }, get time() { return clock.elapsedTime; },
    destroy() {
      cancelAnimationFrame(raf); clearTimeout(lostT); running = true; shown = false; asleep = false; untie.abort(); if (io) io.disconnect(); ro.disconnect(); el.remove(); el.style.cursor = "";
      // this board's own shapes, paints and pictures go; what all boards share stays. A little later, so the next board can take over the shaders.
      const gone = new Set(), kept = new Set([...Object.values(G), ...Object.values(FG), ...mats.values(), ...uniformMats.values(), FIG_BASE_BEVEL, BOOT, BRASS, WEBBING, INK, LEATHER, PLASTIC_COOL, HIT, PAINT]);
      const own = (x) => { if (x && x.dispose && !kept.has(x) && !(x.userData && x.userData.shared)) gone.add(x); };
      const take = (o) => {
        if (o.isInstancedMesh) own(o);
        own(o.geometry);
        for (const m of [].concat(o.material || [])) {
          own(m);
          for (const v of Object.values(m)) if (v && v.isTexture && v !== room.texture) own(v);
          for (const u of Object.values(m.uniforms || {})) if (u && u.value && u.value.isTexture) own(u.value);
        }
      };
      scene.traverse(take); figures.forEach((f) => Object.values(f.props).forEach((p) => p.traverse(take)));
      key.shadow.dispose(); own(key);
      setTimeout(() => gone.forEach((x) => x.dispose()), 1200);
    },
    /** A mounted courier riding the roads from one role's post to another's. */
    courier: (fromRole, toRole, colorHex, onArrive) => launchCourier(fromRole, toRole, colorHex, onArrive),
    /** A light ring and pointer over one figure (null clears it). */
    mark(f, color) { wake(); mark.set(f || null, color); },
    groundAt,
    get couriers() { return couriers; },
    /** Back to the opening: everyone home and standing, couriers and papers gone, posts idle. */
    resetScene() {
      wake();
      couriers.splice(0).forEach((c) => world.remove(c.group));
      papers.splice(0).forEach((p) => world.remove(p.mesh));
      dust.clear(); foam.clear(); trip.u = 0;
      for (const p of Object.values(P)) p.state = {};
      figures.forEach((f) => {
        f.setCool(false); f.setProp(null); f.setPose("stand"); f.workSlot = null;
        if (f.home) f.place(f.home[0], f.home[1], f.home[2]);
        if (f.post) atEase(f);
      });
      mark.set(null);
    },
    portrait: (f, size, trim) => renderPortrait(renderer, f, size, trim),
    get gestures() { return gestures; },
    get following() { return framing === "focus"; },
    /** Turned, tilted or moved by hand, and how to undo it. */
    get turned() {
      if (!drag && !pinch && (!turn || turn.keep)) wasTurned = framing === "user" || (framing === "focus" && !!held) || Math.abs(off()) > 0.13 || Math.abs(orbit.pitch) > 0.09;
      else if (turn && !turn.keep) wasTurned = false;
      return wasTurned;
    },
    /** A hand is on the board right now. */
    get busy() { return !!drag || !!pinch; },
    front,
    /** A figure for this actor, creating one on its role's bench when the role has a post. */
    ensureFigure(actor) {
      if (!actor || !actor.model) return null;
      const id = `${actor.role}|${actor.provider}|${actor.model}`;
      const have = figures.get(id);
      if (have) return have;
      const post = seat(actor.role);
      if (!post) return null;
      const role = roster.find((r) => r.role === actor.role) || {};
      const f = new Figure(id, {
        role: actor.role, roleName: actor.name || role.name || actor.role,
        avatar: role.avatar || actor.role, color: role.color || colorOf(actor.role),
        model: actor.model, provider: actor.provider || "", family: actor.family || "",
        stats: actor.stats || null, theater: post.theater,
      });
      const n = [...figures.values()].filter((x) => x.post === post).length;
      f.bench = n; f.home = bench(post, n); f.place(...f.home); f.post = post; f.workSlot = null; atEase(f);
      put(f.group, { at: settle }); figures.set(id, f);
      return f;
    },
    /** A paper sheet arcing between two world points. Reduced motion delivers at once. */
    fly(fromXYZ, toXYZ, colorHex, onArrive) {
      if (reducedMotion.matches) { if (onArrive) onArrive(); return; }
      let tint = C.paper;
      try { tint = new THREE.Color(colorHex).getHex(); } catch (err) { tint = C.paper; }
      const sheet = new THREE.Group();
      sheet.add(mesh(paperGeo, mat(C.paper), { cast: true }));
      sheet.add(mesh(stripeGeo, mat(tint, { roughness: 0.6 }), { y: 0.016, cast: false }));
      sheet.position.set(fromXYZ[0], fromXYZ[1], fromXYZ[2]);
      put(sheet);
      const at = ([x, y, z]) => { const q = settle(x, z); return [q[0], y, q[1]]; };
      papers.push({ mesh: sheet, a: at(fromXYZ), b: at(toXYZ), t0: clock.elapsedTime, onArrive });
    },
    /** Depot field-report board. `lines` are the rows under the title. */
    drawReport(lines, title = "Field report") {
      const depot = P.depot;
      if (!depot || !depot.parts.boardCanvas) return;
      const b = depot.parts.boardCanvas, g = b.getContext("2d");
      g.clearRect(0, 0, b.width, b.height);
      g.fillStyle = "#2f4034"; g.fillRect(0, 0, b.width, b.height);
      g.fillStyle = "rgba(244,239,228,.92)";
      g.font = "400 44px Newsreader, serif"; g.fillText(String(title), 26, 62);
      g.font = "500 30px 'Hanken Grotesk', sans-serif";
      (lines || []).forEach((row, i) => g.fillText(String(row), 30, 126 + i * 44));
      if (depot.parts.boardTexture) depot.parts.boardTexture.needsUpdate = true;
    },
  };
}

function benchSpot(p, i) {
  // reserves stand in a loose arc at the back-right of their post, clear of each other's bases; aboard ship, on the after deck
  if (p.kind === "ship") return [[-2.4, 0.37], [-2.4, -0.4], [-1.55, 0.43], [-1.55, -0.43], [2.45, 0.3], [2.45, -0.3]][i % 6];
  if (p.kind === "hq") return [[-2.4, 2.0], [-1.6, 2.6], [1.55, 2.6], [2.35, 2.0], [-3.0, 1.15], [3.0, 1.15]][i % 6];
  if (p.kind === "audit") return [[-2.35, 1.5], [-1.65, 2.15], [-0.75, 2.6], [2.45, 1.7], [-2.85, 0.65], [2.95, 0.75]][i % 6];
  const rr = p.r - 0.45 - (i % 2) * 0.85, a = -0.5 + i * (0.86 / (p.r - 0.45));     // staggered, so nobody stands behind another
  return [Math.cos(a) * rr, Math.sin(a) * rr * 0.86 + 0.35];
}

function animatePosts(P, dt, t) {
  for (const p of Object.values(P)) {
    const s = p.state, parts = p.parts;
    if (parts.beacon) parts.beacon.material.emissiveIntensity = 0.4 + (Math.sin(t * 4) > 0 ? 1.4 : 0);
    if (parts.waves) parts.waves.children.forEach((ring, i) => {
      const k = (t * 0.9 + i / 3) % 1; ring.scale.setScalar(0.6 + k * 2.2); ring.material.opacity = s.active ? (1 - k) * 0.9 : 0;
    });
    if (parts.bars) parts.bars.forEach((b, i) => { const h = s.active ? b.userData.h * (0.55 + 0.45 * Math.abs(Math.sin(t * 2 + i))) : b.userData.h; b.scale.y = damp(b.scale.y, h * 0.55, 8, dt); b.position.y = 0.72 + b.scale.y / 2; });
    if (parts.paper) parts.paper.position.y = 0.22 + (s.active ? Math.abs(Math.sin(t * 7)) * 0.04 : 0);
    if (parts.gear) parts.gear.rotation.z += s.active ? dt * 3 : 0;
    if (parts.radar) parts.radar.rotation.y += dt * (s.active ? 3.2 : 0.6);
    if (parts.boom) parts.boom.rotation.z = damp(parts.boom.rotation.z, s.boomOpen ? 1.25 : 0, 5, dt);
    if (parts.flag) {
      parts.flag.position.y = damp(parts.flag.position.y, s.raised ? 3.45 : 0.75, 1.6, dt);
      const a = parts.flag.geometry.attributes.position, b0 = parts.flagBase;
      for (let i = 0; i < a.count; i++) { const x = b0[i * 3]; a.setZ(i, Math.sin(t * 5 + x * 4) * 0.08 * x); }
      a.needsUpdate = true;
    }
    if (parts.pile) {
      const want = Math.min(6, s.pile || 0);
      while (parts.pile.children.length < want) { const i = parts.pile.children.length; parts.pile.add(mesh(G.box, mat(i % 2 ? 0xeee8d8 : C.paper), { y: i * 0.018, sx: 0.3, sy: 0.014, sz: 0.4, ry: (i % 3 - 1) * 0.12 })); }
      while (parts.pile.children.length > want) parts.pile.remove(parts.pile.children[parts.pile.children.length - 1]);
    }
    if (parts.pins && s.pins && parts.pins.children.length !== s.pins.length) {
      parts.pins.clear();
      s.pins.forEach((c, i) => parts.pins.add(mesh(G.sphere, mat(c, { roughness: 0.4 }), { x: -0.6 + i * 0.24, z: (i % 2 ? 0.1 : -0.12), sx: 0.06, sy: 0.06, sz: 0.06 })));
    }
  }
}

// ------------------------------------------------------------------ museum details: the brass plaque, a moored boat
function plaque(z) {
  const c = document.createElement("canvas"); c.width = 1024; c.height = 128;
  const x = c.getContext("2d"), g = x.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, "#e9c987"); g.addColorStop(0.5, "#c79c4c"); g.addColorStop(1, "#9c7430");
  x.fillStyle = g; x.fillRect(0, 0, 1024, 128);
  x.strokeStyle = "rgba(70,45,10,.55)"; x.lineWidth = 4; x.strokeRect(10, 10, 1004, 108);
  x.fillStyle = "rgba(58,38,10,.85)"; x.textAlign = "center"; x.textBaseline = "middle";
  x.font = "400 64px Newsreader, Georgia, serif"; x.fillText("Legion of One", 512, 60);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.52), new THREE.MeshStandardMaterial({ map: t, roughness: 0.3, metalness: 0.45 }));
  const p = new THREE.Group(); p.position.set(0, -0.12, z);
  p.add(mesh(G.box, mat(0x8a6a2c, { roughness: 0.4, metalness: 0.7 }), { z: 0.007, sx: 4.32, sy: 0.62, sz: 0.024, cast: false }));   // raised brass mount behind the plate
  m.position.z = 0.026; p.add(m); return p;
}
function buildBoat() {
  const g = new THREE.Group(), s = new THREE.Shape();
  s.moveTo(-0.62, -0.2); s.lineTo(0.35, -0.2); s.quadraticCurveTo(0.68, -0.12, 0.72, 0); s.quadraticCurveTo(0.68, 0.12, 0.35, 0.2); s.lineTo(-0.62, 0.2); s.lineTo(-0.62, -0.2);
  const hull = new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 });
  hull.rotateX(-Math.PI / 2); hull.translate(0, -0.06, 0);
  g.add(mesh(hull, mat(0xf1ece0, { roughness: 0.5 })));
  g.add(hullStripe(s, -Math.PI / 2, 0.012, 0x2f5f74));
  g.add(mesh(G.box, mat(0x2f5f74, { roughness: 0.5 }), { y: 0.0, sx: 1.3, sy: 0.04, sz: 0.43 }));
  g.add(mesh(G.box, mat(C.woodLight), { y: 0.16, sx: 1.1, sy: 0.03, sz: 0.3 }));
  for (const bx of [-0.25, 0.2]) g.add(mesh(G.box, mat(C.wood), { x: bx, y: 0.19, sx: 0.08, sy: 0.04, sz: 0.34 }));
  g.add(mesh(G.cyl8, mat(C.wood), { x: 0.05, y: 0.75, sx: 0.035, sy: 1.15, sz: 0.035 }));
  const sail = new THREE.Shape(); sail.moveTo(0, 0); sail.lineTo(0, 0.95); sail.lineTo(-0.62, 0.05); sail.lineTo(0, 0);
  g.add(mesh(new THREE.ShapeGeometry(sail), new THREE.MeshStandardMaterial({ color: 0xf3ecd9, roughness: 0.9, side: THREE.DoubleSide }), { x: 0.02, y: 0.28 }));
  return g;
}

/** A motor launch (bow toward +z): carries work out to the warship, or patrols the bay. */
function buildLaunch(color, crew = true) {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const s = new THREE.Shape();
  s.moveTo(-0.2, -0.5); s.lineTo(0.2, -0.5); s.lineTo(0.22, 0.12); s.quadraticCurveTo(0.19, 0.44, 0, 0.62); s.quadraticCurveTo(-0.19, 0.44, -0.22, 0.12); s.lineTo(-0.2, -0.5);
  const hull = new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 });
  hull.rotateX(Math.PI / 2);
  const roleM = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
  body.add(mesh(hull, mat(0x6d7781, { roughness: 0.45 }), { y: 0.13 }));
  body.add(hullStripe(s, Math.PI / 2, 0.012, 0x7c2f29));
  body.add(mesh(G.box, roleM, { y: 0.06, sx: 0.47, sy: 0.035, sz: 0.98, cast: false }));
  body.add(mesh(G.box, mat(0x8f9188, { roughness: 0.8 }), { y: 0.14, z: 0.02, sx: 0.38, sy: 0.02, sz: 0.9, cast: false }));
  body.add(mesh(G.box, mat(0xd2d6d8, { roughness: 0.5 }), { y: 0.26, z: 0.02, sx: 0.3, sy: 0.2, sz: 0.34 }));
  body.add(mesh(G.box, mat(0x2a3138, { roughness: 0.3 }), { y: 0.3, z: 0.195, sx: 0.28, sy: 0.08, sz: 0.012, cast: false }));
  body.add(mesh(G.cyl8, INK, { z: -0.3, y: 0.45, sx: 0.016, sy: 0.6, sz: 0.016 }));
  const flag = mesh(HORSE.flag, new THREE.MeshStandardMaterial({ color, roughness: 0.7, side: THREE.DoubleSide }), { z: -0.3, y: 0.65, ry: Math.PI / 2 });
  body.add(flag);
  if (crew) {
    const U = uniformMat(0x35506f), sailor = new THREE.Group(); sailor.position.set(0, 0.15, -0.22); sailor.scale.setScalar(0.62); body.add(sailor);
    sailor.add(mesh(FG.torso, U, { y: 0.3, sz: 0.72 }));
    sailor.add(mesh(FG.head, SKIN, { y: 0.63 }));
    sailor.add(mesh(FG.capCrown, WEBBING, { y: 0.72, sy: 0.6 }));
    for (const sx of [-1, 1]) sailor.add(mesh(FG.arm, U, { x: sx * 0.18, y: 0.35, z: 0.1, rx: -1.0 }));
  }
  g.traverse((o) => { if (o.isMesh && o.castShadow !== false) o.castShadow = true; });
  return { group: g, body, flag, flagBase: HORSE.flag.attributes.position.array.slice() };
}

/** The transport at the harbour quay; it sails out with the finished result. Bow toward +z. */
function buildTransport() {
  const g = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(-0.46, -1.6); s.lineTo(0.46, -1.6); s.lineTo(0.5, 0.9); s.quadraticCurveTo(0.42, 1.5, 0, 1.85); s.quadraticCurveTo(-0.42, 1.5, -0.5, 0.9); s.lineTo(-0.46, -1.6);
  const hull = new THREE.ExtrudeGeometry(s, { depth: 0.5, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.04, bevelSegments: 2, curveSegments: 10 });
  hull.rotateX(Math.PI / 2);
  g.add(mesh(hull, mat(0x2f4a5c, { roughness: 0.45 }), { y: 0.32 }));
  const boot = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: false, curveSegments: 10 }); boot.rotateX(Math.PI / 2);
  g.add(mesh(boot, mat(0x7c2f29, { roughness: 0.6 }), { y: -0.04, sx: 1.03, sz: 1.01, cast: false }));
  const deck = new THREE.ShapeGeometry(s, 10); deck.rotateX(Math.PI / 2);
  g.add(mesh(deck, mat(0x9a8f7c, { roughness: 0.85 }), { y: 0.355, sx: 0.94, sz: 0.97, cast: false }));
  const white = mat(0xeeeae0, { roughness: 0.5 }), dark = mat(0x2a3138, { roughness: 0.4 });
  g.add(mesh(G.box, white, { y: 0.62, z: -1.15, sx: 0.84, sy: 0.54, sz: 0.55 }));
  g.add(mesh(G.box, dark, { y: 0.78, z: -1.15, sx: 0.86, sy: 0.08, sz: 0.57, cast: false }));
  g.add(mesh(G.cyl, mat(0xd9a23a, { roughness: 0.5 }), { y: 1.05, z: -1.35, sx: 0.24, sy: 0.38, sz: 0.24 }));
  g.add(mesh(G.cyl, dark, { y: 1.25, z: -1.35, sx: 0.25, sy: 0.06, sz: 0.25, cast: false }));
  const box = [0xb5523b, 0x2f6f8f, 0xd9a23a, 0x5c7a4a, 0xe9e3d3, 0x8a5a3a];
  for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) for (let k = 0; k < (i % 2 ? 2 : 1); k++)
    g.add(mesh(G.box, mat(box[(i * 2 + (sx > 0 ? 1 : 0) + k) % box.length], { roughness: 0.6 }), { x: sx * 0.19, y: 0.5 + k * 0.25, z: -0.5 + i * 0.5, sx: 0.36, sy: 0.24, sz: 0.46 }));
  g.add(mesh(G.cyl8, dark, { y: 0.85, z: 1.35, sx: 0.035, sy: 1.0, sz: 0.035 }));
  g.traverse((o) => { if (o.isMesh && o.castShadow !== false) o.castShadow = true; });
  return g;
}

// ------------------------------------------------------------------ couriers: riders carrying work between posts
const HORSE = {
  body: new THREE.CapsuleGeometry(0.17, 0.5, 4, 12),
  neck: new THREE.CapsuleGeometry(0.085, 0.3, 4, 10),
  head: new THREE.CapsuleGeometry(0.068, 0.2, 4, 10),
  ear: new THREE.ConeGeometry(0.026, 0.075, 5),
  upper: new THREE.CapsuleGeometry(0.048, 0.18, 4, 8),
  lower: new THREE.CapsuleGeometry(0.032, 0.2, 4, 8),
  hoof: new THREE.CylinderGeometry(0.04, 0.046, 0.05, 8),
  tail: new THREE.CapsuleGeometry(0.036, 0.3, 4, 8),
  thigh: new THREE.CapsuleGeometry(0.058, 0.17, 4, 8),
  shin: new THREE.CapsuleGeometry(0.048, 0.16, 4, 8),
  flag: new THREE.PlaneGeometry(0.36, 0.22, 8, 1),
  tube: new THREE.CylinderGeometry(0.04, 0.04, 0.3, 10),
};
HORSE.flag.translate(0.18, 0, 0);
const COATS = [0x7a4b2c, 0x5c3b25, 0x34302b, 0x9b9285, 0x8d5a33];

function buildCourier(color, seed) {
  const r = rng(seed);
  const coat = mat(pick(r, COATS), { roughness: 0.5 }), mane = mat(0x221c17, { roughness: 0.6 });
  const roleM = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
  const U = uniformMat(0x66704a);
  const g = new THREE.Group(), body = new THREE.Group(); body.position.y = 0.78; body.scale.setScalar(1.3); g.add(body);
  body.add(mesh(HORSE.body, coat, { rx: Math.PI / 2, sx: 0.92, sz: 1.1 }));
  const neck = new THREE.Group(); neck.position.set(0, 0.06, 0.28); body.add(neck);
  neck.add(mesh(HORSE.neck, coat, { y: 0.16, z: 0.02, rx: 0.42 }));
  neck.add(mesh(G.box, mane, { y: 0.19, z: -0.06, rx: 0.42, sx: 0.035, sy: 0.34, sz: 0.06 }));
  const head = new THREE.Group(); head.position.set(0, 0.38, 0.12); neck.add(head);
  head.add(mesh(HORSE.head, coat, { y: -0.07, z: 0.08, rx: 2.45 }));
  for (const s of [-1, 1]) head.add(mesh(HORSE.ear, coat, { x: s * 0.035, y: 0.07, z: -0.02 }));
  head.add(mesh(G.box, roleM, { y: -0.02, z: 0.06, sx: 0.15, sy: 0.02, sz: 0.02, cast: false }));     // brow band
  const legs = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([sx, sz], i) => {
    const hip = new THREE.Group(); hip.position.set(sx * 0.1, -0.05, sz * 0.27); body.add(hip);
    hip.add(mesh(HORSE.upper, coat, { y: -0.13 }));
    const knee = new THREE.Group(); knee.position.y = -0.26; hip.add(knee);
    knee.add(mesh(HORSE.lower, coat, { y: -0.12 }));
    knee.add(mesh(HORSE.hoof, mane, { y: -0.255 }));
    return { hip, knee, front: sz > 0, off: [0, 0.12, 0.52, 0.64][i] * Math.PI * 2 };
  });
  const tail = new THREE.Group(); tail.position.set(0, 0.08, -0.34); body.add(tail);
  tail.add(mesh(HORSE.tail, mane, { y: -0.17 }));
  body.add(mesh(G.box, roleM, { y: 0.165, z: -0.02, sx: 0.38, sy: 0.025, sz: 0.34 }));
  for (const s of [-1, 1]) body.add(mesh(G.box, roleM, { x: s * 0.185, y: 0.09, z: -0.02, sx: 0.02, sy: 0.16, sz: 0.3 }));
  body.add(mesh(G.box, LEATHER, { y: 0.19, z: -0.02, sx: 0.22, sy: 0.06, sz: 0.22 }));
  // the rider
  const rider = new THREE.Group(); rider.position.set(0, 0.2, -0.04); rider.scale.setScalar(0.78); body.add(rider);
  for (const s of [-1, 1]) {
    rider.add(mesh(HORSE.thigh, U, { x: s * 0.15, y: -0.04, z: 0.09, rx: -1.1 }));
    rider.add(mesh(HORSE.shin, U, { x: s * 0.19, y: -0.2, z: 0.17, rx: 0.15 }));
    rider.add(mesh(G.box, BOOT, { x: s * 0.19, y: -0.32, z: 0.2, sx: 0.09, sy: 0.07, sz: 0.15 }));
  }
  const torso = new THREE.Group(); torso.rotation.x = 0.32; rider.add(torso);
  torso.add(mesh(FG.torso, U, { y: 0.17, sx: 0.85, sz: 0.66 }));
  torso.add(mesh(FG.scarf, roleM, { y: 0.32, rx: Math.PI / 2, sx: 0.9, sy: 0.8 }));
  torso.add(mesh(FG.head, SKIN, { y: 0.44, sx: 0.85, sy: 0.85, sz: 0.85 }));
  torso.add(mesh(FG.helmet, U, { y: 0.455, sx: 0.85, sy: 0.85, sz: 0.85 }));
  torso.add(mesh(FG.brim, U, { y: 0.455, sx: 0.85, sz: 0.85 }));
  for (const s of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.15, 0.3, 0); sh.rotation.x = -0.95; torso.add(sh);
    sh.add(mesh(FG.arm, U, { y: -0.15, sx: 0.9, sz: 0.9 })); sh.add(mesh(FG.hand, SKIN, { y: -0.3, sx: 0.9, sy: 0.9, sz: 0.9 }));
  }
  torso.add(mesh(HORSE.tube, BRASS, { x: 0.02, y: 0.2, z: -0.13, rz: 1.1 }));
  torso.add(mesh(G.cyl, roleM, { x: 0.14, y: 0.26, z: -0.13, rz: 1.1, sx: 0.09, sy: 0.05, sz: 0.09, cast: false }));
  torso.add(mesh(G.cyl8, INK, { x: -0.1, y: 0.45, z: -0.16, sx: 0.016, sy: 0.9, sz: 0.016 }));
  const flag = mesh(HORSE.flag, new THREE.MeshStandardMaterial({ color, roughness: 0.7, side: THREE.DoubleSide }), { x: -0.1, y: 0.8, z: -0.16, ry: Math.PI / 2 });
  torso.add(flag);
  g.traverse((o) => { if (o.isMesh && o.castShadow !== false) o.castShadow = true; });
  return { group: g, body, legs, tail, head: neck, flag, flagBase: HORSE.flag.attributes.position.array.slice() };
}

/** Puffs of sand kicked up behind the hooves. */
function createDust(world, { place, color = 0xd9c59c, rise = 1, size: base = 0.12 } = {}) {
  const N = 160, pos = new Float32Array(N * 3), alpha = new Float32Array(N), size = new Float32Array(N);
  const vel = new Float32Array(N * 3), age = new Float32Array(N).fill(9), life = new Float32Array(N).fill(1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aAlpha", new THREE.BufferAttribute(alpha, 1));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uScale: { value: 400 }, uColor: { value: new THREE.Color(color) } },
    vertexShader: `attribute float aAlpha; attribute float aSize; uniform float uScale; varying float vA;
      void main() { vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; varying float vA;
      void main() { float d = length(gl_PointCoord - 0.5); float a = vA * smoothstep(0.5, 0.1, d); if (a < 0.01) discard; gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
  });
  const pts = new THREE.Points(geo, material); pts.frustumCulled = false; pts.renderOrder = 3; world.add(pts);
  const size0 = base;
  let next = 0;
  return {
    material,
    puff(px, y, pz, n = 3, ox = 0, oz = 0) {
      const [x, z] = place(px, pz, ox, oz);
      for (let k = 0; k < n; k++) {
        const i = next; next = (next + 1) % N;
        pos[i * 3] = x + (Math.random() - 0.5) * 0.15; pos[i * 3 + 1] = y + 0.05; pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.15;
        vel[i * 3] = (Math.random() - 0.5) * 0.5; vel[i * 3 + 1] = (0.25 + Math.random() * 0.35) * rise; vel[i * 3 + 2] = (Math.random() - 0.5) * 0.5;
        age[i] = 0; life[i] = 0.6 + Math.random() * 0.5;
      }
    },
    update(dt) {
      for (let i = 0; i < N; i++) {
        if (age[i] > life[i]) { alpha[i] = 0; continue; }
        age[i] += dt; const u = age[i] / life[i];
        pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
        vel[i * 3 + 1] *= 1 - dt * 2;
        alpha[i] = 0.5 * (1 - u) * Math.min(1, u * 6); size[i] = size0 + u * 0.3;
      }
      geo.attributes.position.needsUpdate = true; geo.attributes.aAlpha.needsUpdate = true; geo.attributes.aSize.needsUpdate = true;
    },
    clear() { age.fill(9); alpha.fill(0); geo.attributes.aAlpha.needsUpdate = true; },
  };
}

/** A light marker for the figure a card is about: a role-coloured ring and a floating pointer. */
function createMark(world) {
  const g = new THREE.Group(); g.visible = false; world.add(g);
  const add = (geo, opacity) => new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = 0.075;
  const ring = add(new THREE.RingGeometry(0.43, 0.48, 56), 0); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.08;
  const pulse = add(new THREE.RingGeometry(0.45, 0.48, 56), 0); pulse.rotation.x = -Math.PI / 2; pulse.position.y = 0.08;
  const pin = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.2, 4), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
  pin.rotation.x = Math.PI;
  g.add(glow, ring, pulse, pin);
  let fig = null, k = 0, want = 0;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  return {
    set(f, color) {
      if (f) { fig = f; want = 1; const c = new THREE.Color(color || f.info.color); [glow, ring, pulse, pin].forEach((m) => m.material.color.copy(c)); g.visible = true; }
      else want = 0;
    },
    get figure() { return want ? fig : null; },
    update(dt, t, size = 1) {
      g.scale.setScalar(size);
      k = damp(k, want, 10, dt);
      if (!fig || k < 0.01) { if (!want) { g.visible = false; } return; }
      const p = fig.group.position; g.position.set(p.x, p.y, p.z);
      const still = reduced.matches, q = still ? 0 : (t * 0.8) % 1;
      glow.material.opacity = 0.7 * k; ring.material.opacity = 0.95 * k;
      pulse.scale.setScalar(1 + q * 0.9); pulse.material.opacity = (1 - q) * 0.7 * k;
      pin.position.y = 1.95 + (still ? 0 : Math.sin(t * 3) * 0.08); pin.rotation.y = still ? 0 : t * 1.5; pin.material.opacity = 0.95 * k;
    },
  };
}

// ------------------------------------------------------------------ selection: spotlight + ring dial
/* The figure whose dossier is open. Original geometry only: rings, ticks and abstract marks.
 * No pentagrams, hexagrams or other symbols with religious or occult meaning. */
function circleTexture(kind) {
  const S = 512, c = document.createElement("canvas"); c.width = c.height = S;
  const x = c.getContext("2d"), m = S / 2;
  x.strokeStyle = "#fff"; x.fillStyle = "#fff"; x.lineCap = "round"; x.lineJoin = "round";
  const ring = (r, w) => { x.lineWidth = w; x.beginPath(); x.arc(m, m, r, 0, Math.PI * 2); x.stroke(); };
  const at = (r, a) => [m + Math.cos(a) * r, m + Math.sin(a) * r];
  if (kind === "outer") {
    ring(244, 8); ring(228, 3.5);
    for (let i = 0; i < 96; i++) {                       // fine ticks between the two rims
      const a = (i / 96) * Math.PI * 2, long = i % 8 === 0, [x1, y1] = at(long ? 230 : 233, a), [x2, y2] = at(long ? 242 : 239, a);
      x.lineWidth = long ? 4.5 : 2.5; x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke();
    }
    ring(176, 5); ring(166, 2.5);
    for (let i = 0; i < 12; i++) {                       // twelve abstract marks in the band
      const a = (i / 12) * Math.PI * 2 + Math.PI / 12, [cx, cy] = at(198, a);
      x.save(); x.translate(cx, cy); x.rotate(a + Math.PI / 2); x.lineWidth = 4.5;
      const k = i % 3;
      x.beginPath();
      if (k === 0) { x.moveTo(-10, 8); x.lineTo(0, -10); x.lineTo(10, 8); }            // chevron
      else if (k === 1) { x.moveTo(-10, -6); x.lineTo(10, -6); x.moveTo(-6, 6); x.lineTo(6, 6); }   // two bars
      else { x.arc(0, 0, 7, 0, Math.PI * 2); x.moveTo(0, -14); x.lineTo(0, -9); }    // ring and stem
      x.stroke(); x.restore();
    }
    for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2, [px, py] = at(171, a); x.beginPath(); x.arc(px, py, 2.6, 0, Math.PI * 2); x.fill(); }
  } else {
    ring(150, 5); ring(108, 3);
    x.lineWidth = 4; x.beginPath();                      // a dodecagon, its vertices joined to the inner ring
    for (let i = 0; i <= 12; i++) { const [px, py] = at(140, (i / 12) * Math.PI * 2); i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.stroke();
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2, [x1, y1] = at(110, a), [x2, y2] = at(138, a); x.lineWidth = 2; x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke(); }
    ring(46, 5); ring(30, 2.5);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function gradientTexture(stops, w = 4, h = 256) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const x = c.getContext("2d"), g = x.createLinearGradient(0, h, 0, 0);
  stops.forEach(([p, a]) => g.addColorStop(p, `rgba(255,255,255,${a})`));
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** The case's shadow on the floor: dark under the board, gone 5 units out. */
function footprintTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d"); x.filter = "blur(13px)"; x.fillStyle = "rgba(6,8,7,.92)"; x.fillRect(40, 48, 176, 160);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function shadeTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 10, 64, 64, 64);
  g.addColorStop(0, "rgba(28,24,16,.55)"); g.addColorStop(0.75, "rgba(28,24,16,.42)"); g.addColorStop(1, "rgba(28,24,16,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function glowTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, "rgba(255,248,226,.45)"); g.addColorStop(1, "rgba(255,248,226,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function createSelection(world) {
  const LIGHT = 0xfff3d6;
  const add = (map, opacity = 1) => new THREE.MeshBasicMaterial({ map, color: LIGHT, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const g = new THREE.Group(); g.visible = false; world.add(g);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), add(circleTexture("outer"))); outer.rotation.x = -Math.PI / 2;
  const inner = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), add(circleTexture("inner"))); inner.rotation.x = -Math.PI / 2;
  const shock = new THREE.Mesh(new THREE.RingGeometry(0.92, 1.0, 64), add(null, 0.9)); shock.rotation.x = -Math.PI / 2;
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.72, 3.6, 40, 1, true),
    add(gradientTexture([[0, 0.42], [0.3, 0.16], [1, 0]]), 0.6));
  column.position.y = 1.8;
  const sweeps = [0, 1].map(() => { const r = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.7, 48), add(null, 0)); r.rotation.x = -Math.PI / 2; g.add(r); return r; });
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: LIGHT, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55 }));
  halo.scale.set(2.2, 2.6, 1); halo.position.y = 0.85;
  const N = 46, pos = new Float32Array(N * 3), seeds = new Float32Array(N);
  for (let i = 0; i < N; i++) { seeds[i] = Math.random(); }
  const pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const sparks = new THREE.Points(pg, new THREE.PointsMaterial({ color: LIGHT, size: 0.09, map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  const lamp = new THREE.PointLight(0xfff1d6, 0, 5, 1.6); lamp.position.y = 1.3;
  // a soft dark disc under the circle: white light needs contrast on a cream pad
  const under = new THREE.Mesh(new THREE.CircleGeometry(1.75, 48), new THREE.MeshBasicMaterial({ map: shadeTexture(), transparent: true, depthWrite: false }));
  under.rotation.x = -Math.PI / 2; under.position.y = -0.01;
  g.add(under, outer, inner, shock, column, halo, sparks, lamp);

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let fig = null, t0 = 0, fading = false, fadeT0 = 0;
  const ease = (p) => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);

  return {
    get figure() { return fig; },
    set(f, now) {
      if (f) { fig = f; t0 = now; fading = false; g.visible = true; }
      else if (fig) { fading = true; fadeT0 = now; }
    },
    update(dt, t, size = 1) {
      g.scale.setScalar(size);
      if (!g.visible || !fig) return;
      const p = fig.group.position; g.position.set(p.x, p.y + 0.035, p.z);
      const still = reduced.matches;
      let k = ease((t - t0) / 0.55);                           // rise in
      if (fading) { k *= 1 - ease((t - fadeT0) / 0.35); if (t - fadeT0 > 0.35) { g.visible = false; fig = null; return; } }
      if (still) k = fading ? k : 1;
      // the circle rises out of the ground and unfolds
      const s = 0.25 + 0.75 * k;
      outer.scale.setScalar(s); inner.scale.setScalar(s * 0.92);
      outer.position.y = -0.04 + 0.06 * k; inner.position.y = outer.position.y + 0.005;
      outer.material.opacity = k; inner.material.opacity = 0.9 * k; under.material.opacity = 0.85 * k; under.scale.setScalar(s);
      if (!still) { outer.rotation.z += dt * 0.35; inner.rotation.z -= dt * 0.6; }
      // one shock ring when it lands
      const sp = (t - t0) / 0.7;
      shock.visible = !still && sp < 1;
      if (shock.visible) { shock.scale.setScalar(0.6 + sp * 2.2); shock.material.opacity = 0.9 * (1 - sp); }
      // the column of light grows up from the circle
      column.scale.set(1, Math.max(0.01, k), 1); column.position.y = 1.8 * k;
      column.material.opacity = 0.6 * k * (still ? 1 : 0.9 + 0.1 * Math.sin(t * 3));
      halo.material.opacity = 0.55 * k; lamp.intensity = 7 * k;
      // sweep rings travel up the column
      sweeps.forEach((r, i) => {
        const q = still ? 0 : ((t * 0.65 + i * 0.5) % 1);
        r.position.y = 0.05 + q * 2.6; r.scale.setScalar(1 - q * 0.25); r.material.opacity = still ? 0 : (1 - q) * 0.7 * k;
      });
      // motes of light drifting up
      sparks.visible = !still;
      if (!still) {
        const a = pg.attributes.position;
        for (let i = 0; i < N; i++) {
          const life = (t * (0.25 + seeds[i] * 0.3) + seeds[i]) % 1, ang = seeds[i] * 40 + life * 2.5, rr = 0.25 + seeds[i] * 0.6;
          a.setXYZ(i, Math.cos(ang) * rr, life * 2.8, Math.sin(ang) * rr);
        }
        a.needsUpdate = true; sparks.material.opacity = k;
      }
    },
  };
}

// ------------------------------------------------------------------ manga portrait (dossier)
const _pv = new THREE.Vector3();

/** Unit vector from the figure toward the camera, in world space.
 *  The mesh faces its local +Z (binoculars and the helmet mark sit on +Z, the pack on -Z)
 *  and its left is local +X. The camera sits in front, 30° to that left, below the aim
 *  point. A knocked figure has rolled toward local -X, so the camera moves to that side. */
function portraitDirection(root, pose) {
  const side = (pose === "knocked" ? -64 : 30) * Math.PI / 180;
  const below = (pose === "knocked" ? -8 : 17) * Math.PI / 180;
  const c = Math.cos(below);
  return new THREE.Vector3(Math.sin(side) * c, -Math.sin(below), Math.cos(side) * c).applyQuaternion(root.quaternion).normalize();
}

/** NDC bounds of the visible vertices. The ink shells are included, so the outline counts. */
function portraitSpan(cam, root) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  root.traverse((o) => {
    if (!o.isMesh || !o.visible || !o.geometry?.attributes?.position) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      _pv.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(cam);
      if (_pv.z < -1 || _pv.z > 1) continue;
      if (_pv.x < minX) minX = _pv.x; if (_pv.x > maxX) maxX = _pv.x;
      if (_pv.y < minY) minY = _pv.y; if (_pv.y > maxY) maxY = _pv.y;
    }
  });
  return { minX, maxX, minY, maxY };
}

/** Three-quarter front view. The figure keeps its own facing. The silhouette fills the
 *  square down to a baseline just above the dossier's family tag, without clipping the helmet. */
function framePortrait(cam, root, pose) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverse((o) => {
    if (!o.isMesh || !o.visible || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
  });
  const offset = portraitDirection(root, pose);
  const aim = box.isEmpty() ? new THREE.Vector3(0, 0.7, 0) : box.getCenter(new THREE.Vector3());
  // Feet sit just above the family tag. The canvas is anchored to the bottom of the panel and
  // bleeds past it, so a full 84% of the square would plant the base on that tag.
  const TOP = 0.96, BOTTOM = -0.34, HEIGHT = 0.84, WIDTH = 0.9;
  const heightTarget = Math.min(HEIGHT, (TOP - BOTTOM) / 2);
  cam.position.copy(aim).add(offset);
  cam.lookAt(aim);
  cam.updateMatrixWorld();
  let dist = box.isEmpty() ? 2.2 : fitDistance(cam, aim, box, 1);
  const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  for (let i = 0; i < 6; i++) {
    cam.position.copy(aim).addScaledVector(offset, dist);
    cam.lookAt(aim);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const s = portraitSpan(cam, root);
    const h = (s.maxY - s.minY) / 2, w = (s.maxX - s.minX) / 2;
    if (!(h > 0.02)) break;
    dist *= Math.max(h / heightTarget, w / WIDTH);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    aim.addScaledVector(up, (s.minY - BOTTOM) * dist * tanV);
  }
  cam.position.copy(aim).addScaledVector(offset, dist);
  cam.lookAt(aim);
  cam.updateProjectionMatrix();
}

/** Ink on paper: solid black for the darkest paint, a dot screen for shade, bare paper in the light, and the
 *  role's own colour. `line` > 0 draws the outline instead: the same shapes, a little larger, inside out. */
function inkMaterial({ line = 0, tint = null, color = null, cell = 6 }) {
  return new THREE.ShaderMaterial({
    side: line ? THREE.BackSide : THREE.FrontSide, vertexColors: !color && !line && !tint,
    uniforms: { uLine: { value: line }, uCell: { value: cell }, uLight: { value: new THREE.Vector3(-0.42, 0.72, 0.55).normalize() }, uTint: { value: tint || new THREE.Color(0, 0, 0) }, uHas: { value: tint ? 1 : 0 }, uCol: { value: color || new THREE.Color(1, 1, 1) } },
    vertexShader: `uniform float uLine; varying vec3 vN; varying vec3 vC; uniform vec3 uCol;
      void main() {
        vN = normalMatrix * normal; vC = uCol;
        #ifdef USE_COLOR
          vC *= color;
        #endif
        vec4 p = modelViewMatrix * vec4( position, 1.0 );
        p.xyz += normalize( vN ) * uLine;
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `uniform float uLine, uCell, uHas; uniform vec3 uLight, uTint; varying vec3 vN; varying vec3 vC;
      void main() {
        vec3 ink = vec3( 0.075, 0.078, 0.07 ), paper = vec3( 0.968, 0.952, 0.914 );
        if ( uLine > 0.0 ) { gl_FragColor = vec4( ink, 1.0 ); return; }
        float l = dot( normalize( vN ), uLight ), lum = dot( vC, vec3( 0.3, 0.59, 0.11 ) );
        float shade = 1.0 - smoothstep( -0.15, 0.42, l ), dark = 1.0 - smoothstep( 0.02, 0.2, lum );
        float cover = clamp( shade * 0.5 + dark * 0.22 * ( 1.0 - smoothstep( 0.55, 0.8, l ) ), 0.0, 0.8 );
        if ( lum < 0.028 && uHas < 0.5 ) cover = l > 0.86 ? 0.3 : 1.0;              // boots, visor, webbing in black
        vec2 q = mat2( 0.7071, -0.7071, 0.7071, 0.7071 ) * gl_FragCoord.xy / uCell;
        float d = length( fract( q ) - 0.5 ), r = sqrt( cover / 3.1416 ), aa = 0.7 / uCell;
        float dot_ = cover > 0.95 ? 1.0 : cover < 0.03 ? 0.0 : 1.0 - smoothstep( r - aa, r + aa, d );
        gl_FragColor = vec4( uHas > 0.5 ? uTint * ( 1.0 - 0.28 * smoothstep( 0.3, 0.6, shade ) ) : mix( paper, ink, dot_ ), 1.0 );
      }`,
  });
}
let easel = null;                                      // the drawing board: one render target, kept between portraits
/** Draws a figure alone, from a low angle, in ink with its role's colour. Returns a canvas `size` px square,
 *  or cut to the figure when `trim` is set. */
function renderPortrait(renderer, fig, size = 420, trim = false) {
  const S = size, scene = new THREE.Scene(), px = S / 440;
  if (!easel || easel.width !== S) { if (easel) easel.dispose(); easel = new THREE.WebGLRenderTarget(S, S, { samples: 4 }); }
  const role = new THREE.Color(fig.info.color).convertLinearToSRGB();
  const clone = fig.group.clone(true), used = [], own = new Map();
  clone.position.set(0, 0, 0); clone.scale.setScalar(1);  // keep the yaw: the camera is placed off this facing
  const cell = Math.max(4, 6 * px), band = inkMaterial({ tint: role, cell }), paint = inkMaterial({ cell });
  used.push(band, paint);
  const all = []; clone.traverse((o) => { if (o.isMesh) all.push(o); });
  for (const o of all) {
    if (!o.material.visible || o.userData.contact) { o.visible = false; continue; }
    if (o.material === fig.roleMat) o.material = band;
    else if (o.geometry.attributes.color) o.material = paint;
    else {
      const c = o.material.color, k = c.getHex();
      if (!own.has(k)) { const m = inkMaterial({ color: c.clone(), cell }); own.set(k, m); used.push(m); }
      o.material = own.get(k);
    }
  }
  scene.add(clone);
  const cam = new THREE.PerspectiveCamera(36, 1, 0.05, 50);
  framePortrait(cam, clone, fig.pose);
  // the outline is a fixed share of the picture, whatever the camera's distance
  const line = inkMaterial({ line: 0.0052 * cam.position.length() }); used.push(line);
  for (const o of all) if (o.visible) { const h = new THREE.Mesh(o.geometry, line); o.add(h); }
  const px4 = new Uint8Array(S * S * 4), tone = renderer.toneMapping, shadows = renderer.shadowMap.autoUpdate;
  renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(easel); renderer.setClearColor(0x000000, 0); renderer.clear();
  renderer.render(scene, cam);
  renderer.readRenderTargetPixels(easel, 0, 0, S, S, px4);
  if (S > 512) { easel.dispose(); easel = null; }
  renderer.setRenderTarget(null); renderer.toneMapping = tone; renderer.shadowMap.autoUpdate = shadows;
  used.forEach((m) => m.dispose());
  const out = document.createElement("canvas"); out.width = out.height = S;
  const ctx = out.getContext("2d"), img = ctx.createImageData(S, S), to = img.data;
  let x0 = S, x1 = 0, y0 = S, y1 = 0;
  for (let y = 0; y < S; y++) {                        // flip, and undo the edges' premultiplied alpha
    let i = (S - 1 - y) * S * 4, j = y * S * 4;
    for (let x = 0; x < S; x++, i += 4, j += 4) {
      const a = px4[i + 3]; if (!a) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const k = a === 255 ? 1 : 255 / a;
      to[j] = px4[i] * k; to[j + 1] = px4[i + 1] * k; to[j + 2] = px4[i + 2] * k; to[j + 3] = a;
    }
  }
  if (trim && x1 > x0) { out.width = x1 - x0 + 3; out.height = y1 - y0 + 3; ctx.putImageData(img, 1 - x0, 1 - y0); } else ctx.putImageData(img, 0, 0);
  return out;
}
