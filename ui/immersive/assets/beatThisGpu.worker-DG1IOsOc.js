const e=`
fn erf_f32(v: f32) -> f32 {
  let a = abs(v);
  let x = 1.0 / (1.0 + 0.3275911 * a);
  let y = 1.0 - ((((1.061405429 * x - 1.453152027) * x + 1.421413741) * x - 0.284496736) * x + 0.254829592) * x * exp(-a * a);
  return select(-y, y, v >= 0.0);
}
fn gelu(v: f32) -> f32 { return 0.5 * v * (1.0 + erf_f32(v * 0.7071067811865476)); }
`,t=`
struct P { frames: u32, bins: u32 }
@group(0) @binding(0) var<storage, read> mel: array<f32>;      // [T, bins]
@group(0) @binding(1) var<storage, read> scale: array<f32>;
@group(0) @binding(2) var<storage, read> shift: array<f32>;
@group(0) @binding(3) var<storage, read_write> out: array<f32>; // [bins, T]
@group(0) @binding(4) var<uniform> p: P;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= p.frames * p.bins) { return; }
  let f = i / p.frames;
  let t = i % p.frames;
  out[i] = mel[t * p.bins + f] * scale[f] + shift[f];
}
`,n=`
${e}
struct P { fout: u32, frames: u32, cin: u32, cout: u32, kf: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read> w: array<f32>;   // [kf, 3, cin, cout] = [K, cout]
@group(0) @binding(2) var<storage, read> b: array<f32>;
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@group(0) @binding(4) var<uniform> p: P;
var<workgroup> as_: array<f32, 1024>; // [64 rows][16 k]
var<workgroup> bs_: array<f32, 1024>; // [16 k][64 cols]

fn gather(row: u32, k: u32) -> f32 {
  let ci = k % p.cin;
  let tap = k / p.cin;
  let dt = tap % 3u;
  let df = tap / 3u;
  let t = row % p.frames;
  let fo = row / p.frames;
  let ti = i32(t) + i32(dt) - 1;
  if (ti < 0 || ti >= i32(p.frames)) { return 0.0; }
  return x[((fo * p.kf + df) * p.frames + u32(ti)) * p.cin + ci];
}

@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(local_invocation_index) li: u32) {
  let m = p.fout * p.frames;
  let kTotal = p.kf * 3u * p.cin;
  let row0 = wg.y * 64u;
  let col0 = wg.x * 64u;
  var acc: array<array<f32, 4>, 4>;
  for (var k0 = 0u; k0 < kTotal; k0 += 16u) {
    for (var i = 0u; i < 4u; i++) {
      let idx = li + i * 256u;
      let ar = row0 + idx / 16u;
      let ak = k0 + idx % 16u;
      var av = 0.0;
      if (ar < m && ak < kTotal) { av = gather(ar, ak); }
      as_[idx] = av;
      let bk = k0 + idx / 64u;
      let bc = col0 + idx % 64u;
      var bv = 0.0;
      if (bk < kTotal && bc < p.cout) { bv = w[bk * p.cout + bc]; }
      bs_[idx] = bv;
    }
    workgroupBarrier();
    for (var kk = 0u; kk < 16u; kk++) {
      var a: array<f32, 4>;
      var bb: array<f32, 4>;
      for (var i = 0u; i < 4u; i++) { a[i] = as_[(l.y * 4u + i) * 16u + kk]; }
      for (var j = 0u; j < 4u; j++) { bb[j] = bs_[kk * 64u + l.x * 4u + j]; }
      for (var i = 0u; i < 4u; i++) {
        for (var j = 0u; j < 4u; j++) { acc[i][j] += a[i] * bb[j]; }
      }
    }
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let r = row0 + l.y * 4u + i;
    if (r >= m) { continue; }
    for (var j = 0u; j < 4u; j++) {
      let c = col0 + l.x * 4u + j;
      if (c >= p.cout) { continue; }
      y[r * p.cout + c] = gelu(acc[i][j] + b[c]);
    }
  }
}
`,r=(t,n=`f32`)=>{let r=n!==`f32`;return`
${r?`enable f16;`:``}
${e}
struct P { m: u32, n: u32, k: u32, flags: u32, posDiv: u32, posMod: u32, dmodel: u32, wStride: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
${t}
@group(0) @binding(2) var<storage, read> bias: array<f32>;
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@group(0) @binding(4) var<storage, read> table: array<f32>; // [pos][16][cos, sin]
@group(0) @binding(5) var<uniform> p: P;
${r?`var<workgroup> as_: array<vec4h, 256>; // [16 k][16 row quads]
var<workgroup> bs_: array<vec4h, 256>; // [16 k][16 col quads]
var<workgroup> sums_: array<vec4f, 256>; // per-loader row sums of squares
const A_SCALE = 64.0;`:`var<workgroup> as_: array<vec4f, 256>; // [16 k][16 row quads]; afterwards the per-loader row sums of squares
var<workgroup> bs_: array<vec4f, 256>; // [16 k][16 col quads]`}
@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(local_invocation_index) li: u32) {
  let row0 = wg.y * 64u;
  let col0 = wg.x * 64u;
  var acc: array<vec4f, 4>; // acc[j] = rows 4*l.y..+3 of column 4*l.x + j
  // Loader roles: A - invocation li reads k = li % 16 of row quad li / 16; B - k = li / 16, col quad li % 16.
  let aK = li % 16u;
  let aQuad = li / 16u;
  let bK = li / 16u;
  let bQuad = li % 16u;
  var squares = vec4f(0.0);
  for (var k0 = 0u; k0 < p.k; k0 += 16u) {
    var av = vec4f(0.0);
    let ak = k0 + aK;
    if (ak < p.k) {
      for (var r = 0u; r < 4u; r++) {
        let row = row0 + aQuad * 4u + r;
        if (row < p.m) { av[r] = x[row * p.k + ak]; }
      }
    }
    squares = fma(av, av, squares);
    as_[aK * 16u + aQuad] = ${r?`vec4h(select(av, av / A_SCALE, (p.flags & 4u) != 0u))`:`av`};
    var bv = ${r?`vec4h`:`vec4f`}(0.0);
    let bk = k0 + bK;
    let bc = col0 + bQuad * 4u;
    if (bk < p.k && bc < p.n) { bv = weightQuad((bk * p.wStride + bc) / 4u); }
    bs_[bK * 16u + bQuad] = bv;
    workgroupBarrier();
${r?`${n===`math`?`    var part: array<vec4h, 4>;
`:``}    for (var kk = 0u; kk < 16u; kk++) {
      let a = as_[kk * 16u + l.y];
      let b = bs_[kk * 16u + l.x];
${n===`math`?`      part[0] = fma(a, vec4h(b.x), part[0]);
      part[1] = fma(a, vec4h(b.y), part[1]);
      part[2] = fma(a, vec4h(b.z), part[2]);
      part[3] = fma(a, vec4h(b.w), part[3]);
    }
    for (var j = 0u; j < 4u; j++) { acc[j] += vec4f(part[j]); }`:`      let af = vec4f(a);
      let bf = vec4f(b);
      acc[0] = fma(af, vec4f(bf.x), acc[0]);
      acc[1] = fma(af, vec4f(bf.y), acc[1]);
      acc[2] = fma(af, vec4f(bf.z), acc[2]);
      acc[3] = fma(af, vec4f(bf.w), acc[3]);
    }`}`:`    for (var kk = 0u; kk < 16u; kk++) {
      let a = as_[kk * 16u + l.y];
      let b = bs_[kk * 16u + l.x];
      acc[0] = fma(a, vec4f(b.x), acc[0]);
      acc[1] = fma(a, vec4f(b.y), acc[1]);
      acc[2] = fma(a, vec4f(b.z), acc[2]);
      acc[3] = fma(a, vec4f(b.w), acc[3]);
    }`}
    workgroupBarrier();
  }
  // The 16 loaders of row quad q are invocations 16q..16q+15; their partial sums meet in ${r?`sums_`:`as_`}.
  ${r?`sums_`:`as_`}[li] = squares;
  workgroupBarrier();
  var rowScale = vec4f(1.0);
  if ((p.flags & 4u) != 0u) {
    var total = vec4f(0.0);
    for (var t = 0u; t < 16u; t++) { total += ${r?`sums_`:`as_`}[l.y * 16u + t]; }
    rowScale = ${r?`A_SCALE`:`1.0`} / max(sqrt(total), vec4f(1e-12));
  }
  for (var i = 0u; i < 4u; i++) {
    let r = row0 + l.y * 4u + i;
    if (r >= p.m) { continue; }
    var v: array<f32, 4>;
    for (var j = 0u; j < 4u; j++) {
      let c = min(col0 + l.x * 4u + j, p.n - 1u);
      v[j] = acc[j][i] * rowScale[i] + bias[c];
    }
    let c0 = col0 + l.x * 4u;
    if ((p.flags & 8u) != 0u && c0 < 2u * p.dmodel) {
      let pos = (r / p.posDiv) % p.posMod;
      for (var pair = 0u; pair < 2u; pair++) {
        let t = (pos * 16u + ((c0 + 2u * pair) % 32u) / 2u) * 2u;
        let cs = table[t];
        let sn = table[t + 1u];
        let x0 = v[2u * pair];
        let x1 = v[2u * pair + 1u];
        v[2u * pair] = x0 * cs - x1 * sn;
        v[2u * pair + 1u] = x1 * cs + x0 * sn;
      }
    }
    for (var j = 0u; j < 4u; j++) {
      let c = c0 + j;
      if (c >= p.n) { continue; }
      var res = v[j];
      let o = r * p.n + c;
      if ((p.flags & 1u) != 0u) { res = gelu(res); }
      if ((p.flags & 2u) != 0u) { res += y[o]; }
      y[o] = res;
    }
  }
}
`},i=r(`
@group(0) @binding(1) var<storage, read> w: array<vec4f>;
fn weightQuad(i: u32) -> vec4f { return w[i]; }`),a=r(`
@group(0) @binding(1) var<storage, read> w: array<vec2u>; // four fp16 columns per element
fn weightQuad(i: u32) -> vec4f { let q = w[i]; return vec4f(unpack2x16float(q.x), unpack2x16float(q.y)); }`),o=`
@group(0) @binding(1) var<storage, read> w: array<vec4h>;
fn weightQuad(i: u32) -> vec4h { return w[i]; }`,s=r(o,`storage`),c=r(o,`math`),l=e=>`
${e?`enable f16;`:``}
struct P { n: u32, heads: u32, width: u32, dmodel: u32, seqStride: u32, batchStride: u32 }
@group(0) @binding(0) var<storage, read> qkv: array<f32>;
@group(0) @binding(1) var<storage, read_write> o: array<f32>; // [rows, dmodel]
@group(0) @binding(2) var<uniform> p: P;
const TILE = 32u;
var<workgroup> ks: array<${e?.k?`vec4h`:`vec4f`}, 256>; // [TILE keys][8 x vec4]
var<workgroup> vs: array<${e?`vec4h`:`vec4f`}, 256>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let b = wg.z;
  let h = wg.y;
  let qi = wg.x * 64u + l.x;
  let valid = qi < p.n;
  let qrow = b * p.batchStride + min(qi, p.n - 1u) * p.seqStride;
  var q: array<vec4f, 8>;
  var acc: array<vec4f, 8>;
  let qBase = qrow * p.width + h * 32u;
  for (var d = 0u; d < 8u; d++) {
    q[d] = vec4f(qkv[qBase + 4u * d], qkv[qBase + 4u * d + 1u], qkv[qBase + 4u * d + 2u], qkv[qBase + 4u * d + 3u]) * 0.17677669529663687;
    acc[d] = vec4f(0.0);
  }
  var m = -3.0e38;
  var sum = 0.0;
  for (var k0 = 0u; k0 < p.n; k0 += TILE) {
    // 32 keys x 8 vec4 = 256 vec4 each for K and V, four per invocation.
    for (var i = 0u; i < 4u; i++) {
      let idx = l.x + i * 64u;
      let kj = k0 + idx / 8u;
      var kv = vec4f(0.0);
      var vv = vec4f(0.0);
      if (kj < p.n) {
        let base = (b * p.batchStride + kj * p.seqStride) * p.width + h * 32u + (idx % 8u) * 4u;
        let kb = base + p.dmodel;
        let vb = base + 2u * p.dmodel;
        kv = vec4f(qkv[kb], qkv[kb + 1u], qkv[kb + 2u], qkv[kb + 3u]);
        vv = vec4f(qkv[vb], qkv[vb + 1u], qkv[vb + 2u], qkv[vb + 3u]);
      }
      ks[idx] = ${e?.k?`vec4h(kv)`:`kv`};
      vs[idx] = ${e?`vec4h(vv)`:`vv`};
    }
    workgroupBarrier();
    // Constant trip counts so the compiler unrolls and keeps s[] in registers; keys past the end
    // of the sequence get a score of -3e38, whose exp is exactly 0.
    var s: array<f32, 32>;
    var tileMax = -3.0e38;
    for (var j = 0u; j < TILE; j++) {
      var dotv = vec4f(0.0);
      for (var d = 0u; d < 8u; d++) { dotv = fma(q[d], ${e?.k?`vec4f(ks[j * 8u + d])`:`ks[j * 8u + d]`}, dotv); }
      s[j] = select(-3.0e38, dotv.x + dotv.y + dotv.z + dotv.w, k0 + j < p.n);
      tileMax = max(tileMax, s[j]);
    }
    let mNew = max(m, tileMax);
    let r = exp(m - mNew);
    sum *= r;
    for (var d = 0u; d < 8u; d++) { acc[d] *= r; }
    m = mNew;
${e?.pv?`    var part: array<vec4h, 8>;
    for (var j = 0u; j < TILE; j++) {
      let e = exp(s[j] - m);
      sum += e;
      let eh = vec4h(f16(e));
      for (var d = 0u; d < 8u; d++) { part[d] = fma(eh, vs[j * 8u + d], part[d]); }
    }
    for (var d = 0u; d < 8u; d++) { acc[d] += vec4f(part[d]); }`:`    for (var j = 0u; j < TILE; j++) {
      let e = exp(s[j] - m);
      sum += e;
      for (var d = 0u; d < 8u; d++) { acc[d] = fma(vec4f(e), ${e?`vec4f(vs[j * 8u + d])`:`vs[j * 8u + d]`}, acc[d]); }
    }`}
    workgroupBarrier();
  }
  if (!valid) { return; }
  let gate = 1.0 / (1.0 + exp(-qkv[qrow * p.width + 3u * p.dmodel + h]));
  let scale = gate / sum;
  let oBase = qrow * p.dmodel + h * 32u;
  for (var d = 0u; d < 8u; d++) {
    let v = acc[d] * scale;
    o[oBase + 4u * d] = v.x;
    o[oBase + 4u * d + 1u] = v.y;
    o[oBase + 4u * d + 2u] = v.z;
    o[oBase + 4u * d + 3u] = v.w;
  }
}
`,u=l(null),d=l({k:!0,pv:!1}),f=l({k:!0,pv:!0}),p=`
struct P { freqs: u32, frames: u32, channels: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read_write> y: array<f32>;
@group(0) @binding(2) var<uniform> p: P;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= p.freqs * p.frames * p.channels) { return; }
  let c = i % p.channels;
  let t = (i / p.channels) % p.frames;
  let f = i / (p.channels * p.frames);
  y[(t * p.freqs + f) * p.channels + c] = x[i];
}
`,m=`
struct P { frames: u32 }
@group(0) @binding(0) var<storage, read> l: array<f32>;
@group(0) @binding(1) var<storage, read_write> out: array<f32>;
@group(0) @binding(2) var<uniform> p: P;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let t = id.x;
  if (t >= p.frames) { return; }
  out[t] = l[t * 2u] + l[t * 2u + 1u];
  out[p.frames + t] = l[t * 2u + 1u];
}
`,h={sliceMs:1/0,inFlight:1},g={sliceMs:2,inFlight:1},_=(e,t=h)=>{let n=Math.max(1,Math.floor(t.inFlight)),r=[],i=[],a=0,o=0,s=0;return{async submit(c,l=!1){let u=performance.now();e.submit([c]),o+=1,a+=1;let d=e.onSubmittedWorkDone().then(()=>{--a,i.push(performance.now()-u)});d.catch(()=>void 0),r.push(d);try{if(l){await Promise.all(r.splice(0));return}for(n>1&&t.frame?await Promise.race([d,t.frame()]):n===1&&await d;a>=n;)await r.shift()}finally{s+=performance.now()-u}},get slices(){return o},get waitedMs(){return s},get roundTrips(){return i}}},v=(e,t)=>{let n=/* @__PURE__ */ new Set,r=0;for(let i=0;i<e.length;i+=1){let a=e[i];r>0&&r+a>t&&(n.add(i),r=0),r+=a}return n};var y=class{constructor(e){this.dispatches=e,this.sums=null,this.runs=0,this.broken=!1,this.cuts=null}get wanted(){return!this.broken&&this.runs<2}get costs(){return this.broken||this.runs===0||!this.sums?null:this.sums.map(e=>e/this.runs)}get unusable(){return this.broken}record(e){if(this.broken||this.runs>=2)return;let t=0,n=e.length===this.dispatches;for(let r=0;n&&r<e.length;r+=1){let i=e[r];(!Number.isFinite(i)||i<0)&&(n=!1),t+=i}if(!n||t<=0){this.runs===0&&(this.broken=!0);return}this.sums??=new Float64Array(this.dispatches);for(let t=0;t<e.length;t+=1)this.sums[t]+=e[t];this.runs+=1,this.cuts=null}giveUp(){this.broken=!0}cutsFor(e){let t=this.costs;return t?(this.cuts?.sliceMs!==e&&(this.cuts={sliceMs:e,at:v(t,e)}),this.cuts.at):null}};const b=(e,t)=>{let n=new Float64Array(t);for(let r=0;r<t;r+=1)n[r]=Number(e[r*2+1]-e[r*2])/1e6;return n},x=e=>{if(!e.length)return 0;let t=[...e].sort((e,t)=>e-t);return t[t.length>>1]},S=(e,t)=>{let n=0,r=0;for(let t of e)n+=t,r=Math.max(r,t);return{dispatches:e.length,totalMs:n,longestMs:r,slices:v(e,t).size+1}},C=e=>{let t=null,n=0,r=[];return{next:()=>{let i=e;return i?(t??=new Promise(a=>{try{i(e=>{n&&e>n&&(r.push(e-n),r.length>32&&r.shift()),n=e,t=null,a()})}catch{e=void 0}}),t):new Promise(()=>void 0)},get frameMs(){return r.length?Math.min(...r):null}}},w=e=>Math.min(4,Math.max(1,(e&&e>0?e:1e3/120)/4)),T=1500,E=e=>e.reduce((e,t)=>e*t,1),D=/* @__PURE__ */ new WeakMap,O=/* @__PURE__ */ new Map([[t,`stem_bn`],[n,`conv`],[i,`matmul`],[a,`matmul`],[s,`matmul`],[c,`matmul`],[u,`attention`],[d,`attention`],[f,`attention`],[p,`flatten`],[m,`sum_head`]]);var k=class e{constructor(e,t,n,r,i,a){this.device=e,this.build=t,this.melBuffer=n,this.outBuffer=r,this.owned=i,this.variant=a,this.graphs=/* @__PURE__ */ new Map,this.reported=!1}get bytes(){let e=this.owned.reduce((e,t)=>e+t.size,0);for(let t of this.graphs.values())e+=t.owned.reduce((e,t)=>e+t.size,0);return e}graph(e){let t=this.graphs.get(e);if(!t){for(let[e,t]of this.graphs)e!==1500&&(t.owned.forEach(e=>e.destroy()),this.graphs.delete(e));let n=this.build(e),r=n.steps.filter(e=>e.kind===`dispatch`).length,i=new y(r);if(e===1500){let e=D.get(this.device);e||D.set(this.device,e=/* @__PURE__ */ new Map);let t=e.get(this.variant);t?i=t:e.set(this.variant,i)}t={...n,dispatches:r,costs:i},this.graphs.set(e,t)}return t}static async create(r,o,l,h={}){if(h.f16&&!r.features.has(`shader-f16`))throw Error(`beat_this f16: device lacks shader-f16`);let g=T,_=[],v=(e,t=0)=>{let n=r.createBuffer({size:Math.max(16,e*4),usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST|t});return _.push(n),n},y=v(Math.ceil(o.byteLength/4));r.queue.writeBuffer(y,0,o.buffer,o.byteOffset,o.byteLength);let b=e=>{let t=l.tensors[e];if(!t)throw Error(`beat_this weights: missing tensor ${e}`);return t},x=e=>{let{byte_offset:t,shape:n,dtype:r,stride:i}=b(e),a=i?n[0]*i:E(n);return{buffer:y,offset:t,size:a*(r===`f16`?2:4)}},S=e=>l.tensors[e].shape,C=l.hyper_parameters.transformer_dim,w=l.hyper_parameters.stem_dim,D=l.hyper_parameters.ff_mult,k=32*g,A=e=>3*e+e/32,j=v(g*128),M=v(g*128),N=[v(k*w),v(k*w)],P=v(Math.max(k*A(w),g*A(C))),F=v(k*w),I=v(Math.max(k*w*D,g*C*D)),L=v(g*4*w*8),R=v(g*2),z=v(g*2),ee=v(4096),B=o.byteOffset+b(`rope.freqs`).byte_offset,V=new Float32Array(o.buffer.slice(B,B+64)),te=new Float32Array(g*16*2);for(let e=0;e<g;e+=1)for(let t=0;t<16;t+=1){let n=Math.fround(Math.fround(e)*V[t]);te[(e*16+t)*2]=Math.cos(n),te[(e*16+t)*2+1]=Math.sin(n)}let ne=v(te.length);r.queue.writeBuffer(ne,0,te);let re=/* @__PURE__ */ new Map,ie=e=>{let t=re.get(e);return t||(t=r.createComputePipeline({layout:`auto`,compute:{module:r.createShaderModule({code:e}),entryPoint:`main`}}),re.set(e,t)),t},ae=new e(r,e=>{let o=[],g=e=>{let t=new Uint32Array(Math.ceil(e.length/4)*4);t.set(e);let n=r.createBuffer({size:t.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});return r.queue.writeBuffer(n,0,t),o.push(n),n},_=[],v=`stem`,y=(e,t,n,i,a=``)=>{let o=ie(e),s=[...t,{buffer:g(n)}].map((e,t)=>({binding:t,resource:e})),c=`${v} ${O.get(e)}${a?` ${a}`:``}`;_.push({kind:`dispatch`,label:c,pipeline:o,group:r.createBindGroup({layout:o.getBindGroupLayout(0),entries:s}),count:i})},T=e=>[Math.ceil(e/64),1,1],E=(e,t,n)=>_.push({kind:`stage`,name:e,buffer:t,floats:n}),D=(e,t,n,r,o,l,u={posDiv:1,posMod:1,dmodel:0})=>{let[d,f]=S(t),{dtype:p,stride:m}=b(t);if(!m)throw Error(`beat_this weights: ${t} has no row stride (re-export the weights)`);let g=h.f16===`math`?c:s;y(p===`f16`?h.f16?g:a:i,[{buffer:e},x(t),n?x(n):{buffer:ee},{buffer:r},{buffer:ne}],[o,f,d,l,u.posDiv,u.posMod,u.dmodel,m],[Math.ceil(f/64),Math.ceil(o/64),1],t.split(`.`).slice(-2).join(`.`))},k=(e,t,n,r,i)=>{let a=r/32,o=3*r+a;v=t,D(e,`${t}.attn.qkvg.w`,`${t}.attn.qkvg.b`,P,n,12,{posDiv:i.posDiv,posMod:i.n,dmodel:r}),y(h.f16?h.f16===`math`?f:d:u,[{buffer:P},{buffer:F}],[i.n,a,o,r,i.seqStride,i.batchStride],[Math.ceil(i.n/64),a,i.batches]),D(F,`${t}.attn.out.w`,null,e,n,2),D(e,`${t}.ff.w1`,`${t}.ff.b1`,I,n,5),D(I,`${t}.ff.w2`,`${t}.ff.b2`,e,n,2)};y(t,[{buffer:j},x(`stem.bn.scale`),x(`stem.bn.shift`),{buffer:M}],[e,128],T(e*128));let A=32,B=w;y(n,[{buffer:M},x(`stem.conv.w`),x(`stem.conv.b`),{buffer:N[0]}],[A,e,1,B,4],[Math.ceil(B/64),Math.ceil(A*e/64),1]);let V=0;E(`stem`,N[V],A*e*B);for(let t=0;t<3;t+=1){let r=A*e;k(N[V],`block${t}.freq`,r,B,{n:A,seqStride:e,batchStride:1,batches:e,posDiv:e}),E(`block${t}_freq`,N[V],r*B),k(N[V],`block${t}.time`,r,B,{n:e,seqStride:1,batchStride:e,batches:A,posDiv:1}),E(`block${t}_time`,N[V],r*B);let i=1-V;v=`block${t}`,y(n,[{buffer:N[V]},x(`block${t}.conv.w`),x(`block${t}.conv.b`),{buffer:N[i]}],[A/2,e,B,B*2,2],[Math.ceil(B*2/64),Math.ceil(A/2*e/64),1]),V=i,A/=2,B*=2,E(`block${t}_conv`,N[V],A*e*B)}v=`frontend`,y(p,[{buffer:N[V]},{buffer:L}],[A,e,B],T(A*e*B)),V=1-V,D(L,`frontend.linear.w`,`frontend.linear.b`,N[V],e,0),E(`frontend`,N[V],e*C);for(let t=0;t<l.hyper_parameters.n_layers;t+=1)k(N[V],`layer${t}`,e,C,{n:e,seqStride:1,batchStride:e,batches:1,posDiv:1}),E(`layer${t}`,N[V],e*C);return v=`head`,D(N[V],`head.w`,`head.b`,R,e,4),y(m,[{buffer:R},{buffer:z}],[e],T(e)),E(`logits`,z,e*2),{steps:_,owned:o}},j,z,_,h.f16??`f32`);return ae.graph(g),await r.queue.onSubmittedWorkDone(),ae}async run(e,t={}){let n=e.length/128;if(!Number.isInteger(n)||n<1||n>1500)throw Error(`beat_this chunk must be 1..${T} frames x 128, got ${e.length} values`);let r=this.graph(n),{steps:i}=r,{device:a}=this;a.queue.writeBuffer(this.melBuffer,0,e.buffer,e.byteOffset,e.byteLength);let o=t.slice??`none`,s=o===`paced`,c=s?t.pacing??g:{sliceMs:1/0,inFlight:Math.max(1,t.inFlight??1)},l=a.features.has(`timestamp-query`)&&r.dispatches*2<=4096,u=!1;s&&r.costs.wanted&&!l&&(r.costs.giveUp(),u=!0);let d=l&&(t.profile||s&&r.costs.wanted)?a.createQuerySet({type:`timestamp`,count:r.dispatches*2}):null,f=s?r.costs.cutsFor(c.sliceMs):null,p=_(a.queue,s&&!f?{...c,inFlight:1}:c),m=s?void 0:t.between,h=a.createCommandEncoder(),v=[],y=null,C=!1,w=async(e=!1)=>{y?.end(),y=null;let t=h.finish();h=a.createCommandEncoder(),C=!1,await p.submit(t,e)},E=0,D=performance.now();for(let e of i){if(o===`dispatch`&&y&&(await w(),await m?.()),e.kind===`dispatch`){f?.has(E)&&C&&await w(),d&&(y?.end(),y=h.beginComputePass({timestampWrites:{querySet:d,beginningOfPassWriteIndex:E*2,endOfPassWriteIndex:E*2+1}})),y??=h.beginComputePass(),y.setPipeline(e.pipeline),y.setBindGroup(0,e.group),y.dispatchWorkgroups(...e.count),E+=1,C=!0;continue}if((o===`stage`||s&&!f)&&e.name!==`logits`&&C&&(await w(),await m?.()),!t.stages&&e.name!==`logits`)continue;y?.end(),y=null;let n=a.createBuffer({size:e.floats*4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});h.copyBufferToBuffer(e.buffer,0,n,0,e.floats*4),v.push({name:e.name,buffer:n})}y?.end(),y=null;let O=null,k=null;if(d){let e=r.dispatches*16;k=a.createBuffer({size:e,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}),O=a.createBuffer({size:e,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}),h.resolveQuerySet(d,0,r.dispatches*2,k,0),h.copyBufferToBuffer(k,0,O,0,e)}await w(!0);let A=performance.now()-D;k?.destroy(),d?.destroy();let j={};for(let{name:e,buffer:t}of v)await t.mapAsync(GPUMapMode.READ),j[e]=new Float32Array(t.getMappedRange().slice(0)),t.destroy();let M,N;if(O){await O.mapAsync(GPUMapMode.READ);let e=b(new BigInt64Array(O.getMappedRange()),r.dispatches);O.destroy(),t.profile&&(M=i.filter(e=>e.kind===`dispatch`).map((t,n)=>({label:t.label,ms:e[n]}))),r.costs.record(e)}let P=s&&n===1500?r.costs.costs:null;P&&!this.reported&&(N=S(P,c.sliceMs),this.reported=!0),s&&r.costs.unusable&&(u=!0);let F=j.logits;return{beat:F.subarray(0,n),downbeat:F.subarray(n,2*n),gpuMs:p.waitedMs,wallMs:A,slices:p.slices,...s?{paced:{slices:p.slices,sliceMs:c.sliceMs,byCosts:f!==null,inFlight:f?c.inFlight:1,pacedInFlight:c.inFlight,roundTripMs:x(p.roundTrips),...N?{costs:N}:{},...u?{noTimestamps:u}:{}}}:{},...t.stages?{stages:j}:{},...M?{profile:M}:{}}}destroy(){this.owned.forEach(e=>e.destroy()),this.graphs.forEach(e=>e.owned.forEach(e=>e.destroy()))}};const A=1024,j=/* @__PURE__ */ new WeakMap,M=async(e,t,n,r=h)=>{if(n<1||t.length<n*128)throw Error(`percussive: ${t.length} floats for ${n} frames`);let i=j.get(e);i||(i=await e.createComputePipelineAsync({layout:`auto`,compute:{module:e.createShaderModule({code:`
struct Params { frames: u32, first: u32, count: u32 }
@group(0) @binding(0) var<storage, read> mel: array<f32>;
@group(0) @binding(1) var<storage, read_write> energy: array<f32>;
@group(0) @binding(2) var<uniform> p: Params;

