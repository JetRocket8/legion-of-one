/* Legion of One — how the sand table is made: light, surfaces, and drawing many small things at once.
 * DESIGN.md §4. Original code; no textures are loaded, every surface is computed.
 */
import * as THREE from "./vendor/three.module.min.js";

// ------------------------------------------------------------------ light
/** Shadows with an even, soft edge and no grain, and the lamp's falloff: the light is a pool over the
 *  middle of the table that thins out toward the corners. The shadow camera frames the whole board, so
 *  its coordinates (0..1) also say where in the pool a point lies. Call once, before the first render. */
export function softShadows() {
  const C = THREE.ShaderChunk, src = C.shadowmap_pars_fragment;
  if (src.includes("lampPool")) return;
  const head = "float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {";
  const i = src.indexOf(head), j = src.indexOf("return mix( 1.0, shadow, shadowIntensity );", i);
  if (i < 0 || j < 0) return;                          // another three.js: keep its own shadows
  const body = `
    shadowCoord.xyz /= shadowCoord.w; shadowCoord.z += shadowBias;
    float shadow = 1.0;
    if ( shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0 && shadowCoord.z <= 1.0 ) {
      // a tent filter, five texels wide, from nine hardware-filtered taps
      vec2 size = shadowMapSize / shadowRadius, uv = shadowCoord.xy * size, base = floor( uv + 0.5 ), f = uv + 0.5 - base;
      base = ( base - 0.5 ) / size;
      vec3 uw = vec3( 4.0 - 3.0 * f.x, 7.0, 1.0 + 3.0 * f.x ), vw = vec3( 4.0 - 3.0 * f.y, 7.0, 1.0 + 3.0 * f.y );
      vec3 u = vec3( ( 3.0 - 2.0 * f.x ) / uw.x - 2.0, ( 3.0 + f.x ) / uw.y, f.x / uw.z + 2.0 ) / size.x;
      vec3 v = vec3( ( 3.0 - 2.0 * f.y ) / vw.x - 2.0, ( 3.0 + f.y ) / vw.y, f.y / vw.z + 2.0 ) / size.y;
      shadow = 0.0;
      for ( int a = 0; a < 3; a ++ ) for ( int b = 0; b < 3; b ++ )
        shadow += uw[ a ] * vw[ b ] * texture( shadowMap, vec3( base + vec2( u[ a ], v[ b ] ), shadowCoord.z ) );
      shadow /= 144.0;
    }
    return mix( 1.0, shadow, shadowIntensity ) * lampPool( shadowCoord.xy );`;
  C.shadowmap_pars_fragment = src.slice(0, i)
    + "float lampPool( vec2 p ) { p = ( p - 0.5 ) * vec2( 1.0, 1.12 ); return 1.0 - 0.5 * smoothstep( 0.22, 0.7, length( p ) ); }\n"
    + head + body + src.slice(j + "return mix( 1.0, shadow, shadowIntensity );".length);
}

/** The room the table stands in, for reflections: dark walls, a wide warm lamp overhead, a cool window. */
export function studio(renderer) {
  const room = new THREE.Scene(), box = new THREE.BoxGeometry(1, 1, 1), used = [];
  const add = (color, power, x, y, z, sx, sy, sz, side = THREE.FrontSide) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side }));
    m.position.set(x, y, z); m.scale.set(sx, sy, sz); room.add(m); used.push(m.material);
  };
  add(0x39423b, 0.55, 0, 0, 0, 40, 24, 40, THREE.BackSide);
  add(0x6d5a3c, 0.5, 0, -11, 0, 34, 1, 34);            // the warm floor and the sand throw light back up
  add(0xffe2b8, 9, -5, 10.5, -3, 13, 0.4, 7);          // the lamp
  add(0xfff0d8, 4, 8, 10.5, 6, 5, 0.4, 5);
  add(0xbdd4ff, 3, 19, 3, 5, 0.4, 7, 11);              // the window
  add(0xffd7a0, 1.4, -19, 0, 8, 0.4, 5, 9);
  add(0xffe3bd, 2.4, 0, 2, 19, 24, 5, 0.4);            // from where the viewer stands: the front rail and its plaque
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(room, 0.035);
  pm.dispose(); box.dispose(); used.forEach((m) => m.dispose());
  return rt;
}

/** Gives reflections to what is polished: varnish, enamel, brass, painted steel. Matte things skip that work. */
export function polish(o, room) {
  o.traverse((x) => { const m = x.material; if (m && m.isMeshStandardMaterial && m.envMap !== room && (m.isMeshPhysicalMaterial || m.metalness > 0.1 || m.roughness < 0.56)) { if (!m.envMap) m.envMapIntensity *= 0.55; m.envMap = room; m.needsUpdate = true; } });
}

// ------------------------------------------------------------------ surfaces
/** One small square of random values, shared by every surface; the shaders smooth it into noise with a single fetch. */
const uNoise = { value: (() => {
  const S = 256, d = new Uint8Array(S * S); let a = 9173;
  for (let i = 0; i < d.length; i++) { a = (Math.imul(a, 1103515245) + 12345) >>> 0; d[i] = a >>> 16; }
  const t = new THREE.DataTexture(d, S, S, THREE.RedFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
})() };
const NOISE = `
  uniform sampler2D uNoise;
  float vn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); return textureLod( uNoise, ( i + 0.5 + f * f * ( 3.0 - 2.0 * f ) ) / 256.0, 0.0 ).r; }
  float fbn( vec2 p ) { return vn( p ) * 0.55 + vn( p * 2.13 + 7.1 ) * 0.3 + vn( p * 4.7 - 3.3 ) * 0.15; }
  // detail finer than a pixel fades out instead of sparkling
  float seen( float freq, float px ) { return 1.0 - smoothstep( 0.22, 0.75, px * freq ); }
`;
/** Adds code to a standard material: `vPw` is the point in the room, so patterns never stretch with the board. */
function dress(m, key, { uniforms = {}, vertexPars = "", vertex = "", pars = "", color = "", rough = "", normal = "" } = {}) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, { uNoise });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nvarying vec3 vPw;\n${vertexPars}`)
      .replace("#include <project_vertex>", `#include <project_vertex>\nvec4 atW = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\natW = instanceMatrix * atW;\n#endif\nvPw = ( modelMatrix * atW ).xyz;\n${vertex}`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vPw;\n${NOISE}${pars}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${color}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${rough}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${normal}`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/** Oiled walnut. `along` is the axis the grain runs on. */
export function wood(color, opts = {}, along = "x") {
  const p = along === "x" ? "vec3( vPw.x, vPw.y, vPw.z )" : "vec3( vPw.z, vPw.y, vPw.x )";
  return dress(new THREE.MeshStandardMaterial({ color, roughness: 0.42, envMapIntensity: 0.6, ...opts }), "wood-" + along, {
    color: `
      vec3 wp = ${p}; float wpx = length( fwidth( wp ) );
      vec2 wq = vec2( wp.x * 0.22, ( wp.y * 0.8 + wp.z ) * 1.0 );
      float warp = fbn( vec2( wp.x * 0.32, wq.y * 2.2 ) );
      float band = 0.5 + 0.5 * sin( wq.y * 17.0 + warp * 13.0 + wp.x * 0.25 );
      float fine = vn( vec2( wp.x * 2.6, wq.y * 74.0 ) ), pore = smoothstep( 0.72, 0.95, vn( vec2( wp.x * 5.0, wq.y * 120.0 ) ) );
      float grainK = seen( 30.0, wpx );
      diffuseColor.rgb *= mix( 0.74, 1.22, band * 0.6 + warp * 0.4 );
      diffuseColor.rgb *= 1.0 + ( fine - 0.5 ) * 0.34 * grainK - pore * 0.22 * seen( 60.0, wpx );
      diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.12, 0.93, 0.8 ), warp * 0.55 );`,
    rough: `roughnessFactor = clamp( roughnessFactor + ( band - 0.5 ) * 0.12 + pore * 0.2 * seen( 60.0, wpx ), 0.08, 1.0 );`,
  });
}