const BANDS: i32 = 128;
const HALF: i32 = 8;
const TAPS: i32 = 17;

fn magnitude(frame: i32, band: i32) -> f32 {
  if (frame < 0 || frame >= i32(p.frames) || band < 0 || band >= BANDS) { return 0.0; }
  let v = mel[u32(frame * BANDS + band)];
  // expm1 without its cancellation near 0.
  if (v < 1e-3) { return max(0.0, v + 0.5 * v * v); }
  return exp(v) - 1.0;
}

fn median(values: ptr<function, array<f32, 17>>) -> f32 {
  for (var i = 1; i < TAPS; i++) {
    let value = (*values)[i];
    var j = i - 1;
    while (j >= 0 && (*values)[j] > value) {
      (*values)[j + 1] = (*values)[j];
      j--;
    }
    (*values)[j + 1] = value;
  }
  return (*values)[HALF];
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= p.count) { return; }
  let at = p.first + id.x;
  let frame = i32(at);
  var percussive = 0.0;
  var total = 0.0;
  var taps: array<f32, 17>;
  for (var band = 0; band < BANDS; band++) {
    for (var k = 0; k < TAPS; k++) { taps[k] = magnitude(frame + k - HALF, band); }
    let harmonic = median(&taps);
    for (var k = 0; k < TAPS; k++) { taps[k] = magnitude(frame, band + k - HALF); }
    let hit = median(&taps);
    let value = magnitude(frame, band);
    let e = value * value;
    let hh = harmonic * harmonic;
    let pp = hit * hit;
    if (hh + pp > 0.0) { percussive += e * pp / (hh + pp); }
    total += e;
  }
  energy[2u * at] = percussive;
  energy[2u * at + 1u] = total;
}
`}),entryPoint:`main`}}),j.set(e,i));let a=e.createBuffer({size:n*128*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}),o=e.createBuffer({size:n*2*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}),s=Math.ceil(n/A),c=e.createBuffer({size:s*256,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),l=e.createBuffer({size:n*2*4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});try{e.queue.writeBuffer(a,0,t.buffer,t.byteOffset,n*128*4);let u=_(e.queue,r);for(let t=0;t<s;t+=1){let r=t*A,d=Math.min(A,n-r);e.queue.writeBuffer(c,t*256,new Uint32Array([n,r,d,0]));let f=e.createBindGroup({layout:i.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:a}},{binding:1,resource:{buffer:o}},{binding:2,resource:{buffer:c,offset:t*256,size:16}}]}),p=e.createCommandEncoder(),m=p.beginComputePass();m.setPipeline(i),m.setBindGroup(0,f),m.dispatchWorkgroups(Math.ceil(d/64)),m.end(),t===s-1&&p.copyBufferToBuffer(o,0,l,0,n*2*4),await u.submit(p.finish(),t===s-1)}await l.mapAsync(GPUMapMode.READ);let d=new Float32Array(l.getMappedRange().slice(0));l.unmap();let f=new Float32Array(n),p=new Float32Array(n);for(let e=0;e<n;e+=1)f[e]=d[2*e],p[e]=d[2*e+1];return{percussive:f,total:p}}finally{a.destroy(),o.destroy(),c.destroy(),l.destroy()}},N=`
fn erf_f32(v: f32) -> f32 {
  let a = abs(v);
  let x = 1.0 / (1.0 + 0.3275911 * a);
  let y = 1.0 - ((((1.061405429 * x - 1.453152027) * x + 1.421413741) * x - 0.284496736) * x + 0.254829592) * x * exp(-a * a);
  return select(-y, y, v >= 0.0);
}
fn gelu(v: f32) -> f32 { return 0.5 * v * (1.0 + erf_f32(v * 0.7071067811865476)); }
`,P=e=>e?`
@group(0) @binding(1) var<storage, read> w: array<u32>;
fn wload(e: u32) -> f32 {
  let pair = unpack2x16float(w[e >> 1u]);
  return select(pair.x, pair.y, (e & 1u) == 1u);
}`:`
@group(0) @binding(1) var<storage, read> w: array<f32>;
fn wload(e: u32) -> f32 { return w[e]; }`,F=e=>`
var<workgroup> as_: array<${e===`f16`?`vec4h`:`vec4f`}, 256>;
var<workgroup> bs_: array<${e===`f16`?`vec4h`:`vec4f`}, 256>;`,I=(e,t)=>`${e===`f16`?`vec4h`:`vec4f`}(${t})`,L=e=>e===`f16`?`
    var part: array<vec4h, 4>;
    for (var kk = 0u; kk < 16u; kk++) {
      let a = as_[kk * 16u + l.y];
      let bb = bs_[kk * 16u + l.x];
      for (var i = 0u; i < 4u; i++) { part[i] = fma(vec4h(a[i]), bb, part[i]); }
    }
    for (var i = 0u; i < 4u; i++) { acc[i] += vec4f(part[i]); }`:`
    for (var kk = 0u; kk < 16u; kk++) {
      let a = as_[kk * 16u + l.y];
      let bb = bs_[kk * 16u + l.x];
      for (var i = 0u; i < 4u; i++) { acc[i] = fma(vec4f(a[i]), bb, acc[i]); }
    }`,R=e=>e===`f16`?`enable f16;`:``,z=(e,t)=>`
${F(t)}
@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(local_invocation_index) li: u32) {
  let n = ${e};
  let row0 = wg.y * 64u;
  let col0 = wg.x * 64u;
  var acc: array<vec4f, 4>;
  for (var k0 = 0u; k0 < p.k; k0 += 16u) {
    // Invocation li: rows 4 (li / 16).. at k li % 16 of A, columns 4 (li % 16).. at k li / 16 of B.
    let ak = k0 + li % 16u;
    var av = vec4f(0.0);
    let bk = k0 + li / 16u;
    var bv = vec4f(0.0);
    for (var c = 0u; c < 4u; c++) {
      let ar = row0 + (li / 16u) * 4u + c;
      if (ar < p.m && ak < p.k) { av[c] = wload(ar * p.k + ak); }
      let bc = col0 + (li % 16u) * 4u + c;
      if (bk < p.k && bc < n) { bv[c] = gather(bk, bc); }
    }
    as_[(li % 16u) * 16u + li / 16u] = ${I(t,`av`)};
    bs_[li] = ${I(t,`bv`)};
    workgroupBarrier();${L(t)}
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let r = row0 + l.y * 4u + i;
    if (r >= p.m) { continue; }
    for (var j = 0u; j < 4u; j++) {
      let c = col0 + l.x * 4u + j;
      if (c >= n) { continue; }
      store(r, c, acc[i][j]);
    }
  }
}
`,ee=(e,t=`f32`)=>`
${R(t)}
${N}
struct P { m: u32, k: u32, cin: u32, kh: u32, kw: u32, sh: u32, sw: u32, ph: u32, pw: u32, dh: u32, dw: u32, hin: u32, win: u32, hout: u32, wout: u32, flags: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
${P(e)}
@group(0) @binding(2) var<storage, read> b: array<f32>;
@group(0) @binding(3) var<storage, read> side: array<f32>;
@group(0) @binding(4) var<storage, read_write> y: array<f32>;
@group(0) @binding(5) var<uniform> p: P;

fn gather(k: u32, n: u32) -> f32 {
  let taps = p.kh * p.kw;
  let ci = k / taps;
  let r = k - ci * taps;
  let a = r / p.kw;
  let c = r - a * p.kw;
  let ho = n / p.wout;
  let wo = n - ho * p.wout;
  let hi = i32(ho * p.sh + a * p.dh) - i32(p.ph);
  let wi = i32(wo * p.sw + c * p.dw) - i32(p.pw);
  if (hi < 0 || hi >= i32(p.hin) || wi < 0 || wi >= i32(p.win)) { return 0.0; }
  return x[(ci * p.hin + u32(hi)) * p.win + u32(wi)];
}

fn store(r: u32, c: u32, sum: f32) {
  var v = sum + b[r];
  if ((p.flags & 1u) != 0u) { v = gelu(v); }
  let o = r * p.hout * p.wout + c;
  if ((p.flags & 2u) != 0u) { y[o] = y[o] + side[r] * v; } else { y[o] = v; }
}
${z(`p.hout * p.wout`,t)}
`,B=(e,t=`f32`)=>`
${R(t)}
${N}
struct P { m: u32, k: u32, cin: u32, hin: u32, win: u32, axis: u32, flags: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
${P(e)}
@group(0) @binding(2) var<storage, read> b: array<f32>;
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@group(0) @binding(4) var<uniform> p: P;

fn gather(k: u32, n: u32) -> f32 {
  let ci = k / 2u;
  let t = k - ci * 2u;
  if (p.axis == 0u) {
    let q = n / p.win;
    let w = n - q * p.win;
    if (q < t || q - t >= p.hin) { return 0.0; }
    return x[(ci * p.hin + q - t) * p.win + w];
  }
  let h = n / (p.win + 1u);
  let q = n - h * (p.win + 1u);
  if (q < t || q - t >= p.win) { return 0.0; }
  return x[(ci * p.hin + h) * p.win + q - t];
}

fn store(r: u32, c: u32, sum: f32) {
  let co = r / 4u;
  let ph = r - co * 4u;
  var v = sum + b[co];
  if ((p.flags & 1u) != 0u) { v = gelu(v); }
  if (p.axis == 0u) {
    let q = c / p.win;
    let w = c - q * p.win;
    let o = 4u * q + ph;
    if (o < 2u || o - 2u >= 4u * p.hin) { return; }
    y[(co * 4u * p.hin + o - 2u) * p.win + w] = v;
  } else {
    let h = c / (p.win + 1u);
    let q = c - h * (p.win + 1u);
    let o = 4u * q + ph;
    if (o < 2u || o - 2u >= 4u * p.win) { return; }
    y[(co * p.hin + h) * 4u * p.win + o - 2u] = v;
  }
}
${z(`select(p.hin * (p.win + 1u), (p.hin + 1u) * p.win, p.axis == 0u)`,t)}
`,V=`
struct P { parts: u32, c: u32, inner: u32, cs: u32, gs: u32, mode: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read> stats: array<f32>;
@group(0) @binding(2) var<storage, read_write> partial: array<f32>;
@group(0) @binding(3) var<uniform> p: P;
var<workgroup> sums: array<f32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let g = wg.y;
  let n = p.c * p.inner;
  let chunk = (n + p.parts - 1u) / p.parts;
  let lo = wg.x * chunk;
  let hi = min(n, lo + chunk);
  let mean = stats[g * 4u];
  var s = 0.0;
  for (var e = lo + li; e < hi; e += 256u) {
    let ch = e / p.inner;
    let v = x[ch * p.cs + g * p.gs + e - ch * p.inner];
    if (p.mode == 0u) { s += v; } else { let d = v - mean; s = fma(d, d, s); }
  }
  sums[li] = s;
  workgroupBarrier();
  for (var span = 128u; span > 0u; span >>= 1u) {
    if (li < span) { sums[li] += sums[li + span]; }
    workgroupBarrier();
  }
  if (li == 0u) { partial[g * p.parts + wg.x] = sums[0]; }
}
`,te=`
struct P { parts: u32, n: u32, mode: u32 }
@group(0) @binding(0) var<storage, read> partial: array<f32>;
@group(0) @binding(1) var<storage, read_write> stats: array<f32>;
@group(0) @binding(2) var<uniform> p: P;
var<workgroup> sums: array<f32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let g = wg.x;
  var s = 0.0;
  for (var i = li; i < p.parts; i += 256u) { s += partial[g * p.parts + i]; }
  sums[li] = s;
  workgroupBarrier();
  for (var span = 128u; span > 0u; span >>= 1u) {
    if (li < span) { sums[li] += sums[li + span]; }
    workgroupBarrier();
  }
  if (li != 0u) { return; }
  let total = sums[0];
  let n = f32(p.n);
  if (p.mode == 0u) {
    stats[g * 4u] = total / n;
  } else if (p.mode == 1u) {
    stats[g * 4u + 1u] = 1.0 / sqrt(total / n + 1e-5);
  } else {
    let sd = sqrt(total / (n - 1.0));
    stats[g * 4u + 1u] = 1.0 / (sd + 1e-5);
    stats[g * 4u + 2u] = sd;
  }
}
`,ne=`
${N}
struct P { c: u32, h: u32, w: u32, perH: u32, gelu: u32 }
@group(0) @binding(0) var<storage, read_write> x: array<f32>;
@group(0) @binding(1) var<storage, read> stats: array<f32>;
@group(0) @binding(2) var<storage, read> gamma: array<f32>;
@group(0) @binding(3) var<storage, read> beta: array<f32>;
@group(0) @binding(4) var<uniform> p: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 256u;
  let plane = p.h * p.w;
  if (i >= p.c * plane) { return; }
  let ch = i / plane;
  let g = select(0u, (i - ch * plane) / p.w, p.perH == 1u);
  var v = (x[i] - stats[g * 4u]) * stats[g * 4u + 1u] * gamma[ch] + beta[ch];
  if (p.gelu == 1u) { v = gelu(v); }
  x[i] = v;
}
`,re=`
struct P { c: u32, h: u32, w: u32, perH: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read> stats: array<f32>;
@group(0) @binding(2) var<storage, read> gamma: array<f32>;
@group(0) @binding(3) var<storage, read> beta: array<f32>;
@group(0) @binding(4) var<storage, read> scale: array<f32>;
@group(0) @binding(5) var<storage, read_write> res: array<f32>;
@group(0) @binding(6) var<uniform> p: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 256u;
  let plane = p.h * p.w;
  if (i >= p.c * plane) { return; }
  let ch = i / plane;
  let at = i - ch * plane;
  let g = select(0u, at / p.w, p.perH == 1u);
  let mean = stats[g * 4u];
  let rstd = stats[g * 4u + 1u];
  let a = (x[i] - mean) * rstd * gamma[ch] + beta[ch];
  let gch = ch + p.c;
  let gate = (x[gch * plane + at] - mean) * rstd * gamma[gch] + beta[gch];
  res[i] = res[i] + scale[ch] * (a / (1.0 + exp(-gate)));
}
`,ie=`
struct P { c: u32, h: u32, w: u32, emb: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read> emb: array<f32>;
@group(0) @binding(2) var<storage, read_write> y: array<f32>;
@group(0) @binding(3) var<uniform> p: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 256u;
  let plane = p.h * p.w;
  if (i >= p.c * plane) { return; }
  var v = x[i] / (1.0 + exp(-x[i + p.c * plane]));
  if (p.emb == 1u) {
    let ch = i / plane;
    v += emb[ch * p.h + (i - ch * plane) / p.w];
  }
  y[i] = v;
}
`,ae=`
struct P { n: u32 }
@group(0) @binding(0) var<storage, read_write> x: array<f32>;
@group(0) @binding(1) var<storage, read> y: array<f32>;
@group(0) @binding(2) var<uniform> p: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 256u;
  if (i < p.n) { x[i] = x[i] + y[i]; }
}
`,oe=`
struct P { n: u32 }
@group(0) @binding(0) var<storage, read_write> x: array<f32>;
@group(0) @binding(1) var<storage, read> stats: array<f32>;
@group(0) @binding(2) var<uniform> p: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 256u;
  if (i < p.n) { x[i] = (x[i] - stats[0]) * stats[1]; }
}
`,se=`
struct P { c: u32, n: u32, pos: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read> gamma: array<f32>;
@group(0) @binding(2) var<storage, read> beta: array<f32>;
@group(0) @binding(3) var<storage, read> pos: array<f32>;
@group(0) @binding(4) var<storage, read_write> y: array<f32>;
@group(0) @binding(5) var<uniform> p: P;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let t = id.x;
  if (t >= p.n) { return; }
  var s = 0.0;
  for (var ch = 0u; ch < p.c; ch++) { s += x[ch * p.n + t]; }
  let mean = s / f32(p.c);
  var q = 0.0;
  for (var ch = 0u; ch < p.c; ch++) { let d = x[ch * p.n + t] - mean; q = fma(d, d, q); }
  let rstd = 1.0 / sqrt(q / f32(p.c) + 1e-5);
  for (var ch = 0u; ch < p.c; ch++) {
    var v = (x[ch * p.n + t] - mean) * rstd * gamma[ch] + beta[ch];
    if (p.pos == 1u) { v += pos[ch * p.n + t]; }
    y[ch * p.n + t] = v;
  }
}
`,ce=(e=`f32`)=>`
${R(e)}
struct P { nq: u32, nk: u32, qr0: u32, kr0: u32, head0: u32 }
@group(0) @binding(0) var<storage, read> q: array<f32>;
@group(0) @binding(1) var<storage, read> kv: array<f32>;
@group(0) @binding(2) var<storage, read_write> s: array<f32>;
@group(0) @binding(3) var<uniform> p: P;
${F(e)} // [16 d][16 query quads], [16 d][16 key quads]
@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(local_invocation_index) li: u32) {
  let h = p.head0 + wg.z;
  let row0 = wg.y * 64u;
  let col0 = wg.x * 64u;
  var acc: array<vec4f, 4>;
  for (var d0 = 0u; d0 < 64u; d0 += 16u) {
    // Invocation li: queries and keys 4 (li % 16).. at dimension li / 16.
    let d = d0 + li / 16u;
    var av = vec4f(0.0);
    var bv = vec4f(0.0);
    for (var c = 0u; c < 4u; c++) {
      let e = (li % 16u) * 4u + c;
      let i = row0 + e;
      let j = col0 + e;
      av[c] = select(0.0, q[(p.qr0 + h * 64u + d) * p.nq + min(i, p.nq - 1u)], i < p.nq);
      bv[c] = select(0.0, kv[(p.kr0 + h * 64u + d) * p.nk + min(j, p.nk - 1u)], j < p.nk);
    }
    as_[li] = ${I(e,`av`)};
    bs_[li] = ${I(e,`bv`)};
    workgroupBarrier();${L(e)}
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let r = row0 + l.y * 4u + i;
    if (r >= p.nq) { continue; }
    for (var j = 0u; j < 4u; j++) {
      let c = col0 + l.x * 4u + j;
      if (c < p.nk) { s[(wg.z * p.nq + r) * p.nk + c] = acc[i][j]; }
    }
  }
}
`,le=`
struct P { nk: u32 }
@group(0) @binding(0) var<storage, read_write> s: array<f32>;
@group(0) @binding(1) var<uniform> p: P;
var<workgroup> red: array<f32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) groups: vec3u, @builtin(local_invocation_index) li: u32) {
  let base = (wg.x + wg.y * groups.x) * p.nk;
  var m = -3.0e38;
  for (var j = li; j < p.nk; j += 256u) { m = max(m, s[base + j]); }
  red[li] = m;
  workgroupBarrier();
  for (var span = 128u; span > 0u; span >>= 1u) {
    if (li < span) { red[li] = max(red[li], red[li + span]); }
    workgroupBarrier();
  }
  m = red[0];
  workgroupBarrier();
  var sum = 0.0;
  for (var j = li; j < p.nk; j += 256u) {
    let e = exp(s[base + j] - m);
    s[base + j] = e;
    sum += e;
  }
  red[li] = sum;
  workgroupBarrier();
  for (var span = 128u; span > 0u; span >>= 1u) {
    if (li < span) { red[li] += red[li + span]; }
    workgroupBarrier();
  }
  let inv = 1.0 / red[0];
  for (var j = li; j < p.nk; j += 256u) { s[base + j] *= inv; }
}
`,ue=(e=`f32`)=>`
${R(e)}
struct P { nq: u32, nk: u32, vr0: u32, head0: u32 }
@group(0) @binding(0) var<storage, read> s: array<f32>;
@group(0) @binding(1) var<storage, read> kv: array<f32>;
@group(0) @binding(2) var<storage, read_write> o: array<f32>;
@group(0) @binding(3) var<uniform> p: P;
${F(e)} // [16 keys][16 query quads], [16 keys][16 d quads]
@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(local_invocation_index) li: u32) {
  let h = p.head0 + wg.z;
  let row0 = wg.y * 64u;
  var acc: array<vec4f, 4>;
  for (var j0 = 0u; j0 < p.nk; j0 += 16u) {
    // Invocation li: queries and dimensions 4 (li / 16).. at key li % 16.
    let jj = li % 16u;
    let j = j0 + jj;
    var a = vec4f(0.0);
    var b = vec4f(0.0);
    for (var c = 0u; c < 4u; c++) {
      let r = (li / 16u) * 4u + c;
      let i = row0 + r;
      if (j < p.nk) {
        if (i < p.nq) { a[c] = s[(wg.z * p.nq + i) * p.nk + j]; }
        b[c] = kv[(p.vr0 + h * 64u + r) * p.nk + j];
      }
    }
    as_[jj * 16u + li / 16u] = ${I(e,`a`)};
    bs_[jj * 16u + li / 16u] = ${I(e,`b`)};
    workgroupBarrier();${L(e)}
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let r = row0 + l.y * 4u + i;
    if (r >= p.nq) { continue; }
    for (var j = 0u; j < 4u; j++) {
      let d = l.x * 4u + j;
      o[(h * 64u + d) * p.nq + r] = acc[i][j];
    }
  }
}
`,de=4096,fe=`
struct P { frames: u32, len: u32 }
@group(0) @binding(0) var<storage, read> mix: array<f32>;      // [2, len]
@group(0) @binding(1) var<storage, read> win: array<f32>;
@group(0) @binding(2) var<storage, read> tw: array<vec2f>;
@group(0) @binding(3) var<storage, read_write> y: array<vec2f>;  // [2 frames, 64 k1, 64 n2]
@group(0) @binding(4) var<uniform> p: P;
fn reflect(i: i32, n: i32) -> i32 {
  var j = select(i, -i, i < 0);
  return select(j, 2 * (n - 1) - j, j >= n);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n2 = id.x;
  let k1 = id.y;
  let s = id.z;
  if (n2 >= 64u || k1 >= 64u || s >= 2u * p.frames) { return; }
  let ch = s / p.frames;
  let f = s - ch * p.frames;
  let padded = i32(p.len) + 3072;
  var acc = vec2f(0.0);
  for (var n1 = 0u; n1 < 64u; n1++) {
    let n = n1 * 64u + n2;
    let at = reflect(reflect(i32((f + 2u) * 1024u + n) - 2048, padded) - 1536, i32(p.len));
    let v = mix[ch * p.len + u32(at)] * win[n];
    let t = tw[((k1 * n1) % 64u) * 64u];
    acc += v * vec2f(t.x, -t.y);
  }
  let t = tw[k1 * n2];
  y[(s * 64u + k1) * 64u + n2] = vec2f(acc.x * t.x + acc.y * t.y, acc.y * t.x - acc.x * t.y);
}
`,pe=`
struct P { frames: u32 }
@group(0) @binding(0) var<storage, read> y: array<vec2f>;
@group(0) @binding(1) var<storage, read> tw: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> spec: array<f32>;
@group(0) @binding(3) var<uniform> p: P;
@compute @workgroup_size(32)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let k2 = id.x;
  let k1 = id.y;
  let s = id.z;
  if (k2 >= 32u || k1 >= 64u || s >= 2u * p.frames) { return; }
  var acc = vec2f(0.0);
  for (var n2 = 0u; n2 < 64u; n2++) {
    let v = y[(s * 64u + k1) * 64u + n2];
    let t = tw[((k2 * n2) % 64u) * 64u];
    acc += vec2f(v.x * t.x + v.y * t.y, v.y * t.x - v.x * t.y);
  }
  let ch = s / p.frames;
  let f = s - ch * p.frames;
  let k = k1 + 64u * k2;
  spec[((ch * 2u) * 2048u + k) * p.frames + f] = acc.x;
  spec[((ch * 2u + 1u) * 2048u + k) * p.frames + f] = acc.y;
}
`,me=`
struct P { frames: u32, source: u32 }
@group(0) @binding(0) var<storage, read> z: array<f32>;     // [16, 2048, frames]
@group(0) @binding(1) var<storage, read> stats: array<f32>;
@group(0) @binding(2) var<storage, read> tw: array<vec2f>;
@group(0) @binding(3) var<storage, read_write> y: array<vec2f>;
@group(0) @binding(4) var<uniform> p: P;
fn bin(ch: u32, f: u32, k: u32) -> vec2f {
  let kk = select(k, 4096u - k, k > 2048u);
  if (kk == 2048u) { return vec2f(0.0); }
  let base = (p.source * 4u + ch * 2u) * 2048u + kk;
  let re = z[base * p.frames + f] * stats[2] + stats[0];
  let im = z[(base + 2048u) * p.frames + f] * stats[2] + stats[0];
  return select(vec2f(re, im), vec2f(re, -im), k > 2048u);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n2 = id.x;
  let k1 = id.y;
  let s = id.z;
  if (n2 >= 64u || k1 >= 64u || s >= 2u * p.frames) { return; }
  let ch = s / p.frames;
  let f = s - ch * p.frames;
  var acc = vec2f(0.0);
  for (var k2 = 0u; k2 < 64u; k2++) {
    let v = bin(ch, f, k1 + 64u * k2);
    let t = tw[((k2 * n2) % 64u) * 64u];
    acc += vec2f(v.x * t.x - v.y * t.y, v.x * t.y + v.y * t.x);
  }
  let t = tw[k1 * n2];
  y[(s * 64u + k1) * 64u + n2] = vec2f(acc.x * t.x - acc.y * t.y, acc.x * t.y + acc.y * t.x);
}
`,he=`
struct P { frames: u32 }
@group(0) @binding(0) var<storage, read> y: array<vec2f>;
@group(0) @binding(1) var<storage, read> tw: array<vec2f>;
@group(0) @binding(2) var<storage, read> win: array<f32>;
@group(0) @binding(3) var<storage, read_write> out: array<f32>;  // [2 frames, 4096]
@group(0) @binding(4) var<uniform> p: P;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n2 = id.x;
  let n1 = id.y;
  let s = id.z;
  if (n2 >= 64u || n1 >= 64u || s >= 2u * p.frames) { return; }
  var acc = 0.0;
  for (var k1 = 0u; k1 < 64u; k1++) {
    let v = y[(s * 64u + k1) * 64u + n2];
    let t = tw[((k1 * n1) % 64u) * 64u];
    acc += v.x * t.x - v.y * t.y;
  }
  let n = n1 * 64u + n2;
  out[s * 4096u + n] = acc / 4096.0 * win[n];
}
`,ge=`
struct P { frames: u32, len: u32, source: u32, out_at: u32 }
@group(0) @binding(0) var<storage, read> fr: array<f32>;
@group(0) @binding(1) var<storage, read> env: array<f32>;
@group(0) @binding(2) var<storage, read> xt: array<f32>;      // [8, len]
@group(0) @binding(3) var<storage, read> tstats: array<f32>;
@group(0) @binding(4) var<storage, read_write> out: array<f32>; // [2, len] at out_at (one per source asked for)
@group(0) @binding(5) var<uniform> p: P;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let i = id.x + id.y * groups.x * 256u;
  if (i >= 2u * p.len) { return; }
  let ch = i / p.len;
  let j = i - ch * p.len;
  let pos = 3584u + j;
  var acc = 0.0;
  let last = pos / 1024u;
  for (var jj = select(0u, last - 3u, last >= 3u); jj <= last; jj++) {
    if (jj < 2u || jj >= p.frames + 2u) { continue; }
    let n = pos - jj * 1024u;
    if (n < 4096u) { acc += fr[(ch * p.frames + jj - 2u) * 4096u + n]; }
  }
  let t = xt[(p.source * 2u + ch) * p.len + j] * tstats[2] + tstats[0];
  out[p.out_at + i] = acc / env[1536u + j] + t;
}
`,_e=172032,ve=[`drums`,`bass`,`other`,`vocals`],H=2048,ye=e=>e.reduce((e,t)=>e*t,1),U=/* @__PURE__ */ new WeakMap;var be=class e{constructor(e,t,n,r,i,a){this.device=e,this.steps=t,this.mixBuffer=n,this.outBuffer=r,this.owned=i,this.reported=!1,this.dispatches=t.filter(e=>e.kind===`dispatch`).length;let o=U.get(e);o||U.set(e,o=/* @__PURE__ */ new Map);let s=o.get(a);s||o.set(a,s=new y(this.dispatches)),this.costs=s}get bytes(){return this.owned.reduce((e,t)=>e+t.size,0)}static async create(t,n,r,i={}){if(r.segment!==172032)throw Error(`htdemucs weights are for a ${r.segment}-sample segment, not ${_e}`);if(i.f16&&!t.features.has(`shader-f16`))throw Error(`htdemucs f16 needs a device opened with shader-f16`);let a=i.sources??[i.source??0];if(a.length===0||a.some(e=>!(e>=0&&e<ve.length)))throw Error(`htdemucs sources must be indices into ${ve.join(`, `)}, got ${a.join(`, `)}`);let o=i.f16?`f16`:`f32`,s=ce(o),c=ue(o);t.pushErrorScope(`validation`);let l=_e,u=[],d=e=>{let n=t.createBuffer({size:Math.max(16,Math.ceil(e)*4),usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});return u.push(n),n},f=d(Math.ceil(n.byteLength/4));t.queue.writeBuffer(f,0,n.buffer,n.byteOffset,n.byteLength);let p=e=>{let t=r.tensors[e];if(!t)throw Error(`htdemucs weights: missing tensor ${e}`);return t},m=e=>{let{byte_offset:t,shape:n,dtype:r}=p(e),i=ye(n)*(r===`f16`?2:4);return{buffer:f,offset:t,size:Math.ceil(i/4)*4}},h=e=>p(e).dtype===`f16`,g=e=>p(e).shape[0],_=new Float32Array(de*2);for(let e=0;e<de;e+=1)_[e*2]=Math.cos(2*Math.PI*e/de),_[e*2+1]=Math.sin(2*Math.PI*e/de);let v=d(_.length);t.queue.writeBuffer(v,0,_);let y=H/4*48*168,b=d(2*l),x=d(2*l*a.length),S=d(4),C=d(4),w=d(4*H),T=d(4096),E=d(64),D=d(2752512),O=d(4*H*168),k=d(y),A=d(y/8),j=d(2*y),M=[d(16*H*168),d(16*H*168)],N=d(16*H*168),P=d(8*l),F=d(1376256),I=[],L=[];for(let e=0;e<4;e+=1)I.push(d(48*2**e*(H/4**(e+1))*168)),L.push(d(48*2**e*(l/4**(e+1))));let R=1344,z=d(512*R),U=d(344064),be=d(512*R),xe=d(344064),Se=d(512*R),Ce=d(344064),we=d(1536*R),Te=d(1032192),Ee=d(688128),De=d(1024*R),Oe=d(512*R),ke=d(344064),Ae=d(2048*R),je=d(4*R*R),Me=/* @__PURE__ */ new Map,Ne=e=>{let n=Me.get(e);return n||(n=t.createComputePipeline({layout:`auto`,compute:{module:t.createShaderModule({code:e}),entryPoint:`main`}}),Me.set(e,n)),n},Pe=e=>{let n=new Uint32Array(Math.ceil(e.length/4)*4);n.set(e);let r=t.createBuffer({size:n.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});return t.queue.writeBuffer(r,0,n),u.push(r),r},Fe=[],W=`input`,Ie=/* @__PURE__ */ new Map([[ae,`add`],[c,`attn_out`],[s,`attn_scores`],[le,`softmax`],[ie,`glu`],[re,`gn_glu`],[ne,`gn`],[me,`istft_a`],[he,`istft_b`],[se,`layer_norm`],[oe,`normalize`],[ge,`overlap_add`],[te,`stats_final`],[V,`stats`],[fe,`stft_a`],[pe,`stft_b`]]),G=(e,n,r,i,a=``)=>{let o=Ne(e),s=[...n,Pe(r)].map((e,t)=>({binding:t,resource:e instanceof GPUBuffer?{buffer:e}:e})),c=`${W} ${Ie.get(e)??`gemm`}${a?` ${a}`:``}`;Fe.push({kind:`dispatch`,label:c,pipeline:o,group:t.createBindGroup({layout:o.getBindGroupLayout(0),entries:s}),count:i})},K=e=>{let t=Math.ceil(e/256),n=Math.min(t,32768);return[n,Math.ceil(t/n),1]},q=(e,t,n)=>Fe.push({kind:`stage`,name:e,buffer:t,floats:n}),Le=(e,t,n,r,i,a,o,s)=>{let c=r*i,l=Math.max(1,Math.min(256,Math.floor(4096/n),Math.ceil(c/16384)));G(V,[e,t,T],[l,r,i,a,o,0],[l,n,1]),G(te,[T,t],[l,c,0],[n,1,1]),G(V,[e,t,T],[l,r,i,a,o,1],[l,n,1]),G(te,[T,t],[l,c,s],[n,1,1])},Re=(e,t,n,r,i)=>{i?Le(e,w,n,t,r,n*r,r,1):Le(e,w,1,1,t*n*r,0,0,1)},J=(e,t,n,r,i=0,a=E)=>{let{sh:s=1,sw:c=1,ph:l=0,pw:u=0,dh:d=1,dw:f=1}=r,_=g(`${t}.w`),v=p(`${t}.w`).shape[1],y=v/(r.kh*r.kw),b=Math.floor((r.hin+2*l-d*(r.kh-1)-1)/s)+1,x=Math.floor((r.win+2*u-f*(r.kw-1)-1)/c)+1;return G(ee(h(`${t}.w`),o),[e,m(`${t}.w`),m(`${t}.b`),a,n],[_,v,y,r.kh,r.kw,s,c,l,u,d,f,r.hin,r.win,b,x,i],[Math.ceil(b*x/64),Math.ceil(_/64),1],t.split(`.`).slice(1).join(`.`)),[b,x]},ze=(e,t,n,r,i,a,s)=>{let c=g(`${t}.w`),l=p(`${t}.w`).shape[1],u=a===0?(r+1)*i:r*(i+1);G(B(h(`${t}.w`),o),[e,m(`${t}.w`),m(`${t}.b`),n],[c,l,l/2,r,i,a,s],[Math.ceil(u/64),Math.ceil(c/64),1],`tr`)},Be=(e,t,n,r,i)=>{for(let a=0;a<2;a+=1){let o=`${e}.dc${a}`,s=2**a,c=g(`${o}.c1.w`);J(k,`${o}.c1`,A,{hin:n,win:r,kh:1,kw:3,pw:s,dw:s}),Re(A,c,n,r,i),G(ne,[A,w,m(`${o}.n1.g`),m(`${o}.n1.b`)],[c,n,r,+!!i,1],K(c*n*r)),J(A,`${o}.c2`,j,{hin:n,win:r,kh:1,kw:1}),Re(j,2*t,n,r,i),G(re,[j,w,m(`${o}.n2.g`),m(`${o}.n2.b`),m(`${o}.ls`),k],[t,n,r,+!!i],K(t*n*r))}},Ve=P;Le(b,S,1,1,2*l,0,0,2),Fe.push({kind:`copy`,from:b,to:Ve,bytes:2*l*4}),G(oe,[Ve,S],[2*l],K(2*l)),G(fe,[b,m(`stft.window`),v,D],[168,l],[1,64,336]),G(pe,[D,v,O],[168],[1,64,336]),Le(O,C,1,1,4*H*168,0,0,2),G(oe,[O,C],[4*H*168],K(4*H*168)),q(`norm_spec`,O,4*H*168);let He=Ve,Ue=O,Y=l,X=H;for(let e=0;e<4;e+=1){let t=48*2**e;W=`tenc${e}`;let[,n]=J(He,`tenc${e}.conv`,k,{hin:1,win:Y,kh:1,kw:8,sw:4,pw:2},1);Y=n,Be(`tenc${e}`,t,1,Y,!1),J(k,`tenc${e}.rw`,j,{hin:1,win:Y,kh:1,kw:1}),G(ie,[j,E,L[e]],[t,1,Y,0],K(t*Y)),q(`tenc${e}`,L[e],t*Y),He=L[e],W=`enc${e}`;let[r]=J(Ue,`enc${e}.conv`,k,{hin:X,win:168,kh:8,kw:1,sh:4,ph:2},1);X=r,Be(`enc${e}`,t,X,168,!0),J(k,`enc${e}.rw`,j,{hin:X,win:168,kh:1,kw:1}),G(ie,[j,e===0?m(`freq_emb`):E,I[e]],[t,X,168,+(e===0)],K(t*X*168)),q(`enc${e}`,I[e],t*X*168),Ue=I[e]}W=`tf_in`,J(I[3],`up`,be,{hin:1,win:R,kh:1,kw:1}),J(L[3],`up_t`,xe,{hin:1,win:672,kh:1,kw:1}),G(se,[be,m(`norm_in.g`),m(`norm_in.b`),m(`pos`),z],[512,R,1],[21,1,1]),G(se,[xe,m(`norm_in_t.g`),m(`norm_in_t.b`),m(`pos_t`),U],[512,672,1],[11,1,1]),q(`tf_in`,z,512*R),q(`tf_in_t`,U,344064);let We=(e,t,n,r)=>G(se,[e,m(`${t}.g`),m(`${t}.b`),E,n],[512,r,0],[Math.ceil(r/64),1,1]),Z=(e,t,n,r,i=0,a=E)=>J(e,t,n,{hin:1,win:r,kh:1,kw:1},i,a),Ge=(e,t,n,r,i,a,o,l)=>{for(let u=0;u<8;u+=4){let d=`heads ${u}-${u+4-1}`;G(s,[e,t,je],[r,i,a,o,u],[Math.ceil(i/64),Math.ceil(r/64),4],d);let f=4*r,p=Math.min(f,32768);G(le,[je],[i],[p,Math.ceil(f/p),1],d),G(c,[je,t,n],[r,i,l,u],[1,Math.ceil(r/64),4],d)}},Ke=(e,t,n,r)=>{We(e,`${t}.nf`,r,n),Z(r,`${t}.ff1`,Ae,n,1),Z(Ae,`${t}.ff2`,e,n,2,m(`${t}.g2`)),Le(e,w,1,1,512*n,0,0,1),G(ne,[e,w,m(`${t}.no.g`),m(`${t}.no.b`)],[512,1,n,0,0],K(512*n))};for(let e=0;e<5;e+=1){let t=`tf${e}`,n=`tft${e}`;if(W=t,e%2==0)for(let[e,r,i,a,o,s]of[[z,t,R,be,we,Oe],[U,n,672,xe,Te,ke]])We(e,`${r}.n1`,a,i),Z(a,`${r}.qkv`,o,i),Ge(o,o,s,i,i,0,512,1024),Z(s,`${r}.out`,e,i,2,m(`${r}.g1`)),Ke(e,r,i,a);else We(z,`${t}.n1`,be,R),Z(be,`${t}.q`,we,R),We(U,`${t}.nkv`,Ce,672),Z(Ce,`${t}.kv`,Ee,672),We(U,`${n}.n1`,xe,672),Z(xe,`${n}.q`,Te,672),We(z,`${n}.nkv`,Se,R),Z(Se,`${n}.kv`,De,R),Ge(we,Ee,Oe,R,672,0,0,512),Ge(Te,De,ke,672,R,0,0,512),Z(Oe,`${t}.out`,z,R,2,m(`${t}.g1`)),Z(ke,`${n}.out`,U,672,2,m(`${n}.g1`)),Ke(z,t,R,be),Ke(U,n,672,xe);q(`tf${e}`,z,512*R),q(`tft${e}`,U,344064)}let qe=M[0];W=`dec0`,Z(z,`down`,qe,R);for(let e=0;e<4;e+=1){let t=48*2**(3-e);W=`dec${e}`;let n=X*168;G(ae,[qe,I[3-e]],[t*n],K(t*n)),J(qe,`dec${e}.rw`,j,{hin:X,win:168,kh:3,kw:3,ph:1,pw:1}),G(ie,[j,E,k],[t,X,168,0],K(t*n)),Be(`dec${e}`,t,X,168,!0);let r=e===3?N:M[(e+1)%2];ze(k,`dec${e}.tr`,r,X,168,0,e===3?0:1),X*=4,q(`dec${e}`,r,g(`dec${e}.tr.w`)/4*X*168),qe=r}qe=M[0],W=`tdec0`,Z(U,`down_t`,qe,672);for(let e=0;e<4;e+=1){let t=48*2**(3-e);W=`tdec${e}`,G(ae,[qe,L[3-e]],[t*Y],K(t*Y)),J(qe,`tdec${e}.rw`,j,{hin:1,win:Y,kh:1,kw:3,pw:1}),G(ie,[j,E,k],[t,1,Y,0],K(t*Y)),Be(`tdec${e}`,t,1,Y,!1);let n=e===3?P:M[(e+1)%2];ze(k,`tdec${e}.tr`,n,1,Y,1,e===3?0:1),Y*=4,q(`tdec${e}`,n,g(`tdec${e}.tr.w`)/4*Y),qe=n}W=`output`,a.forEach((e,t)=>{G(me,[N,C,v,D],[168,e],[1,64,336],ve[e]),G(he,[D,v,m(`istft.window`),F],[168],[1,64,336],ve[e]),G(ge,[F,m(`istft.env`),P,S,x],[168,l,e,t*2*l],K(2*l),ve[e]),t<a.length-1&&q(`out_${ve[e]}`,x,2*l*(t+1))}),q(`out`,x,2*l*a.length);let Je=await t.popErrorScope();if(Je)throw u.forEach(e=>e.destroy()),Error(`htdemucs graph rejected: ${Je.message}`);let Ye=new e(t,Fe,b,x,u,`${a.join(`,`)}|${o}`);return await t.queue.onSubmittedWorkDone(),Ye}async run(e,t,n={}){let r=_e;if(e.length!==r||t.length!==r)throw Error(`htdemucs segment must be ${r} samples per channel, got ${e.length} and ${t.length}`);let{device:i}=this;i.queue.writeBuffer(this.mixBuffer,0,e.buffer,e.byteOffset,e.byteLength),i.queue.writeBuffer(this.mixBuffer,r*4,t.buffer,t.byteOffset,t.byteLength);let a=n.slice??`none`,o=a===`paced`,s=o?n.pacing??g:h,c=!1;o&&this.costs.wanted&&(!i.features.has(`timestamp-query`)||this.dispatches*2>4096)&&(this.costs.giveUp(),c=!0);let l=o&&this.costs.wanted?i.createQuerySet({type:`timestamp`,count:this.dispatches*2}):null,u=o?this.costs.cutsFor(s.sliceMs):null,d=_(i.queue,o&&!u?{...s,inFlight:1}:s),f=i.createCommandEncoder(),p=null,m=!1,v=[],y=async(e=!1)=>{p?.end(),p=null;let t=f.finish();f=i.createCommandEncoder(),m=!1;let n=performance.now();return await d.submit(t,e),performance.now()-n},C=[],w=``,T=0,E=performance.now();for(let e of this.steps){if(a===`dispatch`&&p){let e=await y();n.timings&&C.push({label:w,ms:e})}if(e.kind===`dispatch`){u?.has(T)&&m&&await y(),w=e.label,l&&(p?.end(),p=f.beginComputePass({timestampWrites:{querySet:l,beginningOfPassWriteIndex:T*2,endOfPassWriteIndex:T*2+1}})),p??=f.beginComputePass(),p.setPipeline(e.pipeline),p.setBindGroup(0,e.group),p.dispatchWorkgroups(...e.count),T+=1,m=!0;continue}if(e.kind===`copy`){p?.end(),p=null,f.copyBufferToBuffer(e.from,0,e.to,0,e.bytes),m=!0;continue}if((a===`stage`||o&&!u)&&e.name!==`out`&&m&&await y(),!n.stages&&e.name!==`out`)continue;p?.end(),p=null;let t=i.createBuffer({size:e.floats*4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});f.copyBufferToBuffer(e.buffer,0,t,0,e.floats*4),v.push({name:e.name,buffer:t})}let D=null;if(l){p?.end(),p=null;let e=this.dispatches*16,t=i.createBuffer({size:e,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC});D=i.createBuffer({size:e,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}),f.resolveQuerySet(l,0,this.dispatches*2,t,0),f.copyBufferToBuffer(t,0,D,0,e),await y(!0),t.destroy(),l.destroy()}else await y(!0);let O=performance.now()-E,k;D&&(await D.mapAsync(GPUMapMode.READ),this.costs.record(b(new BigInt64Array(D.getMappedRange()),this.dispatches)),D.destroy());let A=o?this.costs.costs:null;A&&!this.reported&&(k=S(A,s.sliceMs),this.reported=!0),o&&this.costs.unusable&&(c=!0);let j={};for(let{name:e,buffer:t}of v)await t.mapAsync(GPUMapMode.READ),j[e]=new Float32Array(t.getMappedRange().slice(0)),t.destroy();let M=j.out;n.stages||delete j.out;let N=Array.from({length:M.length/(2*r)},(e,t)=>({left:M.subarray(t*2*r,t*2*r+r),right:M.subarray(t*2*r+r,(t+1)*2*r)}));return{left:N[0].left,right:N[0].right,stems:N,gpuMs:d.waitedMs,wallMs:O,slices:d.slices,...o?{paced:{slices:d.slices,sliceMs:s.sliceMs,byCosts:u!==null,inFlight:u?s.inFlight:1,pacedInFlight:s.inFlight,roundTripMs:x(d.roundTrips),...k?{costs:k}:{},...c?{noTimestamps:c}:{}}}:{},...n.stages?{stages:j}:{},...n.timings?{timings:C}:{}}}destroy(){this.owned.forEach(e=>e.destroy())}},xe=class{constructor(e){this.device=e,this.pipelines=/* @__PURE__ */ new Map,this.owned=[],this.dummy=null}pipeline(e){let t=this.pipelines.get(e.code);return t||(t=this.device.createComputePipeline({layout:`auto`,compute:{module:this.device.createShaderModule({code:e.code}),entryPoint:`main`}}),this.pipelines.set(e.code,t)),t}async precompile(e){await Promise.all(e.filter(e=>!this.pipelines.has(e.code)).map(async e=>{let t=this.device.createShaderModule({code:e.code}),n=await this.device.createComputePipelineAsync({layout:`auto`,compute:{module:t,entryPoint:`main`}});this.pipelines.set(e.code,n)}))}buffer(e,t=140){let n=this.device.createBuffer({size:Math.max(16,Math.ceil(e/16)*16),usage:t});return this.owned.push(n),n}get none(){return this.dummy??=this.buffer(16),this.dummy}uniform(e){let t=new Uint32Array(Math.max(4,Math.ceil(e.length/4)*4));e.forEach((e,n)=>{t[n]=e>>>0});let n=this.buffer(t.byteLength,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);return this.device.queue.writeBuffer(n,0,t),n}op(e,t,n,r,i){let a=this.pipeline(t),o=t.bindings.map((t,r)=>{let i=n[t];if(!i)throw Error(`${e}: no buffer for binding ${t}`);return{binding:r,resource:`buffer`in i?i:{buffer:i}}});if(t.uniform){if(!r)throw Error(`${e}: uniform missing`);o.push({binding:t.bindings.length,resource:{buffer:r instanceof GPUBuffer?r:this.uniform(r)}})}return{label:e,pipeline:a,group:this.device.createBindGroup({layout:a.getBindGroupLayout(0),entries:o}),count:i}}destroy(){for(let e of this.owned)e.destroy();this.owned.length=0}};const Se=(e,t,n=1)=>[Math.ceil(t/64),Math.ceil(e/64),n];var Ce=class{constructor(e,t){this.device=e,this.pacing=t,this.pass=null,this.sum=0,this.recorded=!1,this.queue=_(e.queue,t),this.encoder=e.createCommandEncoder()}async add(e,t){for(let n=0;n<e.length;n+=1){let r=t?t[n]:0;this.recorded&&this.sum>0&&this.sum+r>this.pacing.sliceMs&&await this.flush();let i=e[n];this.pass??=this.encoder.beginComputePass(),this.pass.setPipeline(i.pipeline),this.pass.setBindGroup(0,i.group),this.pass.dispatchWorkgroups(...i.count),this.sum+=r,this.recorded=!0}}copy(e,t,n,r=0,i=0){this.pass?.end(),this.pass=null,this.encoder.copyBufferToBuffer(e,r,t,i,n),this.recorded=!0}async flush(e=!1){this.pass?.end(),this.pass=null;let t=this.encoder.finish();this.encoder=this.device.createCommandEncoder(),this.sum=0,this.recorded=!1,await this.queue.submit(t,e)}};const we=async(e,t,n=16)=>{if(!e.features.has(`timestamp-query`))return null;let r=new Float64Array(t.length),i=Math.min(2048,n);for(let n=0;n<t.length;n+=i){let a=t.slice(n,n+i),o=e.createQuerySet({type:`timestamp`,count:a.length*2}),s=e.createCommandEncoder();a.forEach((e,t)=>{let n=s.beginComputePass({timestampWrites:{querySet:o,beginningOfPassWriteIndex:t*2,endOfPassWriteIndex:t*2+1}});n.setPipeline(e.pipeline),n.setBindGroup(0,e.group),n.dispatchWorkgroups(...e.count),n.end()});let c=a.length*16,l=e.createBuffer({size:c,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}),u=e.createBuffer({size:c,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});s.resolveQuerySet(o,0,a.length*2,l,0),s.copyBufferToBuffer(l,0,u,0,c),e.queue.submit([s.finish()]),await u.mapAsync(GPUMapMode.READ),r.set(b(new BigInt64Array(u.getMappedRange()),a.length),n),u.destroy(),l.destroy(),o.destroy()}return r},Te=e=>e.every(e=>Number.isFinite(e)&&e>=0)&&e.some(e=>e>0),Ee=async(e,t,n,r=0)=>{let i=e.createBuffer({size:Math.ceil(n/4)*4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}),a=e.createCommandEncoder();a.copyBufferToBuffer(t,r,i,0,i.size),e.queue.submit([a.finish()]),await i.mapAsync(GPUMapMode.READ);let o=i.getMappedRange().slice(0,n);return i.destroy(),o},De=`
@group(0) @binding(0) var<storage, read> W: array<u32>;
fn wf(i: u32) -> f32 { return bitcast<f32>(W[i]); }
fn wh(base: u32, e: u32) -> f32 {
  let pair = unpack2x16float(W[base + (e >> 1u)]);
  return select(pair.x, pair.y, (e & 1u) == 1u);
}
fn silu(v: f32) -> f32 { return v / (1.0 + exp(-v)); }
`,Oe=(e,t)=>`
${F(e)}
var<private> zi: u32;
var<private> r0p: u32;
@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(local_invocation_index) li: u32) {
  zi = wg.z;
  let M = dimM();
  let N = dimN();
  let K = dimK();
  let row0 = wg.y * 64u;
  let col0 = wg.x * 64u;
  r0p = row0;
  ${t}
  var acc: array<vec4f, 4>;
  for (var k0 = 0u; k0 < K; k0 += 16u) {
    let ak = k0 + li % 16u;
    var av = vec4f(0.0);
    let bk = k0 + li / 16u;
    var bv = vec4f(0.0);
    for (var c = 0u; c < 4u; c++) {
      let ar = row0 + (li / 16u) * 4u + c;
      if (ar < M && ak < K) { av[c] = aload(ar, ak); }
      let bc = col0 + (li % 16u) * 4u + c;
      if (bk < K && bc < N) { bv[c] = bload(bk, bc); }
    }
    as_[(li % 16u) * 16u + li / 16u] = ${I(e,`av`)};
    bs_[li] = ${I(e,`bv`)};
    workgroupBarrier();${L(e)}
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let r = row0 + l.y * 4u + i;
    if (r >= M) { continue; }
    for (var j = 0u; j < 4u; j++) {
      let c = col0 + l.x * 4u + j;
      if (c >= N) { continue; }
      store(r, c, acc[i][j]);
    }
  }
}
`,ke=e=>`
var<private> zi: u32;
var<private> r0p: u32;
var<workgroup> gred: array<f32, 2048>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  zi = wg.z;
  let M = dimM();
  let N = dimN();
  let K = dimK();
  let row0 = wg.y * 8u;
  let col0 = wg.x * 8u;
  r0p = row0;
  ${e}
  let lane = li % 32u;
  let cj = li / 32u;
  let n = col0 + cj;
  var acc: array<f32, 8>;
  if (n < N) {
    for (var k = lane; k < K; k += 32u) {
      let w = bload(k, n);
      for (var r = 0u; r < 8u; r++) {
        if (row0 + r < M) { acc[r] += aload(row0 + r, k) * w; }
      }
    }
  }
  for (var r = 0u; r < 8u; r++) { gred[(r * 8u + cj) * 32u + lane] = acc[r]; }
  workgroupBarrier();
  if (li < 64u) {
    let r = li / 8u;
    let c = li % 8u;
    var s = 0.0;
    for (var l = 0u; l < 32u; l++) { s += gred[(r * 8u + c) * 32u + l]; }
    if (row0 + r < M && col0 + c < N) { store(row0 + r, col0 + c, s); }
  }
}
`,Ae=(e,t)=>[Math.ceil(t/8),Math.ceil(e/8),1],je=(e,t)=>({bindings:t?[`W`,`x`,`y`,`st`]:[`W`,`x`,`y`],uniform:!0,code:`
${R(e)}
${De}
struct P { m: u32, k: u32, cin: u32, kh: u32, kw: u32, s: u32, pad: u32, hin: u32, win: u32, hout: u32, wout: u32, w: u32, b: u32, gg: u32, gb: u32, flags: u32 }
@group(0) @binding(1) var<storage, read> x: array<f32>;
@group(0) @binding(2) var<storage, read_write> y: array<f32>;
${t?`@group(0) @binding(3) var<storage, read> st: array<f32>;
@group(0) @binding(4) var<uniform> p: P;`:`@group(0) @binding(3) var<uniform> p: P;`}
fn dimM() -> u32 { return p.m; }
fn dimN() -> u32 { return p.hout * p.wout; }
fn dimK() -> u32 { return p.k; }
fn aload(m: u32, k: u32) -> f32 { return wh(p.w, m * p.k + k); }
fn bload(k: u32, n: u32) -> f32 {
  let taps = p.kh * p.kw;
  let ci = k / taps;
  let r = k - ci * taps;
  let a = r / p.kw;
  let c = r - a * p.kw;
  let ho = n / p.wout;
  let wo = n - ho * p.wout;
  let hi = i32(ho * p.s + a) - i32(p.pad);
  let wi = i32(wo * p.s + c) - i32(p.pad);
  if (hi < 0 || hi >= i32(p.hin) || wi < 0 || wi >= i32(p.win)) { return 0.0; }
  let v = x[((zi * p.cin + ci) * p.hin + u32(hi)) * p.win + u32(wi)];
  ${t?`let g = zi * 8u + ci / (p.cin / 8u);
  return silu((v - st[g * 2u]) * st[g * 2u + 1u] * wf(p.gg + ci) + wf(p.gb + ci));`:`return v;`}
}
fn store(r: u32, c: u32, sum: f32) {
  var v = sum + wf(p.b + r);
  if ((p.flags & 2u) != 0u) { v = silu(v); }
  let o = (zi * p.m + r) * p.hout * p.wout + c;
  if ((p.flags & 1u) != 0u) { y[o] = y[o] + v; } else { y[o] = v; }
}
${Oe(e,``)}
`}),Me=4294967295,Ne=(e,t,n,r,i=!1)=>{let a=n===`kv32`||n===`kv16`,o=n===`f16`||n===`kv16`||e===`f16`,s=[`W`,`x`,`y`];(r||a)&&s.push(`st`),t===`lnAdd`&&s.push(`a2`),a&&s.push(`kv`);let c=e=>s.indexOf(e),l=n===`f16`?`f16`:`f32`;return{bindings:s,uniform:!0,code:`
${o?`enable f16;`:``}
${De}
struct P { m: u32, n: u32, k: u32, w: u32, b: u32, lg: u32, lb: u32, rpz: u32, xzs: u32, xoz: u32, ldx: u32, xoff: u32,
  ozs: u32, ooz: u32, ldy: u32, yoff: u32, tab: u32, tabRows: u32, vec: u32, flags: u32, rowMul: u32, ld2: u32, actN: u32, d: u32, tmax: u32, kvld: u32 }