const RELIEF = (freq, amp) => `
  { float rk = seen( ${freq.toFixed(1)}, gpx );
    if ( rk > 0.0 ) { vec2 q = vPw.xz * ${freq.toFixed(1)}; float e = 0.35;
      vec2 g = vec2( vn( q + vec2( e, 0.0 ) ) - vn( q - vec2( e, 0.0 ) ), vn( q + vec2( 0.0, e ) ) - vn( q - vec2( 0.0, e ) ) );
      normal = normalize( normal - ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz * ${amp.toFixed(2)} * rk ); } }`;

/** The board's ground: baked colours, sand grain, and the roads, worn into it rather than laid on top.
 *  aLane = distance to the nearest road over its half width, that direction's x share, 1 for a mountain trail, snow cover. */
export function groundMaterial(span) {
  return dress(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), "ground", {
    uniforms: { uSpan: { value: span }, uRoad: { value: new THREE.Color(0xb08d58) } },
    vertexPars: "attribute vec4 aLane; varying vec4 vLane; varying float vUp;", vertex: "vLane = aLane; vUp = normal.y;",
    pars: "varying vec4 vLane; varying float vUp; uniform vec2 uSpan; uniform vec3 uRoad;",
    color: `
      float gpx = length( fwidth( vPw ) );
      float broad = fbn( vPw.xz * 0.55 ), mid = vn( vPw.xz * 5.0 ), speck = vn( vPw.xz * 26.0 );
      diffuseColor.rgb *= 0.91 + broad * 0.18;
      diffuseColor.rgb *= 1.0 + ( mid - 0.5 ) * 0.07 + ( speck - 0.5 ) * 0.16 * seen( 26.0, gpx );
      // the road's own width is kept when the board is drawn out
      float away = vLane.x * sqrt( mix( uSpan.y * uSpan.y, uSpan.x * uSpan.x, clamp( vLane.y, 0.0, 1.0 ) ) );
      float lane = away + ( vn( vPw.xz * 1.7 ) - 0.5 ) * 0.3 + ( vn( vPw.xz * 7.0 ) - 0.5 ) * 0.22 + ( speck - 0.5 ) * 0.12;
      float onRoad = 1.0 - smoothstep( 0.72, 1.12, lane );
      float ruts = ( 1.0 - smoothstep( 0.0, 0.2, abs( away - 0.5 + ( vn( vPw.xz * 1.1 ) - 0.5 ) * 0.12 ) ) ) * ( 1.0 - vLane.z );
      vec3 packed = uRoad * ( 0.95 + broad * 0.12 + ( mid - 0.5 ) * 0.08 ) * ( 1.0 - ruts * 0.13 );
      packed = mix( packed, packed * vec3( 0.94, 0.99, 0.86 ) * 1.05, ( 1.0 - smoothstep( 0.0, 0.26, away ) ) * 0.6 * ( 1.0 - vLane.z ) );
      diffuseColor.rgb = mix( diffuseColor.rgb, packed, onRoad * 0.86 );
      // the bank of loose sand the wheels push aside
      diffuseColor.rgb *= 1.0 + 0.07 * smoothstep( 0.95, 1.12, lane ) * ( 1.0 - smoothstep( 1.12, 1.5, lane ) );
      // bare rock: beds tilted a little, cracked, darker in the seams
      float rocky = smoothstep( 0.86, 0.66, vUp ) * smoothstep( 0.35, 0.8, vPw.y );
      if ( rocky > 0.0 ) {
        float across = vPw.x * 0.8 + vPw.z * 0.6, beds = vPw.y * 5.2 + across * 0.7 + fbn( vPw.xz * 0.9 ) * 2.4;
        float bed = 0.5 + 0.5 * sin( beds * 2.6 ), grit = fbn( vec2( across * 5.0, vPw.y * 8.0 ) ), crack = 1.0 - smoothstep( 0.0, 0.09, abs( vn( vec2( across * 3.1, vPw.y * 1.5 ) ) - 0.5 ) );
        diffuseColor.rgb *= mix( 1.0, ( 0.78 + 0.3 * bed ) * ( 0.74 + 0.52 * grit ) * ( 1.0 - 0.3 * crack ), rocky );
      }
      // snow ends in a crisp, ragged line, blue in its hollows
      float drift = smoothstep( 0.4, 0.56, vLane.w + ( fbn( vPw.xz * 3.4 ) - 0.5 ) * 0.62 );
      diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.66, 0.75, 0.84 ), vec3( 0.9, 0.92, 0.93 ), smoothstep( 0.45, 0.9, vUp ) ) * ( 0.95 + 0.08 * mid ), drift );`,
    rough: "roughnessFactor = mix( roughnessFactor, 0.62, drift );",
    normal: RELIEF(17, 0.34),
  });
}
/** Banks of packed earth, the same as the roads they carry. */
export function earthMaterial() {
  return dress(new THREE.MeshStandardMaterial({ color: 0xb08d58, roughness: 0.95 }), "earth", {
    color: `float gpx = length( fwidth( vPw ) );
      diffuseColor.rgb *= ( 0.9 + 0.22 * fbn( vPw.xz * 1.6 ) ) * ( 1.0 + ( vn( vPw.xz * 26.0 ) - 0.5 ) * 0.16 * seen( 26.0, gpx ) );`,
    normal: RELIEF(17, 0.3),
  });
}