@group(0) @binding(${c(`x`)}) var<storage, read> x: array<f32>;
@group(0) @binding(${c(`y`)}) var<storage, read_write> y: array<${l}>;
${r||a?`@group(0) @binding(${c(`st`)}) var<storage, read> st: array<u32>;`:``}
${t===`lnAdd`?`@group(0) @binding(${c(`a2`)}) var<storage, read> a2: array<f32>;`:``}
${a?`@group(0) @binding(${c(`kv`)}) var<storage, read_write> kv: array<${n===`kv16`?`f16`:`f32`}>;`:``}
@group(0) @binding(${s.length}) var<uniform> p: P;
var<workgroup> lnMu: array<f32, 64>;
var<workgroup> lnRs: array<f32, 64>;
var<workgroup> lnRed: array<f32, 256>;
fn dimM() -> u32 { return ${r?`st[1] * p.rowMul`:`p.m`}; }
fn dimN() -> u32 { return p.n; }
fn dimK() -> u32 { return p.k; }
fn araw(m: u32, k: u32) -> f32 {
  let g = m / p.rpz;
  let i = m - g * p.rpz;
  if ((p.flags & 32u) != 0u) { return x[(g * p.k + k) * p.rpz + i]; }
  return x[(g * p.xzs + p.xoz + i) * p.ldx + p.xoff + k];
}
fn aload(m: u32, k: u32) -> f32 {
  ${t===`plain`?`return araw(m, k);`:`let t = m - r0p;
  var v = (araw(m, k) - lnMu[t]) * lnRs[t] * wf(p.lg + k) + wf(p.lb + k);
  ${t===`lnAdd`?`v += a2[m * p.ld2 + k];`:``}
  return v;`}
}
fn bload(k: u32, n: u32) -> f32 { return wh(p.w, n * p.k + k); }
fn store(m: u32, n: u32, sum: f32) {
  var v = sum;
  if (p.b != ${Me}u) { v += wf(p.b + n); }
  if ((p.flags & 4u) != 0u) { v += wf(p.tab + (m % p.tabRows) * p.n + n); }
  if ((p.flags & 8u) != 0u) { v += wf(p.vec + n); }
  if (n < p.actN) {
    if ((p.flags & 1u) != 0u) { v = silu(v); }
    if ((p.flags & 16u) != 0u) { v = max(v, 0.0); }
  }
  ${a?`if (n >= p.d) {
    let ch = st[16u + m];
    kv[(ch * p.tmax + st[0]) * p.kvld + n - p.d] = ${n===`kv16`?`f16(v)`:`v`};
    return;
  }
  let o = m * p.ldy + p.yoff + n;`:`let g = m / p.rpz;
  let o = (g * p.ozs + p.ooz + m - g * p.rpz) * p.ldy + p.yoff + n;`}
  if ((p.flags & 2u) != 0u) { y[o] = y[o] + ${l}(v); } else { y[o] = ${l}(v); }
}
${i?ke(t===`plain`?``:`
  {
    let tr = li / 32u;
    let part = li % 32u;
    let m = row0 + tr;
    var s = 0.0;
    if (m < M) { for (var k = part; k < K; k += 32u) { s += araw(m, k); } }
    lnRed[li] = s;
    workgroupBarrier();
    for (var span = 16u; span > 0u; span >>= 1u) {
      if (part < span) { lnRed[li] += lnRed[li + span]; }
      workgroupBarrier();
    }
    if (part == 0u) { lnMu[tr] = lnRed[li] / f32(K); }
    workgroupBarrier();
    let mu = lnMu[tr];
    s = 0.0;
    if (m < M) { for (var k = part; k < K; k += 32u) { let d = araw(m, k) - mu; s += d * d; } }
    lnRed[li] = s;
    workgroupBarrier();
    for (var span = 16u; span > 0u; span >>= 1u) {
      if (part < span) { lnRed[li] += lnRed[li + span]; }
      workgroupBarrier();
    }
    if (part == 0u) { lnRs[tr] = 1.0 / sqrt(lnRed[li] / f32(K) + 1e-5); }
    workgroupBarrier();
  }`):Oe(e,t===`plain`?``:`
  {
    let tr = li / 4u;
    let part = li % 4u;
    let m = row0 + tr;
    var s = 0.0;
    if (m < M) { for (var k = part; k < K; k += 4u) { s += araw(m, k); } }
    lnRed[li] = s;
    workgroupBarrier();
    if (part == 0u) { lnMu[tr] = (lnRed[li] + lnRed[li + 1u] + lnRed[li + 2u] + lnRed[li + 3u]) / f32(K); }
    workgroupBarrier();
    let mu = lnMu[tr];
    s = 0.0;
    if (m < M) { for (var k = part; k < K; k += 4u) { let d = araw(m, k) - mu; s += d * d; } }
    lnRed[li] = s;
    workgroupBarrier();
    if (part == 0u) { lnRs[tr] = 1.0 / sqrt((lnRed[li] + lnRed[li + 1u] + lnRed[li + 2u] + lnRed[li + 3u]) / f32(K) + 1e-5); }
    workgroupBarrier();
  }`)}
`}},Pe=/* @__PURE__ */ `m.n.k.w.b.lg.lb.rpz.xzs.xoz.ldx.xoff.ozs.ooz.ldy.yoff.tab.tabRows.vec.flags.rowMul.ld2.actN.d.tmax.kvld`.split(`.`),Fe=e=>{let t={rpz:2147483647,xoz:0,ooz:0,xoff:0,yoff:0,b:Me,tabRows:1,flags:0,rowMul:1,actN:4294967295,d:0,tmax:0,kvld:0,lg:0,lb:0,tab:0,vec:0,ld2:0,m:0,...e};return t.xzs??=t.rpz,t.ozs??=t.rpz,t.ldx===void 0&&(t.ldx=t.k),t.ldy===void 0&&(t.ldy=t.n),Pe.map(e=>{let n=t[e];if(n===void 0)throw Error(`linear uniform: ${e} missing`);return n})},W={bindings:[`x`,`pt`],uniform:!0,code:`
struct P { n: u32, parts: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read_write> pt: array<f32>;
@group(0) @binding(2) var<uniform> p: P;
var<workgroup> red: array<f32, 256>;
fn reduce(li: u32, v: f32) -> f32 {
  red[li] = v;
  workgroupBarrier();
  for (var span = 128u; span > 0u; span >>= 1u) {
    if (li < span) { red[li] += red[li + span]; }
    workgroupBarrier();
  }
  let total = red[0];
  workgroupBarrier();
  return total;
}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let chunk = (p.n + p.parts - 1u) / p.parts;
  let lo = min(p.n, wg.x * chunk);
  let hi = min(p.n, lo + chunk);
  let base = wg.y * p.n;
  var s = 0.0;
  for (var e = lo + li; e < hi; e += 256u) { s += x[base + e]; }
  let cnt = f32(hi - lo);
  let mean = reduce(li, s) / max(cnt, 1.0);
  s = 0.0;
  for (var e = lo + li; e < hi; e += 256u) { let d = x[base + e] - mean; s += d * d; }
  let m2 = reduce(li, s);
  if (li == 0u) {
    let o = (wg.y * p.parts + wg.x) * 3u;
    pt[o] = cnt;
    pt[o + 1u] = mean;
    pt[o + 2u] = m2;
  }
}
`},Ie={bindings:[`pt`,`st`],uniform:!0,code:`
struct P { groups: u32, parts: u32 }
@group(0) @binding(0) var<storage, read> pt: array<f32>;
@group(0) @binding(1) var<storage, read_write> st: array<f32>;
@group(0) @binding(2) var<uniform> p: P;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let g = id.x;
  if (g >= p.groups) { return; }
  var n = 0.0;
  var mean = 0.0;
  var m2 = 0.0;
  for (var i = 0u; i < p.parts; i++) {
    let o = (g * p.parts + i) * 3u;
    let nb = pt[o];
    if (nb == 0.0) { continue; }
    let total = n + nb;
    let delta = pt[o + 1u] - mean;
    mean += delta * (nb / total);
    m2 += pt[o + 2u] + delta * delta * (n * nb / total);
    n = total;
  }
  st[g * 2u] = mean;
  st[g * 2u + 1u] = 1.0 / sqrt(m2 / n + 1e-5);
}
`},G=(e,t)=>({bindings:e===`siluSkip`?[`W`,`x`,`st`,`s`,`y`]:[`W`,`x`,`st`,`y`],uniform:!0,code:`
${t?`enable f16;`:``}
${De}
struct P { c: u32, hw: u32, total: u32, g: u32, b: u32, off: u32 }
@group(0) @binding(1) var<storage, read> x: array<f32>;
@group(0) @binding(2) var<storage, read> st: array<f32>;
${e===`siluSkip`?`@group(0) @binding(3) var<storage, read> s: array<f32>;
@group(0) @binding(4) var<storage, read_write> y: array<f32>;
@group(0) @binding(5) var<uniform> p: P;`:`@group(0) @binding(3) var<storage, read_write> y: array<${t?`f16`:`f32`}>;
@group(0) @binding(4) var<uniform> p: P;`}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) nw: vec3u) {
  let i = id.x + id.y * nw.x * 256u;
  if (i >= p.total) { return; }
  ${e===`channelLast`?`let plane = p.c * p.hw;
  let z = i / plane;
  let r = i - z * plane;
  let q = r / p.c;
  let ch = r - q * p.c;
  let g = z * 8u + ch / (p.c / 8u);
  let v = (x[(z * p.c + ch) * p.hw + q] - st[g * 2u]) * st[g * 2u + 1u] * wf(p.g + ch) + wf(p.b + ch);
  y[p.off + i] = ${t?`f16(v)`:`v`};`:`let plane = p.c * p.hw;
  let z = i / plane;
  let ch = (i - z * plane) / p.hw;
  let g = z * 8u + ch / (p.c / 8u);
  y[i] = silu((x[i] - st[g * 2u]) * st[g * 2u + 1u] * wf(p.g + ch) + wf(p.b + ch))${e===`siluSkip`?` + s[i]`:``};`}
}
`}),K=e=>{let t=Math.ceil(e/256),n=Math.min(t,32768);return[n,Math.ceil(t/n),1]},q=`
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) nw: vec3u) {
  let i = id.x + id.y * nw.x * 256u;
  if (i >= p.total) { return; }`,Le=`
fn upIndex(dst: u32, inv: f32, size: u32) -> vec3f {
  let src = max(inv * (f32(dst) + 0.5) - 0.5, 0.0);
  let i0 = u32(src);
  let i1 = select(i0, i0 + 1u, i0 < size - 1u);
  return vec3f(f32(i0), f32(i1), src - f32(i0));
}
`,Re={bindings:[`a`,`b`,`c`,`y`],uniform:!0,code:`
struct P { total: u32, ch: u32 }
@group(0) @binding(0) var<storage, read> a: array<f32>;
@group(0) @binding(1) var<storage, read> b: array<f32>;
@group(0) @binding(2) var<storage, read> c: array<f32>;
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@group(0) @binding(4) var<uniform> p: P;
${Le}
fn bil(t: u32, size: u32, inv: f32, zc: u32, oy: u32, ox: u32) -> f32 {
  let iy = upIndex(oy, inv, size);
  let ix = upIndex(ox, inv, size);
  let base = zc * size * size;
  let r0 = base + u32(iy.x) * size;
  let r1 = base + u32(iy.y) * size;
  var v00 = 0.0; var v01 = 0.0; var v10 = 0.0; var v11 = 0.0;
  if (t == 0u) { v00 = b[r0 + u32(ix.x)]; v01 = b[r0 + u32(ix.y)]; v10 = b[r1 + u32(ix.x)]; v11 = b[r1 + u32(ix.y)]; }
  else { v00 = c[r0 + u32(ix.x)]; v01 = c[r0 + u32(ix.y)]; v10 = c[r1 + u32(ix.x)]; v11 = c[r1 + u32(ix.y)]; }
  let h1 = iy.z;
  let w1 = ix.z;
  return (1.0 - h1) * ((1.0 - w1) * v00 + w1 * v01) + h1 * ((1.0 - w1) * v10 + w1 * v11);
}
${q}
  let zc = i / 4096u;
  let r = i - zc * 4096u;
  let oy = r / 64u;
  let ox = r - oy * 64u;
  y[i] = a[i] + bil(0u, 32u, 0.5, zc, oy, ox) + bil(1u, 16u, 0.25, zc, oy, ox);
}
`},J={bindings:[`h`,`s`,`y`],uniform:!0,code:`
struct P { total: u32, w: u32, ca: u32, cb: u32 }
@group(0) @binding(0) var<storage, read> h: array<f32>;
@group(0) @binding(1) var<storage, read> s: array<f32>;
@group(0) @binding(2) var<storage, read_write> y: array<f32>;
@group(0) @binding(3) var<uniform> p: P;
${q}
  let plane = p.w * p.w;
  let cc = p.ca + p.cb;
  let z = i / (cc * plane);
  let r = i - z * cc * plane;
  let ch = r / plane;
  let q = r - ch * plane;
  if (ch < p.ca) {
    let oy = q / p.w;
    let ox = q - oy * p.w;
    let hw = p.w / 2u;
    y[i] = h[((z * p.ca + ch) * hw + oy / 2u) * hw + ox / 2u];
  } else {
    y[i] = s[(z * p.cb + ch - p.ca) * plane + q];
  }
}
`},ze={bindings:[`x`,`y`],uniform:!0,code:`
struct P { total: u32, c: u32, t: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read_write> y: array<f32>;
@group(0) @binding(2) var<uniform> p: P;
${q}
  let plane = p.c * p.t;
  let z = i / plane;
  let r = i - z * plane;
  let ch = r / p.t;
  let t = r - ch * p.t;
  y[i] = x[(z * p.t + t) * p.c + ch];
}
`},Be=`
fn sincos(a: f32) -> vec2f {
  let n = round(a * 0.63661977236758134);
  var r = a - n * 1.5703125;
  r = r - n * 4.837512969970703125e-4;
  r = r - n * 7.54978995489188216e-8;
  let z = r * r;
  let s = r + r * z * (-1.6666654611e-1 + z * (8.3321608736e-3 + z * -1.9515295891e-4));
  let c = 1.0 - 0.5 * z + z * z * (4.166664568298827e-2 + z * (-1.388731625493765e-3 + z * 2.443315711809948e-5));
  let q = i32(n) & 3;
  if (q == 0) { return vec2f(s, c); }
  if (q == 1) { return vec2f(c, -s); }
  if (q == 2) { return vec2f(-s, -c); }
  return vec2f(-c, s);
}
`,Ve=`
fn freq(i: u32) -> f32 { return 3.1415927410125732 * f32(1u << i); }
`,He=(e,t,n)=>`
fn ${e}Tap(base: u32, y: f32, x: f32, c: u32) -> f32 {
  if (x < 0.0 || x > ${t-1}.0 || y < 0.0 || y > ${t-1}.0) { return 0.0; }
  return f32(${e}[(base + u32(y) * ${t}u + u32(x)) * ${n}u + c]);
}
fn ${e}Sample(base: u32, px: f32, py: f32, c: u32) -> f32 {
  let ix = ((px + 1.0) * ${t}.0 - 1.0) / 2.0;
  let iy = ((py + 1.0) * ${t}.0 - 1.0) / 2.0;
  let x0 = floor(ix);
  let y0 = floor(iy);
  let x1 = x0 + 1.0;
  let y1 = y0 + 1.0;
  let nw = (x1 - ix) * (y1 - iy);
  let ne = (ix - x0) * (y1 - iy);
  let sw = (x1 - ix) * (iy - y0);
  let se = (ix - x0) * (iy - y0);
  return ${e}Tap(base, y0, x0, c) * nw + ${e}Tap(base, y0, x1, c) * ne + ${e}Tap(base, y1, x0, c) * sw + ${e}Tap(base, y1, x1, c) * se;
}
`,Ue=[`nq`,`ldq`,`qoff`,`ldkv`,`koff`,`voff`,`kvgs`,`nk`,`ldo`,`ooff`,`mgs`,`flags`],Y=(e,t)=>{let n=256/e,r=256/(e*32);return{bindings:[`q`,`kv`,`o`,`st`,`mask`],uniform:!0,code:`
${t?`enable f16;`:``}
struct P { nq: u32, ldq: u32, qoff: u32, ldkv: u32, koff: u32, voff: u32, kvgs: u32, nk: u32, ldo: u32, ooff: u32, mgs: u32, flags: u32 }
@group(0) @binding(0) var<storage, read> q: array<f32>;
@group(0) @binding(1) var<storage, read> kv: array<${t?`f16`:`f32`}>;
@group(0) @binding(2) var<storage, read_write> o: array<f32>;
@group(0) @binding(3) var<storage, read> st: array<u32>;
@group(0) @binding(4) var<storage, read> mask: array<f32>;
@group(0) @binding(5) var<uniform> p: P;
var<workgroup> qs: array<f32, ${e*32}>;
var<workgroup> sc: array<f32, ${e*296}>;
var<workgroup> red: array<f32, 256>;
var<workgroup> invs: array<f32, ${e}>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let h = wg.y;
  let g = wg.z;
  let kg = select(g, st[16u + g], (p.flags & 1u) != 0u);
  let nk = select(p.nk, st[0] + 1u, (p.flags & 2u) != 0u);
  let q0 = wg.x * ${e}u;
  for (var e = li; e < ${e*32}u; e += 256u) {
    let qi = q0 + e / 32u;
    var v = 0.0;
    if (qi < p.nq) { v = q[(g * p.nq + qi) * p.ldq + p.qoff + h * 32u + e % 32u] * 0.17677669529663687; }
    qs[e] = v;
  }
  workgroupBarrier();
  let kbase = kg * p.kvgs;
  for (var e = li; e < ${e}u * nk; e += 256u) {
    let i = e / nk;
    let j = e - i * nk;
    let kr = (kbase + j) * p.ldkv + p.koff + h * 32u;
    var s = 0.0;
    for (var d = 0u; d < 32u; d++) { s += qs[i * 32u + d] * f32(kv[kr + d]); }
    if ((p.flags & 4u) != 0u) { s += mask[kg * p.mgs + j]; }
    sc[i * 296u + j] = s;
  }
  workgroupBarrier();
  let row = li / ${n}u;
  let lane = li % ${n}u;
  var m = -3.0e38;
  for (var j = lane; j < nk; j += ${n}u) { m = max(m, sc[row * 296u + j]); }
  red[li] = m;
  workgroupBarrier();
  for (var span = ${n/2}u; span > 0u; span >>= 1u) {
    if (lane < span) { red[li] = max(red[li], red[li + span]); }
    workgroupBarrier();
  }
  m = red[row * ${n}u];
  workgroupBarrier();
  var s = 0.0;
  for (var j = lane; j < nk; j += ${n}u) {
    let e = exp(sc[row * 296u + j] - m);
    sc[row * 296u + j] = e;
    s += e;
  }
  red[li] = s;
  workgroupBarrier();
  for (var span = ${n/2}u; span > 0u; span >>= 1u) {
    if (lane < span) { red[li] += red[li + span]; }
    workgroupBarrier();
  }
  if (lane == 0u) { invs[row] = 1.0 / red[li]; }
  workgroupBarrier();
  let oi = li / ${r}u;
  let part = li % ${r}u;
  let i = oi / 32u;
  let d = oi % 32u;
  var acc = 0.0;
  let vb = p.voff + h * 32u + d;
  for (var j = part; j < nk; j += ${r}u) { acc += sc[i * 296u + j] * f32(kv[(kbase + j) * p.ldkv + vb]); }
  ${r>1?`red[li] = acc;
  workgroupBarrier();
  if (part == 0u) { for (var r = 1u; r < ${r}u; r++) { acc += red[li + r]; } }`:``}
  if (part == 0u && q0 + i < p.nq) { o[(g * p.nq + q0 + i) * p.ldo + p.ooff + h * 32u + d] = acc * invs[i]; }
}
`}},X=e=>({bindings:[`W`,`fm`,`segs`,`cont`,`st`,`feat`,`loc`,`x`],uniform:!0,code:`
${e?`enable f16;`:``}
${De}
${Be}
${Ve}
struct P { bos: u32, tpos: u32, contIn: u32 }
@group(0) @binding(1) var<storage, read> fm: array<${e?`f16`:`f32`}>;
@group(0) @binding(2) var<storage, read> segs: array<f32>;
@group(0) @binding(3) var<storage, read> cont: array<u32>;
@group(0) @binding(4) var<storage, read> st: array<u32>;
@group(0) @binding(5) var<storage, read_write> feat: array<f32>;
@group(0) @binding(6) var<storage, read_write> loc: array<f32>;
@group(0) @binding(7) var<storage, read_write> x: array<f32>;
@group(0) @binding(8) var<uniform> p: P;
${He(`fm`,64,128)}
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let g = wg.x;
  let ch = st[16u + g];
  let t = st[0];
  if (t == 0u) {
    for (var c = li; c < 192u; c += 128u) { x[g * 192u + c] = wf(p.bos + c) + wf(p.tpos + c); }
    return;
  }
  let pb = (ch * 96u + t - 1u) * 32u;
  let pc = cont[ch * 96u + t - 1u];
  for (var c = li; c < 192u; c += 128u) { x[g * 192u + c] = wf(p.contIn + pc * 192u + c) + wf(p.tpos + t * 192u + c); }
  if (li < 32u) { feat[g * 160u + li] = segs[pb + li]; }
  if (li < 64u) {
    let pt = li / 16u;
    let c = (li / 8u) % 2u;
    let i = li % 8u;
    let k = array<u32, 4>(0u, 5u, 10u, 15u)[pt];
    let sc = sincos(segs[pb + 2u * k + c] * freq(i));
    let o = g * 160u + 32u + pt * 32u + c * 16u + i;
    feat[o] = sc.x;
    feat[o + 8u] = sc.y;
  }
  let base = ch * 4096u;
  for (var e = 0u; e < 2u; e++) {
    loc[g * 256u + e * 128u + li] = fmSample(base, segs[pb + 28u + 2u * e], segs[pb + 29u + 2u * e], li);
  }
}
`}),We=e=>({bindings:[`W`,`fm`,`st`,`q`,`pos`,`hh`,`coarse`,`sf`],uniform:!0,code:`
${e?`enable f16;`:``}
${De}
${Be}
${Ve}
struct P { offw: u32, offb: u32, point: u32, init: u32 }
@group(0) @binding(1) var<storage, read> fm: array<${e?`f16`:`f32`}>;
@group(0) @binding(2) var<storage, read> st: array<u32>;
@group(0) @binding(3) var<storage, read_write> q: array<f32>;
@group(0) @binding(4) var<storage, read_write> pos: array<f32>;
@group(0) @binding(5) var<storage, read> hh: array<f32>;
@group(0) @binding(6) var<storage, read> coarse: array<f32>;
@group(0) @binding(7) var<storage, read_write> sf: array<f32>;
@group(0) @binding(8) var<uniform> p: P;
${He(`fm`,64,128)}
var<workgroup> qs: array<f32, 192>;
var<workgroup> ow: array<f32, 24>;
var<workgroup> wts: array<f32, 8>;
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) nw: vec3u, @builtin(local_invocation_index) li: u32) {
  let tok = wg.x + wg.y * nw.x;
  let g = tok / 16u;
  let k = tok % 16u;
  let ch = st[16u + g];
  if (p.init != 0u) {
    for (var c = li; c < 192u; c += 128u) {
      let v = hh[g * 384u + 192u + c] + wf(p.point + k * 192u + c);
      q[tok * 192u + c] = v;
      qs[c] = v;
    }
    if (li < 2u) { pos[tok * 2u + li] = coarse[g * 32u + 2u * k + li]; }
  } else {
    for (var c = li; c < 192u; c += 128u) { qs[c] = q[tok * 192u + c]; }
  }
  workgroupBarrier();
  var px = pos[tok * 2u];
  var py = pos[tok * 2u + 1u];
  if (p.init != 0u) {
    px = coarse[g * 32u + 2u * k];
    py = coarse[g * 32u + 2u * k + 1u];
  }
  if (li < 24u) {
    var s = 0.0;
    for (var i = 0u; i < 192u; i++) { s += qs[i] * wh(p.offw, li * 192u + i); }
    ow[li] = s + wf(p.offb + li);
  }
  workgroupBarrier();
  if (li < 16u) { ow[li] = tanh(ow[li]) * 0.12; }
  if (li == 16u) {
    var m = ow[16];
    for (var i = 17u; i < 24u; i++) { m = max(m, ow[i]); }
    var sum = 0.0;
    for (var i = 0u; i < 8u; i++) { let e = exp(ow[16u + i] - m); wts[i] = e; sum += e; }
    for (var i = 0u; i < 8u; i++) { wts[i] = wts[i] / sum; }
  }
  workgroupBarrier();
  let base = ch * 4096u;
  var s = 0.0;
  for (var i = 0u; i < 8u; i++) { s += fmSample(base, px + ow[2u * i], py + ow[2u * i + 1u], li) * wts[i]; }
  sf[tok * 160u + li] = s;
  if (li < 16u) {
    let c = li / 8u;
    let i = li % 8u;
    let sc = sincos(select(px, py, c == 1u) * freq(i));
    sf[tok * 160u + 128u + c * 16u + i] = sc.x;
    sf[tok * 160u + 128u + c * 16u + 8u + i] = sc.y;
  }
}
`}),Z={bindings:[`W`,`st`,`x`,`pos`,`coarse`,`segs`,`cont`,`rec`],uniform:!0,code:`
${De}
struct P { nfg: u32, nfb: u32, dw: u32, db: u32, gen: u32, doneAt: u32 }
@group(0) @binding(1) var<storage, read_write> st: array<u32>;
@group(0) @binding(2) var<storage, read> x: array<f32>;
@group(0) @binding(3) var<storage, read> pos: array<f32>;
@group(0) @binding(4) var<storage, read> coarse: array<f32>;
@group(0) @binding(5) var<storage, read_write> segs: array<f32>;
@group(0) @binding(6) var<storage, read_write> cont: array<u32>;
@group(0) @binding(7) var<storage, read_write> rec: array<f32>;
@group(0) @binding(8) var<uniform> p: P;
var<workgroup> red: array<f32, 64>;
var<workgroup> red2: array<f32, 64>;
fn total(li: u32, v: f32) -> f32 {
  red[li] = v;
  workgroupBarrier();
  for (var span = 32u; span > 0u; span >>= 1u) {
    if (li < span) { red[li] += red[li + span]; }
    workgroupBarrier();
  }
  let s = red[0];
  workgroupBarrier();
  return s;
}
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let g = wg.x;
  let ch = st[16u + g];
  let t = st[0];
  var v: array<f32, 3>;
  var s = 0.0;
  for (var i = 0u; i < 3u; i++) { v[i] = x[g * 192u + li + 64u * i]; s += v[i]; }
  let mean = total(li, s) / 192.0;
  s = 0.0;
  for (var i = 0u; i < 3u; i++) { let d = v[i] - mean; s += d * d; }
  let rstd = 1.0 / sqrt(total(li, s) / 192.0 + 1e-5);
  var lc = 0.0;
  var le = 0.0;
  for (var i = 0u; i < 3u; i++) {
    let c = li + 64u * i;
    let h = (v[i] - mean) * rstd * wf(p.nfg + c) + wf(p.nfb + c);
    lc += h * wh(p.dw, c);
    le += h * wh(p.dw, 192u + c);
  }
  lc = total(li, lc) + wf(p.db);
  le = total(li, le) + wf(p.db + 1u);
  let r = (ch * 96u + t) * 66u;
  if (li < 32u) {
    rec[r + li] = pos[g * 32u + li];
    rec[r + 32u + li] = coarse[g * 32u + li];
  }
  if (li == 0u) { rec[r + 64u] = lc; rec[r + 65u] = le; }
  if (p.gen == 0u || (st[p.doneAt + ch] & 1u) != 0u) { return; }
  if (le > 0.0) {
    if (li == 0u) { st[p.doneAt + ch] = 1u | (t << 8u); }
    return;
  }
  let snap = lc > 0.0 && t > 0u;
  if (li < 32u) {
    let k = li / 2u;
    var pv = pos[g * 32u + li];
    if (snap) {
      let step = -1.0 / 15.0;
      let ramp = select(0.0 - step * f32(15u - k), 1.0 + step * f32(k), k < 8u);
      pv = pv + (segs[(ch * 96u + t - 1u) * 32u + 30u + li % 2u] - pos[g * 32u + li % 2u]) * ramp;
    }
    segs[(ch * 96u + t) * 32u + li] = pv;
  }
  if (li == 0u) { cont[ch * 96u + t] = select(0u, 1u, snap); }
}
`},Ge={bindings:[`st`],uniform:!1,code:`
@group(0) @binding(0) var<storage, read_write> st: array<u32>;
@compute @workgroup_size(1)
fn main() { st[0] = st[0] + 1u; }
`},Ke={bindings:[`fm`,`pens`,`extra`,`pz`,`qin`],uniform:!1,code:`
@group(0) @binding(0) var<storage, read> fm: array<f32>;
@group(0) @binding(1) var<storage, read> pens: array<f32>;
@group(0) @binding(2) var<storage, read> extra: array<f32>;
@group(0) @binding(3) var<storage, read> pz: array<u32>;
@group(0) @binding(4) var<storage, read_write> qin: array<f32>;
fn tap(base: u32, y: f32, x: f32) -> f32 {
  if (x < 0.0 || x > 127.0 || y < 0.0 || y > 127.0) { return 0.0; }
  return fm[base + u32(y) * 128u + u32(x)];
}
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) c: u32) {
  let pen = wg.x;
  let base = (pz[pen] * 64u + c) * 16384u;
  var mean = 0.0;
  for (var i = 0u; i < 32u; i++) {
    let ix = ((pens[(pen * 32u + i) * 2u] + 1.0) * 128.0 - 1.0) / 2.0;
    let iy = ((pens[(pen * 32u + i) * 2u + 1u] + 1.0) * 128.0 - 1.0) / 2.0;
    let x0 = floor(ix);
    let y0 = floor(iy);
    let x1 = x0 + 1.0;
    let y1 = y0 + 1.0;
    let v = tap(base, y0, x0) * ((x1 - ix) * (y1 - iy)) + tap(base, y0, x1) * ((ix - x0) * (y1 - iy))
      + tap(base, y1, x0) * ((x1 - ix) * (iy - y0)) + tap(base, y1, x1) * ((ix - x0) * (iy - y0));
    mean += v;
    if (i == 0u) { qin[pen * 328u + 64u + c] = v; }
    if (i == 10u) { qin[pen * 328u + 128u + c] = v; }
    if (i == 21u) { qin[pen * 328u + 192u + c] = v; }
    if (i == 31u) { qin[pen * 328u + 256u + c] = v; }
  }
  qin[pen * 328u + c] = mean / 32.0;
  if (c < 8u) { qin[pen * 328u + 320u + c] = extra[pen * 8u + c]; }
}
`},qe=e=>({bindings:[`x`,`y`],uniform:!0,code:`
${e?`enable f16;`:``}
struct P { total: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read_write> y: array<${e?`f16`:`f32`}>;
@group(0) @binding(2) var<uniform> p: P;
${q}
  y[i] = ${e?`f16(x[i])`:`x[i]`};
}
`}),Je={bindings:[`img`,`traj`,`y`],uniform:!0,code:`
struct P { total: u32 }
@group(0) @binding(0) var<storage, read> img: array<f32>;
@group(0) @binding(1) var<storage, read> traj: array<f32>;
@group(0) @binding(2) var<storage, read_write> y: array<f32>;
@group(0) @binding(3) var<uniform> p: P;
${q}
  let z = i / 65536u;
  let c = (i / 16384u) % 4u;
  let q = i % 16384u;
  if (c >= 2u) { y[i] = traj[(z * 2u + c - 2u) * 16384u + q]; return; }
  let b = (z * 3u + c) * 65536u + (q / 128u) * 512u + (q % 128u) * 2u;
  y[i] = (img[b] + img[b + 1u] + img[b + 256u] + img[b + 257u]) * 0.25;
}
`},Ye=e=>({bindings:[`a`,`fm`,`y`],uniform:!0,code:`
${e?`enable f16;`:``}
struct P { total: u32 }
@group(0) @binding(0) var<storage, read> a: array<f32>;
@group(0) @binding(1) var<storage, read> fm: array<${e?`f16`:`f32`}>;
@group(0) @binding(2) var<storage, read_write> y: array<f32>;
@group(0) @binding(3) var<uniform> p: P;
${q}
  let z = i / (192u * 4096u);
  let r = i - z * 192u * 4096u;
  let ch = r / 4096u;
  let q = r - ch * 4096u;
  if (ch < 64u) { y[i] = a[(z * 64u + ch) * 4096u + q]; return; }
  y[i] = f32(fm[(z * 4096u + q) * 128u + ch - 64u]);
}
`}),Xe=e=>({bindings:[`h`,`s`,`t`,`y`],uniform:!0,code:`
${e?`enable f16;`:``}
struct P { total: u32, w: u32, ca: u32, cb: u32, cc: u32 }
@group(0) @binding(0) var<storage, read> h: array<f32>;
@group(0) @binding(1) var<storage, read> s: array<${e?`f16`:`f32`}>;
@group(0) @binding(2) var<storage, read> t: array<f32>;
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@group(0) @binding(4) var<uniform> p: P;
${Le}
${q}
  let plane = p.w * p.w;
  let cs = p.ca + p.cb + p.cc;
  let z = i / (cs * plane);
  let r = i - z * cs * plane;
  let ch = r / plane;
  let q = r - ch * plane;
  if (ch >= p.ca + p.cb) { y[i] = t[(z * p.cc + ch - p.ca - p.cb) * plane + q]; return; }
  if (ch >= p.ca) { y[i] = f32(s[(z * p.cb + ch - p.ca) * plane + q]); return; }
  let size = p.w / 2u;
  let iy = upIndex(q / p.w, 0.5, size);
  let ix = upIndex(q % p.w, 0.5, size);
  let base = (z * p.ca + ch) * size * size;
  let r0 = base + u32(iy.x) * size;
  let r1 = base + u32(iy.y) * size;
  let v00 = h[r0 + u32(ix.x)];
  let v01 = h[r0 + u32(ix.y)];
  let v10 = h[r1 + u32(ix.x)];
  let v11 = h[r1 + u32(ix.y)];
  let h1 = iy.z;
  let w1 = ix.z;
  y[i] = (1.0 - h1) * ((1.0 - w1) * v00 + w1 * v01) + h1 * ((1.0 - w1) * v10 + w1 * v11);
}
`}),Ze={bindings:[`x`,`mem`,`kind`,`y`],uniform:!0,code:`
struct P { total: u32, memRows: u32 }
@group(0) @binding(0) var<storage, read> x: array<f32>;
@group(0) @binding(1) var<storage, read> mem: array<f32>;
@group(0) @binding(2) var<storage, read> kind: array<f32>;
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@group(0) @binding(4) var<uniform> p: P;
${q}
  let z = i / 49152u;
  let r = i - z * 49152u;
  let t = r / 192u;
  let c = r - t * 192u;
  y[i] = x[(z * 192u + c) * 256u + t] + (mem[(z * p.memRows + t) * 192u + c] - kind[c]);
}
`},Qe={bindings:[`fm`,`qv`,`info`,`lg`],uniform:!0,code:`
struct P { base: u32 }
@group(0) @binding(0) var<storage, read> fm: array<f32>;
@group(0) @binding(1) var<storage, read> qv: array<f32>;
@group(0) @binding(2) var<storage, read> info: array<u32>;
@group(0) @binding(3) var<storage, read_write> lg: array<f32>;
@group(0) @binding(4) var<uniform> p: P;
var<workgroup> qs: array<f32, 3072>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let z = wg.y;
  let n = info[p.base + z];
  let first = z * 48u;
  for (var e = li; e < n * 64u; e += 256u) { qs[e] = qv[first * 64u + e]; }
  workgroupBarrier();
  let px = wg.x * 256u + li;
  let base = z * 64u * 16384u + px;
  var f: array<f32, 64>;
  for (var d = 0u; d < 64u; d++) { f[d] = fm[base + d * 16384u]; }
  for (var k = 0u; k < n; k++) {
    var s = 0.0;
    for (var d = 0u; d < 64u; d++) { s += f[d] * qs[k * 64u + d]; }
    lg[(first + k) * 16384u + px] = s * 0.125;
  }
}
`},$e={bindings:[`img`,`lg`,`info`,`verts`,`pmeta`,`out`],uniform:!0,code:`
struct P { base: u32 }
@group(0) @binding(0) var<storage, read> img: array<f32>;
@group(0) @binding(1) var<storage, read> lg: array<f32>;
@group(0) @binding(2) var<storage, read> info: array<u32>;
@group(0) @binding(3) var<storage, read> verts: array<vec4f>;
@group(0) @binding(4) var<storage, read> pmeta: array<u32>;
@group(0) @binding(5) var<storage, read_write> out: array<vec4f>;
@group(0) @binding(6) var<uniform> p: P;
${Le}