/** Water that moves: slow swell, a soft web of light over the shallows, foam where it meets the sand.
 *  `sd` (per vertex) is the distance from the shore; the river uses its uv (across, along) instead. */
export function waterMaterial(river = false, { fade = [1e6, 1e6 + 1] } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      uNoise, uTime: { value: 0 }, uGlare: { value: 0 }, uRiver: { value: river ? 1 : 0 },
      uDeep: { value: new THREE.Color(0x0f4152) }, uShallow: { value: new THREE.Color(0x3f9a9c) }, uPale: { value: new THREE.Color(0x8cc7b6) },
      uSky: { value: new THREE.Color(0xc9dcdd) }, uFoam: { value: new THREE.Color(0xf3efe2) },
      uSun: { value: new THREE.Vector3(-16, 26, -6).normalize() },
      uFade: { value: new THREE.Vector2(fade[0], fade[1]) }, uMouth: { value: new THREE.Vector3(0, 0, 0) },
    },
    vertexShader: `
      attribute float sd;
      uniform float uTime, uRiver;
      varying vec3 vW; varying float vSd; varying vec2 vUv;
      void main() {
        vSd = sd; vUv = uv;
        vec4 w = modelMatrix * vec4( position, 1.0 );
        if ( uRiver < 0.5 ) w.y += 0.03 * sin( w.x * 1.3 + uTime * 1.2 ) * sin( w.z * 1.7 - uTime * 0.9 ) * smoothstep( 0.4, 1.6, sd );
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float uTime, uRiver, uGlare; uniform vec3 uDeep, uShallow, uPale, uSky, uFoam, uSun, uMouth; uniform vec2 uFade;
      varying vec3 vW; varying float vSd; varying vec2 vUv;
      ${NOISE}
      float swell( vec2 p ) {
        return sin( p.x * 1.6 + uTime * 0.7 ) * 0.42 + sin( p.y * 2.1 - uTime * 0.95 ) * 0.38
             + sin( dot( p, vec2( 2.7, 3.1 ) ) + uTime * 1.4 ) * 0.2 + ( vn( p * 3.1 + vec2( uTime * 0.35, -uTime * 0.28 ) ) - 0.5 ) * 0.5 + ( vn( p * 8.3 - vec2( uTime * 0.6, uTime * 0.5 ) ) - 0.5 ) * 0.16;
      }
      vec3 facing( vec2 p, float s ) {
        vec2 e = vec2( 0.06, 0.0 ); float c = swell( p );
        return normalize( vec3( ( c - swell( p + e.xy ) ) * s * 2.0, 1.0, ( c - swell( p + e.yx ) ) * s * 2.0 ) );
      }
      // two drifting noises, bright where both cross their middle: a net of light
      float net( vec2 p ) {
        vec2 w = vec2( vn( p * 1.7 + uTime * 0.12 ), vn( p * 1.7 + 9.0 - uTime * 0.1 ) ) * 0.9;
        float a = 1.0 - abs( vn( p * 2.3 + w + uTime * 0.16 ) * 2.0 - 1.0 ), b = 1.0 - abs( vn( p * 2.9 - w - uTime * 0.13 ) * 2.0 - 1.0 );
        return pow( a, 7.0 ) * 0.6 + pow( b, 9.0 ) * 0.5;
      }
      void main() {
        bool isR = uRiver > 0.5;
        if ( ! isR && vSd < 0.05 ) discard;
        // one water: the river is shaded like the sea by the time it reaches the mouth ( k = 1 )
        float k = isR ? smoothstep( uFade.x - 3.0, uFade.x, vUv.y ) : 1.0;
        float across = isR ? 1.0 - abs( vUv.x - 0.5 ) * 2.0 : 0.0;      // 0 at the strip's edge, 1 mid-stream
        vec2 pR = vec2( vUv.x * 2.4, vUv.y * 1.3 - uTime * 0.8 ), pS = vW.xz;
        float shoal = max( vSd, 0.05 ) + ( vn( pS * 0.8 ) - 0.5 ) * 0.9 * smoothstep( 0.3, 1.4, vSd );
        float dS = smoothstep( 0.05, 2.7, shoal );
        float bed = 0.22 + 0.5 * smoothstep( 0.15, 0.9, across );
        float depth = isR ? max( bed * ( 1.0 - 0.3 * k ), dS ) : dS;
        vec3 n = normalize( mix( facing( pR, 0.5 ), facing( pS, 0.62 ), k ) );
        vec3 v = normalize( cameraPosition - vW );
        vec3 col = mix( mix( uPale, uShallow, smoothstep( 0.0, 0.34, depth ) ), uDeep, smoothstep( 0.24, 1.0, depth ) );
        col *= 0.93 + 0.16 * fbn( pS * 0.33 + uTime * 0.015 );
        col += uShallow * net( mix( pR * vec2( 1.0, 0.5 ), pS, k ) ) * pow( 1.0 - depth, 1.6 ) * 0.55;
        float fres = pow( 1.0 - max( dot( n, v ), 0.0 ), 4.0 );
        col = mix( col, uSky, fres * 0.55 );
        col += ( n.x * -0.6 + n.z * -0.35 ) * 0.09 * uSky;              // the lamp side of each swell is lighter
        vec3 h = normalize( uSun + v );
        float spec = pow( max( dot( n, h ), 0.0 ), 220.0 );
        col += vec3( 1.0, 0.9, 0.72 ) * spec * 0.9 * ( 1.0 - uGlare * 0.92 );
        float foam = 0.0, a;
        if ( isR ) {
          // streaks drawn out along the current, a pale lap at the banks; both die away into the estuary
          float run = vn( vec2( vUv.x * 13.0, vUv.y * 1.5 - uTime * 1.5 ) ) * 0.6 + vn( vec2( vUv.x * 27.0 + 5.0, vUv.y * 2.6 - uTime * 2.3 ) ) * 0.4;
          foam = ( smoothstep( 0.62, 0.86, run ) * 0.3 * smoothstep( 0.15, 0.55, across ) + ( 1.0 - smoothstep( 0.16, 0.42, across + ( run - 0.5 ) * 0.2 ) ) * smoothstep( 0.05, 0.2, across ) * 0.22 ) * ( 1.0 - k );
          a = mix( 0.92, mix( 0.82, 0.95, dS ), k ) * smoothstep( 0.0, mix( 0.2, 0.34, k ), across );    // a clear bank all the way out
          float ragged = ( uFade.y - uFade.x ) * 0.3 * swell( pS * 0.6 ) * smoothstep( uFade.x, mix( uFade.x, uFade.y, 0.4 ), vUv.y ) * ( 1.0 - smoothstep( uFade.y - 0.5, uFade.y, vUv.y ) );
          a *= 1.0 - smoothstep( uFade.x, uFade.y, vUv.y + ragged );    // past the mouth only the sea is left
        } else {
          // the wash slides up the sand and back; behind it, lace that breaks up and thins out
          float lap = 0.2 + 0.1 * sin( uTime * 0.7 + pS.x * 0.55 + pS.y * 0.4 ) + ( fbn( pS * 1.5 + uTime * 0.05 ) - 0.5 ) * 0.34;
          float lace = fbn( pS * 5.2 + vec2( uTime * 0.12, -uTime * 0.09 ) );
          float lip = smoothstep( lap - 0.07, lap, vSd ) * ( 1.0 - smoothstep( lap, lap + 0.13 + 0.12 * lace, vSd ) );
          float trail = smoothstep( lap, lap + 0.1, vSd ) * ( 1.0 - smoothstep( lap + 0.1, lap + 0.75, vSd ) ) * smoothstep( 0.5, 0.72, lace );
          float roll = fract( vSd * 0.55 + uTime * 0.09 + ( vn( pS * 0.6 ) - 0.5 ) * 0.5 );
          float crest = smoothstep( 0.0, 0.03, roll ) * ( 1.0 - smoothstep( 0.03, 0.16, roll ) ) * smoothstep( 0.42, 0.75, vn( pS * 1.3 + 3.0 ) ) * ( 1.0 - smoothstep( 1.1, 2.3, vSd ) ) * smoothstep( 0.5, 0.9, vSd );
          foam = max( lip * 0.85, max( trail * 0.5, crest * 0.4 * ( 0.4 + lace ) ) );
          a = mix( 0.42, 0.96, smoothstep( 0.0, 0.5, depth ) ) * smoothstep( lap - 0.1, lap + 0.02, vSd );
        }
        if ( uMouth.z > 0.5 ) {
          // the estuary: no surf across the river's mouth, and a plume of lighter river water fanning into the bay
          vec2 rel = vW.xz - uMouth.xy;
          if ( ! isR ) foam *= smoothstep( 1.8, 3.8, length( rel ) );
          float fan = 0.85 * ( 1.0 - smoothstep( 0.0, 3.2, length( vec2( rel.x * 1.25, rel.y - 1.4 ) ) ) ) * smoothstep( -1.2, 0.6, rel.y ) * k;
          col = mix( col, uShallow * 1.02, fan * ( 0.4 + 0.3 * vn( pS * 1.4 - uTime * 0.2 ) ) );
          col = mix( col, uDeep, fan * 0.14 );
          if ( ! isR ) a = mix( a, 0.9, fan * 0.5 );
        }
        col = mix( col, uFoam, foam );
        gl_FragColor = vec4( col, max( a, foam ) );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Raised ground: turf and sand mixed on top, bands of earth and stone down the sides. */
export function plateauMaterial() {
  return dress(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), "plateau", {
    uniforms: { uTurf: { value: new THREE.Color(0x7c8b52) }, uTurf2: { value: new THREE.Color(0xa39b69) }, uEarth: { value: new THREE.Color(0xa3835a) }, uStone: { value: new THREE.Color(0x7d6245) } },
    vertexPars: "varying float vUp;", vertex: "vUp = normal.y;",
    pars: "varying float vUp; uniform vec3 uTurf, uTurf2, uEarth, uStone;",
    color: `
      float gpx = length( fwidth( vPw ) ), speck = vn( vPw.xz * 24.0 ), patchy = fbn( vPw.xz * 0.5 + 4.0 );
      vec3 turf = mix( uTurf, uTurf2, smoothstep( 0.32, 0.7, patchy ) ) * ( 0.93 + 0.14 * vn( vPw.xz * 4.0 ) );
      turf *= 1.0 + ( speck - 0.5 ) * 0.2 * seen( 24.0, gpx );
      float lay = vPw.y * 7.5 + ( fbn( vPw.xz * 1.3 ) - 0.5 ) * 2.6;
      vec3 side = mix( uEarth, uStone, 0.5 + 0.5 * sin( lay * 2.0 ) ) * ( 0.86 + 0.28 * vn( vec2( ( vPw.x + vPw.z ) * 3.0, vPw.y * 16.0 ) ) );
      diffuseColor.rgb = mix( side, turf, smoothstep( 0.45, 0.8, vUp ) );`,
    normal: `if ( vUp > 0.7 ) ${RELIEF(16, 0.3)}`,
  });
}

// ------------------------------------------------------------------ contact shadows
let blob = null;
/** The soft dark patch where a thing meets the ground. One quad; `w` and `d` are its full size. */
export function contact(w, d = w, { x = 0, y = 0.012, z = 0, ry = 0, strength = 0.5 } = {}) {
  if (!blob) {
    const S = 64, data = new Uint8Array(S * S * 4);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const r = Math.min(1, Math.hypot(i + 0.5 - S / 2, j + 0.5 - S / 2) / (S / 2)), k = 1 - r;
      data[(j * S + i) * 4 + 3] = Math.round(255 * k * k * (3 - 2 * k));
    }
    const map = new THREE.DataTexture(data, S, S); map.magFilter = map.minFilter = THREE.LinearFilter; map.needsUpdate = true;
    const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
    blob = { map, geo, mats: new Map() };
  }
  if (!blob.mats.has(strength)) blob.mats.set(strength, new THREE.MeshBasicMaterial({ color: 0x2a1c0e, map: blob.map, transparent: true, opacity: strength, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
  const m = new THREE.Mesh(blob.geo, blob.mats.get(strength));
  m.position.set(x, y, z); m.rotation.y = ry; m.scale.set(w, 1, d); m.renderOrder = 1; m.userData.contact = true;
  return m;
}

// ------------------------------------------------------------------ many small things, few draws
/** Things that never move on their own. Meshes that share a shape and a finish are drawn together,
 *  each with its own place and colour. The board can still be drawn out: see `stretch`. */
export class Batch {
  constructor(world) { this.world = world; this.kinds = new Map(); this.finishes = new Map(); }
  /** Moves every still mesh of `host` (a child of the world) into the batch. `skip`: parts that move. */
  take(host, skip = new Set(), turns = false) {
    host.updateMatrix();
    const at = host.position, gone = []; this.turning = turns;
    const walk = (o, m) => {
      if (skip.has(o)) return;
      if (o.isMesh && !Array.isArray(o.material) && o.visible) { this.add(o, m, at); gone.push(o); }
      for (const c of [...o.children]) { c.updateMatrix(); walk(c, new THREE.Matrix4().multiplyMatrices(m, c.matrix)); }
    };
    walk(host, host.matrix.clone());
    for (const o of gone) if (o !== host) o.removeFromParent();
    let left = false; host.traverse((o) => { left = left || skip.has(o); });
    if (!left) host.removeFromParent();
  }
  add(o, m, at) {
    const q = o.material, plain = q.isMeshStandardMaterial && !q.map && !q.emissiveMap && q.emissive.getHex() === 0 && !q.transparent && q.side === THREE.FrontSide && !Object.hasOwn(q, "onBeforeCompile");
    const finish = plain ? [q.type, q.roughness, q.metalness, q.flatShading, q.vertexColors, q.clearcoat || 0].join() : q.uuid;
    if (!this.finishes.has(finish)) {
      let f = q;
      if (plain) { f = q.clone(); f.color.set(0xffffff); }
      this.finishes.set(finish, f);
    }
    const key = `${o.geometry.uuid}|${finish}|${o.castShadow}|${o.renderOrder}`;
    if (!this.kinds.has(key)) this.kinds.set(key, { geo: o.geometry, mat: this.finishes.get(finish), cast: o.castShadow, flat: !!o.userData.contact, order: o.renderOrder, items: [] });
    const e = m.elements;
    this.kinds.get(key).items.push({ e: Float32Array.from(e), p: [at.x, at.z], c: plain ? q.color.clone() : null, turns: this.turning });
  }
  build() {
    for (const k of this.kinds.values()) {
      const m = k.mesh = new THREE.InstancedMesh(k.geo, k.mat, k.items.length);
      m.castShadow = k.cast; m.receiveShadow = !k.flat; m.renderOrder = k.order; m.frustumCulled = false; m.matrixAutoUpdate = false;
      if (k.items[0].c) k.items.forEach((it, i) => m.setColorAt(i, it.c));
      this.world.add(m);
    }
    this.stretch(1, 1);
  }
  /** The world is scaled by (sx, 1, sz). Every thing takes that back out around its own foot, so only its place moves. */
  stretch(sx, sz, yaw = 0) {
    const cos = Math.cos(yaw), sin = Math.sin(yaw), r = new Float32Array(16);
    for (const { mesh, items } of this.kinds.values()) {
      if (!mesh) continue;
      const a = mesh.instanceMatrix.array;
      items.forEach(({ e: e0, p, turns }, i) => {
        let e = e0;
        if (turns && yaw) {                              // posts turn about their middle to face the viewer
          r.set(e0); e = r;
          for (const k of [0, 4, 8]) { r[k] = e0[k] * cos + e0[k + 2] * sin; r[k + 2] = e0[k + 2] * cos - e0[k] * sin; }
          const x = e0[12] - p[0], z = e0[14] - p[1]; r[12] = p[0] + x * cos + z * sin; r[14] = p[1] + z * cos - x * sin;
        }
        a.set(e, i * 16);
        const o = i * 16;
        a[o] /= sx; a[o + 4] /= sx; a[o + 8] /= sx; a[o + 2] /= sz; a[o + 6] /= sz; a[o + 10] /= sz;
        a[o + 12] = p[0] + (e[12] - p[0]) / sx; a[o + 14] = p[1] + (e[14] - p[1]) / sz;
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/** One material for all the painted parts of a miniature: colour, roughness, metal and varnish come from the vertices. */
export const PAINT = (() => {
  const m = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 1, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.45, envMapIntensity: 0.55 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 aSurf; varying vec3 vSurf;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvSurf = aSurf.xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vSurf;")
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vSurf.x;").replace("#include <metalnessmap_fragment>", "float metalnessFactor = vSurf.y;")
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.clearcoat = vSurf.z;");
  };
  m.customProgramCacheKey = () => "paint";
  return m;
})();
/** Joins meshes that move together into one. Undersides are painted a shade darker, as a modeller would. */
export function fuse(parent, meshes, material = PAINT) {
  if (!meshes.length) return null;
  let nv = 0, ni = 0;
  for (const o of meshes) { const g = o.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), surf = new Uint8Array(nv * 4);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni), v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let a = 0, b = 0;
  for (const o of meshes) {
    o.updateMatrix(); nm.getNormalMatrix(o.matrix);
    const P = o.geometry.attributes.position, N = o.geometry.attributes.normal, I = o.geometry.index, q = o.material, c = q.color;
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(o.matrix).toArray(pos, (a + i) * 3);
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(nor, (a + i) * 3);
      const k = 0.8 + 0.2 * Math.min(1, v.y * 0.5 + 0.62);
      col[(a + i) * 3] = c.r * k; col[(a + i) * 3 + 1] = c.g * k; col[(a + i) * 3 + 2] = c.b * k;
      surf[(a + i) * 4] = q.roughness * 255; surf[(a + i) * 4 + 1] = q.metalness * 255; surf[(a + i) * 4 + 2] = (q.clearcoat || 0) * 255;
    }
    if (I) for (let i = 0; i < I.count; i++) idx[b++] = a + I.getX(i); else for (let i = 0; i < P.count; i++) idx[b++] = a + i;
    a += P.count; o.removeFromParent();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3)); g.setAttribute("aSurf", new THREE.BufferAttribute(surf, 4, true)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  const m = new THREE.Mesh(g, material); m.castShadow = m.receiveShadow = true; parent.add(m);
  return m;
}