fn nearestOnPen(lo: u32, hi: u32, u: f32, v: f32) -> vec2f {
  let w = verts[lo];
  var best = (u - w.x) * (u - w.x) + (v - w.y) * (v - w.y);
  var res = vec2f(w.z, w.w);
  for (var i = lo; i + 1u < hi; i++) {
    let a = verts[i];
    let b = verts[i + 1u];
    let ex = b.x - a.x;
    let ey = b.y - a.y;
    let len2 = ex * ex + ey * ey;
    var f = 0.0;
    if (len2 > 0.0) { f = clamp(((u - a.x) * ex + (v - a.y) * ey) / len2, 0.0, 1.0); }
    let du = u - (a.x + f * ex);
    let dv = v - (a.y + f * ey);
    let d = du * du + dv * dv;
    if (d < best || i == lo) { best = d; res = vec2f(a.z + f * (b.z - a.z), a.w + f * (b.w - a.w)); }
  }
  return res;
}

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let z = wg.y;
  let g = p.base + z;
  let px = wg.x * 256u + li;
  let at = g * 65536u + px;
  let n = info[g];
  if (n == 0u || img[g * 196608u + px] <= 0.1) { out[at] = vec4f(-1.0, -1.0, -1.0, 0.0); return; }
  let iy = upIndex(px / 256u, 0.5, 128u);
  let ix = upIndex(px % 256u, 0.5, 128u);
  let r0 = u32(iy.x) * 128u;
  let r1 = u32(iy.y) * 128u;
  let c0 = u32(ix.x);
  let c1 = u32(ix.y);
  let h1 = iy.z;
  let w1 = ix.z;
  let first = z * 48u;
  var best = -3.0e38;
  var second = -3.0e38;
  var arg = 0u;
  for (var k = 0u; k < n; k++) {
    let b = (first + k) * 16384u;
    let s = (1.0 - h1) * ((1.0 - w1) * lg[b + r0 + c0] + w1 * lg[b + r0 + c1]) + h1 * ((1.0 - w1) * lg[b + r1 + c0] + w1 * lg[b + r1 + c1]);
    if (s > best) { second = best; best = s; arg = k; } else if (s > second) { second = s; }
  }
  let m = (g * 48u + arg) * 2u;
  let u = (f32(px % 256u) + 0.5) / 256.0 * 2.0 - 1.0;
  let v = (f32(px / 256u) + 0.5) / 256.0 * 2.0 - 1.0;
  let hit = nearestOnPen(pmeta[m], pmeta[m + 1u], u, v);
  out[at] = vec4f(f32(arg), hit.x, hit.y, select(1.0e4, best - second, n > 1u));
}
`},et=e=>{let t={};for(let n of Object.keys(e.tensors))t[n]=n;let n=(e,n)=>{t[`${e}.w`]=n.map(e=>`${e}.w`),t[`${e}.b`]=n.map(e=>`${e}.b`)};for(let e=0;e<6;e+=1)n(`L${e}.qkv`,[`q`,`k`,`v`].map(t=>`layers.${e}.sa.${t}`)),n(`L${e}.cakv`,[`k`,`v`].map(t=>`layers.${e}.ca.${t}`));for(let e=0;e<3;e+=1)n(`R${e}.qkv`,[`q`,`k`,`v`].map(t=>`refs.${e}.sa.${t}`)),n(`R${e}.cakv`,[`k`,`v`].map(t=>`refs.${e}.ca.${t}`)),n(`R${e}.offw`,[`refs.${e}.off`,`refs.${e}.w`]);return n(`head`,[`coarse.0`,`pt_in`]),n(`dec`,[`cont`,`end`]),t};var tt=class{constructor(e,t,n,r=!1){this.layers=e,this.capacity=t,this.chunk=n,this.taps=r,this.chunkOps=/* @__PURE__ */ new Map,this.fixedEncoder=[],this.scratch={},this.decideParams=[],this.keys=296,this.keyFields=[];let i=e.graph;this.half=e.mode===`f16`;let a=t,o=e=>i.buffer(e*4),s=e=>i.buffer(e*(this.half?2:4));this.buffers={img:o(a*3*65536),refFeat:o(a*40*160),mask:o(a*296),fmap:s(a*4096*128),mem:o(a*296*192),kvx:Array.from({length:9},()=>s(a*296*2*192)),kvc:Array.from({length:6},()=>s(a*96*2*192)),state:i.buffer((16+2*a)*4,140),segs:o(a*96*32),cont:o(a*96),rec:o(a*96*66),s0:r?s(a*48*16384):null};let c=n;for(let[e,t]of Object.entries({A0:c*48*16384,S0:c*48*16384,X1:c*96*4096,T1:c*96*4096,X2:c*160*1024,T2:c*160*1024,X3:c*224*256,T3:c*224*256,Pa:c*128*4096,Pb:c*128*1024,Pc:c*128*256,Fp:c*128*4096,O:c*128*4096,gst:c*16,refT:a*40*192,X:a*192,Qd:a*192,ATT:a*192,H:a*4*192,FEAT:a*160,LOCF:a*256,SEGT:a*192,HH:a*2*192,COARSE:a*32,QT:a*16*192,POS:a*32,SF:a*16*160,PM1:a*16*192,PM:a*16*192,QKV:a*16*3*192,ATT2:a*16*192,QCA:a*16*192,H2:a*16*3*192,T2b:a*16*192}))this.scratch[e]=o(t);this.buildFixedEncoder(),this.step0=this.buildStep(!0),this.step=this.buildStep(!1)}buildFixedEncoder(){let e=this.layers,t=this.scratch,n=this.chunk,r=this.fixedEncoder,i=(i,a,o,s,c)=>{r.push(...e.gnStats(`${i}.n1`,a,n,s,c*c,t.gst)),r.push(e.conv(`${i}.a`,a,o,n,c,{gn:{st:t.gst,norm:`${i}.n1`}})),r.push(...e.gnStats(`${i}.n2`,o,n,s,c*c,t.gst)),r.push(e.conv(`${i}.b`,o,a,n,c,{gn:{st:t.gst,norm:`${i}.n2`},accum:!0}))};r.push(...e.gnStats(`enc.s0.1`,t.A0,n,48,16384,t.gst)),r.push(e.conv(`enc.s0.3`,t.A0,t.S0,n,128,{gn:{st:t.gst,norm:`enc.s0.1`}})),r.push(e.conv(`enc.s1.0`,t.S0,t.X1,n,128)),i(`enc.s1.1`,t.X1,t.T1,96,64),i(`enc.s1.2`,t.X1,t.T1,96,64),r.push(e.conv(`enc.s2.0`,t.X1,t.X2,n,64)),i(`enc.s2.1`,t.X2,t.T2,160,32),i(`enc.s2.2`,t.X2,t.T2,160,32),r.push(e.conv(`enc.s3.0`,t.X2,t.X3,n,32)),i(`enc.s3.1`,t.X3,t.T3,224,16),i(`enc.s3.2`,t.X3,t.T3,224,16),r.push(e.conv(`enc.p1`,t.X1,t.Pa,n,64)),r.push(e.conv(`enc.p2`,t.X2,t.Pb,n,32)),r.push(e.conv(`enc.p3`,t.X3,t.Pc,n,16));let a=n*128*4096;r.push(e.graph.op(`enc.fpn`,Re,{a:t.Pa,b:t.Pb,c:t.Pc,y:t.Fp},[a,128],K(a))),r.push(e.conv(`enc.out.0`,t.Fp,t.O,n,64)),r.push(...e.gnStats(`enc.out.1`,t.O,n,128,4096,t.gst))}encoderOps(e){let t=this.chunkOps.get(e);if(t)return t;let n=this.layers,r=this.scratch,i=this.chunk,a=e*i,o=i*3*65536*4,s=this.buffers.s0,c=this.half?2:4,l=i*48*16384;return t=[n.conv(`enc.s0.0`,{buffer:this.buffers.img,offset:a*3*65536*4,size:o},r.A0,i,256),...this.fixedEncoder,...s?[n.graph.op(`enc.s0.tap`,qe(this.half),{x:r.S0,y:{buffer:s,offset:a*48*16384*c,size:l*c}},[l],K(l))]:[],n.gnChannelLast(`enc.fmap`,r.O,r.gst,this.buffers.fmap,i,128,4096,`enc.out.1`,a*4096*128,this.half),n.linear(`enc.g`,`enc.g`,{x:r.X3,y:this.buffers.mem},{m:i*256,rpz:256,ozs:296,ooz:a*296,tab:n.word(`enc.gpos`),tabRows:256,vec:n.word(`kind`),flags:44}).op],this.chunkOps.set(e,t),t}memoryOps(e){let t=this.layers,n=this.scratch,r=this.buffers,i=this.half?`f16`:`f32`,a=[t.linear(`ref_in.0`,`ref_in.0`,{x:r.refFeat,y:n.refT},{m:e*40,flags:1}).op,t.linear(`ref_in.2`,`ref_in.2`,{x:n.refT,y:r.mem},{m:e*40,rpz:40,ozs:296,ooz:256,tab:t.word(`ref_ord.table`),tabRows:40,vec:t.word(`kind`)+192,flags:12}).op];for(let n=0;n<9;n+=1){let o=n<6?`L${n}.cakv`:`R${n-6}.cakv`;a.push(t.linear(o,o,{x:r.mem,y:r.kvx[n]},{m:e*296},{output:i}).op)}return a}setMemoryKeys(e){if(e===this.keys)return;this.keys=e;let t=Ue.indexOf(`nk`);for(let{buffer:n,params:r}of this.keyFields)r[t]=e,this.layers.graph.device.queue.writeBuffer(n,0,new Uint32Array(r))}buildStep(e){let t=this.layers,n=t.graph,r=this.scratch,i=this.buffers,a=this.half,o=[],s={dyn:!0},c=(e,t)=>({op:e,count:t}),l=(e,t,r,a,o,s,c,l,u)=>{let d=Ue.map(e=>o[e]??0),f=Y(t,a),p=n.uniform(d),m=n.pipeline(f),h=n.device.createBindGroup({layout:m.getBindGroupLayout(0),entries:[s,r,c,i.state,l?i.mask:n.none,p].map((e,t)=>({binding:t,resource:{buffer:e}}))});l&&this.keyFields.push({buffer:p,params:d});let g=Math.ceil(u/t);return{op:{label:e,pipeline:m,group:h,count:[g,6,1]},count:e=>[g,6,e]}},u=a?`kv16`:`kv32`;o.push(c(n.op(e?`embed0`:`embed`,X(a),{W:t.weights,fm:i.fmap,segs:i.segs,cont:i.cont,st:i.state,feat:r.FEAT,loc:r.LOCF,x:r.X},[t.word(`bos`),t.word(`tpos`),t.word(`cont_in.table`)],[1,1,1]),e=>[e,1,1])),e||(o.push(t.linear(`seg_in.0`,`seg_in.0`,{x:r.FEAT,y:r.SEGT,st:i.state},{flags:1},s)),o.push(t.linear(`seg_in.2`,`seg_in.2`,{x:r.SEGT,y:r.X,st:i.state},{flags:2},s)),o.push(t.linear(`loc_in`,`loc_in`,{x:r.LOCF,y:r.X,st:i.state},{flags:2},s)));for(let e=0;e<6;e+=1){let n=`layers.${e}`;o.push(t.linear(`${n}.qkv`,`L${e}.qkv`,{x:r.X,y:r.Qd,st:i.state,kv:i.kvc[e]},{ln:`${n}.n0`,ldy:192,d:192,tmax:96,kvld:384},{output:u,dyn:!0})),o.push(l(`${n}.sa`,1,i.kvc[e],a,{nq:1,ldq:192,ldkv:384,voff:192,kvgs:96,ldo:192,flags:3},r.Qd,r.ATT,!1,1)),o.push(t.linear(`${n}.sa.out`,`${n}.sa.out_proj`,{x:r.ATT,y:r.X,st:i.state},{flags:2},s)),o.push(t.linear(`${n}.ca.q`,`${n}.ca.q`,{x:r.X,y:r.Qd,st:i.state},{ln:`${n}.n1`},s)),o.push(l(`${n}.ca`,1,i.kvx[e],a,{nq:1,ldq:192,ldkv:384,voff:192,kvgs:296,nk:296,ldo:192,mgs:296,flags:5},r.Qd,r.ATT,!0,1)),o.push(t.linear(`${n}.ca.out`,`${n}.ca.out_proj`,{x:r.ATT,y:r.X,st:i.state},{flags:2},s)),o.push(t.linear(`${n}.ff.0`,`${n}.ff.0`,{x:r.X,y:r.H,st:i.state},{ln:`${n}.n2`,flags:1},s)),o.push(t.linear(`${n}.ff.2`,`${n}.ff.2`,{x:r.H,y:r.X,st:i.state},{flags:2},s))}o.push(t.linear(`head`,`head`,{x:r.X,y:r.HH,st:i.state},{ln:`nf`,flags:1,actN:192},s)),o.push(t.linear(`coarse.2`,`coarse.2`,{x:r.HH,y:r.COARSE,st:i.state},{ldx:384},s));let d={dyn:!0};for(let e=0;e<3;e+=1){let s=`refs.${e}`,u={rowMul:16};o.push(c(n.op(`${s}.sample`,We(a),{W:t.weights,fm:i.fmap,st:i.state,q:r.QT,pos:r.POS,hh:r.HH,coarse:r.COARSE,sf:r.SF},[t.word(`R${e}.offw.w`),t.word(`R${e}.offw.b`),t.word(`point.table`),+(e===0)],[16,1,1]),e=>[e*16,1,1])),o.push(t.linear(`${s}.loc`,`${s}.loc`,{x:r.SF,y:r.QT,st:i.state},{...u,ldx:160,flags:2},d)),o.push(t.linear(`${s}.pos.0`,`${s}.pos.0`,{x:r.SF,y:r.PM1,st:i.state},{...u,ldx:160,xoff:128,flags:1},d)),o.push(t.linear(`${s}.pos.2`,`${s}.pos.2`,{x:r.PM1,y:r.PM,st:i.state},u,d)),o.push(t.linear(`${s}.qkv`,`R${e}.qkv`,{x:r.QT,y:r.QKV,st:i.state,a2:r.PM},{...u,ln:`${s}.n0`,ld2:192},{input:`lnAdd`,dyn:!0})),o.push(l(`${s}.sa`,8,r.QKV,!1,{nq:16,ldq:576,ldkv:576,koff:192,voff:384,kvgs:16,nk:16,ldo:192},r.QKV,r.ATT2,!1,16)),o.push(t.linear(`${s}.sa.out`,`${s}.sa.out_proj`,{x:r.ATT2,y:r.QT,st:i.state},{...u,flags:2},d)),o.push(t.linear(`${s}.ca.q`,`${s}.ca.q`,{x:r.QT,y:r.QCA,st:i.state},{...u,ln:`${s}.n1`},d)),o.push(l(`${s}.ca`,8,i.kvx[6+e],a,{nq:16,ldq:192,ldkv:384,voff:192,kvgs:296,nk:296,ldo:192,mgs:296,flags:5},r.QCA,r.ATT2,!0,16)),o.push(t.linear(`${s}.ca.out`,`${s}.ca.out_proj`,{x:r.ATT2,y:r.QT,st:i.state},{...u,flags:2},d)),o.push(t.linear(`${s}.ff.0`,`${s}.ff.0`,{x:r.QT,y:r.H2,st:i.state},{...u,ln:`${s}.n2`,flags:1},d)),o.push(t.linear(`${s}.ff.2`,`${s}.ff.2`,{x:r.H2,y:r.QT,st:i.state},{...u,flags:2},d)),o.push(t.linear(`${s}.head.0`,`${s}.head.0`,{x:r.QT,y:r.T2b,st:i.state},{...u,ln:`${s}.n3`,flags:1},d)),o.push(t.linear(`${s}.head.2`,`${s}.head.2`,{x:r.T2b,y:r.POS,st:i.state},{...u,flags:2},d))}return this.decideParams=[t.word(`nf.g`),t.word(`nf.b`),t.word(`dec.w`),t.word(`dec.b`),1,16+this.capacity],this.decideUniform??=n.uniform(this.decideParams),o.push(c(n.op(`decide`,Z,{W:t.weights,st:i.state,x:r.X,pos:r.POS,coarse:r.COARSE,segs:i.segs,cont:i.cont,rec:i.rec},this.decideUniform,[1,1,1]),e=>[e,1,1])),o.push(c(n.op(`advance`,Ge,{st:i.state},null,[1,1,1]),()=>[1,1,1])),o}setGenerating(e){this.decideUniform&&(this.decideParams[4]=+!!e,this.layers.graph.device.queue.writeBuffer(this.decideUniform,0,new Uint32Array(this.decideParams)))}};const nt=.18,rt=(e,t,n,r=0)=>{let i=Math.fround(Math.PI);[e,t].forEach((e,t)=>{for(let a=0;a<8;a+=1){let o=Math.fround(Math.fround(e)*Math.fround(2**a*i));n[r+t*16+a]=Math.sin(o),n[r+t*16+8+a]=Math.cos(o)}})},it=e=>{let t=/* @__PURE__ */ new Float32Array(160);for(let n=0;n<32;n+=1)t[n]=e[n];return[0,5,10,15].forEach((n,r)=>rt(e[2*n],e[2*n+1],t,32+r*32)),t},at=(e,t,n=t.length)=>{let r=[];for(let i=0;i<n;i+=1){let n=Array.from(e.subarray(i*32,i*32+32));t[i]&&r.length?r[r.length-1].push(...n.slice(2)):r.push(n)}return r.map(e=>Float32Array.from(e))},ot=e=>{let t=0;for(let n=2;n<e.length;n+=2)t+=Math.hypot(e[n]-e[n-2],e[n+1]-e[n-1]);return t},st=(e,t=32)=>{let n=e.length/2,r=new Float64Array(n);for(let t=1;t<n;t+=1)r[t]=r[t-1]+Math.hypot(e[2*t]-e[2*t-2],e[2*t+1]-e[2*t-1]);let i=new Float32Array(2*t),a=r[n-1];if(!(a>=1e-6)){for(let n=0;n<t;n+=1)i[2*n]=e[0],i[2*n+1]=e[1];return i}let o=0;for(let s=0;s<t;s+=1){let c=a*s/(t-1);for(;o<n-2&&r[o+1]<c;)o+=1;let l=r[o+1]-r[o],u=l>0?Math.min(1,Math.max(0,(c-r[o])/l)):0;i[2*s]=e[2*o]+(e[2*o+2]-e[2*o])*u,i[2*s+1]=e[2*o+1]+(e[2*o+3]-e[2*o+1])*u}return i},ct=(e,t,n,r,i=0)=>{let a=0;for(let t=1;t<32;t+=1){let n=Math.fround(e[2*t]-e[2*t-2]),r=Math.fround(e[2*t+1]-e[2*t-1]);a=Math.fround(a+Math.fround(Math.sqrt(Math.fround(n*n+r*r))))}let o=Math.max(n,1);r.set([e[0],e[1],e[62],e[63],t/o,t/8,a,o/10],i)},lt=(e,t)=>e.skinny&&t<=e.skinny.upTo?{...e.skinny.op,count:e.skinny.count(t)}:{...e.op,count:e.count(t)},ut=e=>Math.max(1,Math.min(64,Math.ceil(e/8192)));var dt=class{constructor(e,t,n,r,i){this.graph=e,this.weights=t,this.entries=n,this.convs=r,this.mode=i}word(e){let t=this.entries[e];if(!t)throw Error(`no packed entry ${e}`);return t.word}convOut(e,t){let n=this.convs[`${e}.w`];return Math.floor((t+2*n.pad[0]-n.k[0])/n.stride[0])+1}conv(e,t,n,r,i,a={}){let o=this.convs[`${e}.w`],s=this.entries[`${e}.w`],c=s.shape[0],l=s.shape[1],u=this.convOut(e,i),d=[c,l,o.cin,o.k[0],o.k[1],o.stride[0],o.pad[0],i,i,u,u,s.word,this.word(`${e}.b`),a.gn?this.word(`${a.gn.norm}.g`):0,a.gn?this.word(`${a.gn.norm}.b`):0,+!!a.accum|(a.silu?2:0)],f={W:this.weights,x:t,y:n};return a.gn&&(f.st=a.gn.st),this.graph.op(e,je(this.mode,!!a.gn),f,d,Se(c,u*u,r))}gnStats(e,t,n,r,i,a){let o=r/8*i,s=ut(o),c=this.graph.buffer(n*8*s*3*4);return[this.graph.op(`${e}.gn1`,W,{x:t,pt:c},[o,s],[s,n*8,1]),this.graph.op(`${e}.gn2`,Ie,{pt:c,st:a},[n*8,s],[Math.ceil(n*8/64),1,1])]}gnSiluSkip(e,t,n,r,i,a,o,s,c){let l=a*o*s;return this.graph.op(e,G(`siluSkip`,!1),{W:this.weights,x:t,st:n,s:r,y:i},[o,s,l,this.word(`${c}.g`),this.word(`${c}.b`),0],K(l))}gnSilu(e,t,n,r,i,a,o,s){let c=i*a*o;return this.graph.op(e,G(`silu`,!1),{W:this.weights,x:t,st:n,y:r},[a,o,c,this.word(`${s}.g`),this.word(`${s}.b`),0],K(c))}gnChannelLast(e,t,n,r,i,a,o,s,c,l){let u=i*a*o;return this.graph.op(e,G(`channelLast`,l),{W:this.weights,x:t,st:n,y:r},[a,o,u,this.word(`${s}.g`),this.word(`${s}.b`),c],K(u))}linear(e,t,n,r,i={}){let a=this.entries[`${t}.w`]??this.entries[t],[o,s]=a.shape,{ln:c,bias:l,...u}=r,d={n:o,k:s,w:a.word,...u};l!==!1&&(d.b=this.word(l??`${t}.b`)),c&&(d.lg=this.word(`${c}.g`),d.lb=this.word(`${c}.b`));let f=i.input??(c?`ln`:`plain`),p=i.output??`f32`,m=i.dyn??!1;m&&(d.rowMul??=1);let h=Ne(this.mode,f,p,m),g=Fe(d),_=d.rowMul??1,v=e=>Se(m?e*_:d.m??0,o),y=this.graph.op(e,h,{W:this.weights,...n},g,v(+!!m));return m?{op:y,count:v,skinny:{op:this.graph.op(`${e}.skinny`,Ne(this.mode,f,p,m,!0),{W:this.weights,...n},g,[1,1,1]),count:e=>Ae(e*_,o),upTo:Math.floor(32/_)}}:{op:y,count:v}}};const ft=e=>{if(e.byteLength<16)throw Error(`not a packed export (shorter than its trailer)`);let t=e.byteLength-16;if(new TextDecoder().decode(e.subarray(t,t+8))!==`FOLIABTW`)throw Error(`not a packed export (no FOLIABTW trailer)`);let n=new DataView(e.buffer,e.byteOffset,e.byteLength),r=Number(n.getBigUint64(t+8,!0));if(!(r>0&&r<t))throw Error(`manifest offset ${r} is outside the file`);let i=JSON.parse(new TextDecoder().decode(e.subarray(r,t)));if(i.bytes!==r)throw Error(`the tensors are ${r} bytes, the manifest says ${i.bytes}`);return{weights:e.subarray(0,r),manifest:i}},pt=e=>e.reduce((e,t)=>e*t,1),mt=(e,t,n)=>{let r=[],i=0;for(let[e,a]of Object.entries(n)){let n=typeof a==`string`?[a]:a,o=n.map(e=>{let n=t.tensors[e];if(!n)throw Error(`${t.model}: missing tensor ${e}`);return n}),{dtype:s}=o[0],c=o[0].shape.slice(1).join(`,`);for(let[t,r]of o.entries())if(r.dtype!==s||r.shape.slice(1).join(`,`)!==c)throw Error(`${e}: ${n[t]} does not stack with ${n[0]}`);let l=[o.reduce((e,t)=>e+t.shape[0],0),...o[0].shape.slice(1)],u=pt(l)*(s===`f16`?2:4);r.push({name:e,parts:o,shape:l,dtype:s,bytes:u}),i+=Math.ceil(u/16)*16}let a=new Uint8Array(Math.max(16,i)),o={},s=0;for(let{name:t,parts:n,shape:i,dtype:c,bytes:l}of r){o[t]={word:s/4,shape:i,dtype:c};let r=s;for(let i of n){let n=pt(i.shape)*(c===`f16`?2:4);if(i.byte_offset+n>e.byteLength)throw Error(`${t}: tensor runs past the file`);a.set(e.subarray(i.byte_offset,i.byte_offset+n),r),r+=n}s+=Math.ceil(l/16)*16}return{data:a,entries:o}},ht=e=>{let t=e&32768?-1:1,n=e>>10&31,r=e&1023;return n===0?t*r*2**-24:n===31?r?NaN:t*(1/0):t*(1+r/1024)*2**(n-15)},gt=(e,t,n)=>{let r=t.tensors[n];if(!r)throw Error(`${t.model}: missing tensor ${n}`);let i=pt(r.shape),a=new Float32Array(i),o=new DataView(e.buffer,e.byteOffset+r.byte_offset,i*(r.dtype===`f16`?2:4));for(let e=0;e<i;e+=1)a[e]=r.dtype===`f16`?ht(o.getUint16(e*2,!0)):o.getFloat32(e*4,!0);return a};var _t=class e{constructor(e,t,n,r){this.device=e,this.graph=t,this.net=n,this.tapInfo=r,this.costs=/* @__PURE__ */ new Map,this.profiled={encoder:!1,step:!1},this.encoded={count:0,epoch:0},this.lastStats=null}get taps(){let e=this.net.buffers;return e.s0?{img:e.img,s0:e.s0,fmap:e.fmap,mem:e.mem,half:this.net.layers.mode===`f16`,capacity:this.net.capacity,kind0:this.tapInfo.kind0,count:this.encoded.count,epoch:this.encoded.epoch,sha256:this.tapInfo.sha256}:null}get costTable(){return this.costs}get bytes(){return this.graph.owned.reduce((e,t)=>e+t.size,0)}get doneAt(){return(16+this.net.capacity)*4}get capacity(){return this.net.capacity}static async create(t,n,r={}){if(r.f16&&!t.features.has(`shader-f16`))throw Error(`full6 f16 needs a device opened with shader-f16`);let{weights:i,manifest:a}=ft(n);if(a.model!==`strokenet-full6`)throw Error(`not full6 weights: ${a.model}`);let o=mt(i,a,et(a)),s=new xe(t),c=s.buffer(o.data.byteLength);t.queue.writeBuffer(c,0,o.data);let l={};for(let[e,t]of Object.entries(a.tensors))t.conv&&(l[e]=t.conv);let u=Math.max(1,Math.min(r.chunk??4,r.capacity??64)),d=Math.ceil((r.capacity??64)/u)*u,f=new tt(new dt(s,c,o.entries,l,r.f16?`f16`:`f32`),d,u,!!r.taps);return await t.queue.onSubmittedWorkDone(),new e(t,s,f,{kind0:gt(i,a,`kind`).slice(0,192),sha256:a.source?.sha256})}destroy(){this.graph.destroy()}async runOps(e,t,n,r){if(r&&n&&!this.profiled[n]){this.profiled[n]=!0,await e.flush();let r=await we(this.device,t,1);if(r){Te(r)&&t.forEach((e,t)=>this.costs.set(e.label,Math.max(this.costs.get(e.label)??0,r[t])));return}}let i=r&&this.costs.size?t.map(e=>this.costs.get(e.label)??.05):void 0;await e.add(t,i??(r?t.map(()=>1/0):void 0))}async encode(e,t={}){if(e.length>this.capacity)throw Error(`encode takes up to ${this.capacity} glyphs`);let{runner:n,paced:r}=this.beginRun(t);await this.encodeBatch(n,e,t.useReference??!0,r),await n.flush(!0)}async encodeBatch(e,t,n,r){let i=t.length;this.encoded={count:i,epoch:this.encoded.epoch+1};let{device:a}=this,o=this.net.buffers,s=new Float32Array(i*296),c=new Float32Array(i*40*160);t.forEach((e,t)=>{if(e.img.length!==196608)throw Error(`glyph ${t}: img must be [3, 256, 256]`);a.queue.writeBuffer(o.img,t*3*65536*4,e.img.buffer,e.img.byteOffset,e.img.byteLength);for(let r=0;r<40;r+=1){let i=n&&e.refQ&&e.refM&&e.refM[r];s[t*296+256+r]=i?0:-1e30,e.refQ&&c.set(it(e.refQ.subarray(r*32,r*32+32)),(t*40+r)*160)}}),a.queue.writeBuffer(o.mask,0,s),a.queue.writeBuffer(o.refFeat,0,c);let l=n&&t.some(e=>e.refQ&&e.refM?.some(Boolean));this.net.setMemoryKeys(l?296:256);for(let t=0;t*this.net.chunk<i;t+=1)await this.runOps(e,this.net.encoderOps(t),`encoder`,r);await this.runOps(e,this.net.memoryOps(i),null,r)}writeSlots(e){let t=new Uint32Array(15+e.length);t[0]=e.length,t.set(e,15),this.device.queue.writeBuffer(this.net.buffers.state,4,t)}async decode(e,t,n,r,i,a){let o=Math.max(1,r.readEvery??8),{device:s}=this,c=this.net.buffers;s.queue.writeBuffer(c.state,0,new Uint32Array([0]));let l=a(0,null);this.writeSlots(l);let u=0,d=0;for(;u<i&&l.length;){let f=Math.min(o,i-u);for(let t=0;t<f;t+=1,u+=1){let t=(u===0?this.net.step0:this.net.step).map(e=>lt(e,l.length));d+=t.length,await this.runOps(e,t,u===0?null:`step`,n)}await e.flush(!0);let p=new Uint32Array(await Ee(s,c.state,t*4,this.doneAt));l=a(u,p),l.length&&this.writeSlots(l),await r.between?.()}return{steps:u,dispatches:d}}beginRun(e){let t=e.pacing??h;return{runner:new Ce(this.device,t),paced:Number.isFinite(t.sliceMs)}}finishStats(e,t,n,r){let i=this.costs.size?Math.max(...this.costs.values()):null;this.lastStats={encodeMs:e,decodeMs:t,steps:n.steps,dispatches:n.dispatches,submits:r.queue.slices,longestMs:i}}async generate(e,t={}){let n=[];for(let r=0;r<e.length;r+=this.capacity)n.push(...await this.generateBatch(e.slice(r,r+this.capacity),t));return n}async generateBatch(e,t){let n=e.length,{device:r}=this,i=this.net.buffers,{runner:a,paced:o}=this.beginRun(t);this.net.setGenerating(!0),r.queue.writeBuffer(i.state,this.doneAt,new Uint32Array(n)),r.queue.writeBuffer(i.segs,0,new Float32Array(n*96*32)),r.queue.writeBuffer(i.cont,0,new Uint32Array(n*96));let s=performance.now();await this.encodeBatch(a,e,t.useReference??!0,o),await a.flush(!0);let c=performance.now(),l=await this.decode(a,n,o,t,96,(e,t)=>{let r=[];for(let e=0;e<n;e+=1)(!t||!(t[e]&1))&&r.push(e);return r}),u=performance.now()-c;this.finishStats(c-s,u,l,a);let[d,f,p]=await Promise.all([Ee(r,i.segs,n*96*32*4).then(e=>new Float32Array(e)),Ee(r,i.cont,n*96*4).then(e=>new Uint32Array(e)),Ee(r,i.state,n*4,this.doneAt).then(e=>new Uint32Array(e))]);return e.map((e,t)=>{let n=p[t]&1?p[t]>>>8:96;return{segs:d.slice(t*96*32,t*96*32+n*32),cont:Uint8Array.from(f.subarray(t*96,t*96+n))}})}async teacherForce(e,t,n,r={}){let i=e.length;if(i>this.capacity)throw Error(`teacherForce takes up to ${this.capacity} glyphs`);let{device:a}=this,o=this.net.buffers,{runner:s,paced:c}=this.beginRun(r);this.net.setGenerating(!1);let l=new Float32Array(i*96*32),u=new Uint32Array(i*96);t.forEach((e,t)=>{let n=Math.min(e.cont.length,96);l.set(e.segs.subarray(0,n*32),t*96*32);for(let r=0;r<n;r+=1)u[t*96+r]=e.cont[r]}),a.queue.writeBuffer(o.segs,0,l),a.queue.writeBuffer(o.cont,0,u),a.queue.writeBuffer(o.state,this.doneAt,new Uint32Array(i));let d=performance.now();await this.encodeBatch(s,e,r.useReference??!0,c),await s.flush(!0);let f=performance.now(),p=Math.min(96,Math.max(...n)),m=await this.decode(s,i,c,r,p,e=>{let t=[];for(let r=0;r<i;r+=1)n[r]>e&&t.push(r);return t});this.finishStats(f-d,performance.now()-f,m,s),this.net.setGenerating(!0);let h=new Float32Array(await Ee(a,o.rec,i*96*66*4));return n.map((e,t)=>({rec:h.slice(t*96*66,(t*96+e)*66),steps:e}))}async read(e,t,n=0){let r=this.net.buffers[e]??this.net.scratch[e];if(!r)throw Error(`no buffer ${e}`);return Ee(this.device,r,t,n)}};const vt=65536,yt=32768,Q=e=>Math.floor(e/vt),bt=e=>{let t=Math.floor(e),n=e-t;return n>.5?t+1:n<.5||t%2==0?t:t+1},xt=(e,t=0,n=e.length)=>{let r=n-t;if(r<8){let r=0;for(let i=t;i<n;i+=1)r+=e[i];return r}if(r<=128){let n=[e[t],e[t+1],e[t+2],e[t+3],e[t+4],e[t+5],e[t+6],e[t+7]],i=8;for(;i<r-r%8;i+=8)for(let r=0;r<8;r+=1)n[r]+=e[t+i+r];let a=n[0]+n[1]+(n[2]+n[3])+(n[4]+n[5]+(n[6]+n[7]));for(;i<r;i+=1)a+=e[t+i];return a}let i=Math.floor(r/2);return i-=i%8,xt(e,t,t+i)+xt(e,t+i,n)},St=e=>{let t=new Float64Array(Math.max(0,e.length/2-1));for(let n=0;n<t.length;n+=1){let r=e[2*n+2]-e[2*n],i=e[2*n+3]-e[2*n+1];t[n]=Math.sqrt(r*r+i*i)}return t},Ct=e=>{let t=[],n=0;for(let r of e){let e=St(r),i=xt(e),a=.25+i*.9;t.push({t0:n,d:a,length:i,seg:e}),n+=a+nt}let r=n-nt;return t.map(({t0:e,d:t,length:n,seg:i})=>{let a=new Float64Array(i.length+1),o=0;for(let s=0;s<a.length;s+=1)s>0&&(o+=i[s-1]),a[s]=(e+t*o/Math.max(n,1e-6))/r;return a})},wt=(e,t,n,r)=>{if(!(t<0||t>=256))for(let i=Math.max(0,n);i<=Math.min(255,r);i+=1)e(i,t)},Tt=(e,t)=>{let n=256*vt-1,r=256*vt-1,[i,a]=e,[o,s]=t,c=(e,t)=>Number(e<0)+Number(e>n)*2+Number(t<0)*4+Number(t>r)*8,l=c(i,a),u=c(o,s);if((l&u)===0&&(l|u)!==0){if(l&12){let e=l<8?0:r;i+=Math.trunc((e-a)*(o-i)/(s-a)),a=e,l=Number(i<0)+Number(i>n)*2}if(u&12){let e=u<8?0:r;o+=Math.trunc((e-s)*(o-i)/(s-a)),s=e,u=Number(o<0)+Number(o>n)*2}if((l&u)===0&&(l|u)!==0){if(l){let e=l===1?0:n;a+=Math.trunc((e-i)*(s-a)/(o-i)),i=e,l=0}if(u){let e=u===1?0:n;s+=Math.trunc((e-o)*(s-a)/(o-i)),o=e,u=0}}}return e[0]=i,e[1]=a,t[0]=o,t[1]=s,(l|u)===0},Et=(e,t,n)=>{let r=[t[0],t[1]],i=[n[0],n[1]];if(!Tt(r,i))return;let a=i[0]-r[0],o=i[1]-r[1],s=Math.abs(a),c=Math.abs(o),l,u,d,f=()=>{let e=r[0],t=r[1];r[0]=i[0],r[1]=i[1],i[0]=e,i[1]=t};s>c?(a<0&&(o=-o,f()),l=vt,u=Math.trunc(o*vt/(s|1)),d=Q(i[0]-r[0])):(o<0&&(a=-a,f()),l=Math.trunc(a*vt/(c|1)),u=vt,d=Q(i[1]-r[1]));let p=r[0]+yt,m=r[1]+yt,h=(t,n)=>{t>=0&&t<256&&n>=0&&n<256&&e(t,n)};if(h(Q(i[0]+yt),Q(i[1]+yt)),s>c)for(p=Q(p);d>=0;--d)h(p,Q(m)),p+=1,m+=u;else for(m=Q(m);d>=0;--d)h(Q(p),m),p+=l,m+=1},Dt=(e,t)=>{let n=t.length,r=yt,i=0,a=n,o=t[0][0],s=t[0][0],c=t[0][1],l=t[0][1],u=t[n-1];for(let r=0;r<n;r+=1){let n=t[r];n[1]<c&&(c=n[1],i=r),l=Math.max(l,n[1]),s=Math.max(s,n[0]),o=Math.min(o,n[0]),Et(e,u,n),u=n}if(o=Q(o+r),s=Q(s+r),c=Q(c+r),l=Q(l+r),n<3||s<0||l<0||o>=256||c>=256)return;l=Math.min(l,255);let d=[{idx:i,di:1,x:-65536,dx:0,ye:c},{idx:i,di:n-1,x:-65536,dx:0,ye:c}],f=c;do{for(let e of d){if(f<e.ye)continue;let i=e.idx,o=i+e.di;for(o>=n&&(o-=n);a-->0;){let a=Q(t[o][1]+r);if(a>f){let n=t[i][0],r=t[o][0];e.ye=a,e.dx=Math.trunc(((r-n)*2+(a-f))/(2*(a-f))),e.x=n,e.idx=o;break}i=o,o+=e.di,o>=n&&(o-=n)}}if(a<0)break;if(f>=0){let[t,n]=d[0].x>d[1].x?[d[1],d[0]]:[d[0],d[1]],r=Q(t.x+yt),i=Q(n.x+yt);i>=0&&r<256&&wt(e,f,r,i)}d[0].x+=d[0].dx,d[1].x+=d[1].dx,f+=1}while(f<=l)},Ot=(e,t,n,r)=>{let i=0,a=r,o=0,s=1,c=(r<<1)-1;for(;a>=o;){wt(e,n-o,t-a,t+a),wt(e,n+o,t-a,t+a),wt(e,n-a,t-o,t+o),wt(e,n+a,t-o,t+o),o+=1,i+=s,s+=2;let r=i<=0?0:-1;i-=c&r,a+=r,c-=r&2}},kt=(e,t,n)=>{let r=[t[0]*4096,t[1]*4096],i=[n[0]*4096,n[1]*4096],a=(r[0]-i[0])/vt,o=(i[1]-r[1])/vt,s=a*a+o*o;if(Math.abs(s)>2**-52){let t=131072/Math.sqrt(s),n=bt(o*t),c=bt(a*t);Dt(e,[[r[0]+n,r[1]+c],[r[0]-n,r[1]-c],[i[0]-n,i[1]-c],[i[0]+n,i[1]+c]])}let c=Q(131072);Ot(e,Q(r[0]+yt),Q(r[1]+yt),c),Ot(e,Q(i[0]+yt),Q(i[1]+yt),c)},At=e=>{let t=/* @__PURE__ */ new Float32Array(65536),n=/* @__PURE__ */ new Float32Array(65536),r=Ct(e);for(let i=e.length-1;i>=0;--i){let a=e[i],o=r[i],s=a.length/2,c=new Int32Array(a.length);for(let e=0;e<a.length;e+=1)c[e]=bt((a[e]+1)/2*256*16);for(let e=0;e+1<s;e+=1){let r=Math.fround((o[e]+o[e+1])/2);kt((e,i)=>{t[i*256+e]=r,n[i*256+e]=1},[c[2*e],c[2*e+1]],[c[2*e+2],c[2*e+3]])}}return{time:t,presence:n}},jt=(e,t,n=new Float32Array((t/2)**2),r=0)=>{let i=t/2;for(let a=0;a<i;a+=1)for(let o=0;o<i;o+=1){let s=2*a*t+2*o;n[r+a*i+o]=Math.fround(Math.fround(Math.fround(Math.fround(e[s]+e[s+1])+e[s+t])+e[s+t+1])*.25)}return n},Mt=(e,t=/* @__PURE__ */ new Float32Array(32768),n=0)=>{let{time:r,presence:i}=At(e);return jt(r,256,t,n),jt(i,256,t,n+16384),t},Nt=(e,t,n)=>{let r=e.length/4,i=ot(t),a=0;for(let r=0;r<t.length/2;r+=1)r>0&&(a+=Math.hypot(t[2*r]-t[2*r-2],t[2*r+1]-t[2*r-1])),e.push(t[2*r],t[2*r+1],i>0?a/i:0,n[r]);return[r,e.length/4]},Pt=e=>{let t={};for(let n of Object.keys(e.tensors))t[n]=n;for(let e=0;e<2;e+=1){let n=`att.layers.${e}.self_attn`;t[`A${e}.qkv.w`]=[`q`,`k`,`v`].map(e=>`${n}.${e}.w`),t[`A${e}.qkv.b`]=[`q`,`k`,`v`].map(e=>`${n}.${e}.b`)}return t},$=16384,Ft=65536;var It=class e{constructor(t,n,r,i,a){this.device=t,this.graph=n,this.layers=r,this.full6=i,this.chunk=a,this.stages=[],this.chunkOps=/* @__PURE__ */ new Map,this.buf={},this.costs=/* @__PURE__ */ new Map,this.profiled=!1,this.vertsCapacity=0,this.lastMs=0,this.taps=e.tapsOf(i),this.build()}static tapsOf(e){let t=e.taps;if(!t)throw Error(`own2 needs full6 created with taps: true`);return t}get costTable(){return this.costs}get bytes(){return this.graph.owned.reduce((e,t)=>e+t.size,0)}static async create(t,n,r,i={}){if(i.f16&&!t.features.has(`shader-f16`))throw Error(`own2 f16 needs a device opened with shader-f16`);let a=e.tapsOf(r),{weights:o,manifest:s}=ft(n);if(s.model!==`strokenet-own2`)throw Error(`not own2 weights: ${s.model}`);let c=s.hyper_parameters.full6_sha256;if(typeof c==`string`&&a.sha256&&c!==a.sha256)throw Error(`own2 was trained on full6 ${c.slice(0,12)}, these taps are ${a.sha256.slice(0,12)}`);let l=Math.max(1,i.chunk??(a.capacity%2?1:2));if(a.capacity%l)throw Error(`own2 chunk ${l} must divide full6's capacity ${a.capacity}`);let u=mt(o,s,Pt(s)),d=new xe(t),f=d.buffer(u.data.byteLength);t.queue.writeBuffer(f,0,u.data);let p={};for(let[e,t]of Object.entries(s.tensors))t.conv&&(p[e]=t.conv);let m=new dt(d,f,u.entries,p,i.f16?`f16`:`f32`),h=new e(t,d,m,r,l);return await t.queue.onSubmittedWorkDone(),h}destroy(){this.graph.destroy()}async read(e,t,n=0){let r=this.buf[e];if(!r)throw Error(`no buffer ${e}`);return Ee(this.device,r,t,n)}build(){let e=this.layers,t=this.graph,n=this.chunk,r=this.taps.capacity,i=(e,n)=>(this.buf[e]=t.buffer(n*4),this.buf[e]);i(`traj`,r*2*$),i(`pens`,r*48*64),i(`extra`,r*48*8),i(`info`,r),i(`pmeta`,r*48*2),i(`out`,r*Ft*4),this.device.queue.writeBuffer(i(`kind`,192),0,new Float32Array(this.taps.kind0));let a=i(`pz`,n*48);this.device.queue.writeBuffer(a,0,Uint32Array.from({length:n*48},(e,t)=>Math.floor(t/48)));let o=i(`xp`,n*4*$),s=i(`F1`,n*64*$),c=i(`F2`,n*64*$),l=i(`T128`,n*64*$),u=i(`H128`,n*32*$),d=i(`D64`,n*64*4096);i(`cat64`,n*224*4096);let f=i(`M1`,n*96*4096),p=i(`M2`,n*96*4096),m=i(`T64`,n*96*4096),h=i(`H64`,n*96*4096),g=i(`N1`,n*128*1024),_=i(`N2`,n*128*1024),v=i(`T32`,n*128*1024),y=i(`H32`,n*128*1024),b=i(`H16`,n*192*256);i(`tok`,n*256*192),i(`cat32`,n*320*1024),i(`cat128`,n*176*$),i(`fm`,n*64*$),i(`qin`,n*48*328),i(`q1`,n*48*256),i(`q2`,n*48*256),i(`qv`,n*48*64),i(`lg`,n*48*$);let x=i(`st`,n*16),S=this.buf,C=(t,r,i,a,o,s,c)=>{t.push(e.conv(`${r}.a`,i,a,n,c)),t.push(...e.gnStats(`${r}.n`,a,n,s,c*c,x)),t.push(e.gnSiluSkip(`${r}.out`,a,x,i,o,n,s,c*c,`${r}.n`))},w=(t,r,i,a,o,s,c,l=c)=>{t.push(e.conv(`${r}.0`,i,a,n,l)),t.push(...e.gnStats(`${r}.1`,a,n,s,c*c,x)),t.push(e.gnSilu(`${r}.act`,a,x,o,n,s,c*c,`${r}.1`))},T=[e.conv(`inp.0`,o,s,n,128,{silu:!0})];C(T,`inp.2`,s,l,u,32,128),T.push(e.conv(`d64.0`,u,d,n,128,{silu:!0}));let E=[];w(E,`m64`,S.cat64,f,p,96,64),C(E,`m64.3`,p,m,f,96,64),C(E,`m64.4`,f,m,h,96,64),w(E,`d32`,h,g,_,128,32,64),C(E,`d32.3`,_,v,y,128,32),E.push(e.conv(`d16`,y,b,n,32));let D=[],O=i(`qkv`,n*256*576),k=i(`att`,n*256*192),A=i(`hf`,n*256*576),j=n*256;for(let r=0;r<2;r+=1){let i=`att.layers.${r}`;D.push(e.linear(`${i}.qkv`,`A${r}.qkv`,{x:S.tok,y:O},{m:j,ln:`${i}.norm1`}).op);let a=Ue.map(e=>({nq:256,ldq:576,ldkv:576,koff:192,voff:384,kvgs:256,nk:256,ldo:192})[e]??0);D.push(t.op(`${i}.sa`,Y(8,!1),{q:O,kv:O,o:k,st:t.none,mask:t.none},a,[32,6,n])),D.push(e.linear(`${i}.out`,`${i}.self_attn.out_proj`,{x:k,y:S.tok},{m:j,flags:2}).op),D.push(e.linear(`${i}.linear1`,`${i}.linear1`,{x:S.tok,y:A},{m:j,ln:`${i}.norm2`,flags:16}).op),D.push(e.linear(`${i}.linear2`,`${i}.linear2`,{x:A,y:S.tok},{m:j,flags:2}).op)}let M=n*256*192;D.push(t.op(`att.out`,ze,{x:S.tok,y:b},[M,192,256],K(M)));let N=n*320*1024;D.push(t.op(`u32.cat`,J,{h:b,s:y,y:S.cat32},[N,32,192,128],K(N))),w(D,`u32`,S.cat32,g,_,128,32),C(D,`u32.3`,_,v,g,128,32);let P=n*224*4096;D.push(t.op(`u64.cat`,Xe(!1),{h:g,s:h,t:t.none,y:S.cat64},[P,64,128,96,0],K(P))),w(D,`u64`,S.cat64,f,p,96,64),C(D,`u64.3`,p,m,f,96,64);let F=[];w(F,`fuse`,S.cat128,l,s,64,128),C(F,`fuse.3`,s,l,c,64,128),C(F,`fuse.4`,c,l,s,64,128),F.push(e.conv(`fuse.5`,s,S.fm,n,128)),this.stages.push(T,E,D,F),this.ensureVerts(1)}opsOf(e){let t=this.chunkOps.get(e);if(t)return t;let n=this.layers,r=this.graph,i=this.buf,a=this.taps,o=this.chunk,s=e*o,c=(e,t,n=4)=>({buffer:e,offset:s*t*n,size:o*t*n}),l=a.half?2:4,u=o*4*$,d=o*192*4096,f=o*256*192,p=o*176*$,m=o*48;return t=[r.op(`pool`,Je,{img:c(a.img,3*Ft),traj:c(i.traj,2*$),y:i.xp},[u],K(u)),...this.stages[0],r.op(`m64.cat`,Ye(a.half),{a:i.D64,fm:c(a.fmap,524288,l),y:i.cat64},[d],K(d)),...this.stages[1],r.op(`att.in`,Ze,{x:i.H16,mem:c(a.mem,56832),kind:i.kind,y:i.tok},[f,296],K(f)),...this.stages[2],r.op(`fuse.cat`,Xe(a.half),{h:i.M1,s:c(a.s0,48*$,l),t:i.H128,y:i.cat128},[p,128,96,48,32],K(p)),...this.stages[3],r.op(`query`,Ke,{fm:i.fm,pens:c(i.pens,3072),extra:c(i.extra,384),pz:i.pz,qin:i.qin},null,[m,1,1]),n.linear(`q.0`,`q.0`,{x:i.qin,y:i.q1},{m,flags:1}).op,n.linear(`q.2`,`q.2`,{x:i.q1,y:i.q2},{m,flags:1}).op,n.linear(`q.4`,`q.4`,{x:i.q2,y:i.qv},{m}).op,r.op(`logits`,Qe,{fm:i.fm,qv:i.qv,info:i.info,lg:i.lg},[s],[$/256,o,1]),r.op(`assign`,$e,{img:a.img,lg:i.lg,info:i.info,verts:i.verts,pmeta:i.pmeta,out:i.out},[s],[Ft/256,o,1])],this.chunkOps.set(e,t),t}ensureVerts(e){e<=this.vertsCapacity||(this.vertsCapacity=Math.max(1024,2**Math.ceil(Math.log2(e))),this.buf.verts?.destroy(),this.buf.verts=this.graph.buffer(this.vertsCapacity*16),this.chunkOps.clear())}async runOps(e,t,n){if(n&&!this.profiled){this.profiled=!0,await e.flush();let n=await we(this.device,t,1);if(n){Te(n)&&t.forEach((e,t)=>this.costs.set(e.label,Math.max(this.costs.get(e.label)??0,n[t])));return}}let r=n?t.map(e=>this.costs.get(e.label)??1/0):void 0;await e.add(t,r)}upload(e){let{device:t}=this,n=this.buf,r=e.length,i=new Float32Array(r*2*$),a=new Float32Array(r*48*64),o=new Float32Array(r*48*8),s=new Uint32Array(r),c=new Uint32Array(r*48*2),l=[];e.forEach((e,t)=>{let n=e.pens.length;if(n>48)throw Error(`own2 takes up to 48 pens a glyph, got ${n}`);if(s[t]=n,e.traj){if(e.traj.length!==2*$)throw Error(`own2 trajectory must be [2, 128, 128]`);i.set(e.traj,t*2*$)}else n&&Mt(e.pens,i,t*2*$);let r=Ct(e.pens);e.pens.forEach((i,s)=>{let u=t*48+s,d=e.resampled?e.resampled.subarray(s*64,s*64+64):st(i);a.set(d,u*64),ct(d,s,n,o.subarray(u*8,u*8+8)),c.set(Nt(l,i,r[s]),u*2)})}),this.ensureVerts(l.length/4),t.queue.writeBuffer(n.traj,0,i),t.queue.writeBuffer(n.pens,0,a),t.queue.writeBuffer(n.extra,0,o),t.queue.writeBuffer(n.info,0,s),t.queue.writeBuffer(n.pmeta,0,c),t.queue.writeBuffer(n.verts,0,new Float32Array(l))}async run(t,n={}){let r=e.tapsOf(this.full6);if(t.length>r.count)throw Error(`own2: ${t.length} glyphs, full6's last batch has ${r.count}`);let i=r.epoch,a=n.pacing??h,o=Number.isFinite(a.sliceMs),s=new Ce(this.device,a),c=performance.now();this.upload(t);let l=[];for(let e=0;e*this.chunk<t.length;e+=1)await this.runOps(s,this.opsOf(e),o),n.logits&&(await s.flush(!0),l.push(new Float32Array(await Ee(this.device,this.buf.lg,this.chunk*48*$*4)))),await n.between?.();await s.flush(!0);let u=new Float32Array(await Ee(this.device,this.buf.out,t.length*Ft*16));if(this.lastMs=performance.now()-c,e.tapsOf(this.full6).epoch!==i)throw Error(`own2: full6 encoded another batch during the run`);return t.map((e,t)=>{let r=new Int16Array(Ft),i=new Float32Array(Ft),a=new Float32Array(Ft),o=new Float32Array(Ft);for(let e=0;e<Ft;e+=1){let n=(t*Ft+e)*4;r[e]=u[n],i[e]=u[n+1],a[e]=u[n+2],o[e]=u[n+3]}let s={pen:r,along:i,reveal:a,gap:o};if(n.logits){let n=l[Math.floor(t/this.chunk)],r=t%this.chunk*48;s.logits128=n.slice(r*$,(r+e.pens.length)*$)}return s})}},Lt=class e{constructor(e,t){this.full6=e,this.own2=t}get bytes(){return this.full6.bytes+this.own2.bytes}static async create(t,n,r,i){let a=await _t.create(t,n,{f16:i,capacity:8,taps:!0});try{return new e(a,await It.create(t,r,a,{f16:i}))}catch(e){throw a.destroy(),e}}destroy(){this.own2.destroy(),this.full6.destroy()}async run(e,t){if(e.length>8)throw Error(`strokes: ${e.length} glyphs, at most 8 a run`);let n=(await this.full6.generate(e.map(e=>({img:e})),{useReference:!1,pacing:t})).map(e=>at(e.segs,e.cont)),r=await this.own2.run(n.map(e=>({pens:e.length?e:[new Float32Array([0,0,0,0])]})),{pacing:t});return n.map((e,t)=>({pens:e,along:Rt(e,r[t].pen,r[t].along),owner:zt(e.length,r[t].pen)}))}};const Rt=(e,t,n)=>{let r=new Uint16Array(t.length).fill(65535);if(!e.length)return r;let i=e.map(ot),a=[],o=0;for(let e of i)a.push(o),o+=e;if(o<=0)return r;for(let s=0;s<t.length;s+=1){let c=t[s];c<0||c>=e.length||(r[s]=Math.round(Math.min(1,(a[c]+n[s]*i[c])/o)*65534))}return r},zt=(e,t)=>{let n=new Int8Array(t.length).fill(-1);for(let r=0;r<t.length;r+=1){let i=t[r];i>=0&&i<e&&i<127&&(n[r]=i)}return n},Bt=/* @__PURE__ */ new Map;let Vt=null,Ht=null,Ut=null,Wt=``,Gt=``,Kt=!1,qt=null;const Jt=C(typeof self.requestAnimationFrame==`function`?e=>self.requestAnimationFrame(e):void 0),Yt=/Mac/.test(navigator.platform)?1:4,Xt=()=>({sliceMs:w(Jt.frameMs),inFlight:Yt,frame:Jt.next}),Zt=async()=>{if(Ut)return Ut;if(!navigator.gpu)throw Error(`no WebGPU in this worker`);let e=await navigator.gpu.requestAdapter({powerPreference:`high-performance`});if(!e)throw Error(`no WebGPU adapter`);Kt=e.features.has(`shader-f16`);let t=[];Kt&&t.push(`shader-f16`),e.features.has(`timestamp-query`)&&t.push(`timestamp-query`);let n=await e.requestDevice({requiredFeatures:t});return n.lost.then(e=>{qt=`device lost (${e.reason}): ${e.message}`,Bt.clear(),Vt=null,Ht=null}),Gt=`${e.info.vendor} ${e.info.architecture}`,Wt=`${Gt}${Kt?` f16`:``}`,Ut=n,n};self.onmessage=async e=>{let t=e.data;try{if(t.kind===`load`){let e;try{e=await Zt()}catch(e){self.postMessage({id:t.id,error:String(e?.message??e),scope:`device`});return}if(t.model===`strokes`){if(!Ht)try{Ht=await Lt.create(e,t.full6,t.own2,Kt)}catch(e){self.postMessage({id:t.id,error:e instanceof Error?e.message:String(e),scope:`model`});return}self.postMessage({id:t.id,result:Wt,bytes:Ht.bytes});return}if(t.model===`htdemucs`){if(!Vt)try{Vt=await be.create(e,t.weights,t.manifest,{sources:[0,1,2,3]})}catch(e){self.postMessage({id:t.id,error:String(e?.message??e),scope:`model`});return}self.postMessage({id:t.id,result:`${Gt} f32`,bytes:Vt?.bytes});return}if(!Bt.has(t.model))try{Bt.set(t.model,await k.create(e,t.weights,t.manifest,{f16:Kt?`storage`:void 0}))}catch(e){self.postMessage({id:t.id,error:String(e?.message??e),scope:`model`});return}self.postMessage({id:t.id,result:Wt,bytes:Bt.get(t.model)?.bytes});return}if(t.kind===`percussive`){let e;try{e=await Zt()}catch(e){self.postMessage({id:t.id,error:String(e?.message??e),scope:`device`});return}if(qt)throw Error(qt);let n=await M(e,t.mel,t.frames,Xt());self.postMessage({id:t.id,result:n},{transfer:[n.percussive.buffer,n.total.buffer]});return}if(t.kind===`strokes`){if(qt)throw Error(qt);if(!Ht)throw Error(`strokes not loaded`);let e=await Ht.run(t.imgs,Xt());self.postMessage({id:t.id,result:e},{transfer:e.flatMap(e=>[e.along.buffer,e.owner.buffer,...e.pens.map(e=>e.buffer)])});return}if(t.kind===`separate`){if(qt)throw Error(qt);if(!Vt)throw Error(`htdemucs not loaded`);let e=await Vt.run(t.left,t.right,{slice:`paced`,pacing:Xt()}),{stems:n}=e;self.postMessage({id:t.id,result:{stems:n,paced:e.paced}},{transfer:[n[0].left.buffer]});return}if(t.kind===`unload`){t.model===`htdemucs`?(Vt?.destroy(),Vt=null):t.model===`strokes`?(Ht?.destroy(),Ht=null):(Bt.get(t.model)?.destroy(),Bt.delete(t.model)),self.postMessage({id:t.id,result:!0});return}if(t.kind===`dispose`){for(let e of Bt.values())e.destroy();Bt.clear(),Vt?.destroy(),Vt=null,Ht?.destroy(),Ht=null,Ut?.destroy(),self.postMessage({id:t.id,result:!0});return}let e=Bt.get(t.model),n=[],r=[],i;for(let a of t.chunks){if(qt)throw Error(qt);if(!e)throw Error(`${t.model} not loaded`);let o=await e.run(a,{slice:`paced`,pacing:Xt()});(!i||o.paced?.costs)&&(i=o.paced),n.push(o.beat.slice()),r.push(o.downbeat.slice())}let a;if(t.percussive&&Ut&&!qt)try{a=await M(Ut,t.percussive.mel,t.percussive.frames,Xt())}catch(e){console.warn(`[beat-this-gpu] percussive energy failed: ${e?.message??e}`)}let o=[...n,...r,...a?[a.percussive,a.total]:[]];self.postMessage({id:t.id,result:{beat:n,downbeat:r,percussive:a,paced:i}},{transfer:o.map(e=>e.buffer)})}catch(e){self.postMessage({id:t.id,error:String(e?.message??e)})}};