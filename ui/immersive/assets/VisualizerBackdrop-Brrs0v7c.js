import{n as e,r as t}from"./rolldown-runtime-hePW80VL.js";import{t as n}from"./react-Cvdyeg_0.js";import{T as r,a as i,i as a,n as o}from"./db-BczuZoBj.js";import{A as s,F as c,I as l,K as u,N as d,T as f,f as p,i as m,l as h,n as g,r as _,t as v,v as y,y as b}from"./panelRows-Dmtbau-B.js";import{t as x}from"./react-3td3oeNV.js";import{a as S,n as C,t as w}from"./storagePrimitives-Btzn46vH.js";import{G as T,K as E,N as D,W as O,X as k,ct as A,g as j,h as ee,lt as te,m as ne,p as re,q as ie,t as ae,y as oe}from"./useReducedMotionFor-Dx4e-Nw8.js";import{t as se}from"./jsx-runtime-NZYk81nU.js";import{a as ce,i as le,n as ue,o as de}from"./value-jNKkcUOO.js";import{_ as fe,c as pe,d as me,g as he,h as M,i as N,l as ge,m as _e,n as ve,o as ye,p as be,r as xe,s as Se,t as Ce,u as we}from"./paperShaderUniforms-C88sn4CK.js";import{a as Te,i as Ee,l as De,n as Oe,o as ke,t as Ae}from"./urlBackground-Dns6AWlT.js";import{t as je}from"./folium-icons/aperture-D01wVj68.js";import{t as Me}from"./folium-icons/columns-3-C1OXbNhY.js";import{t as Ne}from"./folium-icons/cone-BXCL94pz.js";import{t as Pe}from"./folium-icons/image-plus-DUzaX6v3.js";import{t as Fe}from"./folium-icons/layers-CW10vj85.js";import{t as Ie}from"./folium-icons/pencil-Cs2X9Yp0.js";import{t as Le}from"./folium-icons/plus-BuKqfhRD.js";import{t as Re}from"./folium-icons/square-AJ5Ch12X.js";import{t as ze}from"./folium-icons/trash-DGysEmeu.js";import{t as Be}from"./folium-icons/upload-DrO3Bpnu.js";import{t as Ve}from"./folium-icons/wind-0TGjoQ5Q.js";import{C as He,F as Ue,a as We,g as P,m as Ge,t as Ke,v as qe}from"./visualizerModes-CEPArrf9.js";import{n as Je,r as Ye,t as F}from"./colorMix-08vn8-lY.js";import{a as Xe,i as Ze,r as Qe}from"./motionSignals-BQDV2LVX.js";import{n as $e}from"./beatEffects-CJ1rHlAT.js";import{d as et,f as tt,t as nt,u as rt}from"./stageLayers-BzaL_LUj.js";import{a as it,c as at,i as ot,n as st,t as ct}from"./lucideIconResolver-NHJR23vM.js";import{p as lt,t as ut}from"./beatFxLive-HtIJSWVF.js";function dt(...e){let t=!Array.isArray(e[0]),n=t?0:-1,r=e[0+n],i=e[1+n],a=e[2+n],o=e[3+n],s=k(i,a,o);return t?s(r):s}var ft=new Set,pt=({timestamp:e})=>{ft.forEach(t=>t.tick(e))},mt=class extends O{constructor(e){super(),this.state=`idle`,this.startTime=0,this.currentTime=0,this.started=!1,this.hasNextTarget=!1,this.nextTarget=0,this.stop=()=>{this.state!==`idle`&&(this.teardown(),this.options.onStop?.())},this.options=e,T(e),this.factory=e.type||ie,this.generator=this.factory(e);let{driver:t}=e;t&&(this.driver=t(e=>this.tick(e))),this.startTime=this.now(),this.state=`running`,this.driver?this.driver.start():(ft.size||de.update(pt,!0),ft.add(this))}setTarget(e,t){this.nextTarget=e,this.nextVelocity=t,this.hasNextTarget=!0}retarget(e,t){let{options:n,generator:r}=this;n.keyframes=e,n.velocity=t,this.startTime=this.now(),this.currentTime=0,r.retarget?r.retarget(e,t):this.generator=this.factory(n)}tick(e){let{options:t,hasNextTarget:n}=this,{delay:r=0,onUpdate:i,onPlay:a}=t,o=Math.round(e-this.startTime)-r,s=this.currentTime=Math.max(0,o),c=this.generator.next(s),l=o<0?t.keyframes[0]:c.value;if(n){this.hasNextTarget=!1;let{keyframes:e}=t;e[0]=l,e[1]=this.nextTarget,this.retarget(e,this.nextVelocity??this.getGeneratorVelocity())}(n||!this.started)&&(this.started=!0,a?.()),this.state===`running`&&(i?.(l),c.done&&o>=0&&!n&&!this.hasNextTarget&&this.state===`running`&&(this.notifyFinished(),this.teardown(),this.state=`finished`,t.onComplete?.()))}getGeneratorVelocity(){return E(this.generator,this.currentTime,this.options.velocity)}now(){return this.driver?this.driver.now():le.now()}teardown(){this.state=`idle`,this.driver?this.driver.stop():(ft.delete(this),ft.size||ce(pt))}};function ht(e,t,n={}){let r=e.get(),i=null,a,o=typeof r==`string`?r.replace(/[\d.-]/g,``):void 0,s=e=>a(o?e+o:e),c=()=>e.events.animationStart?.notify(),l=()=>{i&&=(i.stop(),null),e.animation=void 0};if(e.attach((t,r)=>{a=r;let o=_t(t);if(i?.state===`running`){i.setTarget(o,n.velocity);return}let u=_t(e.get()),d=i?i.getGeneratorVelocity():e.getVelocity();if(l(),u===o)return;let f=i=new mt({keyframes:[u,o],velocity:d,type:`spring`,restDelta:.001,restSpeed:.01,...n,onUpdate:s,onPlay:c});e.animation=f,f.then(()=>{i===f&&(i=null,e.animation=void 0,e.events.animationComplete?.notify())})},l),D(t)){let r=n.skipInitialAnimation===!0,i=t.on(`change`,t=>{r?(r=!1,e.jump(gt(t,o),!1)):e.set(gt(t,o))}),a=e.on(`destroy`,i);return()=>{i(),a()}}return l}function gt(e,t){return t?e+t:e}function _t(e){return typeof e==`number`?e:parseFloat(e)}var I=t(n(),1);function vt(e,t){let n=fe(t()),r=()=>n.set(t());return r(),A(()=>{let t=()=>de.preRender(r,!1,!0),n=e.map(e=>e.on(`change`,t));return()=>{n.forEach(e=>e()),ce(r)}}),n}function yt(e){ue.current=[],e();let t=vt(ue.current,e);return ue.current=void 0,t}function bt(e,t,n,r){if(typeof e==`function`)return yt(e);if(n!==void 0&&!Array.isArray(n)&&typeof t!=`function`)return St(e,t,n,r);let i=typeof t==`function`?t:dt(t,n,r),a=Array.isArray(e)?xt(e,i):xt([e],([e])=>i(e)),o=Array.isArray(e)?void 0:e.accelerate;return o&&!o.isTransformed&&typeof t!=`function`&&Array.isArray(n)&&r?.clamp!==!1&&(a.accelerate={...o,times:t,keyframes:n,isTransformed:!0,...r?.ease?{ease:r.ease}:{}}),a}function xt(e,t){let n=te(()=>[]);return vt(e,()=>{n.length=0;let r=e.length;for(let t=0;t<r;t++)n[t]=e[t].get();return t(n)})}function St(e,t,n,r){let i=te(()=>Object.keys(n)),a=te(()=>({}));for(let o of i)a[o]=bt(e,t,n[o],r);return a}function Ct(e,t={}){let{isStatic:n}=(0,I.useContext)(oe),r=()=>D(e)?e.get():e;if(n)return bt(r);let i=fe(r());return(0,I.useInsertionEffect)(()=>ht(i,e,t),[i,JSON.stringify(t)]),i}function wt(e,t={}){return Ct(e,{type:`spring`,...t})}var Tt=(0,I.createContext)(!1),Et=()=>(0,I.useContext)(Tt),Dt=(0,I.createContext)(32),Ot=()=>(0,I.useContext)(Dt),L=se(),kt=new Set([`blob:`,`data:`,`file:`,`filesystem:`]),At=/(?:^|\.)mzstatic\.com$/i,jt=/\/(\d+)x(\d+)([a-z]{2})?\.(jpe?g|png|webp)$/i,Mt=5e3,Nt=/\.(?:googleusercontent|ggpht)\.com$/i,Pt=/=w(\d+)-h(\d+)((?:-[^=/]*)?)$/,Ft=[512,1024],It=e=>{let t=Math.max(1,Math.round(e));return Ft.find(e=>e>=t)??Ft[Ft.length-1]},Lt=(e,t)=>(e.searchParams.set(`size`,String(It(t))),e.toString()),Rt=e=>e&&e[1]===e[2]?Number(e[1]):null,zt=e=>At.test(e.hostname)&&Rt(jt.exec(e.pathname))!==null,Bt=(e,t)=>(e.pathname=e.pathname.replace(jt,(e,n,r,i=``,a)=>`/${t}x${t}${i}.${a}`),e.toString()),Vt=e=>Nt.test(e.hostname)&&Rt(Pt.exec(e.pathname))!==null,Ht=(e,t)=>(e.pathname=e.pathname.replace(Pt,(e,n,r,i)=>`=w${t}-h${t}${i}`),e.toString()),Ut=e=>{let t=Number(String(e??``).split(/[xy]/i)[0]);return Number.isFinite(t)&&t>0?t:null},Wt=[{provider:`apple`,sized:(e,t)=>zt(e)?Bt(e,t):null,identity:e=>zt(e)?`apple:${e.pathname.replace(jt,`/*`)}`:null,original:e=>zt(e)?Bt(e,Mt):null,requestedSize:e=>zt(e)?Ut(jt.exec(e.pathname)?.[1]):void 0},{provider:`google`,sized:(e,t)=>Vt(e)?Ht(e,t):null,identity:e=>Vt(e)?`google:${e.pathname.replace(Pt,``)}`:null,original:e=>Vt(e)?(e.pathname=e.pathname.replace(Pt,`=s0`),e.toString()):null,requestedSize:e=>Vt(e)?Ut(Pt.exec(e.pathname)?.[1]):void 0}],Gt=(e,t)=>{for(let n of Wt){let r=t(n,e);if(r!=null)return r}},Kt=e=>{let t=e?.trim()??``;if(!t)return``;try{return Gt(new URL(t),(e,t)=>e.original(t))??t}catch{return t}},qt=(e,t)=>{let n=e?.trim()??``;if(!n)return``;let r=Math.max(1,Math.round(t));try{let e=new URL(n);return kt.has(e.protocol)?n:e.protocol===`folia-cover:`?Lt(e,r):Gt(e,(e,t)=>e.sized(t,r))||(e.pathname.includes(`getCoverArt`)?(e.searchParams.set(`size`,String(r)),e.toString()):n)}catch{if(n.startsWith(`/__folia_cover/`)){let e=new URL(n,`https://folia.local`);return e.searchParams.set(`size`,String(It(r))),`${e.pathname}${e.search}`}for(let e of Wt){let t=e.sizedText?.(n,r);if(t)return t}return n}},Jt=Object.freeze({top:0,right:0,bottom:0,left:0}),Yt=(e,t)=>{if(![e.left,e.top,e.width,e.height].every(Number.isFinite))return null;let n=Math.max(t.left,e.left),r=Math.max(t.top,e.top),i=Math.min(t.left+t.width,e.left+e.width),a=Math.min(t.top+t.height,e.top+e.height);return i<=n||a<=r?null:Object.freeze({left:n,top:r,width:i-n,height:a-r})},Xt=(e,t,n=Jt)=>{let r=new Map;for(let n of t){let t=Yt(n.rect,e);if(!t)continue;let i=r.get(n.key),a=i?{left:Math.min(i.rect.left,t.left),top:Math.min(i.rect.top,t.top),width:Math.max(i.rect.left+i.rect.width,t.left+t.width)-Math.min(i.rect.left,t.left),height:Math.max(i.rect.top+i.rect.height,t.top+t.height)-Math.min(i.rect.top,t.top)}:t;r.set(n.key,Object.freeze({role:n.role,kind:n.kind,rect:Object.freeze(a)}))}let i=(e,t)=>Number.isFinite(e)?Math.min(Math.max(0,e),t):0,a=i(n.top,e.height),o=i(n.left,e.width);return Object.freeze({bounds:Object.freeze({left:e.left,top:e.top,width:e.width,height:e.height}),insets:Object.freeze({top:a,left:o,right:i(n.right,e.width-o),bottom:i(n.bottom,e.height-a)}),obstacles:Object.freeze([...r.entries()].sort(([e],[t])=>e.localeCompare(t)).map(([,e])=>e))})},Zt=(e,t)=>{if(e===t)return!0;if(!e||!t||e.obstacles.length!==t.obstacles.length)return!1;let n=(e,t)=>e.left===t.left&&e.top===t.top&&e.width===t.width&&e.height===t.height;return n(e.bounds,t.bounds)&&[`top`,`right`,`bottom`,`left`].every(n=>e.insets[n]===t.insets[n])&&e.obstacles.every((e,r)=>{let i=t.obstacles[r];return e.role===i.role&&e.kind===i.kind&&n(e.rect,i.rect)})},Qt=(()=>{let e=null,t=null,n=null,r=Jt,i,a,o=new Map,s=new Set,c=()=>{let i=e?.isConnected?e.getBoundingClientRect():null,a=i&&i.width>0&&i.height>0?Xt(i,[...o.values()].flatMap(({read:e})=>{let t=e(i);return t?[t]:[]}),r):null;return t===e&&Zt(n,a)?!1:(t=e,n=a,!0)},l=()=>{if(c())for(let e of[...s])try{e()}catch(e){console.warn(`[Folium] layout subscriber failed`,e)}},u=()=>{s.size&&i===void 0&&(e||n!==null)&&(i=setTimeout(()=>{i=void 0,l()},80))},d=()=>{if(a?.disconnect(),window.removeEventListener(`resize`,u),window.removeEventListener(`scroll`,u,!0),!e||!s.size){a=void 0;return}!a&&typeof ResizeObserver<`u`&&(a=new ResizeObserver(u)),a?.observe(e);for(let e of o.values())e.element&&a?.observe(e.element);window.addEventListener(`resize`,u),window.addEventListener(`scroll`,u,!0)};return{source:{get:()=>!e?.isConnected||!s.size?null:t===e?n:null,subscribe:e=>{s.add(e),s.size===1&&d(),u();let r=!1;return()=>{r||(r=!0,s.delete(e),s.size||(clearTimeout(i),i=void 0,d(),n=null,t=null))}}},invalidate:u,registerRoot:(t,n=Jt)=>(e=t,r={...n},d(),u(),()=>{e===t&&(e=null),d(),u()}),register:(e,t)=>{let n=Symbol();return o.set(n,{element:e,read:t}),d(),u(),()=>{o.delete(n),d(),u()}}}})(),$t=(e,t,n=!0)=>{let r=(0,I.useRef)(null),i=(0,I.useRef)(void 0),a=(0,I.useRef)(n);a.current=n;let o=(0,I.useCallback)(()=>{let n=r.current;n&&!i.current&&(i.current=Qt.register(n,()=>n.isConnected&&a.current?{key:e,role:t,kind:`control`,rect:n.getBoundingClientRect()}:null))},[e,t]),s=(0,I.useCallback)(()=>{i.current?.(),i.current=void 0},[]),c=(0,I.useCallback)(e=>{s(),r.current=e,o()},[o,s]);return(0,I.useLayoutEffect)(()=>(o(),s),[o,s]),(0,I.useLayoutEffect)(Qt.invalidate,[n]),{ref:c,invalidate:Qt.invalidate}},en=(e,t,n,r=!0,i)=>{(0,I.useLayoutEffect)(()=>{if(r)return Qt.register(i?.current??null,r=>({key:e,role:t,kind:`reveal-area`,rect:n(r)}))},[e,t,n,r,i])},tn=e=>e,nn={id:`bg-common`,titleKey:`options.visualizerBackgroundModeCommon`},rn={id:`bg-common-cover`,titleKey:`options.previewCoverBackgroundSettings`},an=({config:e,actions:t,t:n,onSliderPointerDown:r,onSliderCommit:i})=>{let a=e?.common,o=t?.common,c=a?.useCoverColorBg??!1;return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsxs)(s,{def:nn,bare:!0,children:[(0,L.jsx)(g,{label:n(`options.disableVisualizerVignette`),note:n(`options.disableVisualizerVignetteDesc`),checked:a?.disableVignette??!1,onChange:e=>o?.onDisableVignetteChange?.(e)}),(0,L.jsx)(g,{label:n(`options.disableVisualizerGeometricBackground`),note:n(`options.disableVisualizerGeometricBackgroundDesc`),checked:a?.disableGeometricBackground??!1,onChange:e=>o?.onDisableGeometricChange?.(e)})]}),(0,L.jsxs)(s,{def:rn,children:[(0,L.jsx)(g,{label:n(`theme.addCoverColor`),note:n(`options.coverColorBackgroundDesc`),checked:c,onChange:e=>o?.onCoverColorChange?.(e)}),(0,L.jsx)(l,{when:c,children:(0,L.jsx)(v,{sub:!0,label:n(`options.previewCoverBackgroundOpacity`),value:a?.opacity??.75,min:0,max:1,step:.05,format:_,onChange:e=>o?.onOpacityChange?.(e),onDragStart:r,onDragEnd:i})})]})]})},on=384,sn=160,cn=350,ln=1e3,un=1e3,dn=4e3,fn=`data-picture-wait`,pn=`data-picture-arriving`,R={width:64,height:40},z=null,mn=e=>{if(!z){let e=document.createElement(`canvas`);e.width=R.width,e.height=R.height,z=e.getContext(`2d`,{willReadFrequently:!0}),z&&(z.imageSmoothingQuality=`high`)}if(!z)return!1;try{z.clearRect(0,0,R.width,R.height),z.drawImage(e,0,0,R.width,R.height);let t=new Uint32Array(z.getImageData(0,0,R.width,R.height).data.buffer);return t.every(e=>e===t[0])}catch{return z=null,!1}},hn=e=>[...e.querySelectorAll(`canvas`)].filter(e=>e.width>0&&e.height>0).map(e=>({canvas:e,blank:mn(e)})),gn=60,_n=e=>[...e.querySelectorAll(`*`)].slice(0,gn).some(e=>{let t=getComputedStyle(e);return!!t.backgroundImage&&t.backgroundImage!==`none`&&t.opacity!==`0`&&e.offsetWidth>0&&e.offsetHeight>0}),vn=e=>{if(!e.firstElementChild||e.querySelector(`[data-picture-wait]`))return{shows:!1,whole:!1,waits:!1};let t=hn(e),n=t.every(e=>!e.blank),r=t.some(e=>!e.blank)||!!e.textContent?.trim()||e.querySelector(`svg, img`)!==null,i=!r&&_n(e),a=e.querySelector(`[${pn}]`)!==null;return{shows:r||i,whole:n,waits:a||i&&!n}},yn=e=>e.getAnimations({subtree:!0}).some(e=>e.playState===`running`&&Number.isFinite(Number(e.effect?.getComputedTiming().endTime))),bn=(e,t,n)=>{let r=performance.now(),i=r,a=0,o=0,s=0,c=new MutationObserver(()=>{i=performance.now()});t===`still`&&c.observe(e,{subtree:!0,childList:!0,attributes:!0,characterData:!0});let l=()=>{c.disconnect(),window.clearTimeout(o),window.cancelAnimationFrame(s)},u=()=>{o=window.setTimeout(()=>{s=window.requestAnimationFrame(f)})},d=()=>{let n=performance.now(),{shows:o,whole:s,waits:c}=vn(e),l=o&&!c;return l&&!a&&(a=n),l&&(s||n-a>=un)&&(t===`drawn`||n-a>=cn&&(n-i>=sn&&!yn(e)||n-a>=ln))?`shown`:n-r>=dn?o?`shown`:`empty`:null},f=()=>{let e;try{e=d()}catch(t){console.warn(`[LivePicture] A stage could not be read:`,t),e=`failed`}if(e){l(),n(e);return}u()};return u(),l},xn=(e,t,n=Math.min(e.width,on))=>{t.width=Math.max(1,n),t.height=Math.max(1,Math.round(e.height*n/Math.max(1,e.width)));let r=t.getContext(`2d`);r&&(r.imageSmoothingQuality=`high`,r.drawImage(e,0,0,t.width,t.height))},Sn=e=>e.replace(/[A-Z]/g,e=>`-${e.toLowerCase()}`),Cn=e=>{if(!vn(e).shows)return null;let t=e.cloneNode(!0),n=t.querySelectorAll(`canvas`);e.querySelectorAll(`canvas`).forEach((e,t)=>{let r=n[t];r.style.width=`${e.offsetWidth}px`,r.style.height=`${e.offsetHeight}px`,e.width>0&&e.height>0&&xn(e,r)});let r=[...e.querySelectorAll(`*`)],i=t.querySelectorAll(`*`);i.forEach(e=>{e.style.willChange=`auto`});for(let t of e.getAnimations({subtree:!0})){let e=t.effect,n=e?.target&&!e.pseudoElement?i[r.indexOf(e.target)]:void 0;if(!e?.target||!n)continue;let a=getComputedStyle(e.target);for(let t of e.getKeyframes())for(let e of Object.keys(t))e!==`offset`&&e!==`computedOffset`&&e!==`easing`&&e!==`composite`&&n.style.setProperty(Sn(e),a.getPropertyValue(Sn(e)));n.style.animation=`none`}return t},wn=e=>{let t=new Set(e.querySelectorAll(`canvas`)),n=e=>{for(let n of e)n.addedNodes.forEach(e=>{e instanceof HTMLCanvasElement?t.add(e):e instanceof Element&&e.querySelectorAll(`canvas`).forEach(e=>t.add(e))})},r=new MutationObserver(n);return r.observe(e,{subtree:!0,childList:!0}),()=>{n(r.takeRecords()),r.disconnect();for(let e of t)try{if(e.getContext(`2d`))continue;let t=e.getContext(`webgl2`)??e.getContext(`webgl`);t&&!t.isContextLost()&&t.getExtension(`WEBGL_lose_context`)?.loseContext()}catch{}}},Tn=e=>{let t=e.cloneNode(!0),n=t.querySelectorAll(`canvas`);return e.querySelectorAll(`canvas`).forEach((e,t)=>{e.width>0&&e.height>0&&xn(e,n[t],e.width)}),t},En=(0,I.createContext)(null),Dn=()=>{let e=(0,I.useContext)(En);return(0,I.useLayoutEffect)(()=>{e?.claim()},[e]),(0,I.useCallback)(()=>e?.drawn(),[e])},On=(0,I.createContext)(!1),kn=()=>(0,I.useContext)(On),An=e=>Math.max(0,Math.min(1,e)),jn=(e,t)=>t>=1?1:An((e-t)/(1-t)),Mn=e=>1-(1-e)**3,Nn=(e,t)=>e.length===t.length&&e.every((e,n)=>e===t[n]),Pn=(e,t,n)=>{let r=e.join(`|`),i=(0,I.useMemo)(()=>r.split(`|`),[r]),[a,o]=(0,I.useState)(i),s=(0,I.useRef)(i);return(0,I.useEffect)(()=>{let e=s.current,r=e=>{s.current=e,o(e)};if(Nn(e,i))return;if(t<=0||e.length!==i.length){r(i);return}let a=t=>t>=1?i:i.map((n,r)=>Je(e[r],n,t)),c=n?.get()??1;if(n&&c<1)return n.on(`change`,e=>r(a(jn(e,c))));let l=performance.now(),u=0,d=e=>{let n=Math.min(1,(e-l)/t);r(a(n>=1?1:Mn(n))),n<1&&(u=requestAnimationFrame(d))};return u=requestAnimationFrame(d),()=>cancelAnimationFrame(u)},[i,t,n]),t<=0?i:a},Fn=24,In=96,Ln=()=>{if(typeof navigator>`u`)return!1;let e=navigator.userAgent,t=/iPad|iPhone|iPod/i.test(e)||navigator.platform===`MacIntel`&&navigator.maxTouchPoints>1,n=/WebKit/i.test(e),r=/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|YaBrowser|GSA/i.test(e);return t&&n&&!r},Rn=e=>new Promise(t=>{if(typeof document>`u`){t(null);return}let n=new Image;n.crossOrigin=`anonymous`,n.decoding=`async`,n.onload=()=>{try{let e=document.createElement(`canvas`),r=document.createElement(`canvas`);e.width=Fn,e.height=Fn,r.width=In,r.height=In;let i=e.getContext(`2d`),a=r.getContext(`2d`);if(!i||!a){t(null);return}let o=n.naturalWidth||n.width,s=n.naturalHeight||n.height,c=Math.min(o,s),l=Math.max(0,(o-c)/2),u=Math.max(0,(s-c)/2);i.imageSmoothingEnabled=!0,i.imageSmoothingQuality=`high`,i.drawImage(n,l,u,c,c,0,0,Fn,Fn),a.imageSmoothingEnabled=!0,a.imageSmoothingQuality=`high`,a.globalAlpha=1,a.drawImage(e,0,0,Fn,Fn,0,0,In,In),[{x:-8,y:-8,size:112,alpha:.22},{x:6,y:0,size:In,alpha:.14},{x:0,y:6,size:In,alpha:.14}].forEach(({x:t,y:n,size:r,alpha:i})=>{a.globalAlpha=i,a.drawImage(e,0,0,Fn,Fn,t,n,r,r)}),a.globalAlpha=1,t(r.toDataURL(`image/jpeg`,.72))}catch(e){console.warn(`[FluidBackground] Failed to build soft focus cover`,e),t(null)}},n.onerror=()=>t(null),n.src=e}),zn=320,Bn=640,Vn=1e3,Hn=(e,t)=>{e.fillStyle=`#000`,e.fillStyle=t;let n=String(e.fillStyle),[r,i,a]=n.startsWith(`#`)?[1,3,5].map(e=>parseInt(n.slice(e,e+2),16)):n.match(/[\d.]+/g)??[`0`,`0`,`0`];return[n,`rgba(${r}, ${i}, ${a}, 0)`]},Un=(e,t)=>{let n=document.createElement(`canvas`);return n.width=e,n.height=t,n},Wn=null,Gn=()=>{if(Wn!==null)return Wn;try{let e=Un(4,1).getContext(`2d`,{willReadFrequently:!0});!e||typeof e.filter!=`string`?Wn=!1:(e.filter=`blur(1px)`,e.fillStyle=`#fff`,e.fillRect(2,0,1,1),Wn=e.getImageData(1,0,1,1).data[3]>0)}catch{Wn=!1}return Wn},Kn=(e,t)=>{let{width:n,height:r}=e,i=n/Math.max(1,t*2.5),a=[],o=n,s=r;for(;o/2>=i&&o>2&&s>2;)o=Math.ceil(o/2),s=Math.ceil(s/2),a.push([o,s]);let c=[...a,...a.slice(0,-1).reverse(),[n,r]],l=e;for(let[e,t]of c){let n=Un(e,t),r=n.getContext(`2d`);if(!r)return l;r.imageSmoothingEnabled=!0,r.imageSmoothingQuality=`high`,r.drawImage(l,0,0,e,t),l=n}return l},qn=(e,t,n,r)=>{let i=Un(t,n),a=i.getContext(`2d`);if(!a)return null;let o=Math.max(t/e.width,n/e.height)*1.5,s=e.width*o,c=e.height*o,l=60*t/r,u=Gn();return u&&(a.filter=`blur(${l}px)`),a.imageSmoothingEnabled=!0,a.imageSmoothingQuality=`high`,a.drawImage(e,(t-s)/2,(n-c)/2,s,c),u?i:Kn(i,l)},Jn=(e,t,n,r)=>{let i=e.getContext(`2d`);if(!i)return;let{width:a,height:o}=e;if(i.clearRect(0,0,a,o),!t)return;i.drawImage(t,0,0,a,o);let s=Math.hypot(a,o),c=a*o/s,l=o/s*c,u=a/s*c,d=i.createLinearGradient(a/2-l,o/2-u,a/2+l,o/2+u),[f,p]=Hn(i,n),[m,h]=Hn(i,r);d.addColorStop(0,f),d.addColorStop(.5,p),d.addColorStop(.5,h),d.addColorStop(1,m),i.globalCompositeOperation=`overlay`,i.globalAlpha=.4,i.fillStyle=d,i.fillRect(0,0,a,o),i.globalCompositeOperation=`source-over`,i.globalAlpha=1},Yn=({image:e,primaryColor:t,secondaryColor:n,onDrawn:r})=>{let i=(0,I.useRef)(null),[a,o]=(0,I.useState)(null);(0,I.useLayoutEffect)(()=>{let e=i.current;if(!e)return;let t=()=>{let t=e.clientWidth,n=e.clientHeight;o(e=>e&&e.width===t&&e.height===n?e:{width:t,height:n})};if(t(),typeof ResizeObserver>`u`)return;let n=new ResizeObserver(t);return n.observe(e),()=>n.disconnect()},[]);let s=(0,I.useRef)(r);(0,I.useLayoutEffect)(()=>{s.current=r});let c=(0,I.useRef)(!1),l=(0,I.useRef)(null);return(0,I.useLayoutEffect)(()=>{let r=i.current;if(!r||!a)return;if(a.width>0&&a.height>0){let i=Math.max(1,Math.round(zn*a.height/a.width));(r.width!==zn||r.height!==i)&&(r.width=zn,r.height=i);let o=l.current;e?(!o||o.image!==e||o.width!==r.width||o.height!==r.height||o.cssWidth!==a.width)&&(o={image:e,width:r.width,height:r.height,cssWidth:a.width,canvas:qn(e,r.width,r.height,a.width)}):o=null,l.current=o,Jn(r,o?.canvas??null,t,n)}if(c.current)return;let o=requestAnimationFrame(()=>{c.current=!0,s.current()});return()=>cancelAnimationFrame(o)},[a,e,t,n]),(0,L.jsx)(`canvas`,{ref:i,"aria-hidden":`true`,className:`absolute inset-0 w-full h-full`})},Xn=(0,I.memo)(({coverUrl:e,theme:t})=>{let n=(0,I.useMemo)(Ln,[]),[r,i]=(0,I.useState)(null),[a,o]=Pn([t.primaryColor,t.secondaryColor],Vn);(0,I.useEffect)(()=>{let t=!1;return!n||!e?(i(null),()=>{t=!0}):(i(null),Rn(e).then(e=>{t||i(e)}),()=>{t=!0})},[e,n]);let s=Dn(),c=(0,I.useRef)(0),[l,u]=(0,I.useState)([]),[d,f]=(0,I.useState)(()=>new Set),p=(0,I.useRef)(new Set);(0,I.useEffect)(()=>{let e=new Set(l.map(e=>e.image));p.current.forEach(t=>{e.has(t)||(t.close(),p.current.delete(t))})},[l]),(0,I.useEffect)(()=>()=>{p.current.forEach(e=>e.close()),p.current.clear()},[]),(0,I.useEffect)(()=>{if(n)return;if(!e){u([]);return}let t=!1,r=new Image;return r.decoding=`async`,r.src=e,r.decode().then(()=>{let e=Math.min(1,Bn/Math.max(r.naturalWidth,r.naturalHeight));return createImageBitmap(r,{resizeWidth:Math.max(1,Math.round(r.naturalWidth*e)),resizeHeight:Math.max(1,Math.round(r.naturalHeight*e)),resizeQuality:`high`})}).then(n=>{if(t){n.close();return}p.current.add(n),u(t=>{let r=t[t.length-1];return r&&r.sourceCover===e?t:(c.current+=1,[...r?[r]:[],{image:n,sourceCover:e,key:c.current}])})},()=>{t||(u(t=>t.length>0?t:(c.current+=1,[{image:null,sourceCover:e,key:c.current}])),s())}),()=>{t=!0}},[e,n,s]);let m=kn(),h=(0,I.useRef)(m);(0,I.useLayoutEffect)(()=>{h.current=m});let[g,_]=(0,I.useState)(null);(0,I.useEffect)(()=>{(!e||n)&&s()},[e,n,s]);let v=(0,I.useCallback)(e=>{h.current&&_(e),f(t=>t.has(e)?t:new Set(t).add(e)),s()},[s]),[y,b]=(0,I.useState)(null),x=l[l.length-1],S=!!e&&!n&&!(x&&x.sourceCover===e&&x.key===y),C=n?r??e??null:null,w=n&&!!r,T=(0,I.useMemo)(()=>({transform:`scale(${w?1.28:1.2}) translateZ(0)`,opacity:w?.94:.3,willChange:`transform, opacity`,backfaceVisibility:`hidden`,WebkitBackfaceVisibility:`hidden`}),[w]);return(0,L.jsxs)(`div`,{className:`absolute inset-0 w-full h-full overflow-hidden pointer-events-none z-0`,style:{isolation:`isolate`,contain:`paint`,transform:`translateZ(0)`},...S?{[pn]:``}:{},children:[e?(0,L.jsxs)(L.Fragment,{children:[n?(0,L.jsx)(`img`,{src:C??e,alt:``,"aria-hidden":`true`,draggable:!1,decoding:`async`,className:`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ease-out`,style:T}):(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(`div`,{className:`absolute inset-0 w-full h-full transition-colors duration-1000`,style:{backgroundColor:t.backgroundColor,opacity:.8}}),l.map((e,t)=>{let n=t===l.length-1,r=d.has(e.key);return(0,L.jsx)(j.div,{className:`absolute inset-0 w-full h-full`,style:{willChange:`opacity`},initial:{opacity:+!n},animate:{opacity:n&&!r?0:1},transition:{duration:e.key===g?0:1.5,ease:`easeInOut`},onAnimationComplete:()=>{n&&r&&(u(t=>t.filter(t=>t.key===e.key)),f(t=>t.has(e.key)?new Set([e.key]):t),b(e.key))},children:(0,L.jsx)(Yn,{image:e.image,primaryColor:a,secondaryColor:o,onDrawn:()=>v(e.key)})},e.key)})]}),n&&(0,L.jsxs)(L.Fragment,{children:[!w&&(0,L.jsx)(`img`,{src:e,alt:``,"aria-hidden":`true`,draggable:!1,decoding:`async`,className:`absolute inset-0 w-full h-full object-cover`,style:{transform:`scale(1.36) translateZ(0)`,opacity:.12,willChange:`transform, opacity`,backfaceVisibility:`hidden`,WebkitBackfaceVisibility:`hidden`}}),(0,L.jsx)(`div`,{className:`absolute inset-0 w-full h-full`,style:{backgroundColor:t.backgroundColor,opacity:.28}}),(0,L.jsx)(`div`,{className:`absolute inset-0 w-full h-full`,style:{background:`radial-gradient(circle at 20% 20%, ${t.accentColor}55 0%, transparent 42%), radial-gradient(circle at 80% 28%, ${t.secondaryColor}50 0%, transparent 44%), radial-gradient(circle at 50% 78%, ${t.primaryColor}28 0%, transparent 52%)`,opacity:w?.52:.7}})]})]}):(0,L.jsx)(`div`,{className:`absolute inset-0 w-full h-full transition-colors duration-1000`,style:{backgroundColor:t.backgroundColor,opacity:.8}}),(!e||n||x&&!x.image)&&(0,L.jsx)(`div`,{className:`absolute inset-0 w-full h-full`,style:{background:`linear-gradient(to bottom right, ${a}, transparent, ${o})`,opacity:n?.2:.4,mixBlendMode:n?`normal`:`overlay`}})]})},(e,t)=>{if(e.coverUrl!==t.coverUrl)return!1;let n=e.theme,r=t.theme;return n.backgroundColor===r.backgroundColor&&n.primaryColor===r.primaryColor&&n.secondaryColor===r.secondaryColor}),Zn=e=>{let t=e?.join(`
`)??``;return(0,I.useEffect)(()=>{t&&ot(t.split(`
`))},[t]),(0,I.useSyncExternalStore)(at,ct,ct)},Qn=e=>{switch(e.type){case`circle`:return`bass`;case`square`:return`lowMid`;case`triangle`:return`mid`;case`cross`:return`treble`;default:return`default`}},$n=e=>e===`triangle`?`polygon(50% 0%, 0% 100%, 100% 100%)`:e===`cross`?`polygon(20% 0%, 0% 20%, 30% 50%, 0% 80%, 20% 100%, 50% 70%, 80% 100%, 100% 80%, 70% 50%, 100% 20%, 80% 0%, 50% 30%)`:`none`,er=(e,t)=>{let n=(e.type===`circle`||e.type===`square`)&&!e.filled;return{border:n?`1px solid ${t.secondaryColor}`:`none`,backgroundColor:n?`transparent`:t.secondaryColor,borderRadius:e.type===`circle`?`50%`:`0%`,opacity:e.opacity,clipPath:$n(e.type)}},tr=e=>({left:`${e.initialX}%`,top:`${e.initialY}%`,width:e.size,height:e.size,animationDuration:`${e.duration}s`,animationDelay:`${e.delay}s`,"--geometric-dir":e.reverse?-1:1,"--geometric-rotate":`${e.initialRotation}deg`}),nr=(e,t)=>{if(e.iconSlot===null||t.length===0)return null;let n=t[Math.floor(e.iconSlot*t.length)];return st(n)===`loading`?`loading`:it(n)},rr=({disabled:e=!1})=>e?null:(0,L.jsx)(`div`,{className:`absolute inset-0 pointer-events-none`,style:{background:`radial-gradient(circle, transparent 40%, rgba(0,0,0,0.6) 100%)`}}),ir=({theme:e,audioPower:t,audioBands:n,shapes:r,particles:i,hideShapes:a,disableVignette:o,paused:s})=>{let c=e=>bt(wt(e||t,{stiffness:300,damping:30}),[10,200],[.95,1.45]),l={bass:c(n?.bass),lowMid:c(n?.lowMid),mid:c(n?.mid),vocal:c(n?.vocal),treble:c(n?.treble),default:c(t)},u=e.lyricsIcons||[];return(0,L.jsxs)(`div`,{className:s?`absolute inset-0 geometric-paused`:`absolute inset-0`,children:[!a&&(0,L.jsxs)(L.Fragment,{children:[r.map(t=>{let n=nr(t,u),r=n===`loading`?null:n;return(0,L.jsxs)(`div`,{className:`absolute geometric-drift`,style:tr(t),children:[(0,L.jsx)(j.div,{className:`w-full h-full transition-[color,background-color,border-color,opacity] duration-1000`,style:{...er(t,e),...n===null?{}:{opacity:0},scale:l[Qn(t)]}}),t.iconSlot!==null&&(0,L.jsx)(`div`,{className:`absolute inset-0 transition-opacity duration-1000`,style:{opacity:+!!r},children:(0,L.jsx)(j.div,{className:`w-full h-full flex items-center justify-center geometric-pulse transition-colors duration-1000`,style:{color:e.secondaryColor,scale:l.vocal,animationDuration:`${t.duration*.5}s`,animationDelay:`${t.delay}s`,"--geometric-peak":t.opacity*3},children:r&&(0,L.jsx)(r,{size:t.size,strokeWidth:1,absoluteStrokeWidth:!0})})})]},t.id)}),i.map(t=>(0,L.jsx)(`div`,{className:`absolute rounded-full geometric-rise transition-colors duration-1000`,style:{backgroundColor:e.accentColor,width:t.size,height:t.size,left:`${t.left}%`,top:`${t.top}%`,animationDuration:`${t.duration}s`,animationDelay:`${t.delay}s`,"--geometric-peak":t.opacity}},`p-${t.id}`))]}),(0,L.jsx)(rr,{disabled:o})]})},ar=({theme:e,audioPower:t,audioBands:n,seed:r,hideShapes:i=!1,disableVignette:a=!1,paused:o=!1})=>{Zn(e.lyricsIcons);let s=(0,I.useMemo)(()=>{let e=[`circle`,`square`,`triangle`,`cross`],t=0;return Array.from({length:15}).map((n,r)=>{let i=t<6&&Math.random()>.7?Math.random():null;return i!==null&&(t+=1),{id:r,type:e[Math.floor(Math.random()*e.length)],iconSlot:i,initialX:Math.random()*100,initialY:Math.random()*100,size:40+Math.random()*100,duration:i===null?30+Math.random()*30:20+Math.random()*20,delay:Math.random()*5,opacity:.11+Math.random()*.08,reverse:Math.random()>.5,filled:Math.random()<.3,initialRotation:Math.random()*360}})},[r]),c=(0,I.useMemo)(()=>Array.from({length:20}).map((e,t)=>({id:t,size:Math.random()*4+1,left:Math.random()*100,top:Math.random()*100,opacity:Math.random()*.3,duration:15+Math.random()*20,delay:Math.random()*10})),[r]);return(0,L.jsx)(j.div,{className:`absolute inset-0`,initial:!1,animate:{opacity:1},exit:{opacity:0},transition:{duration:.6,ease:`easeInOut`},children:(0,L.jsx)(ir,{theme:e,audioPower:t,audioBands:n,shapes:s,particles:c,hideShapes:i,disableVignette:a,paused:o})})},or=I.memo(e=>{let t=String(e.seed??`default`);return(0,L.jsx)(`div`,{className:`absolute inset-0 overflow-hidden pointer-events-none`,children:(0,L.jsx)(u,{mode:`sync`,children:(0,L.jsx)(ar,{...e},t)})})},(e,t)=>{if(e.seed!==t.seed||e.audioPower!==t.audioPower||e.hideShapes!==t.hideShapes||e.disableVignette!==t.disableVignette||e.paused!==t.paused)return!1;let n=e.audioBands,r=t.audioBands;if(!n!=!r)return!1;let i=!0;if(n&&r&&(i=n.bass===r.bass&&n.lowMid===r.lowMid&&n.mid===r.mid&&n.vocal===r.vocal&&n.treble===r.treble),!i)return!1;let a=e.theme,o=t.theme,s=a.backgroundColor===o.backgroundColor&&a.primaryColor===o.primaryColor&&a.secondaryColor===o.secondaryColor&&a.accentColor===o.accentColor,c=!!(a.lyricsIcons===o.lyricsIcons||a.lyricsIcons?.length===o.lyricsIcons?.length&&a.lyricsIcons?.every((e,t)=>e===o.lyricsIcons?.[t]));return s&&c}),sr=e({default:()=>cr}),cr=tn({mode:`common`,order:10,labelKey:`options.visualizerBackgroundModeCommon`,labelFallback:`Common`,glyph:(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(`path`,{d:`M4 17l5-8 5 8z`}),(0,L.jsx)(`circle`,{cx:`17.5`,cy:`8.5`,r:`3`,opacity:`0.55`})]}),command:{title:`Background: Common`,description:`Switch background to general layout`,keywords:[`background general`,`common`,`general`,`通用背景`,`ty`,`背景切换到 通用`,`背景切换到通用`]},song:({config:e,coverUrl:t,seed:n,staticMode:r})=>[r?null:n??null,e?.common?.useCoverColorBg?t??null:null],render:({config:e,theme:t,coverUrl:n,audioPower:r,audioBands:i,seed:a,staticMode:o,paused:s})=>{let c=e?.common,l=c?.useCoverColorBg??!1;return(0,L.jsxs)(L.Fragment,{children:[l&&(0,L.jsx)(`div`,{className:`absolute inset-0 z-0`,children:(0,L.jsx)(Xn,{coverUrl:n,theme:t})}),(0,L.jsx)(`div`,{className:`absolute inset-0 z-0 transition-all duration-1000`,style:{backgroundColor:t.backgroundColor,opacity:l?c?.opacity??.75:1}}),!o&&(0,L.jsx)(`div`,{className:`absolute inset-0 z-0`,children:(0,L.jsx)(or,{theme:t,audioPower:r,audioBands:i,seed:a,hideShapes:c?.disableGeometricBackground??!1,disableVignette:c?.disableVignette??!1,paused:s})})]})},renderSettingsPanel:e=>(0,L.jsx)(an,{...e}),renderQuickControls:({config:e,actions:t,t:n})=>{let r=e?.common?.useCoverColorBg??!1,i=!(e?.common?.disableVignette??!1);return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(Te,{active:r,label:n(r?`theme.addCoverColor`:`theme.useDefaultColor`),onToggle:()=>t?.common?.onCoverColorChange?.(!r),children:(0,L.jsx)(Ne,{size:14})}),(0,L.jsx)(Te,{active:i,label:n(`options.visualizerVignette`),onToggle:()=>t?.common?.onDisableVignetteChange?.(i),children:(0,L.jsx)(je,{size:14})})]})},resetSettings:e=>{e?.common?.onOpacityChange?.(.75),e?.common?.onCoverColorChange?.(!1),e?.common?.onDisableVignetteChange?.(!1),e?.common?.onDisableGeometricChange?.(!1)}}),lr={maxColorCount:10},ur=`#version 300 es
precision mediump float;

uniform float u_time;

uniform vec4 u_colors[${lr.maxColorCount}];
uniform float u_colorsCount;

uniform float u_distortion;
uniform float u_swirl;
uniform float u_grainMixer;
uniform float u_grainOverlay;

in vec2 v_objectUV;
out vec4 fragColor;

${ye}
${we}
${ge}

float valueNoise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  float x1 = mix(a, b, u.x);
  float x2 = mix(c, d, u.x);
  return mix(x1, x2, u.y);
}

float noise(vec2 n, vec2 seedOffset) {
  return valueNoise(n + seedOffset);
}

vec2 getPosition(int i, float t) {
  float a = float(i) * .37;
  float b = .6 + fract(float(i) / 3.) * .9;
  float c = .8 + fract(float(i + 1) / 4.);

  float x = sin(t * b + a);
  float y = cos(t * c + a * 1.5);

  return .5 + .5 * vec2(x, y);
}

void main() {
  vec2 uv = v_objectUV;
  uv += .5;
  vec2 grainUV = uv * 1000.;

  float grain = noise(grainUV, vec2(0.));
  float mixerGrain = .4 * u_grainMixer * (grain - .5);

  const float firstFrameOffset = 41.5;
  float t = .5 * (u_time + firstFrameOffset);

  float radius = smoothstep(0., 1., length(uv - .5));
  float center = 1. - radius;
  for (float i = 1.; i <= 2.; i++) {
    uv.x += u_distortion * center / i * sin(t + i * .4 * smoothstep(.0, 1., uv.y)) * cos(.2 * t + i * 2.4 * smoothstep(.0, 1., uv.y));
    uv.y += u_distortion * center / i * cos(t + i * 2. * smoothstep(.0, 1., uv.x));
  }

  vec2 uvRotated = uv;
  uvRotated -= vec2(.5);
  float angle = 3. * u_swirl * radius;
  uvRotated = rotate(uvRotated, -angle);
  uvRotated += vec2(.5);

  vec3 color = vec3(0.);
  float opacity = 0.;
  float totalWeight = 0.;

  for (int i = 0; i < ${lr.maxColorCount}; i++) {
    if (i >= int(u_colorsCount)) break;

    vec2 pos = getPosition(i, t) + mixerGrain;
    vec3 colorFraction = u_colors[i].rgb * u_colors[i].a;
    float opacityFraction = u_colors[i].a;

    float dist = length(uvRotated - pos);

    dist = pow(dist, 3.5);
    float weight = 1. / (dist + 1e-3);
    color += colorFraction * weight;
    opacity += opacityFraction * weight;
    totalWeight += weight;
  }

  color /= max(1e-4, totalWeight);
  opacity /= max(1e-4, totalWeight);

  float grainOverlay = valueNoise(rotate(grainUV, 1.) + vec2(3.));
  grainOverlay = mix(grainOverlay, valueNoise(rotate(grainUV, 2.) + vec2(-1.)), .5);
  grainOverlay = pow(grainOverlay, 1.3);

  float grainOverlayV = grainOverlay * 2. - 1.;
  vec3 grainOverlayColor = vec3(step(0., grainOverlayV));
  float grainOverlayStrength = u_grainOverlay * abs(grainOverlayV);
  grainOverlayStrength = pow(grainOverlayStrength, .8);
  color = mix(color, grainOverlayColor, .35 * grainOverlayStrength);

  opacity += .5 * grainOverlayStrength;
  opacity = clamp(opacity, 0., 1.);

  fragColor = vec4(color, opacity);
}
`,dr=`#version 300 es
precision mediump float;

uniform float u_time;

uniform vec2 u_resolution;
uniform float u_pixelRatio;
uniform float u_originX;
uniform float u_originY;
uniform float u_worldWidth;
uniform float u_worldHeight;
uniform float u_fit;
uniform float u_scale;
uniform float u_rotation;
uniform float u_offsetX;
uniform float u_offsetY;

uniform float u_pxSize;
uniform vec4 u_colorBack;
uniform vec4 u_colorFront;
uniform float u_shape;
uniform float u_type;

out vec4 fragColor;

${me}
${ye}
${pe}
${ge}

float getSimplexNoise(vec2 uv, float t) {
  float noise = .5 * snoise(uv - vec2(0., .3 * t));
  noise += .5 * snoise(2. * uv + vec2(0., .32 * t));

  return noise;
}

const int bayer2x2[4] = int[4](0, 2, 3, 1);
const int bayer4x4[16] = int[16](
0, 8, 2, 10,
12, 4, 14, 6,
3, 11, 1, 9,
15, 7, 13, 5
);

const int bayer8x8[64] = int[64](
0, 32, 8, 40, 2, 34, 10, 42,
48, 16, 56, 24, 50, 18, 58, 26,
12, 44, 4, 36, 14, 46, 6, 38,
60, 28, 52, 20, 62, 30, 54, 22,
3, 35, 11, 43, 1, 33, 9, 41,
51, 19, 59, 27, 49, 17, 57, 25,
15, 47, 7, 39, 13, 45, 5, 37,
63, 31, 55, 23, 61, 29, 53, 21
);

float getBayerValue(vec2 uv, int size) {
  ivec2 pos = ivec2(fract(uv / float(size)) * float(size));
  int index = pos.y * size + pos.x;

  if (size == 2) {
    return float(bayer2x2[index]) / 4.0;
  } else if (size == 4) {
    return float(bayer4x4[index]) / 16.0;
  } else if (size == 8) {
    return float(bayer8x8[index]) / 64.0;
  }
  return 0.0;
}


void main() {
  float t = .5 * u_time;

  float pxSize = u_pxSize * u_pixelRatio;
  vec2 pxSizeUV = gl_FragCoord.xy - .5 * u_resolution;
  pxSizeUV /= pxSize;
  vec2 canvasPixelizedUV = (floor(pxSizeUV) + .5) * pxSize;
  vec2 normalizedUV = canvasPixelizedUV / u_resolution;

  vec2 ditheringNoiseUV = canvasPixelizedUV;
  vec2 shapeUV = normalizedUV;

  vec2 boxOrigin = vec2(.5 - u_originX, u_originY - .5);
  vec2 givenBoxSize = vec2(u_worldWidth, u_worldHeight);
  givenBoxSize = max(givenBoxSize, vec2(1.)) * u_pixelRatio;
  float r = u_rotation * PI / 180.;
  mat2 graphicRotation = mat2(cos(r), sin(r), -sin(r), cos(r));
  vec2 graphicOffset = vec2(-u_offsetX, u_offsetY);

  float patternBoxRatio = givenBoxSize.x / givenBoxSize.y;
  vec2 boxSize = vec2(
  (u_worldWidth == 0.) ? u_resolution.x : givenBoxSize.x,
  (u_worldHeight == 0.) ? u_resolution.y : givenBoxSize.y
  );
  
  if (u_shape > 3.5) {
    vec2 objectBoxSize = vec2(0.);
    // fit = none
    objectBoxSize.x = min(boxSize.x, boxSize.y);
    if (u_fit == 1.) { // fit = contain
      objectBoxSize.x = min(u_resolution.x, u_resolution.y);
    } else if (u_fit == 2.) { // fit = cover
      objectBoxSize.x = max(u_resolution.x, u_resolution.y);
    }
    objectBoxSize.y = objectBoxSize.x;
    vec2 objectWorldScale = u_resolution.xy / objectBoxSize;

    shapeUV *= objectWorldScale;
    shapeUV += boxOrigin * (objectWorldScale - 1.);
    shapeUV += vec2(-u_offsetX, u_offsetY);
    shapeUV /= u_scale;
    shapeUV = graphicRotation * shapeUV;
  } else {
    vec2 patternBoxSize = vec2(0.);
    // fit = none
    patternBoxSize.x = patternBoxRatio * min(boxSize.x / patternBoxRatio, boxSize.y);
    float patternWorldNoFitBoxWidth = patternBoxSize.x;
    if (u_fit == 1.) { // fit = contain
      patternBoxSize.x = patternBoxRatio * min(u_resolution.x / patternBoxRatio, u_resolution.y);
    } else if (u_fit == 2.) { // fit = cover
      patternBoxSize.x = patternBoxRatio * max(u_resolution.x / patternBoxRatio, u_resolution.y);
    }
    patternBoxSize.y = patternBoxSize.x / patternBoxRatio;
    vec2 patternWorldScale = u_resolution.xy / patternBoxSize;

    shapeUV += vec2(-u_offsetX, u_offsetY) / patternWorldScale;
    shapeUV += boxOrigin;
    shapeUV -= boxOrigin / patternWorldScale;
    shapeUV *= u_resolution.xy;
    shapeUV /= u_pixelRatio;
    if (u_fit > 0.) {
      shapeUV *= (patternWorldNoFitBoxWidth / patternBoxSize.x);
    }
    shapeUV /= u_scale;
    shapeUV = graphicRotation * shapeUV;
    shapeUV += boxOrigin / patternWorldScale;
    shapeUV -= boxOrigin;
    shapeUV += .5;
  }

  float shape = 0.;
  if (u_shape < 1.5) {
    // Simplex noise
    shapeUV *= .001;

    shape = 0.5 + 0.5 * getSimplexNoise(shapeUV, t);
    shape = smoothstep(0.3, 0.9, shape);

  } else if (u_shape < 2.5) {
    // Warp
    shapeUV *= .003;

    for (float i = 1.0; i < 6.0; i++) {
      shapeUV.x += 0.6 / i * cos(i * 2.5 * shapeUV.y + t);
      shapeUV.y += 0.6 / i * cos(i * 1.5 * shapeUV.x + t);
    }

    shape = .15 / max(0.001, abs(sin(t - shapeUV.y - shapeUV.x)));
    shape = smoothstep(0.02, 1., shape);

  } else if (u_shape < 3.5) {
    // Dots
    shapeUV *= .05;

    float stripeIdx = floor(2. * shapeUV.x / TWO_PI);
    float rand = hash11(stripeIdx * 10.);
    rand = sign(rand - .5) * pow(.1 + abs(rand), .4);
    shape = sin(shapeUV.x) * cos(shapeUV.y - 5. * rand * t);
    shape = pow(abs(shape), 6.);

  } else if (u_shape < 4.5) {
    // Sine wave
    shapeUV *= 4.;

    float wave = cos(.5 * shapeUV.x - 2. * t) * sin(1.5 * shapeUV.x + t) * (.75 + .25 * cos(3. * t));
    shape = 1. - smoothstep(-1., 1., shapeUV.y + wave);

  } else if (u_shape < 5.5) {
    // Ripple

    float dist = length(shapeUV);
    float waves = sin(pow(dist, 1.7) * 7. - 3. * t) * .5 + .5;
    shape = waves;

  } else if (u_shape < 6.5) {
    // Swirl

    float l = length(shapeUV);
    float angle = 6. * atan(shapeUV.y, shapeUV.x) + 4. * t;
    float twist = 1.2;
    float offset = 1. / pow(max(l, 1e-6), twist) + angle / TWO_PI;
    float mid = smoothstep(0., 1., pow(l, twist));
    shape = mix(0., fract(offset), mid);

  } else {
    // Sphere
    shapeUV *= 2.;

    float d = 1. - pow(length(shapeUV), 2.);
    vec3 pos = vec3(shapeUV, sqrt(max(0., d)));
    vec3 lightPos = normalize(vec3(cos(1.5 * t), .8, sin(1.25 * t)));
    shape = .5 + .5 * dot(lightPos, pos);
    shape *= step(0., d);
  }


  int type = int(floor(u_type));
  float dithering = 0.0;

  switch (type) {
    case 1: {
      dithering = step(hash21(ditheringNoiseUV), shape);
    } break;
    case 2:
    dithering = getBayerValue(pxSizeUV, 2);
    break;
    case 3:
    dithering = getBayerValue(pxSizeUV, 4);
    break;
    default :
    dithering = getBayerValue(pxSizeUV, 8);
    break;
  }

  dithering -= .5;
  float res = step(.5, shape + dithering);

  vec3 fgColor = u_colorFront.rgb * u_colorFront.a;
  float fgOpacity = u_colorFront.a;
  vec3 bgColor = u_colorBack.rgb * u_colorBack.a;
  float bgOpacity = u_colorBack.a;

  vec3 color = fgColor * res;
  float opacity = fgOpacity * res;

  color += bgColor * (1. - opacity);
  opacity += bgOpacity * (1. - opacity);

  fragColor = vec4(color, opacity);
}
`,fr={simplex:1,warp:2,dots:3,wave:4,ripple:5,swirl:6,sphere:7},pr={random:1,"2x2":2,"4x4":3,"8x8":4},mr=`#version 300 es
precision mediump float;

uniform vec2 u_resolution;
uniform float u_pixelRatio;

uniform vec4 u_colorFront;
uniform vec4 u_colorBack;

uniform sampler2D u_image;
uniform float u_imageAspectRatio;

uniform float u_contrast;
uniform float u_roughness;
uniform float u_fiber;
uniform float u_fiberSize;
uniform float u_crumples;
uniform float u_crumpleSize;
uniform float u_folds;
uniform float u_foldCount;
uniform float u_drops;
uniform float u_seed;
uniform float u_fade;

uniform sampler2D u_noiseTexture;

in vec2 v_imageUV;

out vec4 fragColor;

float getUvFrame(vec2 uv) {
  float aax = 2. * fwidth(uv.x);
  float aay = 2. * fwidth(uv.y);

  float left   = smoothstep(0., aax, uv.x);
  float right = 1. - smoothstep(1. - aax, 1., uv.x);
  float bottom = smoothstep(0., aay, uv.y);
  float top = 1. - smoothstep(1. - aay, 1., uv.y);

  return left * right * bottom * top;
}

${ye}
${we}
${be}
float valueNoise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = randomR(i);
  float b = randomR(i + vec2(1.0, 0.0));
  float c = randomR(i + vec2(0.0, 1.0));
  float d = randomR(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  float x1 = mix(a, b, u.x);
  float x2 = mix(c, d, u.x);
  return mix(x1, x2, u.y);
}
float fbm(vec2 n) {
  float total = 0.0, amplitude = .4;
  for (int i = 0; i < 3; i++) {
    total += valueNoise(n) * amplitude;
    n *= 1.99;
    amplitude *= 0.65;
  }
  return total;
}


float randomG(vec2 p) {
  vec2 uv = floor(p) / 50. + .5;
  return texture(u_noiseTexture, fract(uv)).g;
}
float roughness(vec2 p) {
  p *= .1;
  float o = 0.;
  for (float i = 0.; ++i < 4.; p *= 2.1) {
    vec4 w = vec4(floor(p), ceil(p));
    vec2 f = fract(p);
    o += mix(
    mix(randomG(w.xy), randomG(w.xw), f.y),
    mix(randomG(w.zy), randomG(w.zw), f.y),
    f.x);
    o += .2 / exp(2. * abs(sin(.2 * p.x + .5 * p.y)));
  }
  return o / 3.;
}

${Se}

vec2 randomGB(vec2 p) {
  vec2 uv = floor(p) / 50. + .5;
  return texture(u_noiseTexture, fract(uv)).gb;
}
float crumpledNoise(vec2 t, float pw) {
  vec2 p = floor(t);
  float wsum = 0.;
  float cl = 0.;
  for (int y = -1; y < 2; y += 1) {
    for (int x = -1; x < 2; x += 1) {
      vec2 b = vec2(float(x), float(y));
      vec2 q = b + p;
      vec2 q2 = q - floor(q / 8.) * 8.;
      vec2 c = q + randomGB(q2);
      vec2 r = c - t;
      float w = pow(smoothstep(0., 1., 1. - abs(r.x)), pw) * pow(smoothstep(0., 1., 1. - abs(r.y)), pw);
      cl += (.5 + .5 * sin((q2.x + q2.y * 5.) * 8.)) * w;
      wsum += w;
    }
  }
  return pow(wsum != 0.0 ? cl / wsum : 0.0, .5) * 2.;
}
float crumplesShape(vec2 uv) {
  return crumpledNoise(uv * .25, 16.) * crumpledNoise(uv * .5, 2.);
}


vec2 folds(vec2 uv) {
  vec3 pp = vec3(0.);
  float l = 9.;
  for (float i = 0.; i < 15.; i++) {
    if (i >= u_foldCount) break;
    vec2 rand = randomGB(vec2(i, i * u_seed));
    float an = rand.x * TWO_PI;
    vec2 p = vec2(cos(an), sin(an)) * rand.y;
    float dist = distance(uv, p);
    l = min(l, dist);

    if (l == dist) {
      pp.xy = (uv - p.xy);
      pp.z = dist;
    }
  }
  return mix(pp.xy, vec2(0.), pow(pp.z, .25));
}

float drops(vec2 uv) {
  vec2 iDropsUV = floor(uv);
  vec2 fDropsUV = fract(uv);
  float dropsMinDist = 1.;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 neighbor = vec2(float(i), float(j));
      vec2 offset = randomGB(iDropsUV + neighbor);
      offset = .5 + .5 * sin(10. * u_seed + TWO_PI * offset);
      vec2 pos = neighbor + offset - fDropsUV;
      float dist = length(pos);
      dropsMinDist = min(dropsMinDist, dropsMinDist*dist);
    }
  }
  return 1. - smoothstep(.05, .09, pow(dropsMinDist, .5));
}

float lst(float edge0, float edge1, float x) {
  return clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
}

void main() {

  vec2 imageUV = v_imageUV;
  vec2 patternUV = v_imageUV - .5;
  patternUV = 5. * (patternUV * vec2(u_imageAspectRatio, 1.));

  vec2 roughnessUv = 1.5 * (gl_FragCoord.xy - .5 * u_resolution) / u_pixelRatio;
  float roughness = roughness(roughnessUv + vec2(1., 0.)) - roughness(roughnessUv - vec2(1., 0.));

  vec2 crumplesUV = fract(patternUV * .02 / u_crumpleSize - u_seed) * 32.;
  float crumples = u_crumples * (crumplesShape(crumplesUV + vec2(.05, 0.)) - crumplesShape(crumplesUV));

  vec2 fiberUV = 2. / u_fiberSize * patternUV;
  float fiber = fiberNoise(fiberUV, vec2(0.));
  fiber = .5 * u_fiber * (fiber - 1.);

  vec2 normal = vec2(0.);
  vec2 normalImage = vec2(0.);

  vec2 foldsUV = patternUV * .12;
  foldsUV = rotate(foldsUV, 4. * u_seed);
  vec2 w = folds(foldsUV);
  foldsUV = rotate(foldsUV + .007 * cos(u_seed), .01 * sin(u_seed));
  vec2 w2 = folds(foldsUV);

  float drops = u_drops * drops(patternUV * 2.);

  float fade = u_fade * fbm(.17 * patternUV + 10. * u_seed);
  fade = clamp(8. * fade * fade * fade, 0., 1.);

  w = mix(w, vec2(0.), fade);
  w2 = mix(w2, vec2(0.), fade);
  crumples = mix(crumples, 0., fade);
  drops = mix(drops, 0., fade);
  fiber *= mix(1., .5, fade);
  roughness *= mix(1., .5, fade);

  normal.xy += u_folds * min(5. * u_contrast, 1.) * 4. * max(vec2(0.), w + w2);
  normalImage.xy += u_folds * 2. * w;

  normal.xy += crumples;
  normalImage.xy += 1.5 * crumples;

  normal.xy += 3. * drops;
  normalImage.xy += .2 * drops;

  normal.xy += u_roughness * 1.5 * roughness;
  normal.xy += fiber;

  normalImage += u_roughness * .75 * roughness;
  normalImage += .2 * fiber;

  vec3 lightPos = vec3(1., 2., 1.);
  float res = dot(normalize(vec3(normal, 9.5 - 9. * pow(u_contrast, .1))), normalize(lightPos));

  vec3 fgColor = u_colorFront.rgb * u_colorFront.a;
  float fgOpacity = u_colorFront.a;
  vec3 bgColor = u_colorBack.rgb * u_colorBack.a;
  float bgOpacity = u_colorBack.a;

  imageUV += .02 * normalImage;
  float frame = getUvFrame(imageUV);
  vec4 image = texture(u_image, imageUV);
  image.rgb += .6 * pow(u_contrast, .4) * (res - .7);

  frame *= image.a;

  vec3 color = fgColor * res;
  float opacity = fgOpacity * res;

  color += bgColor * (1. - opacity);
  opacity += bgOpacity * (1. - opacity);
  opacity = mix(opacity, 1., frame);

  color -= .007 * drops;

  color.rgb = mix(color, image.rgb, frame);

  fragColor = vec4(color, opacity);
}
`,hr=`#version 300 es
precision mediump float;

uniform vec2 u_resolution;
uniform float u_pixelRatio;
uniform float u_rotation;

uniform vec4 u_colorBack;
uniform vec4 u_colorShadow;
uniform vec4 u_colorHighlight;

uniform sampler2D u_image;
uniform float u_imageAspectRatio;

uniform float u_size;
uniform float u_shadows;
uniform float u_angle;
uniform float u_stretch;
uniform float u_shape;
uniform float u_distortion;
uniform float u_highlights;
uniform float u_distortionShape;
uniform float u_shift;
uniform float u_blur;
uniform float u_edges;
uniform float u_marginLeft;
uniform float u_marginRight;
uniform float u_marginTop;
uniform float u_marginBottom;
uniform float u_grainMixer;
uniform float u_grainOverlay;

in vec2 v_imageUV;

out vec4 fragColor;

${ye}
${we}
${ge}

float valueNoise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  float x1 = mix(a, b, u.x);
  float x2 = mix(c, d, u.x);
  return mix(x1, x2, u.y);
}

float getUvFrame(vec2 uv, float softness) {
  float aax = 2. * fwidth(uv.x);
  float aay = 2. * fwidth(uv.y);
  float left   = smoothstep(0., aax + softness, uv.x);
  float right  = 1. - smoothstep(1. - softness - aax, 1., uv.x);
  float bottom = smoothstep(0., aay + softness, uv.y);
  float top    = 1. - smoothstep(1. - softness - aay, 1., uv.y);
  return left * right * bottom * top;
}

const int MAX_RADIUS = 50;
vec4 samplePremultiplied(sampler2D tex, vec2 uv) {
  vec4 c = texture(tex, uv);
  c.rgb *= c.a;
  return c;
}
vec4 getBlur(sampler2D tex, vec2 uv, vec2 texelSize, vec2 dir, float sigma) {
  if (sigma <= .5) return texture(tex, uv);
  int radius = int(min(float(MAX_RADIUS), ceil(3.0 * sigma)));

  float twoSigma2 = 2.0 * sigma * sigma;
  float gaussianNorm = 1.0 / sqrt(TWO_PI * sigma * sigma);

  vec4 sum = samplePremultiplied(tex, uv) * gaussianNorm;
  float weightSum = gaussianNorm;

  for (int i = 1; i <= MAX_RADIUS; i++) {
    if (i > radius) break;

    float x = float(i);
    float w = exp(-(x * x) / twoSigma2) * gaussianNorm;

    vec2 offset = dir * texelSize * x;
    vec4 s1 = samplePremultiplied(tex, uv + offset);
    vec4 s2 = samplePremultiplied(tex, uv - offset);

    sum += (s1 + s2) * w;
    weightSum += 2.0 * w;
  }

  vec4 result = sum / weightSum;
  if (result.a > 0.) {
    result.rgb /= result.a;
  }

  return result;
}

vec2 rotateAspect(vec2 p, float a, float aspect) {
  p.x *= aspect;
  p = rotate(p, a);
  p.x /= aspect;
  return p;
}

float smoothFract(float x) {
  float f = fract(x);
  float w = fwidth(x);

  float edge = abs(f - 0.5) - 0.5;
  float band = smoothstep(-w, w, edge);

  return mix(f, 1.0 - f, band);
}

void main() {

  float patternRotation = -u_angle * PI / 180.;
  float patternSize = mix(200., 5., u_size);

  vec2 uv = v_imageUV;

  vec2 uvMask = gl_FragCoord.xy / u_resolution.xy;
  vec2 sw = vec2(.005);
  vec4 margins = vec4(u_marginLeft, u_marginTop, u_marginRight, u_marginBottom);
  float mask =
  smoothstep(margins[0], margins[0] + sw.x, uvMask.x + sw.x) *
  smoothstep(margins[2], margins[2] + sw.x, 1.0 - uvMask.x + sw.x) *
  smoothstep(margins[1], margins[1] + sw.y, uvMask.y + sw.y) *
  smoothstep(margins[3], margins[3] + sw.y, 1.0 - uvMask.y + sw.y);
  float maskOuter =
  smoothstep(margins[0] - sw.x, margins[0], uvMask.x + sw.x) *
  smoothstep(margins[2] - sw.x, margins[2], 1.0 - uvMask.x + sw.x) *
  smoothstep(margins[1] - sw.y, margins[1], uvMask.y + sw.y) *
  smoothstep(margins[3] - sw.y, margins[3], 1.0 - uvMask.y + sw.y);
  float maskStroke = maskOuter - mask;
  float maskInner =
  smoothstep(margins[0] - 2. * sw.x, margins[0], uvMask.x) *
  smoothstep(margins[2] - 2. * sw.x, margins[2], 1.0 - uvMask.x) *
  smoothstep(margins[1] - 2. * sw.y, margins[1], uvMask.y) *
  smoothstep(margins[3] - 2. * sw.y, margins[3], 1.0 - uvMask.y);
  float maskStrokeInner = maskInner - mask;

  uv -= .5;
  uv *= patternSize;
  uv = rotateAspect(uv, patternRotation, u_imageAspectRatio);

  float curve = 0.;
  float patternY = uv.y / u_imageAspectRatio;
  if (u_shape > 4.5) {
    // pattern
    curve = .5 + .5 * sin(.5 * PI * uv.x) * cos(.5 * PI * patternY);
  } else if (u_shape > 3.5) {
    // zigzag
    curve = 10. * abs(fract(.1 * patternY) - .5);
  } else if (u_shape > 2.5) {
    // wave
    curve = 4. * sin(.23 * patternY);
  } else if (u_shape > 1.5) {
    // lines irregular
    curve = .5 + .5 * sin(.5 * uv.x) * sin(1.7 * uv.x);
  } else {
    // lines
  }

  vec2 UvToFract = uv + curve;
  vec2 fractOrigUV = fract(uv);
  vec2 floorOrigUV = floor(uv);

  float x = smoothFract(UvToFract.x);
  float xNonSmooth = fract(UvToFract.x) + .0001;

  float highlightsWidth = 2. * max(.001, fwidth(UvToFract.x));
  highlightsWidth += 2. * maskStrokeInner;
  float highlights = smoothstep(0., highlightsWidth, xNonSmooth);
  highlights *= smoothstep(1., 1. - highlightsWidth, xNonSmooth);
  highlights = 1. - highlights;
  highlights *= u_highlights;
  highlights = clamp(highlights, 0., 1.);
  highlights *= mask;

  float shadows = pow(x, 1.3);
  float distortion = 0.;
  float fadeX = 1.;
  float frameFade = 0.;

  float aa = fwidth(xNonSmooth);
  aa = max(aa, fwidth(uv.x));
  aa = max(aa, fwidth(UvToFract.x));
  aa = max(aa, .0001);

  if (u_distortionShape == 1.) {
    distortion = -pow(1.5 * x, 3.);
    distortion += (.5 - u_shift);

    frameFade = pow(1.5 * x, 3.);
    aa = max(.2, aa);
    aa += mix(.2, 0., u_size);
    fadeX = smoothstep(0., aa, xNonSmooth) * smoothstep(1., 1. - aa, xNonSmooth);
    distortion = mix(.5, distortion, fadeX);
  } else if (u_distortionShape == 2.) {
    distortion = 2. * pow(x, 2.);
    distortion -= (.5 + u_shift);

    frameFade = pow(abs(x - .5), 4.);
    aa = max(.2, aa);
    aa += mix(.2, 0., u_size);
    fadeX = smoothstep(0., aa, xNonSmooth) * smoothstep(1., 1. - aa, xNonSmooth);
    distortion = mix(.5, distortion, fadeX);
    frameFade = mix(1., frameFade, .5 * fadeX);
  } else if (u_distortionShape == 3.) {
    distortion = pow(2. * (xNonSmooth - .5), 6.);
    distortion -= .25;
    distortion -= u_shift;

    frameFade = 1. - 2. * pow(abs(x - .4), 2.);
    aa = .15;
    aa += mix(.1, 0., u_size);
    fadeX = smoothstep(0., aa, xNonSmooth) * smoothstep(1., 1. - aa, xNonSmooth);
    frameFade = mix(1., frameFade, fadeX);

  } else if (u_distortionShape == 4.) {
    x = xNonSmooth;
    distortion = sin((x + .25) * TWO_PI);
    shadows = .5 + .5 * asin(distortion) / (.5 * PI);
    distortion *= .5;
    distortion -= u_shift;
    frameFade = .5 + .5 * sin(x * TWO_PI);
  } else if (u_distortionShape == 5.) {
    distortion -= pow(abs(x), .2) * x;
    distortion += .33;
    distortion -= 3. * u_shift;
    distortion *= .33;

    frameFade = .3 * (smoothstep(.0, 1., x));
    shadows = pow(x, 2.5);

    aa = max(.1, aa);
    aa += mix(.1, 0., u_size);
    fadeX = smoothstep(0., aa, xNonSmooth) * smoothstep(1., 1. - aa, xNonSmooth);
    distortion *= fadeX;
  }

  vec2 dudx = dFdx(v_imageUV);
  vec2 dudy = dFdy(v_imageUV);
  vec2 grainUV = v_imageUV - .5;
  grainUV *= (.8 / vec2(length(dudx), length(dudy)));
  grainUV += .5;
  float grain = valueNoise(grainUV);
  grain = smoothstep(.4, .7, grain);
  grain *= u_grainMixer;
  distortion = mix(distortion, 0., grain);

  shadows = min(shadows, 1.);
  shadows += maskStrokeInner;
  shadows *= mask;
  shadows = min(shadows, 1.);
  shadows *= pow(u_shadows, 2.);
  shadows = clamp(shadows, 0., 1.);

  distortion *= 3. * u_distortion;
  frameFade *= u_distortion;

  fractOrigUV.x += distortion;
  floorOrigUV = rotateAspect(floorOrigUV, -patternRotation, u_imageAspectRatio);
  fractOrigUV = rotateAspect(fractOrigUV, -patternRotation, u_imageAspectRatio);

  uv = (floorOrigUV + fractOrigUV) / patternSize;
  uv += pow(maskStroke, 4.);

  uv += vec2(.5);

  uv = mix(v_imageUV, uv, smoothstep(0., .7, mask));
  float blur = mix(0., 50., u_blur);
  blur = mix(0., blur, smoothstep(.5, 1., mask));

  float edgeDistortion = mix(.0, .04, u_edges);
  edgeDistortion += .06 * frameFade * u_edges;
  edgeDistortion *= mask;
  float frame = getUvFrame(uv, edgeDistortion);

  float stretch = 1. - smoothstep(0., .5, xNonSmooth) * smoothstep(1., 1. - .5, xNonSmooth);
  stretch = pow(stretch, 2.);
  stretch *= mask;
  stretch *= getUvFrame(uv, .1 + .05 * mask * frameFade);
  uv.y = mix(uv.y, .5, u_stretch * stretch);

  vec4 image = getBlur(u_image, uv, 1. / u_resolution / u_pixelRatio, vec2(0., 1.), blur);
  image.rgb *= image.a;
  vec4 backColor = u_colorBack;
  backColor.rgb *= backColor.a;
  vec4 highlightColor = u_colorHighlight;
  highlightColor.rgb *= highlightColor.a;
  vec4 shadowColor = u_colorShadow;

  vec3 color = highlightColor.rgb * highlights;
  float opacity = highlightColor.a * highlights;

  shadows = mix(shadows * shadowColor.a, 0., highlights);
  color = mix(color, shadowColor.rgb * shadowColor.a, .5 * shadows);
  color += .5 * pow(shadows, .5) * shadowColor.rgb;
  opacity += shadows;
  color = clamp(color, vec3(0.), vec3(1.));
  opacity = clamp(opacity, 0., 1.);

  color += image.rgb * (1. - opacity) * frame;
  opacity += image.a * (1. - opacity) * frame;

  color += backColor.rgb * (1. - opacity);
  opacity += backColor.a * (1. - opacity);

  float grainOverlay = valueNoise(rotate(grainUV, 1.) + vec2(3.));
  grainOverlay = mix(grainOverlay, valueNoise(rotate(grainUV, 2.) + vec2(-1.)), .5);
  grainOverlay = pow(grainOverlay, 1.3);

  float grainOverlayV = grainOverlay * 2. - 1.;
  vec3 grainOverlayColor = vec3(step(0., grainOverlayV));
  float grainOverlayStrength = u_grainOverlay * abs(grainOverlayV);
  grainOverlayStrength = pow(grainOverlayStrength, .8);
  grainOverlayStrength *= mask;
  color = mix(color, grainOverlayColor, .35 * grainOverlayStrength);

  opacity += .5 * grainOverlayStrength;
  opacity = clamp(opacity, 0., 1.);

  fragColor = vec4(color, opacity);
}
`,gr={lines:1,linesIrregular:2,wave:3,zigzag:4,pattern:5},_r={prism:1,lens:2,contour:3,cascade:4,flat:5},vr=`#version 300 es
precision mediump float;

uniform vec2 u_resolution;
uniform float u_pixelRatio;
uniform float u_originX;
uniform float u_originY;
uniform float u_worldWidth;
uniform float u_worldHeight;
uniform float u_fit;

uniform float u_scale;
uniform float u_rotation;
uniform float u_offsetX;
uniform float u_offsetY;

uniform vec4 u_colorFront;
uniform vec4 u_colorBack;
uniform vec4 u_colorHighlight;

uniform sampler2D u_image;
uniform float u_imageAspectRatio;

uniform float u_type;
uniform float u_pxSize;
uniform bool u_originalColors;
uniform bool u_inverted;
uniform float u_colorSteps;

out vec4 fragColor;


${ge}
${ye}

float getUvFrame(vec2 uv, vec2 pad) {
  float aa = 0.0001;

  float left   = smoothstep(-pad.x, -pad.x + aa, uv.x);
  float right  = smoothstep(1.0 + pad.x, 1.0 + pad.x - aa, uv.x);
  float bottom = smoothstep(-pad.y, -pad.y + aa, uv.y);
  float top    = smoothstep(1.0 + pad.y, 1.0 + pad.y - aa, uv.y);

  return left * right * bottom * top;
}

vec2 getImageUV(vec2 uv) {
  vec2 boxOrigin = vec2(.5 - u_originX, u_originY - .5);
  float r = u_rotation * PI / 180.;
  mat2 graphicRotation = mat2(cos(r), sin(r), -sin(r), cos(r));
  vec2 graphicOffset = vec2(-u_offsetX, u_offsetY);

  vec2 imageBoxSize;
  if (u_fit == 1.) { // contain
    imageBoxSize.x = min(u_resolution.x / u_imageAspectRatio, u_resolution.y) * u_imageAspectRatio;
  } else if (u_fit == 2.) { // cover
    imageBoxSize.x = max(u_resolution.x / u_imageAspectRatio, u_resolution.y) * u_imageAspectRatio;
  } else {
    imageBoxSize.x = min(10.0, 10.0 / u_imageAspectRatio * u_imageAspectRatio);
  }
  imageBoxSize.y = imageBoxSize.x / u_imageAspectRatio;
  vec2 imageBoxScale = u_resolution.xy / imageBoxSize;

  vec2 imageUV = uv;
  imageUV *= imageBoxScale;
  imageUV += boxOrigin * (imageBoxScale - 1.);
  imageUV += graphicOffset;
  imageUV /= u_scale;
  imageUV.x *= u_imageAspectRatio;
  imageUV = graphicRotation * imageUV;
  imageUV.x /= u_imageAspectRatio;

  imageUV += .5;
  imageUV.y = 1. - imageUV.y;

  return imageUV;
}

const int bayer2x2[4] = int[4](0, 2, 3, 1);
const int bayer4x4[16] = int[16](
0, 8, 2, 10,
12, 4, 14, 6,
3, 11, 1, 9,
15, 7, 13, 5
);

const int bayer8x8[64] = int[64](
0, 32, 8, 40, 2, 34, 10, 42,
48, 16, 56, 24, 50, 18, 58, 26,
12, 44, 4, 36, 14, 46, 6, 38,
60, 28, 52, 20, 62, 30, 54, 22,
3, 35, 11, 43, 1, 33, 9, 41,
51, 19, 59, 27, 49, 17, 57, 25,
15, 47, 7, 39, 13, 45, 5, 37,
63, 31, 55, 23, 61, 29, 53, 21
);

float getBayerValue(vec2 uv, int size) {
  ivec2 pos = ivec2(fract(uv / float(size)) * float(size));
  int index = pos.y * size + pos.x;

  if (size == 2) {
    return float(bayer2x2[index]) / 4.0;
  } else if (size == 4) {
    return float(bayer4x4[index]) / 16.0;
  } else if (size == 8) {
    return float(bayer8x8[index]) / 64.0;
  }
  return 0.0;
}


void main() {

  float pxSize = u_pxSize * u_pixelRatio;
  vec2 pxSizeUV = gl_FragCoord.xy - .5 * u_resolution;
  pxSizeUV /= pxSize;
  vec2 canvasPixelizedUV = (floor(pxSizeUV) + .5) * pxSize;
  vec2 normalizedUV = canvasPixelizedUV / u_resolution;

  vec2 imageUV = getImageUV(normalizedUV);
  vec2 ditheringNoiseUV = canvasPixelizedUV;
  vec4 image = texture(u_image, imageUV);
  float frame = getUvFrame(imageUV, pxSize / u_resolution);

  int type = int(floor(u_type));
  float dithering = 0.0;

  float lum = dot(vec3(.2126, .7152, .0722), image.rgb);
  lum = u_inverted ? (1. - lum) : lum;

  switch (type) {
    case 1: {
      dithering = step(hash21(ditheringNoiseUV), lum);
    } break;
    case 2:
    dithering = getBayerValue(pxSizeUV, 2);
    break;
    case 3:
    dithering = getBayerValue(pxSizeUV, 4);
    break;
    default :
    dithering = getBayerValue(pxSizeUV, 8);
    break;
  }

  float colorSteps = max(floor(u_colorSteps), 1.);
  vec3 color = vec3(0.0);
  float opacity = 1.;

  dithering -= .5;
  float brightness = clamp(lum + dithering / colorSteps, 0.0, 1.0);
  brightness = mix(0.0, brightness, frame);
  brightness = mix(0.0, brightness, image.a);
  float quantLum = floor(brightness * colorSteps + 0.5) / colorSteps;
  quantLum = mix(0.0, quantLum, frame);

  if (u_originalColors == true) {
    vec3 normColor = image.rgb / max(lum, 0.001);
    color = normColor * quantLum;

    float quantAlpha = floor(image.a * colorSteps + 0.5) / colorSteps;
    opacity = mix(quantLum, 1., quantAlpha);
  } else {
    vec3 fgColor = u_colorFront.rgb * u_colorFront.a;
    float fgOpacity = u_colorFront.a;
    vec3 bgColor = u_colorBack.rgb * u_colorBack.a;
    float bgOpacity = u_colorBack.a;
    vec3 hlColor = u_colorHighlight.rgb * u_colorHighlight.a;
    float hlOpacity = u_colorHighlight.a;

    fgColor = mix(fgColor, hlColor, step(1.02 - .02 * u_colorSteps, brightness));
    fgOpacity = mix(fgOpacity, hlOpacity, step(1.02 - .02 * u_colorSteps, brightness));

    color = fgColor * quantLum;
    opacity = fgOpacity * quantLum;
    color += bgColor * (1.0 - opacity);
    opacity += bgOpacity * (1.0 - opacity);
  }

  fragColor = vec4(color, opacity);
}
`,yr=`#version 300 es
precision mediump float;

uniform sampler2D u_image;
uniform float u_imageAspectRatio;
uniform float u_spread;
uniform float u_bias;
uniform float u_angle;
uniform float u_perspective;
uniform float u_count;
uniform float u_dispersion;
uniform float u_dispersionShift;
uniform float u_dispersionColor;
uniform float u_focusCenter;
uniform float u_focusEdges;
uniform float u_swirl;
uniform float u_noise;
uniform float u_noiseFrequency;
uniform float u_noiseOffset;
uniform float u_lensBulge;
uniform float u_lensCircle;
uniform float u_grainMixer;
uniform float u_grainOverlay;
uniform float u_imageX;
uniform float u_imageY;

in vec2 v_imageUV;

out vec4 fragColor;

${ye}
${ge}
${we}

float valueNoise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = hash21(i);
  float b = hash21(i + vec2(1., 0.));
  float c = hash21(i + vec2(0., 1.));
  float d = hash21(i + vec2(1., 1.));
  vec2 u = f * f * (3. - 2. * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float getUvFrame(vec2 uv) {
  vec2 invAA = 1. / clamp(fwidth(uv), 1e-5, .02);
  vec2 lo = clamp(uv * invAA + .5, 0., 1.);
  vec2 hi = clamp((1. - uv) * invAA + .5, 0., 1.);
  return lo.x * hi.x * lo.y * hi.y;
}

vec4 sampleOverWhite(vec2 uv) {
  vec4 img = texture(u_image, uv);
  float cover = img.a * getUvFrame(uv);
  vec3 colorOverWhite = mix(vec3(1.), img.rgb, cover);
  return vec4(colorOverWhite, cover);
}

vec3 hueColor(float hue) {
  vec3 rgb = clamp(abs(mod(hue * 6. + vec3(0., 4., 2.), 6.) - 3.) - 1., 0., 1.);
  rgb = rgb * rgb * (3. - 2. * rgb);
  return rgb;
}
                                            
float boxInradius() {
  return .5 * min(u_imageAspectRatio, 1.);
}

float boxOutradius() {
  return .5 * length(vec2(u_imageAspectRatio, 1.));
}

float spreadReach() {
  return .7 * pow(u_spread, 1.3 + 2.7 * u_spread);
}

float innerCircleMask(float radius, float inradius) {
  return 1. - smoothstep(.5 * inradius, 1.1 * inradius, radius);
}

float dispersionCurve(float t, float biasPow) {
  float mirroredT = u_bias < 0. ? 1. - t : t;
  float curved = pow(mirroredT, biasPow);
  return u_bias < 0. ? 1. - curved : curved;
}

vec2 getSpread(vec2 fromCenter, float radius, vec2 warpedUV, float edgeAA, float inradius, float outradius, float reach, out float outStrength) {
  float angleRad = radians(u_angle);
  vec2 uniformDir = vec2(cos(angleRad), sin(angleRad));

  float invInradius = 1. / inradius;
  vec2 radialDir = fromCenter * invInradius;
  float maxLen = (outradius + reach) * invInradius;
  float radialLen = radius * invInradius;
  if (radialLen > maxLen) radialDir *= maxLen / radialLen;
  vec2 spreadDir = mix(uniformDir, radialDir, u_perspective);

  float bandProximity = smoothstep(inradius * .8, inradius, radius);
  float lensCircleMaxing = bandProximity * u_lensCircle * u_lensCircle * u_lensCircle;
  spreadDir = mix(spreadDir, radialDir, lensCircleMaxing);

  vec2 warpedAbs = abs(warpedUV - .5);
  float inner = mix(1., smoothstep(0., mix(inradius, outradius, u_focusCenter), radius), u_focusCenter);
  float boxDist = max(warpedAbs.x, warpedAbs.y) * 2.;
  float outer = mix(1., 1. - min(boxDist, 1.), u_focusEdges);
  float strength = inner * outer;

  strength *= mix(1., mix(.15, .03, max(-u_lensBulge, 0.)), lensCircleMaxing);

  vec2 outside = max(warpedAbs - .5, 0.);
  float margin = max(reach * length(spreadDir) * (1. - u_lensCircle), edgeAA);
  strength *= 1. - smoothstep(0., margin, length(outside));

  outStrength = strength;
  vec2 axis = spreadDir * (reach * strength);

  if (u_noise > 0.) {
    float turn = (valueNoise(fromCenter * u_noiseFrequency * 18. + u_noiseOffset * 30.) - .5) * 2. * u_noise;
    float cs = cos(turn), sn = sin(turn);
    axis = mat2(cs, -sn, sn, cs) * axis;
  }

  axis.x /= u_imageAspectRatio;
  return axis;
}

vec2 lensWarp(vec2 fromCenter, float radius, float inradius, out float bulgeFade) {
  bulgeFade = 1.;
  if (u_lensBulge == 0. && u_lensCircle <= 0.) return fromCenter;
  if (radius < 1e-5) return fromCenter;
  
  float r = radius;

  if (u_lensBulge != 0.) {
    float rn = radius / inradius;
    float bulge = abs(u_lensBulge) * (u_lensBulge > 0. ? 1.4 : 1.2);
    if (u_lensBulge > 0.) bulgeFade = 1. - smoothstep(1.45, 1.53, rn * bulge);
    float map = u_lensBulge > 0.
      ? tan(min(rn * bulge, 1.53)) / tan(bulge)
      : atan(rn * tan(bulge)) / bulge;
    float bulgeScale = map / rn;
    fromCenter *= bulgeScale;
    r *= bulgeScale;
  }

  if (u_lensCircle > 0.) {
    vec2 dir = fromCenter / max(r, 1e-5);
    vec2 halfBox = vec2(u_imageAspectRatio, 1.) * .5;
    float rBox = min(halfBox.x / max(abs(dir.x), 1e-4), halfBox.y / max(abs(dir.y), 1e-4));
    float band = inradius * mix(.03, .2, .5 * (u_lensBulge + 1.));
    float innerEdge = inradius - band;
    float over = smoothstep(0., 1., (r - innerEdge) / band);
    float g = r + (rBox - inradius) * pow(over, 14.);
    fromCenter = dir * mix(r, g, u_lensCircle);
  }

  return fromCenter;
}

void main() {
  vec2 uv = v_imageUV;

  float invAspect = 1. / u_imageAspectRatio;
  float inradius = boxInradius();
  float outradius = boxOutradius();
  float reach = spreadReach();

  vec2 fromCenter = uv - .5;
  fromCenter.x *= u_imageAspectRatio;
  float radius = length(fromCenter);

  float bulgeFade;
  vec2 warpedFromCenter = lensWarp(fromCenter, radius, inradius, bulgeFade);
  vec2 baseUV = vec2(warpedFromCenter.x * invAspect, warpedFromCenter.y) + .5;

  vec2 baseDerivative = fwidth(baseUV);
  float edgeAA = clamp(2. * max(baseDerivative.x, baseDerivative.y), .001, .02);

  float spreadStrength;
  vec2 spreadAxis = getSpread(fromCenter, radius, baseUV, edgeAA, inradius, outradius, reach, spreadStrength);

  vec2 grainUV = vec2(0.);
  if (u_grainMixer > 0. || u_grainOverlay > 0.) {
    vec2 dudx = dFdx(v_imageUV);
    vec2 dudy = dFdy(v_imageUV);
    grainUV = (v_imageUV - .5) * (.8 / vec2(length(dudx), length(dudy))) + .5;
  }

  if (u_grainMixer > 0.) {
    float grainSeed = valueNoise(grainUV);
    vec2 jit = fract(grainSeed * vec2(157.31, 113.57)) * 2. - 1.;
    spreadAxis += jit * .3 * u_grainMixer * length(spreadAxis);
  }

  float count = floor(u_count);
  int countInteger = int(count);

  float invCount = 1. / count;
  float invSpan = 1. / max(count - 1., 1.);
  float hueBase = u_dispersionColor + .5;
  float biasPower = 1. + 2. * abs(u_bias);
  vec2 tapBias = .5 - vec2(u_imageX, u_imageY);

  float centerAmount = clamp(1. - u_dispersionShift, 0., 1.);
  float edgesAmount = clamp(1. + u_dispersionShift, 0., 1.);
  float dispersion = u_dispersion * mix(edgesAmount, centerAmount, innerCircleMask(radius, inradius));
  float dispersionPower = pow(dispersion, .8);

  float warpedRadius = length(warpedFromCenter);
  float swirlAngle = u_swirl * .4 * PI * spreadStrength * u_spread * min(1., inradius / max(warpedRadius, 1e-4));

  vec3 colorSum = vec3(0.);
  vec3 weightSum = vec3(0.);
  float coverSum = 0.;

  for (int i = 0; i < ${{maxSamples:50}.maxSamples}; i++) {
    if (i >= countInteger) break;

    float layer = float(i);
    float hue = hueBase + layer * invCount;

    float spread = layer * invSpan;
    if (u_bias != 0.) spread = dispersionCurve(spread, biasPower);

    // mix(axis, -axis, spread) is axis scaled by the signed position along the fan
    float fanPos = 1. - 2. * spread;
    vec2 tapUV = baseUV + spreadAxis * fanPos - .5;

    if (u_swirl != 0.) {
      tapUV.x *= u_imageAspectRatio;
      tapUV = rotate(tapUV, swirlAngle * fanPos);
      tapUV.x *= invAspect;
    }

    vec4 tap = sampleOverWhite(tapUV + tapBias);
    vec3 weight = 1. - dispersionPower * hueColor(hue);

    colorSum += tap.rgb * weight;
    weightSum += weight;
    coverSum += tap.a;
  }

  vec3 color = colorSum / max(weightSum, 1e-4);
  float coverAvg = coverSum * invCount;

  float ground = min(color.r, min(color.g, color.b));
  float alpha = max(coverAvg, 1. - ground);
  vec3 premult = max(color - (1. - alpha), 0.);
  fragColor = vec4(premult, alpha) * bulgeFade;

  if (u_grainOverlay > 0.) {
    float grain = valueNoise(rotate(grainUV, 1.) + vec2(3.));
    grain = mix(grain, valueNoise(rotate(grainUV, 2.) + vec2(-1.)), .5);
    grain = pow(grain, 1.3);
    float grainV = grain * 2. - 1.;
    float grainStrength = pow(u_grainOverlay * abs(grainV), .8) * fragColor.a;
    fragColor.rgb = mix(fragColor.rgb, vec3(step(0., grainV)) * fragColor.a, .35 * grainStrength);
  }
}
`,br=`#version 300 es
precision mediump float;

uniform float u_rotation;

uniform float u_time;

uniform vec4 u_colorFront;
uniform vec4 u_colorBack;
uniform float u_radius;
uniform float u_contrast;

uniform sampler2D u_image;
uniform float u_imageAspectRatio;

uniform float u_size;
uniform float u_grainMixer;
uniform float u_grainOverlay;
uniform float u_grainSize;
uniform float u_grid;
uniform bool u_originalColors;
uniform bool u_inverted;
uniform float u_type;

in vec2 v_imageUV;

out vec4 fragColor;

${ye}
${we}
${ge}

float valueNoise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  float x1 = mix(a, b, u.x);
  float x2 = mix(c, d, u.x);
  return mix(x1, x2, u.y);
}

float lst(float edge0, float edge1, float x) {
  return clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
}

float sst(float edge0, float edge1, float x) {
  return smoothstep(edge0, edge1, x);
}

float getCircle(vec2 uv, float r, float baseR) {
  r = mix(.25 * baseR, 0., r);
  float d = length(uv - .5);
  float aa = fwidth(d);
  return 1. - smoothstep(r - aa, r + aa, d);
}

float getCell(vec2 uv) {
  float insideX = step(0.0, uv.x) * (1.0 - step(1.0, uv.x));
  float insideY = step(0.0, uv.y) * (1.0 - step(1.0, uv.y));
  return insideX * insideY;
}

float getCircleWithHole(vec2 uv, float r, float baseR) {
  float cell = getCell(uv);

  r = mix(.75 * baseR, 0., r);
  float rMod = mod(r, .5);

  float d = length(uv - .5);
  float aa = fwidth(d);
  float circle = 1. - smoothstep(rMod - aa, rMod + aa, d);
  if (r < .5) {
    return circle;
  } else {
    return cell - circle;
  }
}

float getGooeyBall(vec2 uv, float r, float baseR) {
  float d = length(uv - .5);
  float sizeRadius = .3;
  if (u_grid == 1.) {
    sizeRadius = .42;
  }
  sizeRadius = mix(sizeRadius * baseR, 0., r);
  d = 1. - sst(0., sizeRadius, d);

  d = pow(d, 2. + baseR);
  return d;
}

float getSoftBall(vec2 uv, float r, float baseR) {
  float d = length(uv - .5);
  float sizeRadius = clamp(baseR, 0., 1.);
  sizeRadius = mix(.5 * sizeRadius, 0., r);
  d = 1. - lst(0., sizeRadius, d);
  float powRadius = 1. - lst(0., 2., baseR);
  d = pow(d, 4. + 3. * powRadius);
  return d;
}

float getUvFrame(vec2 uv, vec2 pad) {
  float aa = 0.0001;

  float left   = smoothstep(-pad.x, -pad.x + aa, uv.x);
  float right  = smoothstep(1.0 + pad.x, 1.0 + pad.x - aa, uv.x);
  float bottom = smoothstep(-pad.y, -pad.y + aa, uv.y);
  float top    = smoothstep(1.0 + pad.y, 1.0 + pad.y - aa, uv.y);

  return left * right * bottom * top;
}

float sigmoid(float x, float k) {
  return 1.0 / (1.0 + exp(-k * (x - 0.5)));
}

float getLumAtPx(vec2 uv, float contrast) {
  vec4 tex = texture(u_image, uv);
  vec3 color = vec3(
  sigmoid(tex.r, contrast),
  sigmoid(tex.g, contrast),
  sigmoid(tex.b, contrast)
  );
  float lum = dot(vec3(0.2126, 0.7152, 0.0722), color);
  lum = mix(1., lum, tex.a);
  lum = u_inverted ? (1. - lum) : lum;
  return lum;
}

float getLumBall(vec2 p, vec2 pad, vec2 inCellOffset, float contrast, float baseR, float stepSize, out vec4 ballColor) {
  p += inCellOffset;
  vec2 uv_i = floor(p);
  vec2 uv_f = fract(p);
  vec2 samplingUV = (uv_i + .5 - inCellOffset) * pad + vec2(.5);
  float outOfFrame = getUvFrame(samplingUV, pad * stepSize);

  float lum = getLumAtPx(samplingUV, contrast);
  ballColor = texture(u_image, samplingUV);
  ballColor.rgb *= ballColor.a;
  ballColor *= outOfFrame;

  float ball = 0.;
  if (u_type == 0.) {
    // classic
    ball = getCircle(uv_f, lum, baseR);
  } else if (u_type == 1.) {
    // gooey
    ball = getGooeyBall(uv_f, lum, baseR);
  } else if (u_type == 2.) {
    // holes
    ball = getCircleWithHole(uv_f, lum, baseR);
  } else if (u_type == 3.) {
    // soft
    ball = getSoftBall(uv_f, lum, baseR);
  }

  return ball * outOfFrame;
}


void main() {

  float stepMultiplier = 1.;
  if (u_type == 0.) {
    // classic
    stepMultiplier = 2.;
  } else if (u_type == 1. || u_type == 3.) {
    // gooey & soft
    stepMultiplier = 6.;
  }

  float cellsPerSide = mix(300., 7., pow(u_size, .7));
  cellsPerSide /= stepMultiplier;
  float cellSizeY = 1. / cellsPerSide;
  vec2 pad = cellSizeY * vec2(1. / u_imageAspectRatio, 1.);
  if (u_type == 1. && u_grid == 1.) {
    // gooey diagonal grid works differently
    pad *= .7;
  }

  vec2 uv = v_imageUV;
  uv -= vec2(.5);
  uv /= pad;

  float contrast = mix(0., 15., pow(u_contrast, 1.5));
  float baseRadius = u_radius;
  if (u_originalColors == true) {
    contrast = mix(.1, 4., pow(u_contrast, 2.));
    baseRadius = 2. * pow(.5 * u_radius, .3);
  }

  float totalShape = 0.;
  vec3 totalColor = vec3(0.);
  float totalOpacity = 0.;

  vec4 ballColor;
  float shape;
  float stepSize = 1. / stepMultiplier;
  for (float x = -0.5; x < 0.5; x += stepSize) {
    for (float y = -0.5; y < 0.5; y += stepSize) {
      vec2 offset = vec2(x, y);

      if (u_grid == 1.) {
        float rowIndex = floor((y + .5) / stepSize);
        float colIndex = floor((x + .5) / stepSize);
        if (stepSize == 1.) {
          rowIndex = floor(uv.y + y + 1.);
          if (u_type == 1.) {
            colIndex = floor(uv.x + x + 1.);
          }
        }
        if (u_type == 1.) {
          if (mod(rowIndex + colIndex, 2.) == 1.) {
            continue;
          }
        } else {
          if (mod(rowIndex, 2.) == 1.) {
            offset.x += .5 * stepSize;
          }
        }
      }

      shape = getLumBall(uv, pad, offset, contrast, baseRadius, stepSize, ballColor);
      totalColor   += ballColor.rgb * shape;
      totalShape   += shape;
      totalOpacity += shape;
    }
  }

  const float eps = 1e-4;

  totalColor /= max(totalShape, eps);
  totalOpacity /= max(totalShape, eps);

  float finalShape = 0.;
  if (u_type == 0.) {
    finalShape = min(1., totalShape);
  } else if (u_type == 1.) {
    float aa = fwidth(totalShape);
    float th = .5;
    finalShape = smoothstep(th - aa, th + aa, totalShape);
  } else if (u_type == 2.) {
    finalShape = min(1., totalShape);
  } else if (u_type == 3.) {
    finalShape = totalShape;
  }

  vec2 grainSize = mix(2000., 200., u_grainSize) * vec2(1., 1. / u_imageAspectRatio);
  vec2 grainUV = v_imageUV - .5;
  grainUV *= grainSize;
  grainUV += .5;
  float grain = valueNoise(grainUV);
  grain = smoothstep(.55, .7 + .2 * u_grainMixer, grain);
  grain *= u_grainMixer;
  finalShape = mix(finalShape, 0., grain);

  vec3 color = vec3(0.);
  float opacity = 0.;

  if (u_originalColors == true) {
    color = totalColor * finalShape;
    opacity = totalOpacity * finalShape;

    vec3 bgColor = u_colorBack.rgb * u_colorBack.a;
    color = color + bgColor * (1. - opacity);
    opacity = opacity + u_colorBack.a * (1. - opacity);
  } else {
    vec3 fgColor = u_colorFront.rgb * u_colorFront.a;
    float fgOpacity = u_colorFront.a;
    vec3 bgColor = u_colorBack.rgb * u_colorBack.a;
    float bgOpacity = u_colorBack.a;

    color = fgColor * finalShape;
    opacity = fgOpacity * finalShape;
    color += bgColor * (1. - opacity);
    opacity += bgOpacity * (1. - opacity);
  }

  float grainOverlay = valueNoise(rotate(grainUV, 1.) + vec2(3.));
  grainOverlay = mix(grainOverlay, valueNoise(rotate(grainUV, 2.) + vec2(-1.)), .5);
  grainOverlay = pow(grainOverlay, 1.3);

  float grainOverlayV = grainOverlay * 2. - 1.;
  vec3 grainOverlayColor = vec3(step(0., grainOverlayV));
  float grainOverlayStrength = u_grainOverlay * abs(grainOverlayV);
  grainOverlayStrength = pow(grainOverlayStrength, .8);
  color = mix(color, grainOverlayColor, .5 * grainOverlayStrength);

  opacity += .5 * grainOverlayStrength;
  opacity = clamp(opacity, 0., 1.);

  fragColor = vec4(color, opacity);
}
`,xr={classic:0,gooey:1,holes:2,soft:3},Sr={square:0,hex:1};function Cr(e,t){if(Object.keys(e).length!==Object.keys(t).length)return!1;for(let n in e){if(n===`colors`){let n=Array.isArray(e.colors),r=Array.isArray(t.colors);if(!n||!r){if(Object.is(e.colors,t.colors)===!1)return!1;continue}if(e.colors?.length!==t.colors?.length||!e.colors?.every((e,n)=>e===t.colors?.[n]))return!1;continue}if(Object.is(e[n],t[n])===!1)return!1}return!0}var B={name:`Default`,params:{...M,speed:1,frame:0,colors:[`#e0eaff`,`#241d9a`,`#f75092`,`#9f50d3`],distortion:.8,swirl:.1,grainMixer:0,grainOverlay:0}};({...M}),{...M},{...M};var wr=(0,I.memo)(function({speed:e=B.params.speed,frame:t=B.params.frame,colors:n=B.params.colors,distortion:r=B.params.distortion,swirl:i=B.params.swirl,grainMixer:a=B.params.grainMixer,grainOverlay:o=B.params.grainOverlay,fit:s=B.params.fit,rotation:c=B.params.rotation,scale:l=B.params.scale,originX:u=B.params.originX,originY:d=B.params.originY,offsetX:f=B.params.offsetX,offsetY:p=B.params.offsetY,worldWidth:m=B.params.worldWidth,worldHeight:h=B.params.worldHeight,...g}){let _={u_colors:n.map(N),u_colorsCount:n.length,u_distortion:r,u_swirl:i,u_grainMixer:a,u_grainOverlay:o,u_fit:_e[s],u_rotation:c,u_scale:l,u_offsetX:f,u_offsetY:p,u_originX:u,u_originY:d,u_worldWidth:m,u_worldHeight:h};return(0,L.jsx)(ve,{...g,speed:e,frame:t,fragmentShader:ur,uniforms:_})},Cr),V={name:`Default`,params:{...he,speed:1,frame:0,scale:.6,colorBack:`#000000`,colorFront:`#00b2ff`,shape:`sphere`,type:`4x4`,size:2}};({...he}),{...he},{...M},{...M},{...M};var Tr=(0,I.memo)(function({speed:e=V.params.speed,frame:t=V.params.frame,colorBack:n=V.params.colorBack,colorFront:r=V.params.colorFront,shape:i=V.params.shape,type:a=V.params.type,pxSize:o,size:s=o===void 0?V.params.size:o,fit:c=V.params.fit,scale:l=V.params.scale,rotation:u=V.params.rotation,originX:d=V.params.originX,originY:f=V.params.originY,offsetX:p=V.params.offsetX,offsetY:m=V.params.offsetY,worldWidth:h=V.params.worldWidth,worldHeight:g=V.params.worldHeight,..._}){let v={u_colorBack:N(n),u_colorFront:N(r),u_shape:fr[i],u_type:pr[a],u_pxSize:s,u_fit:_e[c],u_scale:l,u_rotation:u,u_offsetX:p,u_offsetY:m,u_originX:d,u_originY:f,u_worldWidth:h,u_worldHeight:g};return(0,L.jsx)(ve,{..._,speed:e,frame:t,fragmentShader:dr,uniforms:v})}),H={name:`Default`,params:{...M,fit:`cover`,scale:.6,speed:0,frame:0,colorFront:`#9fadbc`,colorBack:`#ffffff`,contrast:.3,roughness:.4,fiber:.3,fiberSize:.2,crumples:.3,crumpleSize:.35,folds:.65,foldCount:5,fade:0,drops:.2,seed:5.8}};({...M}),{...M},{...M};var Er=(0,I.memo)(function({speed:e=H.params.speed,frame:t=H.params.frame,colorFront:n=H.params.colorFront,colorBack:r=H.params.colorBack,image:i=``,contrast:a=H.params.contrast,roughness:o=H.params.roughness,fiber:s=H.params.fiber,crumples:c=H.params.crumples,folds:l=H.params.folds,drops:u=H.params.drops,seed:d=H.params.seed,fiberScale:f,fiberSize:p=f===void 0?H.params.fiberSize:.2/f,crumplesScale:m,crumpleSize:h=m===void 0?H.params.crumpleSize:.2/m,blur:g,fade:_=g===void 0?H.params.fade:g,foldsNumber:v,foldCount:y=v===void 0?H.params.foldCount:v,fit:b=H.params.fit,scale:x=H.params.scale,rotation:S=H.params.rotation,originX:C=H.params.originX,originY:w=H.params.originY,offsetX:T=H.params.offsetX,offsetY:E=H.params.offsetY,worldWidth:D=H.params.worldWidth,worldHeight:O=H.params.worldHeight,...k}){let A=typeof window<`u`&&{u_noiseTexture:xe()},j={u_image:i,u_colorFront:N(n),u_colorBack:N(r),u_contrast:a,u_roughness:o,u_fiber:s,u_fiberSize:p,u_crumples:c,u_crumpleSize:h,u_foldCount:y,u_folds:l,u_fade:_,u_drops:u,u_seed:d,...A,u_fit:_e[b],u_scale:x,u_rotation:S,u_offsetX:T,u_offsetY:E,u_originX:C,u_originY:w,u_worldWidth:D,u_worldHeight:O};return(0,L.jsx)(ve,{...k,speed:e,frame:t,fragmentShader:mr,mipmaps:[`u_image`],uniforms:j})},Cr),U={name:`Default`,params:{...M,fit:`cover`,speed:0,frame:0,colorBack:`#00000000`,colorShadow:`#000000`,colorHighlight:`#ffffff`,shadows:.25,size:.5,angle:0,distortionShape:`prism`,highlights:.1,shape:`lines`,distortion:.5,shift:0,blur:0,edges:.25,stretch:0,margin:0,marginLeft:0,marginRight:0,marginTop:0,marginBottom:0,grainMixer:0,grainOverlay:0}};({...M}),{...M},{...M};var Dr=(0,I.memo)(function({speed:e=U.params.speed,frame:t=U.params.frame,colorBack:n=U.params.colorBack,colorShadow:r=U.params.colorShadow,colorHighlight:i=U.params.colorHighlight,image:a=``,shadows:o=U.params.shadows,angle:s=U.params.angle,distortion:c=U.params.distortion,distortionShape:l=U.params.distortionShape,highlights:u=U.params.highlights,shape:d=U.params.shape,shift:f=U.params.shift,blur:p=U.params.blur,edges:m=U.params.edges,margin:h,marginLeft:g=h??U.params.marginLeft,marginRight:_=h??U.params.marginRight,marginTop:v=h??U.params.marginTop,marginBottom:y=h??U.params.marginBottom,grainMixer:b=U.params.grainMixer,grainOverlay:x=U.params.grainOverlay,stretch:S=U.params.stretch,count:C,size:w=C===void 0?U.params.size:(1/(C*1.6))**(1/6)/.7-.5,fit:T=U.params.fit,scale:E=U.params.scale,rotation:D=U.params.rotation,originX:O=U.params.originX,originY:k=U.params.originY,offsetX:A=U.params.offsetX,offsetY:j=U.params.offsetY,worldWidth:ee=U.params.worldWidth,worldHeight:te=U.params.worldHeight,...ne}){let re={u_image:a,u_colorBack:N(n),u_colorShadow:N(r),u_colorHighlight:N(i),u_shadows:o,u_size:w,u_angle:s,u_distortion:c,u_shift:f,u_blur:p,u_edges:m,u_stretch:S,u_distortionShape:_r[l],u_highlights:u,u_shape:gr[d],u_marginLeft:g,u_marginRight:_,u_marginTop:v,u_marginBottom:y,u_grainMixer:b,u_grainOverlay:x,u_fit:_e[T],u_scale:E,u_rotation:D,u_offsetX:A,u_offsetY:j,u_originX:O,u_originY:k,u_worldWidth:ee,u_worldHeight:te};return(0,L.jsx)(ve,{...ne,speed:e,frame:t,fragmentShader:hr,mipmaps:[`u_image`],uniforms:re})}),W={name:`Default`,params:{...M,fit:`cover`,speed:0,frame:0,colorFront:`#94ffaf`,colorBack:`#000c38`,colorHighlight:`#eaff94`,type:`8x8`,size:2,colorSteps:2,originalColors:!1,inverted:!1}};({...M}),{...M},{...M};var Or=(0,I.memo)(function({speed:e=W.params.speed,frame:t=W.params.frame,colorFront:n=W.params.colorFront,colorBack:r=W.params.colorBack,colorHighlight:i=W.params.colorHighlight,image:a=``,type:o=W.params.type,colorSteps:s=W.params.colorSteps,originalColors:c=W.params.originalColors,inverted:l=W.params.inverted,pxSize:u,size:d=u===void 0?W.params.size:u,fit:f=W.params.fit,scale:p=W.params.scale,rotation:m=W.params.rotation,originX:h=W.params.originX,originY:g=W.params.originY,offsetX:_=W.params.offsetX,offsetY:v=W.params.offsetY,worldWidth:y=W.params.worldWidth,worldHeight:b=W.params.worldHeight,...x}){let S={u_image:a,u_colorFront:N(n),u_colorBack:N(r),u_colorHighlight:N(i),u_type:pr[o],u_pxSize:d,u_colorSteps:s,u_originalColors:c,u_inverted:l,u_fit:_e[f],u_rotation:m,u_scale:p,u_offsetX:_,u_offsetY:v,u_originX:h,u_originY:g,u_worldWidth:y,u_worldHeight:b};return(0,L.jsx)(ve,{...x,speed:e,frame:t,fragmentShader:vr,uniforms:S})},Cr),G={name:`Default`,params:{...M,scale:1,fit:`contain`,speed:0,frame:0,spread:.6,bias:1,angle:0,perspective:.1,count:35,dispersion:1,dispersionShift:0,dispersionColor:.6,focusCenter:.8,focusEdges:1,swirl:.35,noise:0,noiseFrequency:.25,noiseOffset:0,lensBulge:0,lensCircle:0,grainMixer:0,grainOverlay:0,imageX:0,imageY:0}};({...M}),{...M},{...M};var kr=(0,I.memo)(function({speed:e=G.params.speed,frame:t=G.params.frame,image:n=``,spread:r=G.params.spread,bias:i=G.params.bias,angle:a=G.params.angle,perspective:o=G.params.perspective,count:s=G.params.count,dispersion:c=G.params.dispersion,dispersionShift:l=G.params.dispersionShift,dispersionColor:u=G.params.dispersionColor,focusCenter:d=G.params.focusCenter,focusEdges:f=G.params.focusEdges,swirl:p=G.params.swirl,noise:m=G.params.noise,noiseFrequency:h=G.params.noiseFrequency,noiseOffset:g=G.params.noiseOffset,lensBulge:_=G.params.lensBulge,lensCircle:v=G.params.lensCircle,grainMixer:y=G.params.grainMixer,grainOverlay:b=G.params.grainOverlay,imageX:x=G.params.imageX,imageY:S=G.params.imageY,fit:C=G.params.fit,scale:w=G.params.scale,rotation:T=G.params.rotation,originX:E=G.params.originX,originY:D=G.params.originY,offsetX:O=G.params.offsetX,offsetY:k=G.params.offsetY,worldWidth:A=G.params.worldWidth,worldHeight:j=G.params.worldHeight,...ee}){let te={u_image:n,u_spread:r,u_bias:i,u_angle:a,u_perspective:o,u_count:s,u_dispersion:c,u_dispersionShift:l,u_dispersionColor:u,u_focusCenter:d,u_focusEdges:f,u_swirl:p,u_noise:m,u_noiseFrequency:h,u_noiseOffset:g,u_lensBulge:_,u_lensCircle:v,u_grainMixer:y,u_grainOverlay:b,u_imageX:x,u_imageY:S,u_fit:_e[C],u_rotation:T,u_scale:w,u_offsetX:O,u_offsetY:k,u_originX:E,u_originY:D,u_worldWidth:A,u_worldHeight:j};return(0,L.jsx)(ve,{...ee,speed:e,frame:t,fragmentShader:yr,mipmaps:[`u_image`],uniforms:te})},Cr),K={name:`Default`,params:{...M,fit:`cover`,speed:0,frame:0,colorBack:`#f2f1e8`,colorFront:`#2b2b2b`,size:.5,radius:1.25,contrast:.4,originalColors:!1,inverted:!1,grainMixer:.2,grainOverlay:.2,grainSize:.5,grid:`hex`,type:`gooey`}};({...M}),{...M},{...M};var Ar=(0,I.memo)(function({speed:e=K.params.speed,frame:t=K.params.frame,colorFront:n=K.params.colorFront,colorBack:r=K.params.colorBack,image:i=``,size:a=K.params.size,radius:o=K.params.radius,contrast:s=K.params.contrast,originalColors:c=K.params.originalColors,inverted:l=K.params.inverted,grainMixer:u=K.params.grainMixer,grainOverlay:d=K.params.grainOverlay,grainSize:f=K.params.grainSize,grid:p=K.params.grid,type:m=K.params.type,fit:h=K.params.fit,scale:g=K.params.scale,rotation:_=K.params.rotation,originX:v=K.params.originX,originY:y=K.params.originY,offsetX:b=K.params.offsetX,offsetY:x=K.params.offsetY,worldWidth:S=K.params.worldWidth,worldHeight:C=K.params.worldHeight,...w}){let T={u_image:i,u_colorFront:N(n),u_colorBack:N(r),u_size:a,u_radius:o,u_contrast:s,u_originalColors:c,u_inverted:l,u_grainMixer:u,u_grainOverlay:d,u_grainSize:f,u_grid:Sr[p],u_type:xr[m],u_fit:_e[h],u_rotation:_,u_scale:g,u_offsetX:b,u_offsetY:x,u_originX:v,u_originY:y,u_worldWidth:S,u_worldHeight:C};return(0,L.jsx)(ve,{...w,speed:e,frame:t,fragmentShader:br,uniforms:T})},Cr),jr=4,Mr=128,Nr=(e,t)=>{let n=255,r=0;for(let i of e)n=Math.min(n,i[t]),r=Math.max(r,i[t]);return r-n},Pr=e=>{if(e.colors.length<2)return null;let t={r:Nr(e.colors,`r`),g:Nr(e.colors,`g`),b:Nr(e.colors,`b`)},n=Object.keys(t).reduce((e,n)=>t[n]>t[e]?n:e,`r`),r=[...e.colors].sort((e,t)=>e[n]-t[n]),i=e.weight/2,a=0,o=1;for(let e=0;e<r.length-1&&(a+=r[e].weight,o=e+1,!(a>=i));e+=1);let s=r.slice(0,o),c=r.slice(o);return[{colors:s,weight:s.reduce((e,t)=>e+t.weight,0)},{colors:c,weight:c.reduce((e,t)=>e+t.weight,0)}]},Fr=e=>{let t=e.colors.reduce((e,t)=>({r:e.r+t.r*t.weight,g:e.g+t.g*t.weight,b:e.b+t.b*t.weight}),{r:0,g:0,b:0});return{r:Math.round(t.r/e.weight),g:Math.round(t.g/e.weight),b:Math.round(t.b/e.weight),weight:e.weight}},Ir=({r:e,g:t,b:n})=>`#${e.toString(16).padStart(2,`0`)}${t.toString(16).padStart(2,`0`)}${n.toString(16).padStart(2,`0`)}`,Lr=(e,t=5)=>{if(t<=0)return[];let n=new Map;for(let t=0;t<e.length;t+=4){if(e[t+3]<Mr)continue;let r=e[t],i=e[t+1],a=e[t+2],o=r>>jr<<8|i>>jr<<4|a>>jr,s=n.get(o);s?(s.r+=r,s.g+=i,s.b+=a,s.weight+=1):n.set(o,{r,g:i,b:a,weight:1})}let r=[...n.values()].map(e=>({r:Math.round(e.r/e.weight),g:Math.round(e.g/e.weight),b:Math.round(e.b/e.weight),weight:e.weight}));if(r.length===0)return[];let i=[{colors:r,weight:r.reduce((e,t)=>e+t.weight,0)}];for(;i.length<Math.min(t,r.length);){let e=-1,t=-1;for(let n=0;n<i.length;n+=1){let r=i[n];if(r.colors.length<2)continue;let a=Math.max(Nr(r.colors,`r`),Nr(r.colors,`g`),Nr(r.colors,`b`))*Math.sqrt(r.weight);a>t&&(t=a,e=n)}if(e<0)break;let n=Pr(i[e]);if(!n)break;i.splice(e,1,...n)}return i.map(Fr).sort((e,t)=>t.weight-e.weight).map(Ir)},Rr=(e,{silent:t=!1}={})=>new Promise(n=>{let r=new Image;r.crossOrigin=`Anonymous`,r.onload=()=>{let e=document.createElement(`canvas`),i=e.getContext(`2d`);if(!i){n(null);return}e.width=50,e.height=50;try{i.imageSmoothingEnabled=!0,i.imageSmoothingQuality=`high`,i.drawImage(r,0,0,50,50),n(i.getImageData(0,0,50,50).data)}catch(e){t||console.warn(`Failed to read image pixels for color extraction`,e),n(null)}},r.onerror=e=>{t||console.warn(`Failed to load image for color extraction`,e),n(null)},r.src=e}),zr=128,Br=.04,Vr=.025,Hr=8,Ur=.06,Wr=(e,t,n)=>{let r=Math.max(0,Math.min(1,(n-e)/(t-e)));return r*r*(3-2*r)},Gr=e=>{let t=new Map;for(let n=0;n<e.length;n+=4){if(e[n+3]<zr)continue;let r=ee({r:e[n],g:e[n+1],b:e[n+2]}),i=`${Math.round(r.L/Br)}:${Math.round(r.a/Vr)}:${Math.round(r.b/Vr)}`,a=t.get(i);a?(a.L+=r.L,a.a+=r.a,a.b+=r.b,a.weight+=1):t.set(i,{...r,weight:1})}return[...t.values()].map(e=>({L:e.L/e.weight,a:e.a/e.weight,b:e.b/e.weight,weight:e.weight}))},Kr=(e,t)=>{let n=[],r=e.reduce((e,t)=>t.weight>e.weight?t:e,e[0]);for(n.push(r);n.length<t;){let t=null,r=0;for(let i of e){let e=Math.min(...n.map(e=>re(i,e))),a=i.weight*e*e;a>r&&(r=a,t=i)}if(!t)break;n.push(t)}let i=[];for(let t=0;t<Hr;t+=1){let t=n.map(()=>({L:0,a:0,b:0,weight:0}));for(let r of e){let e=0,i=1/0;n.forEach((t,n)=>{let a=re(r,t);a<i&&(i=a,e=n)});let a=t[e];a.L+=r.L*r.weight,a.a+=r.a*r.weight,a.b+=r.b*r.weight,a.weight+=r.weight}i=t.filter(e=>e.weight>0).map(e=>({L:e.L/e.weight,a:e.a/e.weight,b:e.b/e.weight,weight:e.weight})),n.splice(0,n.length,...i)}return i},qr=(e,t)=>{let n=e.weight/t,r=Math.sqrt(n)*(.1+.9*Wr(.004,.03,n)),i=.2+.8*Wr(.02,.13,Math.hypot(e.a,e.b)),a=.25+.75*Math.max(0,1-((e.L-.62)/.42)**2);return r*i*a},Jr=({r:e,g:t,b:n})=>`#${[e,t,n].map(e=>Math.round(e).toString(16).padStart(2,`0`)).join(``)}`,Yr=(e,t)=>{if(t<=0)return[];let n=Gr(e);if(n.length===0)return[];let r=Kr(n,Math.min(n.length,Math.max(t+3,8))),i=r.reduce((e,t)=>e+t.weight,0),a=r.map(e=>({cluster:e,score:qr(e,i)})).sort((e,t)=>t.score-e.score),o=[];for(let{cluster:e}of a){if(o.length>=t)break;o.every(t=>re(t,e)>=Ur)&&o.push(e)}return o.map(e=>Jr(ne(e)))},Xr=async(e,t=5)=>{let n=await Rr(e);return n?Yr(n,t):[]},Zr=async(e,t=5)=>{let n=await Rr(e);return n?Lr(n,t):[]},Qr=Object.freeze({antialias:!1,depth:!1}),$r=e=>(t=>{if(e.current=t,t)return()=>{e.current=null;let n=t.paperShaderMount?.canvasElement;if(!n)return;let r=n.getContext(`webgl2`);queueMicrotask(()=>{!r||n.isConnected||r.isContextLost()||r.getExtension(`WEBGL_lose_context`)?.loseContext()})}}),ei=921600,ti=.12,ni=300,q=e=>Math.min(1,Math.max(0,e/255)),ri=e=>Math.min(2,Math.max(0,e)),ii=e=>Math.min(1,Math.max(0,e)),ai=(e,t,n)=>e+(t-e)*n,oi=(e,t,n,r,i)=>(q(e)*.22+q(t)*.18+q(n)*.22+q(r)*.28+q(i)*.1)**.55,si=(e,t,n)=>Math.max(n*.84,ii((e-t)*7)),ci=(e,t)=>ii(e*.42+t*.85),li=(e,t)=>Math.max(e,t),ui=(e,t,n)=>n?ci(e,t):ii(e),di=(e,t,n,r)=>ri(r?e*ti:ai(e,t,n)),fi=(e,t,n)=>{let r=e[0]??t.secondaryColor;if(n===`cover-only`){let t=e[1]??r,n=e[2]??t;return{ditheringBack:n,ditheringFront:r,mesh:[r,t,n,e[3]??r,e[4]??t,e[5]??n]}}let i=e[1]??t.primaryColor,a=e[2]??r,o=e[3]??i;return{ditheringBack:t.backgroundColor,ditheringFront:r,mesh:[r,i,a,o,t.backgroundColor,t.accentColor]}},pi=I.memo(({theme:e,coverUrl:t,audioPower:n,audioBands:r,staticMode:i,paused:a,tuning:o,blendMs:s=0,blendProgress:c})=>{let l=(0,I.useRef)(null),u=(0,I.useRef)(null),d=(0,I.useMemo)(()=>$r(l),[]),f=(0,I.useMemo)(()=>$r(u),[]),p=(0,I.useRef)(null),m=(0,I.useRef)(null),h=(0,I.useRef)(a),g=(0,I.useRef)(+!a),[_,v]=(0,I.useState)([]),y=o??Ge,b=y.displayMode!==`mesh`,x=y.displayMode!==`dithering`;h.current=a;let S=Dn();(0,I.useEffect)(()=>{let e=!0;return t?(Zr(t,6).then(t=>{e&&(v(t),S())}),()=>{e=!1}):(v([]),S(),()=>{e=!1})},[t,S]);let C=(0,I.useMemo)(()=>fi(_,e,y.colorSource),[_,e,y.colorSource]),w=Pn([e.backgroundColor,C.ditheringBack,C.ditheringFront,...C.mesh],s,c),[T,E,D]=w,O=(0,I.useMemo)(()=>({ditheringBack:E,ditheringFront:D,mesh:w.slice(3)}),[w,E,D]);return(0,I.useEffect)(()=>{let e=l.current?.paperShaderMount,t=u.current?.paperShaderMount;if(i){e?.setSpeed(0),t?.setSpeed(0);return}let a=0,o=new WeakMap,s=(e,t,n)=>{let r=o.get(e);r||(r={},o.set(e,r)),r[t]!==n&&(r[t]=n,e.style[t]=n)},c=0,d=0,f=0,_=0,v=0,b=0,S=null,C=(e,t)=>ai(di(e,t,_,!0),di(e,t,_,!1),g.current),w=e=>{a=requestAnimationFrame(w);let t=h.current,i=S===null?0:1-Math.exp((S-e)/ni);S=e,g.current=ai(g.current,+!t,i);let o=t?0:q(n.get()),T=t?0:q(r.bass.get()),E=t?0:oi(r.bass.get(),r.lowMid.get(),r.mid.get(),r.vocal.get(),r.treble.get()),D=t?0:q(Math.max(r.mid.get(),r.vocal.get()));c=ai(c,o,.12),d=ai(d,T,.16),f=ai(f,D,.13),b=y.enhancedBeatResponse?si(E,v,b):0,v=E;let O=!t&&lt()&&ut($e.latentPulse)>0?ci(E,li(Qe.get(),Xe.get())):ui(E,b,y.enhancedBeatResponse);_=ai(_,O,O>_?.42:.14);let k=l.current?.paperShaderMount,A=u.current?.paperShaderMount;if(k){let e=C(y.ditheringSpeed,y.ditheringAudioSpeed);k.setSpeed(e),Ce(k,{u_pxSize:Math.max(.5,y.ditheringSize-d*y.ditheringSize*.34)},e!==0)}if(A){let e=C(y.meshSpeed,y.meshAudioSpeed);A.setSpeed(e),Ce(A,{u_distortion:y.meshDistortion+c*.62,u_swirl:y.meshSwirl+f*.38},e!==0)}p.current&&(s(p.current,`opacity`,x?`${Math.min(1,y.ditheringOpacity+d*.25)}`:`1`),s(p.current,`transform`,`scale(${1.015+d*.025})`)),m.current&&(s(m.current,`filter`,`saturate(${1.04+f*.34}) brightness(${.94+c*.16})`),s(m.current,`transform`,`scale(${1.025+c*.018})`))};return a=requestAnimationFrame(w),()=>cancelAnimationFrame(a)},[r,n,x,i,y]),(0,L.jsxs)(`div`,{className:`absolute inset-0 z-0 overflow-hidden`,style:{backgroundColor:T,pointerEvents:`none`},children:[x&&(0,L.jsx)(`div`,{ref:m,className:`absolute inset-0`,style:{transform:`scale(1.025)`,transformOrigin:`center`},children:(0,L.jsx)(wr,{ref:f,width:`100%`,height:`100%`,colors:O.mesh,distortion:y.meshDistortion,swirl:y.meshSwirl,grainMixer:0,grainOverlay:.01,speed:i?0:y.meshSpeed,minPixelRatio:1,maxPixelCount:ei,webGlContextAttributes:Qr,style:{width:`100%`,height:`100%`}})}),b&&(0,L.jsx)(`div`,{ref:p,className:`absolute inset-0`,style:{mixBlendMode:x?`soft-light`:`normal`,opacity:x?y.ditheringOpacity:1,transform:`scale(1.015)`,transformOrigin:`center`},children:(0,L.jsx)(Tr,{ref:d,width:`100%`,height:`100%`,colorBack:O.ditheringBack,colorFront:O.ditheringFront,shape:`warp`,type:`4x4`,size:y.ditheringSize,speed:i?0:y.ditheringSpeed,minPixelRatio:1,maxPixelCount:ei,webGlContextAttributes:Qr,style:{width:`100%`,height:`100%`}})}),y.overlayEnabled&&y.overlayOpacity>0&&(0,L.jsx)(`div`,{className:`absolute inset-0`,style:{backgroundColor:T,opacity:y.overlayOpacity}})]})}),mi={id:`bg-latent`,titleKey:`options.latentBackgroundSettings`},hi={id:`bg-latent-dithering`,titleKey:`options.latentDitheringGroup`},gi={id:`bg-latent-mesh`,titleKey:`options.latentMeshGroup`},_i=e=>e.toFixed(1),vi=e=>e.toFixed(2),yi=({t:e,tuning:t,onTuningChange:n,onSliderPointerDown:r,onSliderCommit:i})=>{let a={onDragStart:r,onDragEnd:i};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsxs)(s,{def:mi,children:[(0,L.jsx)(c,{label:e(`options.latentDisplayMode`),children:(0,L.jsx)(y,{value:t.displayMode,options:[{value:`dithering`,label:e(`options.latentDisplayDithering`)},{value:`mesh`,label:e(`options.latentDisplayMesh`)},{value:`both`,label:e(`options.latentDisplayBoth`)}],onChange:e=>n?.({displayMode:e})})}),(0,L.jsx)(c,{label:e(`options.latentColorSource`),children:(0,L.jsx)(y,{value:t.colorSource,options:[{value:`cover-theme`,label:e(`options.latentColorSourceCoverTheme`)},{value:`cover-only`,label:e(`options.latentColorSourceCoverOnly`)}],onChange:e=>n?.({colorSource:e})})}),(0,L.jsx)(g,{label:e(`options.latentDynamicOnlyInPlayer`),note:e(`options.latentDynamicOnlyInPlayerDesc`),checked:t.dynamicOnlyInPlayer,onChange:e=>n?.({dynamicOnlyInPlayer:e})}),(0,L.jsx)(g,{label:e(`options.latentEnhancedBeatResponse`),note:e(`options.latentEnhancedBeatResponseDesc`),checked:t.enhancedBeatResponse,onChange:e=>n?.({enhancedBeatResponse:e})}),(0,L.jsx)(g,{label:e(`options.nomandBackgroundOverlay`),note:e(`options.nomandBackgroundOverlayDesc`),checked:t.overlayEnabled,onChange:e=>n?.({overlayEnabled:e})}),(0,L.jsx)(l,{when:t.overlayEnabled,children:(0,L.jsx)(v,{...a,sub:!0,label:e(`options.nomandBackgroundOverlayOpacity`),value:t.overlayOpacity,min:0,max:1,step:.05,format:_,onChange:e=>n?.({overlayOpacity:e})})})]}),(0,L.jsxs)(s,{def:hi,children:[(0,L.jsx)(v,{...a,label:e(`options.latentBaseSpeed`),value:t.ditheringSpeed,min:0,max:2,step:.1,format:_i,onChange:e=>n?.({ditheringSpeed:e})}),(0,L.jsx)(v,{...a,label:e(`options.latentAudioSpeed`),value:t.ditheringAudioSpeed,min:0,max:2,step:.1,format:_i,onChange:e=>n?.({ditheringAudioSpeed:e})}),(0,L.jsx)(v,{...a,label:e(`options.latentDitheringSize`),value:t.ditheringSize,min:.5,max:8,step:.25,format:vi,onChange:e=>n?.({ditheringSize:e})}),(0,L.jsx)(v,{...a,label:e(`options.latentDitheringOpacity`),value:t.ditheringOpacity,min:0,max:1,step:.05,format:_,onChange:e=>n?.({ditheringOpacity:e})})]}),(0,L.jsxs)(s,{def:gi,children:[(0,L.jsx)(v,{...a,label:e(`options.latentBaseSpeed`),value:t.meshSpeed,min:0,max:2,step:.1,format:_i,onChange:e=>n?.({meshSpeed:e})}),(0,L.jsx)(v,{...a,label:e(`options.latentAudioSpeed`),value:t.meshAudioSpeed,min:0,max:2,step:.1,format:_i,onChange:e=>n?.({meshAudioSpeed:e})}),(0,L.jsx)(v,{...a,label:e(`options.latentMeshDistortion`),value:t.meshDistortion,min:0,max:2,step:.05,format:vi,onChange:e=>n?.({meshDistortion:e})}),(0,L.jsx)(v,{...a,label:e(`options.latentMeshSwirl`),value:t.meshSwirl,min:0,max:1,step:.05,format:vi,onChange:e=>n?.({meshSwirl:e})})]})]})},bi=e({default:()=>Ti}),xi=[`dithering`,`mesh`,`both`],Si={dithering:`options.latentDisplayDithering`,mesh:`options.latentDisplayMesh`,both:`options.latentDisplayBoth`},Ci=[`cover-theme`,`cover-only`],wi={"cover-theme":`options.latentColorSourceCoverTheme`,"cover-only":`options.latentColorSourceCoverOnly`},Ti=tn({mode:`latent`,order:35,labelKey:`options.visualizerBackgroundModeLatent`,labelFallback:`Latent`,glyph:(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(`path`,{d:`M4.5 7.5h.01M9 7.5h.01M13.5 7.5h.01M18 7.5h.01`,strokeWidth:`2.2`,opacity:`0.55`}),(0,L.jsx)(`path`,{d:`M3 15c3-3.5 6-3.5 9 0s6 3.5 9 0`})]}),command:{title:`Background: Latent`,description:`Switch background to cover-colored audio-reactive shaders`,keywords:[`latent`,`latent background`,`shader background`,`隐现`,`隐现背景`,`音频响应背景`]},beatEffects:[{id:$e.latentPulse,nameKey:`options.beatEffect_latentPulse`,descKey:`options.beatEffect_latentPulseDesc`,source:`beats`,retired:!0}],render:({config:e,theme:t,coverUrl:n,audioPower:r,audioBands:i,staticMode:a,paused:o,blendMs:s,blendProgress:c})=>(0,L.jsx)(pi,{theme:t,coverUrl:n,audioPower:r,audioBands:i,staticMode:a,paused:o,tuning:e?.latent?.tuning,blendMs:s,blendProgress:c}),renderSettingsPanel:({config:e,actions:t,...n})=>(0,L.jsx)(yi,{...n,tuning:e?.latent?.tuning??Ge,onTuningChange:t?.latent?.onTuningChange}),renderQuickControls:({config:e,actions:t,t:n})=>{let r=e?.latent?.tuning??Ge,i=n(Si[r.displayMode]),a=n(wi[r.colorSource]);return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(Ee,{label:i,title:`${n(`options.latentDisplayMode`)}: ${i}`,onClick:()=>t?.latent?.onTuningChange?.({displayMode:ke(xi,r.displayMode)})}),(0,L.jsx)(Ee,{label:a,title:`${n(`options.latentColorSource`)}: ${a}`,onClick:()=>t?.latent?.onTuningChange?.({colorSource:ke(Ci,r.colorSource)})}),(0,L.jsx)(Te,{active:r.overlayEnabled,label:n(`options.nomandBackgroundOverlay`),onToggle:()=>t?.latent?.onTuningChange?.({overlayEnabled:!r.overlayEnabled}),children:(0,L.jsx)(Fe,{size:14})})]})},resetSettings:e=>e?.latent?.onResetTuning?.()});function Ei(){return(Ei=Object.assign||function(e){for(var t=1;t<arguments.length;t++){var n=arguments[t];for(var r in n)Object.prototype.hasOwnProperty.call(n,r)&&(e[r]=n[r])}return e}).apply(this,arguments)}function Di(e,t){if(e==null)return{};var n,r,i={},a=Object.keys(e);for(r=0;r<a.length;r++)t.indexOf(n=a[r])>=0||(i[n]=e[n]);return i}function Oi(e){var t=(0,I.useRef)(e),n=(0,I.useRef)(function(e){t.current&&t.current(e)});return t.current=e,n.current}var ki=function(e,t,n){return t===void 0&&(t=0),n===void 0&&(n=1),e>n?n:e<t?t:e},Ai=function(e){return`touches`in e},ji=function(e){return e&&e.ownerDocument.defaultView||self},Mi=function(e,t,n){var r=e.getBoundingClientRect(),i=Ai(t)?function(e,t){for(var n=0;n<e.length;n++)if(e[n].identifier===t)return e[n];return e[0]}(t.touches,n):t;return{left:ki((i.pageX-(r.left+ji(e).pageXOffset))/r.width),top:ki((i.pageY-(r.top+ji(e).pageYOffset))/r.height)}},Ni=function(e){!Ai(e)&&e.preventDefault()},Pi=I.memo(function(e){var t=e.onMove,n=e.onKey,r=e.onEnd,i=Di(e,[`onMove`,`onKey`,`onEnd`]),a=(0,I.useRef)(null),o=Oi(t),s=Oi(n),c=Oi(r),l=(0,I.useRef)(null),u=(0,I.useRef)(!1),d=(0,I.useMemo)(function(){var e=function(e){Ni(e),(Ai(e)?e.touches.length>0:e.buttons>0)&&a.current?o(Mi(a.current,e,l.current)):(n(!1),c())},t=function(){n(!1),c()};function n(n){var r=u.current,i=ji(a.current),o=n?i.addEventListener:i.removeEventListener;o(r?`touchmove`:`mousemove`,e),o(r?`touchend`:`mouseup`,t)}return[function(e){var t=e.nativeEvent,r=a.current;if(r&&(Ni(t),!function(e,t){return t&&!Ai(e)}(t,u.current)&&r)){if(Ai(t)){u.current=!0;var i=t.changedTouches||[];i.length&&(l.current=i[0].identifier)}r.focus(),o(Mi(r,t,l.current)),n(!0)}},function(e){var t=e.which||e.keyCode;t<37||t>40||(e.preventDefault(),s({left:t===39?.05:t===37?-.05:0,top:t===40?.05:t===38?-.05:0}))},function(e){var t=e.which||e.keyCode;t>=37&&t<=40&&c()},n]},[s,o,c]),f=d[0],p=d[1],m=d[2],h=d[3];return(0,I.useEffect)(function(){return h},[h]),I.createElement(`div`,Ei({},i,{onTouchStart:f,onMouseDown:f,className:`react-colorful__interactive`,ref:a,onKeyDown:p,onKeyUp:m,tabIndex:0,role:`slider`}))}),Fi=function(e){return e.filter(Boolean).join(` `)},Ii=function(e){var t=e.color,n=e.left,r=e.top,i=r===void 0?.5:r,a=Fi([`react-colorful__pointer`,e.className]);return I.createElement(`div`,{className:a,style:{top:100*i+`%`,left:100*n+`%`}},I.createElement(`div`,{className:`react-colorful__pointer-fill`,style:{backgroundColor:t}}))},J=function(e,t,n){return t===void 0&&(t=0),n===void 0&&(n=10**t),Math.round(n*e)/n},Li=function(e){return Gi(Ri(e))},Ri=function(e){return e[0]===`#`&&(e=e.substring(1)),e.length<6?{r:parseInt(e[0]+e[0],16),g:parseInt(e[1]+e[1],16),b:parseInt(e[2]+e[2],16),a:e.length===4?J(parseInt(e[3]+e[3],16)/255,2):1}:{r:parseInt(e.substring(0,2),16),g:parseInt(e.substring(2,4),16),b:parseInt(e.substring(4,6),16),a:e.length===8?J(parseInt(e.substring(6,8),16)/255,2):1}},zi=function(e){return Wi(Hi(e))},Bi=function(e){var t=e.s,n=e.v,r=e.a,i=(200-t)*n/100;return{h:J(e.h),s:J(i>0&&i<200?t*n/100/(i<=100?i:200-i)*100:0),l:J(i/2),a:J(r,2)}},Vi=function(e){var t=Bi(e);return`hsl(`+t.h+`, `+t.s+`%, `+t.l+`%)`},Hi=function(e){var t=e.h,n=e.s,r=e.v,i=e.a;t=t/360*6,n/=100,r/=100;var a=Math.floor(t),o=r*(1-n),s=r*(1-(t-a)*n),c=r*(1-(1-t+a)*n),l=a%6;return{r:J(255*[r,s,o,o,c,r][l]),g:J(255*[c,r,r,s,o,o][l]),b:J(255*[o,o,c,r,r,s][l]),a:J(i,2)}},Ui=function(e){var t=e.toString(16);return t.length<2?`0`+t:t},Wi=function(e){var t=e.r,n=e.g,r=e.b,i=e.a,a=i<1?Ui(J(255*i)):``;return`#`+Ui(t)+Ui(n)+Ui(r)+a},Gi=function(e){var t=e.r,n=e.g,r=e.b,i=e.a,a=Math.max(t,n,r),o=a-Math.min(t,n,r),s=o?a===t?(n-r)/o:a===n?2+(r-t)/o:4+(t-n)/o:0;return{h:60*(s<0?s+6:s),s:a?o/a*100:0,v:a/255*100,a:i}},Ki=I.memo(function(e){var t=e.hue,n=e.onChange,r=e.onChangeEnd,i=Fi([`react-colorful__hue`,e.className]);return I.createElement(`div`,{className:i},I.createElement(Pi,{onMove:function(e){n({h:360*e.left})},onKey:function(e){n({h:ki(t+360*e.left,0,360)})},onEnd:r,"aria-label":`Hue`,"aria-valuenow":J(t),"aria-valuemax":`360`,"aria-valuemin":`0`},I.createElement(Ii,{className:`react-colorful__hue-pointer`,left:t/360,color:Vi({h:t,s:100,v:100,a:1})})))}),qi=I.memo(function(e){var t=e.hsva,n=e.onChange,r=e.onChangeEnd,i={backgroundColor:Vi({h:t.h,s:100,v:100,a:1})};return I.createElement(`div`,{className:`react-colorful__saturation`,style:i},I.createElement(Pi,{onMove:function(e){n({s:100*e.left,v:100-100*e.top})},onKey:function(e){n({s:ki(t.s+100*e.left,0,100),v:ki(t.v-100*e.top,0,100)})},onEnd:r,"aria-label":`Color`,"aria-valuetext":`Saturation `+J(t.s)+`%, Brightness `+J(t.v)+`%`},I.createElement(Ii,{className:`react-colorful__saturation-pointer`,top:1-t.v/100,left:t.s/100,color:Vi(t)})))}),Ji=function(e,t){if(e===t)return!0;for(var n in e)if(e[n]!==t[n])return!1;return!0},Yi=function(e,t){return e.toLowerCase()===t.toLowerCase()||Ji(Ri(e),Ri(t))};function Xi(e,t,n,r){var i=Oi(n),a=Oi(r),o=(0,I.useState)(function(){return e.toHsva(t)}),s=o[0],c=o[1],l=(0,I.useRef)({color:t,hsva:s}),u=(0,I.useRef)(!1);return(0,I.useEffect)(function(){if(!e.equal(t,l.current.color)){var n=e.toHsva(t);l.current={hsva:n,color:t},c(n),u.current=!1}},[t,e]),(0,I.useEffect)(function(){var t;Ji(s,l.current.hsva)||e.equal(t=e.fromHsva(s),l.current.color)||(l.current={hsva:s,color:t},i(t),u.current=!0)},[s,e,i]),[s,(0,I.useCallback)(function(e){c(function(t){return Object.assign({},t,e)})},[]),(0,I.useCallback)(function(){u.current&&(u.current=!1,a(l.current.color))},[a])]}var Zi=typeof window<`u`?I.useLayoutEffect:I.useEffect,Qi=function(){return typeof __webpack_nonce__<`u`?__webpack_nonce__:void 0},$i=new WeakMap,ea=function(e){Zi(function(){var t=e.current;if(typeof document<`u`&&t){var n=t.getRootNode?t.getRootNode():t.ownerDocument,r=n&&(`head`in n||`host`in n)?n:t.ownerDocument;if(!$i.has(r)){var i=`head`in r?r.head:r,a=(i.ownerDocument||document).createElement(`style`);a.innerHTML=`.react-colorful{position:relative;display:flex;flex-direction:column;width:200px;height:200px;-webkit-user-select:none;-moz-user-select:none;-ms-user-select:none;user-select:none;cursor:default}.react-colorful__saturation{position:relative;flex-grow:1;border-color:transparent;border-bottom:12px solid #000;border-radius:8px 8px 0 0;background-image:linear-gradient(0deg,#000,transparent),linear-gradient(90deg,#fff,hsla(0,0%,100%,0))}.react-colorful__alpha-gradient,.react-colorful__pointer-fill{content:"";position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;border-radius:inherit}.react-colorful__alpha-gradient,.react-colorful__saturation{box-shadow:inset 0 0 0 1px rgba(0,0,0,.05)}.react-colorful__alpha,.react-colorful__hue{position:relative;height:24px}.react-colorful__hue{background:linear-gradient(90deg,red 0,#ff0 17%,#0f0 33%,#0ff 50%,#00f 67%,#f0f 83%,red)}.react-colorful__last-control{border-radius:0 0 8px 8px}.react-colorful__interactive{position:absolute;left:0;top:0;right:0;bottom:0;border-radius:inherit;outline:none;touch-action:none}.react-colorful__pointer{position:absolute;z-index:1;box-sizing:border-box;width:28px;height:28px;transform:translate(-50%,-50%);background-color:#fff;border:2px solid #fff;border-radius:50%;box-shadow:0 2px 4px rgba(0,0,0,.2)}.react-colorful__interactive:focus .react-colorful__pointer{transform:translate(-50%,-50%) scale(1.1)}.react-colorful__alpha,.react-colorful__alpha-pointer{background-color:#fff;background-image:url('data:image/svg+xml;charset=utf-8,<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill-opacity=".05"><path d="M8 0h8v8H8zM0 8h8v8H0z"/></svg>')}.react-colorful__saturation-pointer{z-index:3}.react-colorful__hue-pointer{z-index:2}`;var o=Qi();o&&a.setAttribute(`nonce`,o),$i.set(r,a),i.appendChild(a)}}},[])},ta=function(e){var t=e.className,n=e.colorModel,r=e.color,i=r===void 0?n.defaultColor:r,a=e.onChange,o=e.onChangeEnd,s=Di(e,[`className`,`colorModel`,`color`,`onChange`,`onChangeEnd`]),c=(0,I.useRef)(null);ea(c);var l=Xi(n,i,a,o),u=l[0],d=l[1],f=l[2],p=Fi([`react-colorful`,t]);return I.createElement(`div`,Ei({},s,{ref:c,className:p}),I.createElement(qi,{hsva:u,onChange:d,onChangeEnd:f}),I.createElement(Ki,{hue:u.h,onChange:d,onChangeEnd:f,className:`react-colorful__last-control`}))},na={defaultColor:`000`,toHsva:Li,fromHsva:function(e){return zi({h:e.h,s:e.s,v:e.v,a:1})},equal:Yi},ra=function(e){return I.createElement(ta,Ei({},e,{colorModel:na}))},ia={id:`bg-monet-source`,titleKey:`options.monetGroupBackgroundSource`},aa={id:`bg-monet-layout`,titleKey:`options.monetGroupLayoutPosition`},oa={id:`bg-monet-filters`,titleKey:`options.monetGroupFiltersPostProcessing`},sa={id:`bg-monet-tint`,titleKey:`options.monetGroupColorTintWash`},ca=(e,t,n,r)=>Number.isFinite(e)?Math.min(n,Math.max(t,e)):r,la=e=>{let t=e.trim().replace(/^#/,``);return/^[0-9a-fA-F]{6}$/.test(t)?`#${t.toLowerCase()}`:null},ua=e=>(0,L.jsx)(`span`,{className:`absolute inset-0`,style:{backgroundImage:e===`full-overlay`?`linear-gradient(var(--st-t3), var(--st-t3))`:`linear-gradient(90deg, var(--st-t3) 30%, transparent 62%)`}}),da=({t:e,tuning:t=P,onTuningChange:n,monetBackgroundImage:r,onUploadMonetBackgroundImage:i,onClearMonetBackgroundImage:a,isLoadingMonetBackgroundImage:o=!1,onSliderPointerDown:u,onSliderCommit:f})=>{let p=(0,I.useRef)(null),[m,x]=(0,I.useState)(null),S={backgroundSource:t.backgroundSource??P.backgroundSource,backgroundLayout:t.backgroundLayout??P.backgroundLayout,backgroundBlurPx:ca(t.backgroundBlurPx??P.backgroundBlurPx,0,60,P.backgroundBlurPx),backgroundOverlayOpacity:ca(t.backgroundOverlayOpacity??P.backgroundOverlayOpacity,0,1,P.backgroundOverlayOpacity),backgroundGrayscale:ca(t.backgroundGrayscale??P.backgroundGrayscale,0,1,P.backgroundGrayscale),backgroundSaturation:ca(t.backgroundSaturation??P.backgroundSaturation,0,2,P.backgroundSaturation),backgroundWash:ca(t.backgroundWash??P.backgroundWash,0,1,P.backgroundWash),backgroundHalfPaneOffsetX:ca(t.backgroundHalfPaneOffsetX??P.backgroundHalfPaneOffsetX,-40,40,P.backgroundHalfPaneOffsetX),backgroundWashColorMode:t.backgroundWashColorMode??P.backgroundWashColorMode,backgroundWashCustomColor:la(t.backgroundWashCustomColor)??P.backgroundWashCustomColor,backgroundDriftEnabled:t.backgroundDriftEnabled??P.backgroundDriftEnabled,backgroundDriftStrength:ca(t.backgroundDriftStrength??P.backgroundDriftStrength,0,1,P.backgroundDriftStrength),backgroundStreaksEnabled:t.backgroundStreaksEnabled??P.backgroundStreaksEnabled},C={onDragStart:u,onDragEnd:f},w=async t=>{let r=Array.from(t.target.files??[]);if(t.target.value=``,x(null),!r.length||!i)return;let a=await i(r);a.ok?(n?.({backgroundSource:`uploaded-global`}),x(r[0].name)):x(a.error||e(`options.monetUploadBackground`))};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsxs)(s,{def:ia,children:[(0,L.jsx)(c,{label:e(`options.monetBackgroundSource`),children:(0,L.jsx)(y,{value:S.backgroundSource,options:[{value:`cover-derived`,label:e(`options.monetBackgroundSourceCover`)},{value:`uploaded-global`,label:e(`options.monetBackgroundSourceUploaded`),disabled:!r&&!o}],onChange:e=>n?.({backgroundSource:e})})}),(0,L.jsxs)(c,{label:e(`options.monetUploadBackground`),hint:m||r?.name||`-`,children:[(0,L.jsx)(d,{icon:Pe,onClick:()=>p.current?.click(),disabled:o||!i,children:e(`options.monetUploadBackground`)}),(0,L.jsx)(d,{icon:ze,onClick:()=>void a?.(),disabled:!r||!a,children:e(`options.monetClearBackground`)}),(0,L.jsx)(`input`,{ref:p,type:`file`,accept:`.png,.jpg,.jpeg,.gif,.webp,.svg,image/*`,className:`hidden`,onChange:e=>void w(e)})]})]}),(0,L.jsxs)(s,{def:aa,children:[(0,L.jsx)(c,{label:e(`options.monetBackgroundLayout`),below:(0,L.jsx)(b,{className:`-mx-4`,columns:4,label:e(`options.monetBackgroundLayout`),value:S.backgroundLayout,options:[{value:`half-pane-gradient`,label:e(`options.monetLayoutHalfPane`)},{value:`full-overlay`,label:e(`options.monetLayoutFullOverlay`)}],picture:ua,onChange:e=>n?.({backgroundLayout:e})})}),(0,L.jsx)(l,{when:S.backgroundLayout===`half-pane-gradient`,children:(0,L.jsx)(v,{...C,sub:!0,label:e(`options.monetHalfPaneOffsetX`),value:S.backgroundHalfPaneOffsetX,min:-40,max:40,step:2,format:e=>`${Math.round(e)}%`,onChange:e=>n?.({backgroundHalfPaneOffsetX:e})})}),(0,L.jsx)(g,{label:e(`options.monetBackgroundDriftEnabled`),note:e(`options.monetBackgroundDriftEnabledDesc`),checked:S.backgroundDriftEnabled,onChange:e=>n?.({backgroundDriftEnabled:e})}),(0,L.jsx)(l,{when:S.backgroundDriftEnabled,children:(0,L.jsx)(v,{...C,sub:!0,label:e(`options.monetBackgroundDriftStrength`),value:S.backgroundDriftStrength,min:0,max:1,step:.05,format:_,onChange:e=>n?.({backgroundDriftStrength:e})})})]}),(0,L.jsxs)(s,{def:oa,children:[(0,L.jsx)(v,{...C,label:e(`options.monetBackgroundBlur`),value:S.backgroundBlurPx,min:0,max:60,step:2,format:e=>`${Math.round(e)}px`,onChange:e=>n?.({backgroundBlurPx:e})}),(0,L.jsx)(v,{...C,label:e(`options.monetBackgroundSaturation`),value:S.backgroundSaturation,min:0,max:2,step:.05,format:_,onChange:e=>n?.({backgroundSaturation:e})}),(0,L.jsx)(v,{...C,label:e(`options.monetBackgroundGrayscale`),value:S.backgroundGrayscale,min:0,max:1,step:.02,format:_,onChange:e=>n?.({backgroundGrayscale:e})})]}),(0,L.jsxs)(s,{def:sa,children:[(0,L.jsx)(v,{...C,label:e(`options.monetBackgroundOverlayOpacity`),value:S.backgroundOverlayOpacity,min:0,max:1,step:.02,format:_,onChange:e=>n?.({backgroundOverlayOpacity:e})}),(0,L.jsx)(v,{...C,label:e(`options.monetBackgroundWash`),value:S.backgroundWash,min:0,max:1,step:.02,format:_,onChange:e=>n?.({backgroundWash:e})}),(0,L.jsx)(g,{label:e(`options.monetBackgroundStreaksEnabled`),note:e(`options.monetBackgroundStreaksEnabledDesc`),checked:S.backgroundStreaksEnabled,onChange:e=>n?.({backgroundStreaksEnabled:e})}),(0,L.jsx)(c,{label:e(`options.monetBackgroundWashColorMode`),children:(0,L.jsx)(y,{value:S.backgroundWashColorMode,options:[{value:`theme`,label:e(`options.monetBackgroundWashTheme`)},{value:`custom`,label:e(`options.monetBackgroundWashCustom`)}],onChange:e=>n?.({backgroundWashColorMode:e})})}),(0,L.jsx)(l,{when:S.backgroundWashColorMode===`custom`,children:(0,L.jsxs)(c,{sub:!0,label:e(`options.monetBackgroundWashCustomColor`),below:(0,L.jsx)(ra,{color:S.backgroundWashCustomColor,onChange:e=>n?.({backgroundWashCustomColor:e}),style:{width:`100%`,height:180}}),children:[(0,L.jsx)(`span`,{className:`h-4 w-4 rounded-full shadow-[0_0_0_1px_var(--st-line)]`,style:{backgroundColor:S.backgroundWashCustomColor}}),(0,L.jsx)(h,{children:S.backgroundWashCustomColor.toUpperCase()})]})})]})]})},fa=new Map,pa=(e,t,n)=>Math.min(n,Math.max(t,e)),ma=({coverUrl:e,monetBackgroundImage:t,tuning:n})=>n.backgroundSource===`uploaded-global`?t?.url??e??null:e??t?.url??null,ha=async e=>{let t=new Image;!e.startsWith(`blob:`)&&!e.startsWith(`data:`)&&(t.crossOrigin=`anonymous`),t.decoding=`async`;let n=new Promise((n,r)=>{t.onload=()=>n(),t.onerror=()=>r(Error(`Failed to load image: ${e}`))});t.src=e;try{await t.decode()}catch{await n}return t},ga=({coverUrl:e,monetBackgroundImage:t,theme:n,tuning:r})=>JSON.stringify({sourceUrl:ma({coverUrl:e,monetBackgroundImage:t,tuning:r}),uploadedId:r.backgroundSource===`uploaded-global`?t?.id??null:null,theme:{backgroundColor:n.backgroundColor,primaryColor:n.primaryColor,accentColor:n.accentColor},tuning:{backgroundSource:r.backgroundSource,backgroundBlurPx:r.backgroundBlurPx,backgroundOverlayOpacity:r.backgroundOverlayOpacity,backgroundGrayscale:r.backgroundGrayscale,backgroundSaturation:r.backgroundSaturation,backgroundWash:r.backgroundWash,backgroundWashColorMode:r.backgroundWashColorMode,backgroundWashCustomColor:r.backgroundWashCustomColor,backgroundStreaksEnabled:r.backgroundStreaksEnabled}}),_a=null,va=()=>{if(_a!==null)return _a;if(typeof document>`u`)return!1;try{let e=document.createElement(`canvas`);e.width=2,e.height=2;let t=e.getContext(`2d`);return!t||typeof t.filter!=`string`?(_a=!1,!1):(t.fillStyle=`#000000`,t.fillRect(0,0,2,2),t.filter=`blur(1px)`,t.fillStyle=`#ffffff`,t.fillRect(0,0,1,1),_a=t.getImageData(1,1,1,1).data[0]>0,_a)}catch{return _a=!1,!1}},ya=null,ba=0,xa=null,Sa=[],Ca=()=>{for(;!xa&&Sa.length>0;){let e=Sa.shift();if(!e.wanted()){e.request.image.close(),e.settle(void 0);continue}let t=ba+=1;xa={...e,id:t};try{Ta().postMessage({...e.request,id:t},{transfer:[e.request.image]})}catch{xa=null,e.request.image.close(),e.settle(null)}}},wa=e=>{let t=xa;xa=null,t?.settle(e),Ca()},Ta=()=>{if(ya)return ya;let e=new Worker(new URL(`/immersive/assets/monetBackground.worker-BdbhyxNv.js`,``+import.meta.url),{type:`module`});return e.onmessage=e=>{e.data.id===xa?.id&&(`error`in e.data&&console.warn(`[MonetBackground] The worker could not paint the picture:`,e.data.error),wa(`picture`in e.data?e.data.picture:null))},e.onerror=()=>{e.terminate(),ya=null,wa(null)},ya=e,e},Ea=(e,t)=>new Promise(n=>{Sa.push({request:e,wanted:t,settle:n}),Ca()}),Da=async({coverUrl:e,monetBackgroundImage:t,theme:n,tuning:r},i)=>{let a=ma({coverUrl:e,monetBackgroundImage:t,tuning:r});if(!a)return null;let o=await Ea({image:await createImageBitmap(await ha(a)),colors:{backgroundColor:n.backgroundColor,primaryColor:n.primaryColor,accentColor:n.accentColor},tuning:r,blurPx:va()?pa(r.backgroundBlurPx,0,60):null},i);if(!o)return o;let s=URL.createObjectURL(o),c=new Image;c.src=s;try{await c.decode()}catch(e){throw URL.revokeObjectURL(s),e}return s},Oa=e=>{let t=ga(e),n=fa.get(t);if(!n){let r={url:Promise.resolve(null),holders:0},i=()=>r.holders>0||(fa.get(t)===r&&fa.delete(t),!1),a=()=>{fa.get(t)===r&&fa.delete(t)};r.url=Da(e,i).then(e=>(e===null&&a(),e??null),e=>(console.warn(`[MonetBackground] The picture could not be made:`,e),a(),null)),fa.set(t,r),n=r}let r=n;r.holders+=1;let i=!1;return{url:r.url,release:()=>{i||(i=!0,--r.holders)}}},ka=240,Aa=76,ja=156,Ma=3.4,Na=.035,Pa=.01,Fa=12.9898,Ia=78.233,La=39.425,Ra=(e,t)=>(e%t+t)%t,za=(e,t)=>{let n=Math.sin(e*127.1+t*311.7)*43758.5453;return n-Math.floor(n)},Ba=e=>e*e*(3-2*e),Va=(e,t,n)=>{let r=Math.floor(e),i=za(Ra(r,t),n);return i+(za(Ra(r+1,t),n)-i)*Ba(e-r)},Ha=(e,t)=>{let n=Va(e,Aa,t),r=Va(e*2,152,t+17.31);return(n*.68+r*.32)*2-1},Ua=e=>{let t=e.reduce((e,t)=>Math.max(e,Math.abs(t)),0);return t>0?e.map(e=>e/t):e},Wa=e=>{let t=Math.min(1,Math.max(0,e)),n=Ma*t,r=1+n/100*2+Pa,i=Na*t,a=[],o=[],s=[];for(let e=0;e<=ja;e+=1){let t=Aa*e/ja;a.push(Ha(t,Fa)),o.push(Ha(t,Ia)),s.push(Ha(t,La))}let c=Ua(a),l=Ua(o),u=Ua(s);return{keyframes:c.map((e,t)=>({transform:`translate3d(${(e*n).toFixed(4)}%, ${(l[t]*n).toFixed(4)}%, 0) scale(${(r+i*((u[t]+1)/2)).toFixed(5)})`})),durationMs:ka*1e3,maxTravelPercent:n,minScale:r}},Ga=180,Ka=(e,t,n)=>Math.min(n,Math.max(t,e)),qa=(e,t,n,r)=>{(0,I.useEffect)(()=>{let i=e.current;if(!i||!t||n<=0||typeof i.animate!=`function`||r)return;let a=Wa(n),o=i.animate(a.keyframes,{duration:a.durationMs,iterations:1/0,easing:`linear`});return()=>o.cancel()},[t,e,n,r])},Ja=(e,t,n)=>n.backgroundSource===`uploaded-global`?t?.url??e??null:e??t?.url??null,Ya=({coverUrl:e,monetBackgroundImage:t,theme:n,isDaylight:r=!1,tuning:i=P,transparentBackground:a=!1,staticMode:o=!1})=>{let[s,c]=(0,I.useState)(null),[l,d]=(0,I.useState)(!1),f=Ja(e,t,i),p=Dn(),[m,h]=(0,I.useState)(null),g=(0,I.useRef)(null),_=(0,I.useMemo)(()=>`linear-gradient(135deg, ${F(n.accentColor,.22)}, ${F(n.backgroundColor,.96)} 50%, ${F(n.primaryColor,.18)})`,[n]),v=(0,I.useMemo)(()=>`linear-gradient(90deg, ${F(n.backgroundColor,.18)} 0%, ${F(n.backgroundColor,.32)} 34%, ${F(n.backgroundColor,.66)} 70%, ${F(n.backgroundColor,.82)} 100%)`,[n]),y=(0,I.useMemo)(()=>ga({coverUrl:e,monetBackgroundImage:t,theme:n,tuning:i}),[e,t,n,i]);(0,I.useEffect)(()=>{let r=!1,o;if(!f||a)return c(null),d(!1),p(),()=>{r=!0};d(!0);let s={coverUrl:e,monetBackgroundImage:t,theme:n,tuning:i},l=f===g.current?null:Oa(s),u=null;return o=window.setTimeout(()=>{u=Oa(s),u.url.then(e=>{r||(c(t=>t===e?t:e),d(!1),g.current=f,e&&h(t=>t??e),p())})},Ga),()=>{r=!0,o!==void 0&&window.clearTimeout(o),l?.release(),u?.release()}},[y,f,a,p]);let b=(0,I.useRef)(null),x=Ka(i.backgroundDriftStrength??0,0,1),S=!!i.backgroundDriftEnabled&&!o&&x>0;qa(b,S,x,ae(`monetBackground`));let C=(0,I.useMemo)(()=>S?{willChange:`transform`}:void 0,[S]),w=(0,I.useMemo)(()=>va(),[])?0:i.backgroundBlurPx,T=(0,I.useMemo)(()=>w<=0?{}:{filter:`blur(${w}px)`,WebkitFilter:`blur(${w}px)`,transform:`scale(1.1) translateZ(0)`},[w]);if(a)return null;let E=s?`url(${s})`:f?`linear-gradient(135deg, ${F(n.accentColor,.2)}, ${F(n.backgroundColor,.78)}), url(${f})`:_,D=l?{[pn]:``}:{},O=s||f||`fallback`,k=O!==m&&{opacity:0};if(i.backgroundLayout===`full-overlay`)return(0,L.jsxs)(`div`,{className:`absolute inset-0 z-0 overflow-hidden`,...D,children:[(0,L.jsx)(`div`,{ref:b,className:`absolute inset-0`,style:C,children:(0,L.jsx)(u,{initial:!1,children:(0,L.jsx)(j.div,{initial:k,animate:{opacity:1},exit:{opacity:0},transition:{duration:.8,ease:`easeInOut`},className:`absolute inset-0`,style:{backgroundColor:n.backgroundColor,backgroundImage:E,backgroundSize:`cover`,backgroundPosition:`center`,...T}},O)})}),(0,L.jsx)(`div`,{className:`absolute inset-0`,style:{background:v}})]});let A=(r?.7:.3)+Ka(i.backgroundOverlayOpacity,0,1)*.16,ee=Ka(50+i.backgroundHalfPaneOffsetX,10,90);return(0,L.jsxs)(`div`,{className:`absolute inset-0 z-0 overflow-hidden`,...D,children:[(0,L.jsx)(`div`,{className:`absolute inset-0`,style:{backgroundColor:n.backgroundColor,backgroundImage:_}}),(0,L.jsx)(u,{initial:!1,children:s||f?(0,L.jsx)(`div`,{className:`absolute inset-y-0 left-0 w-[72%] sm:w-[68%] lg:w-[60%] overflow-hidden`,style:{WebkitMaskImage:`linear-gradient(90deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.94) 48%, rgba(0,0,0,0.46) 74%, rgba(0,0,0,0) 100%)`,maskImage:`linear-gradient(90deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.94) 48%, rgba(0,0,0,0.46) 74%, rgba(0,0,0,0) 100%)`},children:(0,L.jsx)(`div`,{ref:b,className:`absolute inset-0`,style:C,children:(0,L.jsx)(j.div,{initial:k,animate:{opacity:A},exit:{opacity:0},transition:{duration:.8,ease:`easeInOut`},className:`absolute inset-0`,style:{backgroundImage:E,backgroundRepeat:`no-repeat`,backgroundSize:`cover`,backgroundPosition:`${ee}% center`,...T}},O)})}):null}),(0,L.jsx)(`div`,{className:`absolute inset-0`,style:{background:`linear-gradient(90deg, ${F(n.backgroundColor,.14)} 0%, ${F(n.backgroundColor,.28)} 28%, ${F(n.backgroundColor,.62)} 64%, ${F(n.backgroundColor,.86)} 100%)`}}),(0,L.jsx)(`div`,{className:`absolute inset-0`,style:{backgroundImage:`radial-gradient(circle at 18% 34%, ${F(n.accentColor,.18)}, transparent 36%)`,backgroundSize:`cover`,backgroundPosition:`center`}}),(0,L.jsx)(`div`,{className:`absolute inset-0`,style:{background:v}})]})},Xa=e({default:()=>$a}),Za={"cover-derived":`options.monetBackgroundSourceCover`,"uploaded-global":`options.monetBackgroundSourceUploaded`},Qa=e=>e&&Kt(e),$a=tn({mode:`monet`,order:20,labelKey:`options.visualizerBackgroundModeMonet`,labelFallback:`Monet`,glyph:(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(`rect`,{x:`3.5`,y:`4.5`,width:`17`,height:`15`,rx:`2`}),(0,L.jsx)(`path`,{d:`M20.5 8.5L8 19.5`,opacity:`0.55`})]}),song:({config:e,coverUrl:t})=>[Ja(Qa(t),e?.customImage,e?.monet?.tuning??P)],render:({config:e,coverUrl:t,theme:n,isDaylight:r,staticMode:i})=>(0,L.jsx)(Ya,{coverUrl:Qa(t),monetBackgroundImage:e?.customImage,theme:n,isDaylight:r,tuning:e?.monet?.tuning,transparentBackground:e?.transparent,staticMode:i}),renderSettingsPanel:({config:e,actions:t,t:n,onSliderPointerDown:r,onSliderCommit:i})=>(0,L.jsx)(da,{t:n,tuning:e?.monet?.tuning??P,onTuningChange:t?.monet?.onTuningChange,monetBackgroundImage:e?.customImage,onUploadMonetBackgroundImage:t?.customImage?.onUpload,onClearMonetBackgroundImage:t?.customImage?.onClear,isLoadingMonetBackgroundImage:t?.customImage?.isLoading,onSliderPointerDown:r,onSliderCommit:i}),renderQuickControls:({config:e,actions:t,t:n})=>{let r=e?.monet?.tuning??P,i=r.backgroundLayout===`full-overlay`,a=n(i?`options.monetLayoutFullOverlay`:`options.monetLayoutHalfPane`),o=e=>t?.monet?.onTuningChange?.(e),s=r.backgroundSource,c=n(Za[s]),l=!!e?.customImage;return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(Ee,{label:a,title:`${n(`options.monetBackgroundLayout`)}: ${a}`,onClick:()=>o({backgroundLayout:i?`half-pane-gradient`:`full-overlay`})}),(0,L.jsx)(Ee,{label:c,title:`${n(`options.monetBackgroundSource`)}: ${c}`,disabled:!l&&s===`cover-derived`,onClick:()=>o({backgroundSource:l&&s===`cover-derived`?`uploaded-global`:`cover-derived`})}),(0,L.jsx)(Te,{active:r.backgroundStreaksEnabled,label:n(`options.monetBackgroundStreaksEnabled`),onToggle:()=>o({backgroundStreaksEnabled:!r.backgroundStreaksEnabled}),children:(0,L.jsx)(Me,{size:14})}),(0,L.jsx)(Te,{active:r.backgroundDriftEnabled,label:n(`options.monetBackgroundDriftEnabled`),onToggle:()=>o({backgroundDriftEnabled:!r.backgroundDriftEnabled}),children:(0,L.jsx)(Ve,{size:14})})]})},resetSettings:e=>e?.monet?.onResetTuning?.()}),eo=1.8,to=.01,no=16/9,ro={fiberSize:.2,crumples:.35,crumpleSize:.35,folds:.65,foldCount:5,drops:.2,seed:5.8},io={perspective:.4,count:20,focusCenter:.55,focusEdges:.8,swirl:.08,lensCircle:.1},ao=e=>Math.min(1,Math.max(0,e)),oo=e=>Math.min(eo,Math.max(1,e)),so=e=>e<=1?1:oo(e+to),co=e=>so(1/(1-2*Math.min(Math.max(e,0),.45))),lo=(e,t,n)=>n&&!t?!e:e,uo=(e,t,n)=>lo(!e,t,n),fo=(e,t)=>{let{folds:n,crumples:r,drops:i}=ro;return co(.02*(2*n+1.5*r+.2*i+.75*ao(e)+.1*ao(t)))},po=(e,t)=>{let n=.5*Math.hypot(no,1),r=ao(t),i=.7*r**(1.3+2.7*r)*(1-io.focusEdges),a=Math.max(.35,1-i/n);if(e<=0)return so(1/a);let o=Math.min(e,1)*1.4,s=e=>{let t=2*n/e;return Math.tan(t*o)/Math.tan(o)/t},c=Math.max(1,2*n*o/1.45);if(c>=eo||s(eo)>eo*a)return eo;if(c===1&&s(1)<=a)return so(1/a);let l=eo;for(let e=0;e<32;e+=1){let e=(c+l)/2;s(e)>e*a?c=e:l=e}return so(l)},mo=` .:-+=o*#@`,ho={" ":[`.....`,`.....`,`.....`,`.....`,`.....`,`.....`,`.....`],".":[`.....`,`.....`,`.....`,`.....`,`.....`,`..#..`,`.....`],":":[`.....`,`.....`,`..#..`,`.....`,`.....`,`..#..`,`.....`],"-":[`.....`,`.....`,`.....`,`.###.`,`.....`,`.....`,`.....`],"+":[`.....`,`.....`,`..#..`,`.###.`,`..#..`,`.....`,`.....`],"=":[`.....`,`.....`,`.###.`,`.....`,`.###.`,`.....`,`.....`],o:[`.....`,`.....`,`..##.`,`.#..#`,`.#..#`,`..##.`,`.....`],"*":[`.....`,`..#..`,`#.#.#`,`.###.`,`#.#.#`,`..#..`,`.....`],"#":[`.....`,`.#.#.`,`#####`,`.#.#.`,`#####`,`.#.#.`,`.....`],"@":[`..##.`,`.#..#`,`.#.##`,`.#.##`,`.#...`,`..###`,`.....`]},go=[[`.....`,`...#.`,`...#.`,`..#..`,`.#...`,`.#...`,`.....`],[`.....`,`..#..`,`..#..`,`..#..`,`..#..`,`..#..`,`.....`],[`.....`,`.#...`,`.#...`,`..#..`,`...#.`,`...#.`,`.....`]],_o=mo.indexOf(`-`),vo=10+go.length,yo=e=>e.join(``).split(`#`).length-1,bo=()=>[...Array.from(mo,e=>ho[e].slice().reverse()),...go.map(e=>e.slice().reverse())],xo=null,So=()=>{if(xo)return xo;let e=bo(),t=5*e.length,n=new Uint8Array(t*7);return e.forEach((e,r)=>{for(let i=0;i<7;i++)for(let a=0;a<5;a++)e[i][a]===`#`&&(n[i*t+r*5+a]=255)}),xo={data:n,width:t,height:7,covers:Float32Array.from(e,e=>yo(e)/35)},xo},Co=35,wo=`#version 300 es
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`,To=`#version 300 es
precision highp float;
uniform sampler2D tImg, tMap;
uniform vec2 uRes, uCoverScale, uWind;
uniform float uT, uMotion, uLight, uImgLod;
out vec4 outColor;
const float TAU = 6.28318530718;
const float PI = 3.14159265359;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// Value noise repeating every per lattice cells, so shifting it by whole periods over one loop
// brings it back to the start. Only the drift axis needs to wrap.
float pnoise(vec2 p, vec2 per) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(mod(i, per)), hash(mod(i + vec2(1, 0), per)), u.x),
               mix(hash(mod(i + vec2(0, 1), per)), hash(mod(i + vec2(1, 1), per)), u.x), u.y);
}
float pfbm(vec2 p, vec2 per) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * pnoise(p, per); p *= 2.0; per *= 2.0; a *= 0.5; }
    return s / 0.9375;
}
vec3 toLin(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
vec2 imgUv(vec2 uv) { return (uv - 0.5) * uCoverScale + 0.5; }
vec2 isoOf(vec2 uv) { return vec2(uv.x * uRes.x / uRes.y, uv.y); }
vec2 windFrame(vec2 q) { return vec2(dot(q, uWind), dot(q, vec2(-uWind.y, uWind.x))); }

// The sun swings around the light already in the picture.
vec3 sunDir() {
    float az = uLight + 0.7 * sin(TAU * uT) + 0.15 * sin(TAU * 2.0 * uT + 1.3);
    float el = 0.8 + 0.25 * sin(TAU * uT + 2.1);
    return normalize(vec3(cos(az), sin(az), el));
}
// Light breaking through drifting cloud gaps.
float sunPool(vec2 rq) { return smoothstep(0.32, 0.72, pfbm(rq * 1.3 + vec2(0.0, 5.1) - vec2(2.0 * uT, 0.0), vec2(2.0, 1000.0))); }
// Relights the hills: normals from the ridge and clump heights, against how the picture was lit.
float relight(vec2 uv) {
    vec2 px = 1.5 / vec2(textureSize(tMap, 0));
    vec4 l = texture(tMap, uv - vec2(px.x, 0.0)), r = texture(tMap, uv + vec2(px.x, 0.0));
    vec4 d = texture(tMap, uv - vec2(0.0, px.y)), u = texture(tMap, uv + vec2(0.0, px.y));
    vec3 N = normalize(vec3((l.r - r.r) * 7.0 + (l.g - r.g) * 2.5, (d.r - u.r) * 7.0 + (d.g - u.g) * 2.5, 1.0));
    vec3 L0 = normalize(vec3(cos(uLight), sin(uLight), 0.75));
    return clamp((0.3 + max(dot(N, sunDir()), 0.0)) / (0.3 + max(dot(N, L0), 0.0)), 0.5, 2.0);
}

void main() {
    vec2 cell = floor(gl_FragCoord.xy);
    vec2 cellPx = vec2(5.0, 7.0);
    vec2 centre = (cell + 0.5) * cellPx / uRes;
    vec4 m = texture(tMap, imgUv(centre));

    // Texture direction, signed downwind; where the picture has no clear direction, the wind's
    // with a little scatter.
    vec2 sv = m.ba * 2.0 - 1.0;
    float coh = length(sv);
    float windAng = atan(uWind.y, uWind.x);
    float th = 0.5 * atan(sv.y, sv.x);
    vec2 d = vec2(cos(th), sin(th));
    if (dot(d, uWind) < 0.0) d = -d;
    float combed = coh > 1e-4 ? atan(d.y, d.x) : windAng;
    float seed = hash(cell + 17.0);
    float base = mix(windAng + (seed - 0.5) * 0.9, combed, smoothstep(0.04, 0.3, coh));

    // The school: a broad turning wave sweeps downwind, sub-schools drift through it and turn at
    // their own moments, the whole field leans, and each cell adds a small motion of its own.
    vec2 rq = windFrame(isoOf(centre));
    float sub = pfbm(rq * 2.2 - vec2(8.0 * uT, 0.0), vec2(4.0, 1000.0)) * 2.0 - 1.0;
    float lean = 0.3 * sin(TAU * uT);
    float gust = smoothstep(0.25, 0.9, (0.5 + 0.5 * sin(TAU * 1.6 * rq.x - TAU * 3.0 * uT))
                 * (0.5 + 0.9 * pfbm(rq * 4.0 - vec2(8.0 * uT, 0.0), vec2(8.0, 1000.0))));
    float own = 0.12 * sin(TAU * 6.0 * uT + seed * TAU) + 0.06 * sin(TAU * 9.0 * uT + seed * TAU * 1.7);
    float wave = sin(TAU * (1.25 * rq.x + 0.3 * rq.y) - TAU * 3.0 * (uT - 0.03) + 2.0 * sub);
    float heading = 0.62 * wave + 0.38 * sub + lean;
    float bend = clamp(heading * (1.05 + 0.6 * gust) + own, -1.45, 1.45) * uMotion;
    float ang = base + 0.55 * bend;

    // The cell takes its colour from where the bent strand's tip has swung to.
    vec2 sway = (vec2(cos(ang), sin(ang)) - vec2(cos(base), sin(base))) * 9.0;
    vec3 sum = vec3(0.0), mx = vec3(0.0);
    for (int y = 0; y < 7; y++) for (int x = 0; x < 5; x++) {
        vec2 uv = (cell * cellPx + vec2(x, y) + 0.5 - sway) / uRes;
        vec3 c = toLin(textureLod(tImg, imgUv(uv), uImgLod).rgb);
        sum += c;
        mx = max(mx, c);
    }
    // Leans toward the brightest pixel to keep glints; the glyph pass brings the exposure back.
    vec3 c = mix(sum / ${Co}.0, mx, 0.3);

    float live = min(uMotion, 1.0);
    float conf = smoothstep(0.08, 0.45, coh);
    float pool = mix(0.88, 1.12, sunPool(rq));
    c *= mix(1.0, mix(1.0, relight(imgUv(centre)), 0.5) * pool, live);
    // A cell lights up when its strand turns across the sun, so turning regions flash together.
    vec3 T = normalize(vec3(cos(ang), sin(ang), 0.55));
    vec3 H = normalize(sunDir() + vec3(0.0, 0.0, 1.0));
    float tdh = dot(T, H);
    float glint = pow(sqrt(max(0.0, 1.0 - tdh * tdh)), 70.0);
    c += vec3(1.0, 0.96, 0.86) * glint * (0.25 + 0.6 * gust) * (0.3 + dot(c, vec3(2.0))) * 0.5 * live * conf;

    float theta = mod(ang, PI);
    float bin = mod(floor(theta / (PI / 8.0) + 0.5), 8.0);
    // The bin and the confidence share alpha: bin + 0.05 + 0.9 * conf over the bin count. The 0.05
    // keeps an 8-bit round-down from dropping into the bin below.
    outColor = vec4(clamp(pow(max(c, 0.0), vec3(1.0 / 2.2)), 0.0, 1.0), (bin + 0.05 + 0.9 * conf) / 8.0);
}`,Eo=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D tCells, tAtlas;
uniform vec2 uRes;
uniform float uCover[${vo}];
uniform bool uThemeColors, uInvert;
uniform vec3 uBack, uFront, uHighlight;
out vec4 outColor;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void main() {
    ivec2 fc = ivec2(gl_FragCoord.xy);
    ivec2 cellPx = ivec2(5, 7);
    ivec2 cell = fc / cellPx;
    ivec2 local = fc - cell * cellPx;
    vec4 texel = texelFetch(tCells, cell, 0);
    vec3 c = texel.rgb;
    float l = luma(c);
    float a = texel.a * 8.0;
    float bin = floor(a);
    float conf = clamp((fract(a) - 0.05) / 0.9, 0.0, 1.0);
    // Which luminance picks the glyph: in the theme palette it can be turned over, as the
    // dithering effect does for a light theme.
    float lv = uThemeColors && uInvert ? 1.0 - l : l;
    float v = smoothstep(0.0, 0.8, lv);
    int idx;
    if (conf > 0.55 && v > 0.1 && v < 0.6) {
        // Eight bins onto - / | \\ (0, 45, 90, 135 degrees).
        int line = ((int(bin) + 1) / 2) % 4;
        idx = line == 0 ? ${_o} : 10 + line - 1;
    } else {
        idx = clamp(int(floor(pow(v, 1.3) * 10.0)), 0, 9);
    }
    float lit = texelFetch(tAtlas, ivec2(idx * 5 + local.x, local.y), 0).r;

    if (uThemeColors) {
        // Characters in the theme's front colour, the brightest toward its highlight, fading into the
        // backdrop where the picture is dark; the gaps are the backdrop itself.
        vec3 ink = mix(uFront, uHighlight, smoothstep(0.55, 0.95, lv));
        ink = mix(uBack, ink, 0.45 + 0.55 * smoothstep(0.0, 0.7, lv));
        outColor = vec4(lit > 0.5 ? ink : uBack, 1.0);
        return;
    }

    float f = uCover[idx];
    // What the cell should average to. The cell colour leans toward its brightest pixel, so this
    // scale brings it back to the picture's exposure; shadows end a little deeper.
    float target = l * (0.82 + 0.17 * smoothstep(0.15, 0.7, l));
    // Characters: the cell's own colour, brightened a lot in shadow so they read, only a little in
    // highlights so they stay natural.
    float mxc = max(c.r, max(c.g, c.b));
    vec3 hue = c / max(mxc, 1e-4);
    float boost = mix(2.0, 1.3, smoothstep(0.2, 0.7, l));
    float gv = min(min(1.0, mxc * boost), target / max(f * max(luma(hue), 1e-4), 1e-4));
    vec3 ink = hue * gv;
    // Soft shoulder: near full brightness a character eases toward warm cream instead of going neon.
    float shoulder = smoothstep(0.75, 1.0, gv);
    ink = mix(ink, vec3(luma(ink)) * vec3(1.04, 1.0, 0.82), 0.35 * shoulder);
    float lg = luma(ink);
    // The glow behind the characters makes up the rest of the cell's brightness.
    float b = f < 0.999 ? clamp((target - f * lg) / ((1.0 - f) * max(l, 1e-4)), 0.0, 1.0 / max(mxc, 1e-4)) : 0.0;
    vec3 col = lit > 0.5 ? ink : c * b;
    vec2 vg = (gl_FragCoord.xy / uRes - 0.5) * vec2(1.15, 0.85);
    col *= 1.0 - 0.22 * pow(clamp(dot(vg, vg) * 2.4, 0.0, 1.0), 1.6);
    outColor = vec4(col, 1.0);
}`,Do=130*Math.PI/180,Oo=(e,t,n)=>{let r=e.createShader(t);if(!r)throw Error(`createShader failed`);if(e.shaderSource(r,n),e.compileShader(r),!e.getShaderParameter(r,e.COMPILE_STATUS)&&!e.isContextLost()){let t=e.getShaderInfoLog(r);throw e.deleteShader(r),Error(`ascii shader: ${t??`compile failed`}`)}return r},ko=(e,t)=>{let n=e.createProgram(),r=Oo(e,e.VERTEX_SHADER,wo),i=Oo(e,e.FRAGMENT_SHADER,t);if(e.attachShader(n,r),e.attachShader(n,i),e.linkProgram(n),e.deleteShader(r),e.deleteShader(i),!e.getProgramParameter(n,e.LINK_STATUS)&&!e.isContextLost()){let t=e.getProgramInfoLog(n);throw e.deleteProgram(n),Error(`ascii program: ${t??`link failed`}`)}return n},Ao=(e,t)=>{let n=e.createTexture();return e.bindTexture(e.TEXTURE_2D,n),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,t),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,t===e.LINEAR_MIPMAP_LINEAR?e.LINEAR:t),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),n},jo=e=>{let t=e.getContext(`webgl2`,{antialias:!1,depth:!1,stencil:!1,alpha:!1,premultipliedAlpha:!1,preserveDrawingBuffer:!1});if(!t)return null;let n=ko(t,To),r=ko(t,Eo),i=t.createVertexArray(),a=(e,n)=>Object.fromEntries(n.map(n=>[n,t.getUniformLocation(e,n)])),o=a(n,[`tImg`,`tMap`,`uRes`,`uCoverScale`,`uWind`,`uT`,`uMotion`,`uLight`,`uImgLod`]),s=a(r,[`tCells`,`tAtlas`,`uRes`,`uCover`,`uThemeColors`,`uInvert`,`uBack`,`uFront`,`uHighlight`]),c=Ao(t,t.LINEAR_MIPMAP_LINEAR),l=Ao(t,t.LINEAR),u=Ao(t,t.NEAREST),d=Ao(t,t.NEAREST),f=So();t.pixelStorei(t.UNPACK_ALIGNMENT,1),t.bindTexture(t.TEXTURE_2D,d),t.texImage2D(t.TEXTURE_2D,0,t.R8,f.width,f.height,0,t.RED,t.UNSIGNED_BYTE,f.data);let p=t.createFramebuffer(),m=1,h=1,g=1,_=1,v=null,y=[1,0],b=(n,r)=>{m=Math.max(1,Math.round(n)),h=Math.max(1,Math.round(r)),e.width!==m&&(e.width=m),e.height!==h&&(e.height=h),g=Math.ceil(m/5),_=Math.ceil(h/7),t.bindTexture(t.TEXTURE_2D,u),t.texImage2D(t.TEXTURE_2D,0,t.RGBA8,g,_,0,t.RGBA,t.UNSIGNED_BYTE,null),t.bindFramebuffer(t.FRAMEBUFFER,p),t.framebufferTexture2D(t.FRAMEBUFFER,t.COLOR_ATTACHMENT0,t.TEXTURE_2D,u,0),t.bindFramebuffer(t.FRAMEBUFFER,null)};return b(e.width,e.height),{setImage:(e,n)=>{t.bindTexture(t.TEXTURE_2D,c),t.pixelStorei(t.UNPACK_FLIP_Y_WEBGL,!0),t.texImage2D(t.TEXTURE_2D,0,t.RGBA8,t.RGBA,t.UNSIGNED_BYTE,e),t.pixelStorei(t.UNPACK_FLIP_Y_WEBGL,!1),t.generateMipmap(t.TEXTURE_2D),t.bindTexture(t.TEXTURE_2D,l),t.texImage2D(t.TEXTURE_2D,0,t.RGBA8,n.width,n.height,0,t.RGBA,t.UNSIGNED_BYTE,n.data),v={width:e.width,height:e.height},y=[Math.cos(n.dominant),Math.sin(n.dominant)]},hasImage:()=>v!==null,resize:b,draw:e=>{if(!v||t.isContextLost())return;let a=m/h,b=v.width/Math.max(1,v.height),x=a>b?1:a/b,S=a>b?b/a:1,C=Math.max(0,Math.log2(v.width*x/m));t.bindVertexArray(i),t.disable(t.BLEND),t.bindFramebuffer(t.FRAMEBUFFER,p),t.viewport(0,0,g,_),t.useProgram(n),t.activeTexture(t.TEXTURE0),t.bindTexture(t.TEXTURE_2D,c),t.activeTexture(t.TEXTURE1),t.bindTexture(t.TEXTURE_2D,l),t.uniform1i(o.tImg,0),t.uniform1i(o.tMap,1),t.uniform2f(o.uRes,m,h),t.uniform2f(o.uCoverScale,x,S),t.uniform2f(o.uWind,y[0],y[1]),t.uniform1f(o.uT,e.t),t.uniform1f(o.uMotion,e.motion),t.uniform1f(o.uLight,Do),t.uniform1f(o.uImgLod,C),t.drawArrays(t.TRIANGLES,0,3),t.bindFramebuffer(t.FRAMEBUFFER,null),t.viewport(0,0,m,h),t.useProgram(r),t.activeTexture(t.TEXTURE0),t.bindTexture(t.TEXTURE_2D,u),t.activeTexture(t.TEXTURE1),t.bindTexture(t.TEXTURE_2D,d),t.uniform1i(s.tCells,0),t.uniform1i(s.tAtlas,1),t.uniform2f(s.uRes,m,h),t.uniform1fv(s.uCover,f.covers),t.uniform1i(s.uThemeColors,+!!e.themeColors),t.uniform1i(s.uInvert,+!!e.invert),t.uniform3fv(s.uBack,e.palette.back),t.uniform3fv(s.uFront,e.palette.front),t.uniform3fv(s.uHighlight,e.palette.highlight),t.drawArrays(t.TRIANGLES,0,3),t.bindVertexArray(null)},dispose:()=>{t.deleteTexture(c),t.deleteTexture(l),t.deleteTexture(u),t.deleteTexture(d),t.deleteFramebuffer(p),t.deleteProgram(n),t.deleteProgram(r),t.deleteVertexArray(i),t.getExtension(`WEBGL_lose_context`)?.loseContext()}}},Mo=320/640,No=(e,t,n,r)=>{let i=Math.max(1,Math.ceil(r*3)),a=new Float32Array(2*i+1),o=0;for(let e=-i;e<=i;e++)a[e+i]=Math.exp(-(e*e)/(2*r*r)),o+=a[e+i];for(let e=0;e<a.length;e++)a[e]/=o;let s=new Float32Array(t*n),c=new Float32Array(t*n);for(let r=0;r<n;r++){let n=r*t;for(let r=0;r<t;r++){let o=0;for(let s=-i;s<=i;s++)o+=e[n+Math.min(t-1,Math.max(0,r+s))]*a[s+i];s[n+r]=o}}for(let e=0;e<n;e++)for(let r=0;r<t;r++){let o=0;for(let c=-i;c<=i;c++)o+=s[Math.min(n-1,Math.max(0,e+c))*t+r]*a[c+i];c[e*t+r]=o}return c},Po=e=>{let t=Float32Array.from(e).sort(),n=t[Math.floor(e.length*.01)],r=t[Math.floor(e.length*.99)],i=Math.max(r-n,1e-6);return e.map(e=>Math.min(1,Math.max(0,(e-n)/i)))},Fo=(e,t,n)=>{let r=new Float32Array(t*n);for(let i=0;i<n;i++)for(let a=0;a<t;a++){let o=(i*t+a)*4;r[(n-1-i)*t+a]=(.2126*e[o]+.7152*e[o+1]+.0722*e[o+2])/255}let i=Po(No(r,t,n,14*Mo)),a=Po(No(r,t,n,3.5*Mo)),o=No(r,t,n,Math.max(.6,1*Mo)),s=new Float32Array(t*n),c=new Float32Array(t*n),l=new Float32Array(t*n);for(let e=1;e<n-1;e++)for(let n=1;n<t-1;n++){let r=e*t+n,i=(o[r+1]-o[r-1])*.5,a=(o[r+t]-o[r-t])*.5;s[r]=i*i,c[r]=a*a,l[r]=i*a}let u=4*Mo,d=No(s,t,n,u),f=No(c,t,n,u),p=No(l,t,n,u),m=new Uint8Array(t*n*4),h=0,g=0;for(let e=0;e<t*n;e++){let t=d[e]+f[e]+1e-9,n=-(d[e]-f[e])/t,r=-(2*p[e])/t;h+=n,g+=r,m[e*4]=i[e]*255,m[e*4+1]=a[e]*255,m[e*4+2]=(.5+.5*n)*255,m[e*4+3]=(.5+.5*r)*255}let _=.5*Math.atan2(g,h);return Math.abs(Math.cos(_))<.2&&(_=Math.PI/2),{data:m,width:t,height:n,dominant:_}},Io=e=>{let t=Math.max(2,Math.round(320*e.height/Math.max(1,e.width))),n=document.createElement(`canvas`);n.width=320,n.height=t;let r=n.getContext(`2d`,{willReadFrequently:!0});if(!r)throw Error(`2d context unavailable`);return r.drawImage(e,0,0,320,t),Fo(r.getImageData(0,0,320,t).data,320,t)},Lo=12,Ro=(e,t)=>{let n=Ye(e);return n?[n.r/255,n.g/255,n.b/255]:t},zo=e=>({back:Ro(e.backgroundColor,[0,0,0]),front:Ro(e.accentColor,[1,1,1]),highlight:Ro(e.primaryColor,[1,1,1])}),Bo=({sourceUrl:e,tuning:t,theme:n,isDaylight:r,paused:i=!1,staticMode:a=!1})=>{let o=Dn(),s=(0,I.useRef)(null),c=(0,I.useRef)(null),l=(0,I.useRef)(null),u=(0,I.useRef)(null),d=(0,I.useRef)(0),[f,p]=(0,I.useState)(!1),[m,h]=(0,I.useState)(0),g=a?0:t.asciiMotion,_=(0,I.useRef)({motion:g,themeColors:!t.asciiOriginalColors,invert:lo(t.asciiInverted,t.asciiOriginalColors,r),palette:zo(n),scale:t.asciiScale});_.current={motion:g,themeColors:!t.asciiOriginalColors,invert:lo(t.asciiInverted,t.asciiOriginalColors,r),palette:zo(n),scale:t.asciiScale};let v=(0,I.useRef)(()=>{let e=_.current;u.current?.draw({...e,t:d.current})}).current,y=(0,I.useRef)(()=>{let e=s.current,t=l.current,n=u.current;if(!e||!t||!n)return;let r=window.devicePixelRatio||1,i=Math.max(1,Math.round(_.current.scale*r)),a=Math.ceil(e.clientWidth*r/i),o=Math.ceil(e.clientHeight*r/i);a<1||o<1||(t.style.width=`${a*i/r}px`,t.style.height=`${o*i/r}px`,(t.width!==a||t.height!==o)&&n.resize(a,o),v())}).current;return(0,I.useEffect)(()=>{let e=c.current;if(!e)return;let t=document.createElement(`canvas`);t.className=`absolute left-0 top-0`,t.style.imageRendering=`pixelated`,e.appendChild(t),l.current=t;let n=null;try{n=jo(t)}catch(e){console.warn(`[nomand-ascii] renderer failed`,e)}if(!n){t.remove(),l.current=null,o();return}u.current=n;let r=e=>{e.preventDefault(),p(!1)},i=()=>h(e=>e+1);t.addEventListener(`webglcontextlost`,r),t.addEventListener(`webglcontextrestored`,i);let a=new ResizeObserver(()=>y());return s.current&&a.observe(s.current),y(),()=>{a.disconnect(),t.removeEventListener(`webglcontextlost`,r),t.removeEventListener(`webglcontextrestored`,i),u.current=null,l.current=null,n.dispose(),t.remove()}},[m,o,y]),(0,I.useEffect)(()=>{let t=!1;p(!1);let n=new Image;return n.crossOrigin=`anonymous`,n.decoding=`async`,n.onload=()=>{if(t)return;let e=u.current;if(!e){o();return}try{e.setImage(n,Io(n))}catch(e){console.warn(`[nomand-ascii] picture unreadable`,e),o();return}y(),p(!0),o()},n.onerror=()=>{t||o()},n.src=e,()=>{t=!0,n.onload=null,n.onerror=null}},[e,m,o,y]),(0,I.useEffect)(()=>{y()},[t.asciiScale,y]),(0,I.useEffect)(()=>{v()}),(0,I.useEffect)(()=>{if(!f||i||g<=0)return;let e=0,t=0,n=performance.now()-d.current*Lo*1e3,r=i=>{e=requestAnimationFrame(r),!(i-t<31.333333333333336)&&(t=i,d.current=(i-n)/1e3/Lo%1,v())};return e=requestAnimationFrame(r),()=>cancelAnimationFrame(e)},[f,i,g,v]),(0,L.jsx)(`div`,{ref:s,className:`absolute inset-0 overflow-hidden`,style:{backgroundColor:n.backgroundColor},children:(0,L.jsx)(`div`,{ref:c,className:`absolute inset-0`,style:{opacity:+!!f}})})},Vo=(e,t)=>{let n=Dn();(0,I.useEffect)(()=>{if(t===null){n();return}let r=0,i=()=>{r=requestAnimationFrame(e.current?.paperShaderMount?n:i)};return i(),()=>cancelAnimationFrame(r)},[e,t,n])},Ho=(e,t,n)=>n.imageSource===`uploaded-global`?t?.url??e:e??t?.url,Uo=({tuning:e,theme:t})=>e.overlayEnabled&&e.overlayOpacity>0?(0,L.jsx)(`div`,{className:`absolute inset-0`,style:{backgroundColor:t.backgroundColor,opacity:e.overlayOpacity}}):null,Wo=({coverUrl:e,monetBackgroundImage:t,tuning:n,theme:r,isDaylight:i})=>{let a={...qe,...n},o=Ho(e,t,a),s=(0,I.useRef)(null);return Vo(s,o?`${o}:${a.effect}`:null),o?(0,L.jsxs)(`div`,{className:`absolute inset-0 z-0 overflow-hidden`,style:{backgroundColor:r.backgroundColor,pointerEvents:`none`},children:[(()=>{let e={width:`100%`,height:`100%`,ref:s,image:o,fit:`cover`,minPixelRatio:1,maxPixelCount:2073600,webGlContextAttributes:Qr,style:{width:`100%`,height:`100%`}};switch(a.effect){case`fluted-glass`:return(0,L.jsx)(Dr,{...e,colorBack:r.backgroundColor,colorShadow:r.secondaryColor,colorHighlight:r.primaryColor,shadows:.25,size:a.flutedGlassSize,distortion:a.flutedGlassDistortion,blur:a.flutedGlassBlur,shape:`lines`,distortionShape:`prism`,highlights:.1,edges:.25},`${o}:fluted-glass`);case`paper-texture`:return(0,L.jsx)(Er,{...e,...ro,colorFront:r.accentColor,colorBack:r.backgroundColor,contrast:a.paperTextureContrast,roughness:a.paperTextureRoughness,fiber:a.paperTextureFiber,scale:fo(a.paperTextureRoughness,a.paperTextureFiber)},`${o}:paper-texture`);case`halftone-dots`:return(0,L.jsx)(Ar,{...e,colorBack:r.backgroundColor,colorFront:r.accentColor,size:a.halftoneDotsSize,radius:a.halftoneDotsRadius,contrast:a.halftoneDotsContrast,originalColors:a.halftoneDotsOriginalColors,inverted:uo(a.halftoneDotsInverted,a.halftoneDotsOriginalColors,i),grid:`hex`,type:`gooey`,grainMixer:.12,grainOverlay:.06,grainSize:.5},`${o}:halftone-dots`);case`lens-distortion`:return(0,L.jsx)(kr,{...e,...io,spread:a.lensDistortionSpread,dispersion:a.lensDistortionDispersion,lensBulge:a.lensDistortionBulge,scale:po(a.lensDistortionBulge,a.lensDistortionSpread)},`${o}:lens-distortion`);default:return(0,L.jsx)(Or,{...e,colorBack:r.backgroundColor,colorFront:r.accentColor,colorHighlight:r.primaryColor,originalColors:a.originalColors,inverted:lo(a.inverted,a.originalColors,i),type:a.ditheringType,size:a.size,colorSteps:a.colorSteps},`${o}:dithering`)}})(),(0,L.jsx)(Uo,{tuning:a,theme:r})]}):(0,L.jsx)(`div`,{className:`absolute inset-0 z-0`,style:{backgroundColor:r.backgroundColor}})},Go=I.memo(e=>{let t={...qe,...e.tuning},n=Ho(e.coverUrl,e.monetBackgroundImage,t);return t.effect!==`ascii`||!n?(0,L.jsx)(Wo,{...e}):(0,L.jsxs)(`div`,{className:`absolute inset-0 z-0 overflow-hidden`,style:{backgroundColor:e.theme.backgroundColor,pointerEvents:`none`},children:[(0,L.jsx)(Bo,{sourceUrl:n,tuning:t,theme:e.theme,isDaylight:e.isDaylight,paused:e.paused,staticMode:e.staticMode}),(0,L.jsx)(Uo,{tuning:t,theme:e.theme})]})}),Ko=e=>`${e} px`,qo=({t:e,tuning:t,onTuningChange:n,onSliderPointerDown:r,onSliderCommit:i})=>{let a={onDragStart:r,onDragEnd:i};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundAsciiScale`),value:t.asciiScale,min:1,max:4,step:.5,format:Ko,onChange:e=>n?.({asciiScale:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundAsciiMotion`),value:t.asciiMotion,min:0,max:1.5,step:.05,format:m,onChange:e=>n?.({asciiMotion:e})}),(0,L.jsx)(g,{label:e(`options.nomandBackgroundOriginalColors`),checked:t.asciiOriginalColors,onChange:e=>n?.({asciiOriginalColors:e})}),!t.asciiOriginalColors&&(0,L.jsx)(g,{label:e(`options.nomandBackgroundInverted`),checked:t.asciiInverted,onChange:e=>n?.({asciiInverted:e})})]})},Jo=[`2x2`,`4x4`,`8x8`],Yo=({t:e,tuning:t,onTuningChange:n,onSliderPointerDown:r,onSliderCommit:i})=>{let a={onDragStart:r,onDragEnd:i};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(c,{label:e(`options.nomandBackgroundDitheringType`),children:(0,L.jsx)(y,{value:t.ditheringType,options:Jo.map(e=>({value:e,label:e})),onChange:e=>n?.({ditheringType:e})})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundSize`),value:t.size,min:.5,max:20,step:.5,format:e=>e.toFixed(1),onChange:e=>n?.({size:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundColorSteps`),value:t.colorSteps,min:1,max:7,step:1,format:e=>String(Math.round(e)),onChange:e=>n?.({colorSteps:e})}),(0,L.jsx)(g,{label:e(`options.nomandBackgroundOriginalColors`),checked:t.originalColors,onChange:e=>n?.({originalColors:e})}),(0,L.jsx)(g,{label:e(`options.nomandBackgroundInverted`),checked:t.inverted,onChange:e=>n?.({inverted:e})})]})},Xo=e=>e.toFixed(2),Zo=({t:e,tuning:t,onTuningChange:n,onSliderPointerDown:r,onSliderCommit:i})=>{let a={onDragStart:r,onDragEnd:i};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundFlutedGlassSize`),value:t.flutedGlassSize,min:.1,max:1,step:.05,format:Xo,onChange:e=>n?.({flutedGlassSize:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundFlutedGlassDistortion`),value:t.flutedGlassDistortion,min:0,max:1,step:.05,format:_,onChange:e=>n?.({flutedGlassDistortion:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundFlutedGlassBlur`),value:t.flutedGlassBlur,min:0,max:1,step:.01,format:_,onChange:e=>n?.({flutedGlassBlur:e})})]})},Qo=({t:e,tuning:t,onTuningChange:n,onSliderPointerDown:r,onSliderCommit:i})=>{let a={onDragStart:r,onDragEnd:i};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundHalftoneDotsSize`),value:t.halftoneDotsSize,min:.1,max:1,step:.05,format:Xo,onChange:e=>n?.({halftoneDotsSize:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundHalftoneDotsRadius`),value:t.halftoneDotsRadius,min:.1,max:2,step:.05,format:Xo,onChange:e=>n?.({halftoneDotsRadius:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundHalftoneDotsContrast`),value:t.halftoneDotsContrast,min:0,max:1,step:.05,format:_,onChange:e=>n?.({halftoneDotsContrast:e})}),(0,L.jsx)(g,{label:e(`options.nomandBackgroundOriginalColors`),checked:t.halftoneDotsOriginalColors,onChange:e=>n?.({halftoneDotsOriginalColors:e})}),(0,L.jsx)(g,{label:e(`options.nomandBackgroundInverted`),checked:t.halftoneDotsInverted,onChange:e=>n?.({halftoneDotsInverted:e})})]})},$o=({t:e,tuning:t,onTuningChange:n,onSliderPointerDown:r,onSliderCommit:i})=>{let a={onDragStart:r,onDragEnd:i};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundLensDistortionSpread`),value:t.lensDistortionSpread,min:0,max:1,step:.05,format:_,onChange:e=>n?.({lensDistortionSpread:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundLensDistortionBulge`),value:t.lensDistortionBulge,min:-1,max:1,step:.05,format:Xo,onChange:e=>n?.({lensDistortionBulge:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundLensDistortionDispersion`),value:t.lensDistortionDispersion,min:0,max:1,step:.05,format:_,onChange:e=>n?.({lensDistortionDispersion:e})})]})},es=({t:e,tuning:t,onTuningChange:n,onSliderPointerDown:r,onSliderCommit:i})=>{let a={onDragStart:r,onDragEnd:i};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundPaperTextureContrast`),value:t.paperTextureContrast,min:0,max:1,step:.01,format:_,onChange:e=>n?.({paperTextureContrast:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundPaperTextureRoughness`),value:t.paperTextureRoughness,min:0,max:1,step:.01,format:_,onChange:e=>n?.({paperTextureRoughness:e})}),(0,L.jsx)(v,{...a,label:e(`options.nomandBackgroundPaperTextureFiber`),value:t.paperTextureFiber,min:0,max:1,step:.05,format:_,onChange:e=>n?.({paperTextureFiber:e})})]})},ts={id:`bg-nomand-effect`,titleKey:`options.nomandBackgroundEffect`},ns=[`dithering`,`fluted-glass`,`paper-texture`,`halftone-dots`,`lens-distortion`,`ascii`],rs={dithering:`options.nomandBackgroundEffectDithering`,"fluted-glass":`options.nomandBackgroundEffectFlutedGlass`,"paper-texture":`options.nomandBackgroundEffectPaperTexture`,"halftone-dots":`options.nomandBackgroundEffectHalftoneDots`,"lens-distortion":`options.nomandBackgroundEffectLensDistortion`,ascii:`options.nomandBackgroundEffectAscii`},is={dithering:{backgroundImage:`conic-gradient(var(--st-t2) 25%, transparent 0 50%, var(--st-t2) 0 75%, transparent 0)`,backgroundSize:`8px 8px`},"fluted-glass":{backgroundImage:`repeating-linear-gradient(90deg, transparent 0 2px, var(--st-t2) 5px, transparent 8px)`},"paper-texture":{backgroundImage:`repeating-linear-gradient(37deg, transparent 0 3px, var(--st-t3) 3px 4px), repeating-linear-gradient(-58deg, transparent 0 5px, var(--st-t3) 5px 6px)`},"halftone-dots":{backgroundImage:`radial-gradient(var(--st-t2) 32%, transparent 36%)`,backgroundSize:`8px 8px`},"lens-distortion":{backgroundImage:`radial-gradient(circle at 50% 50%, transparent 0 22%, var(--st-t2) 24% 28%, transparent 30% 46%, var(--st-t3) 48% 52%, transparent 54%)`},ascii:{backgroundImage:`repeating-linear-gradient(60deg, transparent 0 3px, var(--st-t2) 3px 4px, transparent 4px 7px)`,backgroundSize:`7px 9px`}},as=e=>(0,L.jsx)(`span`,{className:`absolute inset-0`,style:is[e]}),os=e=>{let{t,tuning:n}=e;return(0,L.jsxs)(s,{def:ts,children:[(0,L.jsx)(c,{below:(0,L.jsx)(b,{className:`-mx-4`,columns:3,label:t(`options.nomandBackgroundEffect`),value:n.effect,options:ns.map(e=>({value:e,label:t(rs[e])})),picture:as,onChange:t=>e.onTuningChange?.({effect:t})})}),n.effect===`dithering`&&(0,L.jsx)(Yo,{...e}),n.effect===`fluted-glass`&&(0,L.jsx)(Zo,{...e}),n.effect===`paper-texture`&&(0,L.jsx)(es,{...e}),n.effect===`halftone-dots`&&(0,L.jsx)(Qo,{...e}),n.effect===`lens-distortion`&&(0,L.jsx)($o,{...e}),n.effect===`ascii`&&(0,L.jsx)(qo,{...e})]})},ss={id:`bg-nomand`,titleKey:`options.nomandBackgroundSettings`},cs=({t:e,tuning:t,onTuningChange:n,monetBackgroundImage:r,onUploadMonetBackgroundImage:i,onClearMonetBackgroundImage:a,isLoadingMonetBackgroundImage:o=!1,onSliderPointerDown:u,onSliderCommit:f})=>{let p={...qe,...t},m=(0,I.useRef)(null),[h,b]=(0,I.useState)(``),x=e=>{n?.({imageSource:e})},S=async t=>{if(!t.length||!i)return;let n=await i(t);b(n.ok?e(`options.nomandBackgroundUploadSuccess`):n.error??e(`options.nomandBackgroundUploadFailed`)),n.ok&&x(`uploaded-global`)};return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsxs)(s,{def:ss,children:[(0,L.jsx)(c,{label:e(`options.nomandBackgroundSource`),children:(0,L.jsx)(y,{value:p.imageSource,options:[{value:`cover-derived`,label:e(`options.monetBackgroundSourceCover`)},{value:`uploaded-global`,label:e(`options.monetBackgroundSourceUploaded`),disabled:!r&&!o}],onChange:x})}),(0,L.jsxs)(c,{label:e(`options.monetUploadBackground`),hint:h||r?.name||`-`,children:[(0,L.jsx)(d,{icon:Be,disabled:o||!i,onClick:()=>m.current?.click(),children:e(`options.monetUploadBackground`)}),(0,L.jsx)(d,{icon:ze,disabled:!r||!a,onClick:()=>void a?.(),children:e(`options.monetClearBackground`)}),(0,L.jsx)(`input`,{ref:m,type:`file`,accept:`image/png,image/jpeg,image/webp,image/gif`,className:`hidden`,onChange:e=>{S(Array.from(e.target.files??[])),e.target.value=``}})]}),(0,L.jsx)(g,{label:e(`options.nomandBackgroundOverlay`),note:e(`options.nomandBackgroundOverlayDesc`),checked:p.overlayEnabled,onChange:e=>n?.({overlayEnabled:e})}),(0,L.jsx)(l,{when:p.overlayEnabled,children:(0,L.jsx)(v,{sub:!0,label:e(`options.nomandBackgroundOverlayOpacity`),value:p.overlayOpacity,min:0,max:1,step:.05,format:_,onChange:e=>n?.({overlayOpacity:e}),onDragStart:u,onDragEnd:f})})]}),(0,L.jsx)(os,{t:e,tuning:p,onTuningChange:n,onSliderPointerDown:u,onSliderCommit:f})]})},ls=e({default:()=>fs}),us={"cover-derived":`options.monetBackgroundSourceCover`,"uploaded-global":`options.monetBackgroundSourceUploaded`},ds=e=>e&&Kt(e),fs=tn({mode:`nomand`,order:30,labelKey:`options.visualizerBackgroundModeNomand`,labelFallback:`Nomand`,glyph:(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(`rect`,{x:`4`,y:`4`,width:`6.5`,height:`6.5`,rx:`0.8`}),(0,L.jsx)(`rect`,{x:`13.5`,y:`4`,width:`6.5`,height:`6.5`,rx:`0.8`,opacity:`0.45`}),(0,L.jsx)(`rect`,{x:`4`,y:`13.5`,width:`6.5`,height:`6.5`,rx:`0.8`,opacity:`0.45`}),(0,L.jsx)(`rect`,{x:`13.5`,y:`13.5`,width:`6.5`,height:`6.5`,rx:`0.8`})]}),command:{title:`Background: Nomand`,description:`Switch background to theme-colored image dithering`,keywords:[`nomand`,`dithering`,`dither`,`shader background`,`漫游`,`像素画`,`像素画背景`,`抖动背景`,`网点背景`,`主题色背景`]},song:({config:e,coverUrl:t})=>[Ho(ds(t),e?.customImage,{...qe,...e?.nomand?.tuning})??null],render:({config:e,coverUrl:t,theme:n,isDaylight:r,paused:i,staticMode:a})=>(0,L.jsx)(Go,{coverUrl:ds(t),monetBackgroundImage:e?.customImage,tuning:e?.nomand?.tuning,theme:n,isDaylight:r,paused:i,staticMode:a}),renderSettingsPanel:({config:e,actions:t,...n})=>(0,L.jsx)(cs,{...n,tuning:e?.nomand?.tuning??qe,onTuningChange:t?.nomand?.onTuningChange,monetBackgroundImage:e?.customImage,onUploadMonetBackgroundImage:t?.customImage?.onUpload,onClearMonetBackgroundImage:t?.customImage?.onClear,isLoadingMonetBackgroundImage:t?.customImage?.isLoading}),renderQuickControls:({config:e,actions:t,t:n})=>{let r=e?.nomand?.tuning??qe,i=e=>t?.nomand?.onTuningChange?.(e),a=r.imageSource,o=n(us[a]),s=!!e?.customImage,c=n(rs[r.effect]);return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(Ee,{label:o,title:`${n(`options.nomandBackgroundSource`)}: ${o}`,disabled:!s&&a===`cover-derived`,onClick:()=>i({imageSource:s&&a===`cover-derived`?`uploaded-global`:`cover-derived`})}),(0,L.jsx)(Ee,{label:c,title:`${n(`options.nomandBackgroundEffect`)}: ${c}`,onClick:()=>i({effect:ke(ns,r.effect)})}),(0,L.jsx)(Te,{active:r.overlayEnabled,label:n(`options.nomandBackgroundOverlay`),onToggle:()=>i({overlayEnabled:!r.overlayEnabled}),children:(0,L.jsx)(Fe,{size:14})})]})},resetSettings:e=>e?.nomand?.onResetTuning?.()}),ps=5120,ms=5121,hs=5122,gs=5123,_s=5124,vs=5125,ys=5126,bs=32819,xs=32820,Ss=33635,Cs=5131,ws=33640,Ts=35899,Es=35902,Ds=36269,Os=34042,ks={};{let e=ks;e[ps]=Int8Array,e[ms]=Uint8Array,e[hs]=Int16Array,e[gs]=Uint16Array,e[_s]=Int32Array,e[vs]=Uint32Array,e[ys]=Float32Array,e[bs]=Uint16Array,e[xs]=Uint16Array,e[Ss]=Uint16Array,e[Cs]=Uint16Array,e[ws]=Uint32Array,e[Ts]=Uint32Array,e[Es]=Uint32Array,e[Ds]=Uint32Array,e[Os]=Uint32Array}function As(e){if(e instanceof Int8Array)return ps;if(e instanceof Uint8Array||e instanceof Uint8ClampedArray)return ms;if(e instanceof Int16Array)return hs;if(e instanceof Uint16Array)return gs;if(e instanceof Int32Array)return _s;if(e instanceof Uint32Array)return vs;if(e instanceof Float32Array)return ys;throw Error(`unsupported typed array type`)}function js(e){if(e===Int8Array)return ps;if(e===Uint8Array||e===Uint8ClampedArray)return ms;if(e===Int16Array)return hs;if(e===Uint16Array)return gs;if(e===Int32Array)return _s;if(e===Uint32Array)return vs;if(e===Float32Array)return ys;throw Error(`unsupported typed array type`)}function Ms(e){let t=ks[e];if(!t)throw Error(`unknown gl type`);return t}var Ns=typeof SharedArrayBuffer<`u`?function(e){return e&&e.buffer&&(e.buffer instanceof ArrayBuffer||e.buffer instanceof SharedArrayBuffer)}:function(e){return e&&e.buffer&&e.buffer instanceof ArrayBuffer};function Ps(...e){console.error(...e)}function Fs(...e){console.warn(...e)}var Is=new Map;function Ls(e,t){if(!e||typeof e!=`object`)return!1;let n=Is.get(t);n||(n=new WeakMap,Is.set(t,n));let r=n.get(e);if(r===void 0){let i=Object.prototype.toString.call(e);r=i.substring(8,i.length-1)===t,n.set(e,r)}return r}function Rs(e,t){return typeof WebGLBuffer<`u`&&Ls(t,`WebGLBuffer`)}function zs(e,t){return typeof WebGLTexture<`u`&&Ls(t,`WebGLTexture`)}var Bs=35044,Vs=34962,Hs=34963,Us=34660,Ws=5120,Gs=5121,Ks=5122,qs=5123,Js=5124,Ys=5125,Xs=5126,Zs={attribPrefix:``};function Qs(e,t,n,r,i){e.bindBuffer(t,n),e.bufferData(t,r,i||Bs)}function $s(e,t,n,r){if(Rs(e,t))return t;n||=Vs;let i=e.createBuffer();return Qs(e,n,i,t,r),i}function ec(e){return e===`indices`}function tc(e){return e===Int8Array||e===Uint8Array}function nc(e){return e.length?e:e.data}var rc=/coord|texture/i,ic=/color|colour/i;function ac(e,t){let n;if(n=rc.test(e)?2:ic.test(e)?4:3,t%n>0)throw Error(`Can not guess numComponents for attribute '${e}'. Tried ${n} but ${t} values is not evenly divisible by ${n}. You should specify it.`);return n}function oc(e,t,n){return e.numComponents||e.size||ac(t,n||nc(e).length)}function sc(e,t){if(Ns(e))return e;if(Ns(e.data))return e.data;Array.isArray(e)&&(e={data:e});let n=e.type?lc(e.type):void 0;return n||=ec(t)?Uint16Array:Float32Array,new n(e.data)}function cc(e){return typeof e==`number`?e:e?js(e):Xs}function lc(e){return typeof e==`number`?Ms(e):e||Float32Array}function uc(e,t){return{buffer:t.buffer,numValues:24,type:cc(t.type),arrayType:lc(t.type)}}function dc(e,t){let n=t.data||t,r=lc(t.type),i=n*r.BYTES_PER_ELEMENT,a=e.createBuffer();return e.bindBuffer(Vs,a),e.bufferData(Vs,i,t.drawType||Bs),{buffer:a,numValues:n,type:js(r),arrayType:r}}function fc(e,t,n){let r=sc(t,n);return{arrayType:r.constructor,buffer:$s(e,r,void 0,t.drawType),type:As(r),numValues:0}}function pc(e,t){let n={};return Object.keys(t).forEach(function(r){if(!ec(r)){let i=t[r],a=i.attrib||i.name||i.attribName||Zs.attribPrefix+r;if(i.value){if(!Array.isArray(i.value)&&!Ns(i.value))throw Error(`array.value is not array or typedarray`);n[a]={value:i.value}}else{let t;t=i.buffer&&i.buffer instanceof WebGLBuffer?uc:typeof i==`number`||typeof i.data==`number`?dc:fc;let{buffer:o,type:s,numValues:c,arrayType:l}=t(e,i,r),u=i.normalize===void 0?tc(l):i.normalize,d=oc(i,r,c);n[a]={buffer:o,numComponents:d,type:s,normalize:u,stride:i.stride||0,offset:i.offset||0,divisor:i.divisor===void 0?void 0:i.divisor,drawType:i.drawType}}}}),e.bindBuffer(Vs,null),n}function mc(e,t){return t===Ws||t===Gs?1:t===Ks||t===qs?2:t===Js||t===Ys||t===Xs?4:0}var hc=[`position`,`positions`,`a_position`];function gc(e,t){let n,r=0;for(;r<hc.length&&(n=hc[r],!(n in t||(n=Zs.attribPrefix+n,n in t)));++r);r===hc.length&&(n=Object.keys(t)[0]);let i=t[n];if(!i.buffer)return 1;e.bindBuffer(Vs,i.buffer);let a=e.getBufferParameter(Vs,Us);e.bindBuffer(Vs,null);let o=a/mc(e,i.type),s=i.numComponents||i.size,c=o/s;if(c%1!=0)throw Error(`numComponents ${s} not correct for length ${length}`);return c}function _c(e,t,n){let r=pc(e,t),i=Object.assign({},n||{});i.attribs=Object.assign({},n?n.attribs:{},r);let a=t.indices;if(a){let t=sc(a,`indices`);i.indices=$s(e,t,Hs),i.numElements=t.length,i.elementType=As(t)}else i.numElements||=gc(e,i.attribs);return i}function vc(e){return!!e.texStorage2D}var yc=function(){let e={},t={};function n(n){let r=n.constructor.name;if(!e[r]){for(let e in n)if(typeof n[e]==`number`){let r=t[n[e]];t[n[e]]=r?`${r} | ${e}`:e}e[r]=!0}}return function(e,r){return n(e),t[r]||(typeof r==`number`?`0x${r.toString(16)}`:r)}}();new Uint8Array([128,192,255,255]);var bc=6406,xc=6407,Sc=6408,Cc=6409,wc=6410,Tc=6402,Ec=34041,Dc=33319,Oc=33320,kc=6403,Ac=36244,jc=36248,Mc=36249,Nc={};{let e=Nc;e[bc]={numColorComponents:1},e[Cc]={numColorComponents:1},e[wc]={numColorComponents:2},e[xc]={numColorComponents:3},e[Sc]={numColorComponents:4},e[kc]={numColorComponents:1},e[Ac]={numColorComponents:1},e[Dc]={numColorComponents:2},e[Oc]={numColorComponents:2},e[xc]={numColorComponents:3},e[jc]={numColorComponents:3},e[Sc]={numColorComponents:4},e[Mc]={numColorComponents:4},e[Tc]={numColorComponents:1},e[Ec]={numColorComponents:2}}var Pc=Ps;function Fc(e){return typeof document<`u`&&document.getElementById?document.getElementById(e):null}var Ic=33984,Lc=34962,Rc=34963,zc=35713,Bc=35714,Vc=35632,Hc=35633,Uc=35981,Wc=35718,Gc=35721,Kc=35971,qc=35382,Jc=35396,Yc=35398,Xc=35392,Zc=35395,Qc=5126,$c=35664,el=35665,tl=35666,nl=5124,rl=35667,il=35668,al=35669,ol=35670,sl=35671,cl=35672,ll=35673,ul=35674,dl=35675,fl=35676,pl=35678,ml=35680,hl=35679,gl=35682,_l=35685,vl=35686,yl=35687,bl=35688,xl=35689,Sl=35690,Cl=36289,wl=36292,Tl=36293,El=5125,Dl=36294,Ol=36295,kl=36296,Al=36298,jl=36299,Ml=36300,Nl=36303,Pl=36306,Fl=36307,Il=36308,Ll=36311,Rl=3553,zl=34067,Bl=32879,Vl=35866,Y={};function Hl(e,t){return Y[t].bindPoint}function Ul(e,t){return function(n){e.uniform1f(t,n)}}function Wl(e,t){return function(n){e.uniform1fv(t,n)}}function Gl(e,t){return function(n){e.uniform2fv(t,n)}}function Kl(e,t){return function(n){e.uniform3fv(t,n)}}function ql(e,t){return function(n){e.uniform4fv(t,n)}}function Jl(e,t){return function(n){e.uniform1i(t,n)}}function Yl(e,t){return function(n){e.uniform1iv(t,n)}}function Xl(e,t){return function(n){e.uniform2iv(t,n)}}function Zl(e,t){return function(n){e.uniform3iv(t,n)}}function Ql(e,t){return function(n){e.uniform4iv(t,n)}}function $l(e,t){return function(n){e.uniform1ui(t,n)}}function eu(e,t){return function(n){e.uniform1uiv(t,n)}}function tu(e,t){return function(n){e.uniform2uiv(t,n)}}function nu(e,t){return function(n){e.uniform3uiv(t,n)}}function ru(e,t){return function(n){e.uniform4uiv(t,n)}}function iu(e,t){return function(n){e.uniformMatrix2fv(t,!1,n)}}function au(e,t){return function(n){e.uniformMatrix3fv(t,!1,n)}}function ou(e,t){return function(n){e.uniformMatrix4fv(t,!1,n)}}function su(e,t){return function(n){e.uniformMatrix2x3fv(t,!1,n)}}function cu(e,t){return function(n){e.uniformMatrix3x2fv(t,!1,n)}}function lu(e,t){return function(n){e.uniformMatrix2x4fv(t,!1,n)}}function uu(e,t){return function(n){e.uniformMatrix4x2fv(t,!1,n)}}function du(e,t){return function(n){e.uniformMatrix3x4fv(t,!1,n)}}function fu(e,t){return function(n){e.uniformMatrix4x3fv(t,!1,n)}}function X(e,t,n,r){let i=Hl(e,t);return vc(e)?function(t){let a,o;!t||zs(e,t)?(a=t,o=null):(a=t.texture,o=t.sampler),e.uniform1i(r,n),e.activeTexture(Ic+n),e.bindTexture(i,a),e.bindSampler(n,o)}:function(t){e.uniform1i(r,n),e.activeTexture(Ic+n),e.bindTexture(i,t)}}function Z(e,t,n,r,i){let a=Hl(e,t),o=new Int32Array(i);for(let e=0;e<i;++e)o[e]=n+e;return vc(e)?function(t){e.uniform1iv(r,o),t.forEach(function(t,r){e.activeTexture(Ic+o[r]);let i,s;!t||zs(e,t)?(i=t,s=null):(i=t.texture,s=t.sampler),e.bindSampler(n,s),e.bindTexture(a,i)})}:function(t){e.uniform1iv(r,o),t.forEach(function(t,n){e.activeTexture(Ic+o[n]),e.bindTexture(a,t)})}}Y[Qc]={Type:Float32Array,size:4,setter:Ul,arraySetter:Wl},Y[$c]={Type:Float32Array,size:8,setter:Gl,cols:2},Y[el]={Type:Float32Array,size:12,setter:Kl,cols:3},Y[tl]={Type:Float32Array,size:16,setter:ql,cols:4},Y[nl]={Type:Int32Array,size:4,setter:Jl,arraySetter:Yl},Y[rl]={Type:Int32Array,size:8,setter:Xl,cols:2},Y[il]={Type:Int32Array,size:12,setter:Zl,cols:3},Y[al]={Type:Int32Array,size:16,setter:Ql,cols:4},Y[El]={Type:Uint32Array,size:4,setter:$l,arraySetter:eu},Y[Dl]={Type:Uint32Array,size:8,setter:tu,cols:2},Y[Ol]={Type:Uint32Array,size:12,setter:nu,cols:3},Y[kl]={Type:Uint32Array,size:16,setter:ru,cols:4},Y[ol]={Type:Uint32Array,size:4,setter:Jl,arraySetter:Yl},Y[sl]={Type:Uint32Array,size:8,setter:Xl,cols:2},Y[cl]={Type:Uint32Array,size:12,setter:Zl,cols:3},Y[ll]={Type:Uint32Array,size:16,setter:Ql,cols:4},Y[ul]={Type:Float32Array,size:32,setter:iu,rows:2,cols:2},Y[dl]={Type:Float32Array,size:48,setter:au,rows:3,cols:3},Y[fl]={Type:Float32Array,size:64,setter:ou,rows:4,cols:4},Y[_l]={Type:Float32Array,size:32,setter:su,rows:2,cols:3},Y[vl]={Type:Float32Array,size:32,setter:lu,rows:2,cols:4},Y[yl]={Type:Float32Array,size:48,setter:cu,rows:3,cols:2},Y[bl]={Type:Float32Array,size:48,setter:du,rows:3,cols:4},Y[xl]={Type:Float32Array,size:64,setter:uu,rows:4,cols:2},Y[Sl]={Type:Float32Array,size:64,setter:fu,rows:4,cols:3},Y[pl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Rl},Y[ml]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:zl},Y[hl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Bl},Y[gl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Rl},Y[Cl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Vl},Y[wl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Vl},Y[Tl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:zl},Y[Al]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Rl},Y[jl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Bl},Y[Ml]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:zl},Y[Nl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Vl},Y[Pl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Rl},Y[Fl]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Bl},Y[Il]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:zl},Y[Ll]={Type:null,size:0,setter:X,arraySetter:Z,bindPoint:Vl};function pu(e,t){return function(n){if(n.value)switch(e.disableVertexAttribArray(t),n.value.length){case 4:e.vertexAttrib4fv(t,n.value);break;case 3:e.vertexAttrib3fv(t,n.value);break;case 2:e.vertexAttrib2fv(t,n.value);break;case 1:e.vertexAttrib1fv(t,n.value);break;default:throw Error(`the length of a float constant value must be between 1 and 4!`)}else e.bindBuffer(Lc,n.buffer),e.enableVertexAttribArray(t),e.vertexAttribPointer(t,n.numComponents||n.size,n.type||Qc,n.normalize||!1,n.stride||0,n.offset||0),e.vertexAttribDivisor&&e.vertexAttribDivisor(t,n.divisor||0)}}function mu(e,t){return function(n){if(n.value){if(e.disableVertexAttribArray(t),n.value.length===4)e.vertexAttrib4iv(t,n.value);else throw Error(`The length of an integer constant value must be 4!`)}else e.bindBuffer(Lc,n.buffer),e.enableVertexAttribArray(t),e.vertexAttribIPointer(t,n.numComponents||n.size,n.type||nl,n.stride||0,n.offset||0),e.vertexAttribDivisor&&e.vertexAttribDivisor(t,n.divisor||0)}}function hu(e,t){return function(n){if(n.value){if(e.disableVertexAttribArray(t),n.value.length===4)e.vertexAttrib4uiv(t,n.value);else throw Error(`The length of an unsigned integer constant value must be 4!`)}else e.bindBuffer(Lc,n.buffer),e.enableVertexAttribArray(t),e.vertexAttribIPointer(t,n.numComponents||n.size,n.type||El,n.stride||0,n.offset||0),e.vertexAttribDivisor&&e.vertexAttribDivisor(t,n.divisor||0)}}function gu(e,t,n){let r=n.size,i=n.count;return function(n){e.bindBuffer(Lc,n.buffer);let a=n.size||n.numComponents||r,o=a/i,s=n.type||Qc,c=Y[s].size*a,l=n.normalize||!1,u=n.offset||0,d=c/i;for(let r=0;r<i;++r)e.enableVertexAttribArray(t+r),e.vertexAttribPointer(t+r,o,s,l,c,u+d*r),e.vertexAttribDivisor&&e.vertexAttribDivisor(t+r,n.divisor||0)}}var Q={};Q[Qc]={size:4,setter:pu},Q[$c]={size:8,setter:pu},Q[el]={size:12,setter:pu},Q[tl]={size:16,setter:pu},Q[nl]={size:4,setter:mu},Q[rl]={size:8,setter:mu},Q[il]={size:12,setter:mu},Q[al]={size:16,setter:mu},Q[El]={size:4,setter:hu},Q[Dl]={size:8,setter:hu},Q[Ol]={size:12,setter:hu},Q[kl]={size:16,setter:hu},Q[ol]={size:4,setter:mu},Q[sl]={size:8,setter:mu},Q[cl]={size:12,setter:mu},Q[ll]={size:16,setter:mu},Q[ul]={size:4,setter:gu,count:2},Q[dl]={size:9,setter:gu,count:3},Q[fl]={size:16,setter:gu,count:4};var _u=/ERROR:\s*\d+:(\d+)/gi;function vu(e,t=``,n=0){let r=[...t.matchAll(_u)],i=new Map(r.map((e,n)=>{let i=parseInt(e[1]),a=r[n+1],o=a?a.index:t.length,s=t.substring(e.index,o);return[i-1,s]}));return e.split(`
`).map((e,t)=>{let r=i.get(t);return`${t+1+n}: ${e}${r?`\n\n^^^ ${r}`:``}`}).join(`
`)}var yu=/^[ \t]*\n/;function bu(e){let t=0;return yu.test(e)&&(t=1,e=e.replace(yu,``)),{lineOffset:t,shaderSource:e}}function xu(e,t){return e.errorCallback(t),e.callback&&setTimeout(()=>{e.callback(`${t}\n${e.errors.join(`
`)}`)}),null}function Su(e,t,n,r){if(r||=Pc,!e.getShaderParameter(n,zc)){let i=e.getShaderInfoLog(n),{lineOffset:a,shaderSource:o}=bu(e.getShaderSource(n)),s=`${vu(o,i,a)}\nError compiling ${yc(e,t)}: ${i}`;return r(s),s}return``}function Cu(e,t,n){let r,i,a;if(typeof t==`function`&&(n=t,t=void 0),typeof e==`function`)n=e,e=void 0;else if(e&&!Array.isArray(e)){let t=e;n=t.errorCallback,e=t.attribLocations,r=t.transformFeedbackVaryings,i=t.transformFeedbackMode,a=t.callback}let o=n||Pc,s=[],c={errorCallback(e,...t){s.push(e),o(e,...t)},transformFeedbackVaryings:r,transformFeedbackMode:i,callback:a,errors:s};{let n={};Array.isArray(e)?e.forEach(function(e,r){n[e]=t?t[r]:r}):n=e||{},c.attribLocations=n}return c}var wu=[`VERTEX_SHADER`,`FRAGMENT_SHADER`];function Tu(e,t){if(t.indexOf(`frag`)>=0)return Vc;if(t.indexOf(`vert`)>=0)return Hc}function Eu(e,t,n){let r=e.getAttachedShaders(t);for(let t of r)n.has(t)||e.deleteShader(t);e.deleteProgram(t)}var Du=(e=0)=>new Promise(t=>setTimeout(t,e));function Ou(e,t,n){let r=e.createProgram(),{attribLocations:i,transformFeedbackVaryings:a,transformFeedbackMode:o}=Cu(n);for(let n=0;n<t.length;++n){let i=t[n];if(typeof i==`string`){let t=Fc(i),r=t?t.text:i,a=e[wu[n]];t&&t.type&&(a=Tu(e,t.type)||a),i=e.createShader(a),e.shaderSource(i,bu(r).shaderSource),e.compileShader(i)}e.attachShader(r,i)}Object.entries(i).forEach(([t,n])=>e.bindAttribLocation(r,n,t));{let t=a;t&&(t.attribs&&(t=t.attribs),Array.isArray(t)||(t=Object.keys(t)),e.transformFeedbackVaryings(r,t,o||Uc))}return e.linkProgram(r),r}function ku(e,t,n,r,i){let a=Cu(n,r,i),o=new Set(t),s=Ou(e,t,a);function c(e,t){let n=ju(e,t,a.errorCallback);return n&&Eu(e,t,o),n}if(a.callback){Au(e,s).then(()=>{let t=c(e,s);a.callback(t,t?void 0:s)});return}return c(e,s)?void 0:s}async function Au(e,t){let n=e.getExtension(`KHR_parallel_shader_compile`),r=n?(e,t)=>e.getProgramParameter(t,n.COMPLETION_STATUS_KHR):()=>!0,i=0;do await Du(i),i=1e3/60;while(!r(e,t))}function ju(e,t,n){if(n||=Pc,!e.getProgramParameter(t,Bc)){let r=e.getProgramInfoLog(t);return n(`Error in program linking: ${r}`),`${r}\n${e.getAttachedShaders(t).map(t=>Su(e,e.getShaderParameter(t,e.SHADER_TYPE),t,n)).filter(e=>e).join(`
`)}`}}function Mu(e,t,n,r,i){return ku(e,t,n,r,i)}function Nu(e){let t=e.name;return t.startsWith(`gl_`)||t.startsWith(`webgl_`)}var Pu=/(\.|\[|]|\w+)/g,Fu=e=>e>=`0`&&e<=`9`;function Iu(e,t,n,r){let i=e.split(Pu).filter(e=>e!==``),a=0,o=``;for(;;){let e=i[a++];o+=e;let s=Fu(e[0]),c=s?parseInt(e):e;if(s&&(o+=i[a++]),a===i.length){n[c]=t;break}{let e=i[a++],t=e===`[`,s=n[c]||(t?[]:{});n[c]=s,n=s,r[o]=r[o]||function(e){return function(t){Bu(e,t)}}(s),o+=e}}}function Lu(e,t){let n=0;function r(t,r,i){let a=r.name.endsWith(`[0]`),o=r.type,s=Y[o];if(!s)throw Error(`unknown type: 0x${o.toString(16)}`);let c;if(s.bindPoint){let t=n;n+=r.size,c=a?s.arraySetter(e,o,t,i,r.size):s.setter(e,o,t,i,r.size)}else c=s.arraySetter&&a?s.arraySetter(e,i):s.setter(e,i);return c.location=i,c}let i={},a={},o=e.getProgramParameter(t,Wc);for(let n=0;n<o;++n){let o=e.getActiveUniform(t,n);if(Nu(o))continue;let s=o.name;s.endsWith(`[0]`)&&(s=s.substr(0,s.length-3));let c=e.getUniformLocation(t,o.name);if(c){let e=r(t,o,c);i[s]=e,Iu(s,e,a,i)}}return i}function Ru(e,t){let n={},r=e.getProgramParameter(t,Kc);for(let i=0;i<r;++i){let r=e.getTransformFeedbackVarying(t,i);n[r.name]={index:i,type:r.type,size:r.size}}return n}function zu(e,t){let n=e.getProgramParameter(t,Wc),r=[],i=[];for(let a=0;a<n;++a){i.push(a),r.push({});let n=e.getActiveUniform(t,a);r[a].name=n.name}[[`UNIFORM_TYPE`,`type`],[`UNIFORM_SIZE`,`size`],[`UNIFORM_BLOCK_INDEX`,`blockNdx`],[`UNIFORM_OFFSET`,`offset`]].forEach(function(n){let a=n[0],o=n[1];e.getActiveUniforms(t,i,e[a]).forEach(function(e,t){r[t][o]=e})});let a={},o=e.getProgramParameter(t,qc);for(let n=0;n<o;++n){let r=e.getActiveUniformBlockName(t,n),i={index:e.getUniformBlockIndex(t,r),usedByVertexShader:e.getActiveUniformBlockParameter(t,n,Jc),usedByFragmentShader:e.getActiveUniformBlockParameter(t,n,Yc),size:e.getActiveUniformBlockParameter(t,n,Xc),uniformIndices:e.getActiveUniformBlockParameter(t,n,Zc)};i.used=i.usedByVertexShader||i.usedByFragmentShader,a[r]=i}return{blockSpecs:a,uniformData:r}}function Bu(e,t){for(let n in t){let r=e[n];typeof r==`function`?r(t[n]):Bu(e[n],t[n])}}function Vu(e,...t){let n=e.uniformSetters||e,r=t.length;for(let e=0;e<r;++e){let r=t[e];if(Array.isArray(r)){let e=r.length;for(let t=0;t<e;++t)Vu(n,r[t])}else for(let e in r){let t=n[e];t&&t(r[e])}}}function Hu(e,t){let n={},r=e.getProgramParameter(t,Gc);for(let i=0;i<r;++i){let r=e.getActiveAttrib(t,i);if(Nu(r))continue;let a=e.getAttribLocation(t,r.name),o=Q[r.type],s=o.setter(e,a,o);s.location=a,n[r.name]=s}return n}function Uu(e,t){for(let n in t){let r=e[n];r&&r(t[n])}}function Wu(e,t,n){n.vertexArrayObject?e.bindVertexArray(n.vertexArrayObject):(Uu(t.attribSetters||t,n.attribs),n.indices&&e.bindBuffer(Rc,n.indices))}function Gu(e,t){let n=Lu(e,t),r=Hu(e,t),i={program:t,uniformSetters:n,attribSetters:r,uniformLocations:Object.fromEntries(Object.entries(n).map(([e,t])=>[e,t.location])),attribLocations:Object.fromEntries(Object.entries(r).map(([e,t])=>[e,t.location]))};return vc(e)&&(i.uniformBlockSpec=zu(e,t),i.transformFeedbackInfo=Ru(e,t)),i}var Ku=/\s|{|}|;/;function qu(e,t,n,r,i){let a=Cu(n,r,i),o=[];if(t=t.map(function(e){if(!Ku.test(e)){let t=Fc(e);if(t)e=t.text;else{let t=`no element with id: ${e}`;a.errorCallback(t),o.push(t)}}return e}),o.length)return xu(a,``);let s=a.callback;s&&(a.callback=(t,n)=>{s(t,t?void 0:Gu(e,n))});let c=Mu(e,t,a);return c?Gu(e,c):null}var Ju=4,Yu=5123;function Xu(e,t,n,r,i,a){n=n===void 0?Ju:n;let o=t.indices,s=t.elementType,c=r===void 0?t.numElements:r;i=i===void 0?0:i,s||o?a===void 0?e.drawElements(n,c,s===void 0?Yu:t.elementType,i):e.drawElementsInstanced(n,c,s===void 0?Yu:t.elementType,i,a):a===void 0?e.drawArrays(n,i,c):e.drawArraysInstanced(n,i,c,a)}var Zu=6402,Qu=33190,$u=36012,ed=35056,td=36013,nd=32854,rd=32855,id=36194,ad=33189,od=6401,sd=36168,cd=34041,ld=36096,ud=36128,dd=33306,$={};$[cd]=dd,$[od]=ud,$[sd]=ud,$[Zu]=ld,$[ad]=ld,$[Qu]=ld,$[$u]=ld,$[ed]=dd,$[td]=dd;var fd={};fd[nd]=!0,fd[rd]=!0,fd[id]=!0,fd[cd]=!0,fd[ad]=!0,fd[od]=!0,fd[sd]=!0;var pd={addExtensionsToContext:!0},md=/^(.*?)_/;function hd(e,t){yc(e,0);let n=e.getExtension(t);if(n){let r={},i=md.exec(t)[1],a=`_`+i;for(let t in n){let o=n[t],s=typeof o==`function`,c=s?i:a,l=t;t.endsWith(c)&&(l=t.substring(0,t.length-c.length)),e[l]===void 0?s?e[l]=function(e){return function(){return e.apply(n,arguments)}}(o):(e[l]=o,r[l]=o):!s&&e[l]!==o&&Fs(l,e[l],o,t)}r.constructor={name:n.constructor.name},yc(r,0)}return n}var gd=`ANGLE_instanced_arrays.EXT_blend_minmax.EXT_color_buffer_float.EXT_color_buffer_half_float.EXT_disjoint_timer_query.EXT_disjoint_timer_query_webgl2.EXT_frag_depth.EXT_sRGB.EXT_shader_texture_lod.EXT_texture_compression_bptc.EXT_texture_compression_rgtc.EXT_texture_filter_anisotropic.OES_element_index_uint.OES_standard_derivatives.OES_texture_float.OES_texture_float_linear.OES_texture_half_float.OES_texture_half_float_linear.OES_vertex_array_object.WEBGL_color_buffer_float.WEBGL_compressed_texture_atc.WEBGL_compressed_texture_etc1.WEBGL_compressed_texture_etc.WEBGL_compressed_texture_pvrtc.WEBGL_compressed_texture_s3tc.WEBGL_compressed_texture_s3tc_srgb.WEBGL_depth_texture.WEBGL_draw_buffers`.split(`.`);function _d(e){for(let t=0;t<gd.length;++t)hd(e,gd[t])}function vd(e,t){let n=[`webgl2`,`webgl`,`experimental-webgl`],r=null;for(let i=0;i<n.length;++i)if(r=e.getContext(n[i],t),r){pd.addExtensionsToContext&&_d(r);break}return r}function yd(e,t){return vd(e,t)}function bd(e,t){t||=1,t=Math.max(0,t);let n=e.clientWidth*t|0,r=e.clientHeight*t|0;return e.width!==n||e.height!==r?(e.width=n,e.height=r,!0):!1}var xd=150,Sd=`
attribute float a_index;
uniform vec2 u_resolution;
uniform float u_time;
varying float v_color_type;
varying float v_intensity_base;

float hash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

void main() {
  float seed = a_index * 123.456;
  
  float speed_rand = hash2(vec2(seed, 1.1));
  float size_rand = hash2(vec2(seed, 2.2));
  float y_rand = hash2(vec2(seed, 3.3));
  float x_rand = hash2(vec2(seed, 4.4));
  float blink_rand = hash2(vec2(seed, 5.5));
  float color_type_rand = hash2(vec2(seed, 6.6));

  float aspect = u_resolution.x / u_resolution.y;
  float speed = 0.008 + speed_rand * 0.024;
  float size = 0.0006 + 0.0032 * pow(size_rand, 3.8);
  
  float y = -0.45 + y_rand * 0.9;
  
  float margin = 0.05;
  float width = aspect + margin * 2.0;
  float x = fract(x_rand + u_time * speed);
  x = x * width - (aspect * 0.5 + margin);
  
  float wave = sin(u_time * 0.3 + y_rand * 6.283) * 0.005;
  
  float ndc_x = x / (aspect * 0.5);
  float ndc_y = (y + wave) / 0.5;
  
  gl_Position = vec4(ndc_x, ndc_y, 0.0, 1.0);
  
  // Point size in pixels. 
  float pointSize = size * u_resolution.y * 3.5;
  gl_PointSize = max(2.0, pointSize);
  
  float blink = 0.3 + 0.7 * sin(u_time * (1.0 + blink_rand * 2.5) + x_rand * 6.283);
  v_intensity_base = blink;
  v_color_type = color_type_rand;
}
`,Cd=`
precision mediump float;
uniform vec3 u_particle_color;
uniform vec3 u_particle_accent_color;

varying float v_color_type;
varying float v_intensity_base;

void main() {
  vec2 pc = gl_PointCoord - 0.5;
  float dist = length(pc);
  
  float alpha = smoothstep(0.5, 0.1, dist) * v_intensity_base;
  if (alpha < 0.01) discard;
  
  vec3 baseColor = v_color_type > 0.90 ? u_particle_accent_color : u_particle_color;
  
  // Pre-multiplied alpha blending
  gl_FragColor = vec4(baseColor * alpha, alpha);
}
`,wd=({theme:e,isDaylight:t,paused:n=!1,blendMs:r=0,blendProgress:i})=>{let a=(0,I.useRef)(null),o=(0,I.useRef)(null),s=(0,I.useRef)(0),c=(0,I.useRef)(null),[l,u]=Pn([e.primaryColor,e.accentColor],r,i),d=Ye(l)||(t?{r:0,g:0,b:0}:{r:255,g:255,b:255}),f=[d.r/255,d.g/255,d.b/255],p=Ye(u)||d,m=[p.r/255,p.g/255,p.b/255],h=t?[1,1,1]:[0,0,0],g=(0,I.useRef)(n),_=(0,I.useRef)(f),v=(0,I.useRef)(m),y=(0,I.useRef)(h);return g.current=n,_.current=f,v.current=m,y.current=h,(0,I.useEffect)(()=>{let e=a.current;if(!e)return;let t=yd(e,{alpha:!1,depth:!1,antialias:!1});if(!t)return;let n=qu(t,[Sd,Cd],e=>{console.error(`SoraBackground twgl program error:`,e)});if(!n)return;let r=new Float32Array(xd);for(let e=0;e<xd;e++)r[e]=e;let i=_c(t,{a_index:{numComponents:1,data:r}}),l=null,u=()=>{o.current===null&&(o.current=requestAnimationFrame(d))},d=r=>{if(o.current=null,!g.current&&l!==null){let e=(r-l)/1e3;s.current+=e}l=g.current?null:r,bd(e),t.viewport(0,0,t.canvas.width,t.canvas.height);let a=y.current;t.clearColor(a[0],a[1],a[2],1),t.clear(t.COLOR_BUFFER_BIT),t.enable(t.BLEND),t.blendFunc(t.ONE,t.ONE_MINUS_SRC_ALPHA);let c={u_resolution:[t.canvas.width,t.canvas.height],u_time:s.current,u_particle_color:_.current,u_particle_accent_color:v.current};t.useProgram(n.program),Wu(t,n,i),Vu(n,c),Xu(t,i,t.POINTS),g.current||u()},f=new ResizeObserver(u);return f.observe(e),c.current=u,u(),()=>{c.current=null,f.disconnect(),o.current!==null&&(cancelAnimationFrame(o.current),o.current=null),t.deleteProgram(n.program),i.attribs&&i.attribs.a_index&&i.attribs.a_index.buffer&&t.deleteBuffer(i.attribs.a_index.buffer)}},[]),(0,I.useEffect)(()=>{c.current?.()},[n,t,l,u]),(0,L.jsx)(`canvas`,{ref:a,className:`absolute inset-0 w-full h-full block pointer-events-none`,style:{width:`100%`,height:`100%`,willChange:`transform`,transform:`translateZ(0)`}})},Td={id:`bg-sora`,titleKey:`options.soraBackgroundSettings`},Ed=({t:e,tuning:t,onTuningChange:n})=>(0,L.jsx)(s,{def:Td,children:(0,L.jsx)(g,{label:e(`options.soraBlank`),note:e(`options.soraBlankDesc`),checked:t.blank,onChange:e=>n?.({blank:e})})}),Dd=e({default:()=>Od}),Od=tn({mode:`sora`,order:50,labelKey:`options.visualizerBackgroundModeSora`,labelFallback:`Sora`,glyph:(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(`path`,{d:`M12 5.5l1.2 2.9 2.9 1.2-2.9 1.2L12 13.7l-1.2-2.9-2.9-1.2 2.9-1.2z`}),(0,L.jsx)(`path`,{d:`M5.5 16.5h.01M18 15.5h.01M7 7h.01`,strokeWidth:`2.2`,opacity:`0.5`})]}),command:{title:`Background: Sora`,description:`Switch background to Sora (starry sky) layout`,keywords:[`sora`,`starry sky`,`star`,`星空`,`空`,`背景切换到 空`,`背景切换到空`,`背景切换到Sora`,`背景切换到星空`]},render:({config:e,theme:t,isDaylight:n,paused:r,staticMode:i,blendMs:a,blendProgress:o})=>(0,L.jsx)(`div`,{className:`absolute inset-0 z-0`,style:{backgroundColor:n?`#ffffff`:`#000000`},children:!e?.sora?.tuning?.blank&&(0,L.jsx)(wd,{theme:t,isDaylight:n,paused:r||i,blendMs:a,blendProgress:o})}),renderSettingsPanel:({config:e,actions:t,t:n})=>(0,L.jsx)(Ed,{t:n,tuning:e?.sora?.tuning??He,onTuningChange:t?.sora?.onTuningChange}),renderQuickControls:({config:e,actions:t,t:n})=>{let r=e?.sora?.tuning??He;return(0,L.jsx)(Te,{active:r.blank,label:n(`options.soraBlank`),onToggle:()=>t?.sora?.onTuningChange?.({blank:!r.blank}),children:(0,L.jsx)(Re,{size:14})})},resetSettings:e=>e?.sora?.onResetTuning?.()}),kd=({urlBackgroundList:e=[],urlBackgroundSelectedId:t=null})=>{let n=(0,I.useMemo)(()=>Oe(e.find(e=>e.id===t)),[e,t]),r=(0,I.useRef)(null),[i,a]=(0,I.useState)(!1);return(0,I.useEffect)(()=>{a(!1);let e=r.current;if(!e)return;let t=e.getBoundingClientRect();if(t.width>0&&t.height>0){a(!0);return}let n=new ResizeObserver(e=>{for(let t of e){let{width:e,height:r}=t.contentRect;e>0&&r>0&&(a(!0),n.disconnect())}});return n.observe(e),()=>{n.disconnect()}},[n]),n?.url?(0,L.jsxs)(`div`,{ref:r,className:`absolute inset-0 z-0 overflow-hidden`,children:[i&&(0,L.jsx)(`iframe`,{src:n.url,title:n.note||n.url,className:`w-full h-full border-0`,style:{pointerEvents:`none`},sandbox:`allow-scripts`,allowFullScreen:!0},n.url),(0,L.jsx)(`div`,{className:`absolute inset-0`,style:{background:`linear-gradient(to bottom, rgba(0,0,0,0.15), rgba(0,0,0,0.35))`,pointerEvents:`none`}})]}):null},Ad={id:`bg-url`,titleKey:`options.urlBackgroundSettings`},jd=()=>`url-bg-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,Md=({t:e,urlBackgroundList:t=[],urlBackgroundSelectedId:n=null,onAddUrlBackgroundItem:r,onUpdateUrlBackgroundItem:i,onDeleteUrlBackgroundItem:a,onSetUrlBackgroundSelectedId:o})=>{let[l,u]=(0,I.useState)(!1),[m,h]=(0,I.useState)(null),[g,_]=(0,I.useState)(``),[v,y]=(0,I.useState)(``),b=(0,I.useCallback)(()=>{_(``),y(``),u(!1),h(null)},[]),x=(0,I.useCallback)(()=>{let e=Ae(g);if(!e)return;let t={id:jd(),url:e,note:v.trim()||e};r?.(t),o?.(t.id),b()},[g,v,r,o,b]),S=(0,I.useCallback)(e=>{u(!1),h(e.id),_(e.url),y(e.note)},[]),C=(0,I.useCallback)(()=>{if(!m)return;let e=Ae(g);e&&(i?.(m,{url:e,note:v.trim()||e}),b())},[m,g,v,i,b]),w=t=>(0,L.jsx)(c,{below:(0,L.jsxs)(`div`,{className:`flex flex-col gap-2 [&>input]:w-full`,children:[(0,L.jsx)(f,{type:`url`,value:g,onChange:_,placeholder:`https://example.com`}),(0,L.jsx)(f,{value:v,onChange:y,placeholder:e(`options.urlBackgroundNotePlaceholder`)}),(0,L.jsxs)(`div`,{className:`flex justify-end gap-2`,children:[(0,L.jsx)(d,{onClick:b,children:e(`ui.cancel`)}),(0,L.jsx)(d,{variant:`primary`,onClick:t,disabled:!g.trim(),children:e(`options.save`)})]})]})});return(0,L.jsxs)(s,{def:Ad,foot:e(`options.urlBackgroundSettingsDesc`),children:[t.map(t=>m===t.id?(0,L.jsx)(I.Fragment,{children:w(C)},t.id):(0,L.jsxs)(c,{label:(0,L.jsxs)(`button`,{type:`button`,role:`radio`,"aria-checked":t.id===n,onClick:()=>o?.(t.id),className:`flex w-full min-w-0 items-center gap-2.5 rounded text-left`,children:[(0,L.jsx)(`span`,{"aria-hidden":!0,className:`st-t-fast h-4 w-4 shrink-0 rounded-full transition-shadow ${t.id===n?`shadow-[inset_0_0_0_5px_var(--st-accent)]`:`shadow-[inset_0_0_0_1.5px_var(--st-t3)]`}`}),(0,L.jsxs)(`span`,{className:`min-w-0`,children:[(0,L.jsx)(`span`,{className:`block truncate`,children:t.note}),(0,L.jsx)(`span`,{className:`block truncate text-xs leading-[18px] text-[color:var(--st-t2)]`,children:t.url})]})]}),children:[(0,L.jsx)(d,{icon:Ie,tip:e(`options.urlBackgroundEdit`),onClick:()=>S(t)}),(0,L.jsx)(d,{icon:ze,tip:e(`options.urlBackgroundDelete`),onClick:()=>a?.(t.id)})]},t.id)),l?w(x):(0,L.jsx)(c,{label:t.length===0?(0,L.jsx)(p,{children:e(`options.urlBackgroundEmpty`)}):void 0,children:(0,L.jsx)(d,{icon:Le,onClick:()=>{h(null),_(``),y(``),u(!0)},children:e(`options.urlBackgroundAdd`)})})]})},Nd=e({default:()=>Pd}),Pd=tn({mode:`url`,order:40,labelKey:`options.visualizerBackgroundModeUrl`,labelFallback:`Embed`,glyph:(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(`rect`,{x:`3.5`,y:`5`,width:`17`,height:`14`,rx:`2`}),(0,L.jsx)(`path`,{d:`M3.5 9.5h17`,opacity:`0.55`})]}),command:{title:`Background: Embedded Background`,description:`Switch background to embedded webpage mode`,keywords:[`embedded background`,`embed background`,`background embed`,`background url`,`url background`,`url`,`webpage`,`嵌入背景`,`网页背景`,`背景切换到 嵌入背景`,`背景切换到嵌入背景`]},render:({config:e})=>(0,L.jsx)(kd,{urlBackgroundList:e?.url?.items,urlBackgroundSelectedId:e?.url?.selectedId}),renderSettingsPanel:({config:e,actions:t,...n})=>(0,L.jsx)(Md,{...n,urlBackgroundList:e?.url?.items,urlBackgroundSelectedId:e?.url?.selectedId,onAddUrlBackgroundItem:t?.url?.onAdd,onUpdateUrlBackgroundItem:t?.url?.onUpdate,onDeleteUrlBackgroundItem:t?.url?.onDelete,onSetUrlBackgroundSelectedId:t?.url?.onSelect})}),{entries:Fd,byMode:Id}=(e=>{let t=Object.entries(e).map(([e,t])=>{if(!t.default)throw Error(`[VisualizerBackgroundRegistry] Missing default export in ${e}`);return t.default}),n={};return t.forEach(e=>{if(n[e.mode])throw Error(`[VisualizerBackgroundRegistry] Duplicate background mode "${e.mode}"`);n[e.mode]=e}),{entries:[...t].sort((e,t)=>e.order-t.order),byMode:n}})(Object.assign({"./common/entry.tsx":sr,"./latent/entry.tsx":bi,"./monet/entry.tsx":Xa,"./nomand/entry.tsx":ls,"./sora/entry.tsx":Dd,"./url/entry.tsx":Nd}));We(`VisualizerBackgroundRegistry`,Fd.map(e=>e.mode),Ke);var Ld=e=>typeof e==`string`&&!!Id[e],Rd=e=>Id[e]??Id.latent,zd=(e,t)=>{let n=Rd(e),r=t(n.labelKey);return!r||r===n.labelKey?n.labelFallback:r},Bd=e=>!Id[e.mode]&&(Id[e.mode]=e,Fd.push(e),Fd.sort((e,t)=>e.order-t.order),!0),Vd=e=>{if(!Id[e])return!1;delete Id[e];let t=Fd.findIndex(t=>t.mode===e);return t>=0&&Fd.splice(t,1),!0},Hd=e=>e.config?.transparent?null:Rd(e.config?.mode??`latent`).render(e),Ud=`video_layer_file_handle`,Wd=()=>typeof window<`u`&&typeof window.showOpenFilePicker==`function`,Gd=()=>new Promise(e=>{let t=document.createElement(`input`);t.type=`file`,t.accept=`video/*`,t.addEventListener(`change`,()=>e(t.files?.[0]??null),{once:!0}),t.addEventListener(`cancel`,()=>e(null),{once:!0}),t.click()}),Kd=async()=>{let e=window.showOpenFilePicker;if(!e){let e=await Gd();return e?{file:e,handle:null}:null}try{let[t]=await e({multiple:!1,types:[{description:`Video`,accept:{"video/*":[`.mp4`,`.webm`,`.mov`,`.m4v`,`.mkv`,`.ogv`]}}]});return t?{file:await t.getFile(),handle:t}:null}catch(e){if(e instanceof DOMException&&e.name===`AbortError`)return null;throw e}},qd=e=>i(Ud,e),Jd=()=>o(Ud),Yd=()=>a(Ud),Xd=async(e,t)=>{let n=e,r=await n.queryPermission?.({mode:`read`})??`granted`;if(r!==`granted`&&t&&n.requestPermission&&(r=await n.requestPermission({mode:`read`})),r!==`granted`)return{status:`needs-permission`};try{return{status:`ready`,file:await e.getFile()}}catch{return{status:`missing`}}},Zd={min:.1,max:1},Qd=.6,$d=`video_layer_enabled`,ef=`video_layer_url`,tf=`video_layer_opacity`,nf=`video_layer_fit`,rf=e=>Number.isFinite(e)?Math.max(Zd.min,Math.min(Zd.max,e)):Qd,af=(e,t)=>{typeof window<`u`&&localStorage.setItem(e,t)},of=!1,sf=x((e,t)=>{let n=0,r=n=>{let r=t().localFileUrl;r&&URL.revokeObjectURL(r),e({localFileUrl:URL.createObjectURL(n),localFileName:n.name,localFileStatus:`ready`})},i=()=>{let n=t().localFileUrl;n&&URL.revokeObjectURL(n),e({localFileUrl:null,localFileName:null,localFileStatus:`none`})},a=async t=>{let a=n,o=await Jd();if(!o||a!==n)return;let s;try{s=await Xd(o,t)}catch(e){console.warn(`[VideoLayer] Failed to read the stored video handle:`,e);return}a===n&&(s.status===`ready`?r(s.file):s.status===`needs-permission`?e({localFileName:o.name,localFileStatus:`needs-permission`}):(await Yd(),a===n&&i()))};return{videoLayerEnabled:w($d,!1),videoLayerUrl:C(ef,``),videoLayerOpacity:rf(Number(C(tf,String(Qd)))),videoLayerFit:C(nf,`cover`)===`contain`?`contain`:`cover`,localFileUrl:null,localFileName:null,localFileStatus:`none`,canPersistLocalFile:Wd(),setVideoLayerEnabled:t=>{e({videoLayerEnabled:t}),S($d,t)},setVideoLayerUrl:t=>{let n=t.trim();e({videoLayerUrl:n}),af(ef,n)},setVideoLayerOpacity:t=>{let n=rf(t);e({videoLayerOpacity:n}),af(tf,String(n))},setVideoLayerFit:t=>{e({videoLayerFit:t}),af(nf,t)},pickLocalFile:async()=>{let e=await Kd();return e?(n+=1,of=!0,e.handle?await qd(e.handle):await Yd(),r(e.file),t().setVideoLayerEnabled(!0),e.file.name):null},clearLocalFile:async()=>{n+=1,of=!0,i(),await Yd()},restoreLocalFile:()=>a(!1),regrantLocalFile:()=>a(!0)}}),cf=()=>{of||(of=!0,sf.getState().restoreLocalFile())},lf=2e3,uf=.35,df=1,ff=({paused:e})=>{let t=(0,I.useRef)(null),n=(0,I.useRef)(e);n.current=e;let r=(0,I.useRef)(()=>{}),{enabled:i,url:a,opacity:o,fit:s,localFileUrl:c}=sf(De(e=>({enabled:e.videoLayerEnabled,url:e.videoLayerUrl,opacity:e.videoLayerOpacity,fit:e.videoLayerFit,localFileUrl:e.localFileUrl}))),l=c??(a||null),u=i&&!!l;return(0,I.useEffect)(()=>{cf()},[]),(0,I.useEffect)(()=>{let e=t.current;if(!u||!e)return;let i=()=>{if(n.current&&rt(tt.getState())===Ue.PLAYING||!Number.isFinite(e.duration)||e.duration<=0||e.seeking)return;let t=Ze.get()%e.duration;Math.abs(e.currentTime-t)>uf&&(e.currentTime=t)},a=()=>{rt(tt.getState())===Ue.PLAYING&&!n.current?e.play().catch(()=>{}):e.pause()},o=()=>{i(),a()};r.current=i,e.addEventListener(`loadedmetadata`,o),e.readyState>=HTMLMediaElement.HAVE_METADATA&&o();let s=tt.subscribe((e,t)=>{rt(e)!==rt(t)&&a(),et(e)!==et(t)&&i()}),c=Ze.get(),l=Ze.on(`change`,e=>{Math.abs(e-c)>df&&i(),c=e}),d=window.setInterval(i,lf);return()=>{window.clearInterval(d),l(),s(),e.removeEventListener(`loadedmetadata`,o),e.pause()}},[u,l]),(0,I.useEffect)(()=>{let n=t.current;u&&n&&(e?n.pause():rt(tt.getState())===Ue.PLAYING&&(r.current(),n.play().catch(()=>{})))},[u,e]),!u||!l?null:(0,L.jsx)(`video`,{ref:t,src:l,muted:!0,loop:!0,playsInline:!0,preload:`auto`,"aria-hidden":!0,className:`absolute inset-0 h-full w-full pointer-events-none`,style:{opacity:o,objectFit:s}},l)},pf=(e,t)=>{let n=(e.enter.delay??0)+e.enter.duration;return{leave:{...e.leave,delay:0,duration:n,easing:`linear`},enter:{...e.enter,delay:0,duration:n,easing:`linear`},progress:t}},mf=(e,t,n)=>{let r=Math.min(1,Math.max(0,t.get()));if(r>=1)return e.playState===`paused`&&e.play(),null;let i=!0,a=()=>{i=!1,s()},o=t=>{if(!i)return;let o=jn(t,r);if(o>=1){a(),e.finish();return}e.currentTime=o*n};e.pause();let s=t.on(`change`,o);return o(t.get()),()=>{i&&(a(),e.play())}},hf=()=>{},gf=e=>e.map(e=>({...e,waits:!1})),_f=(e,t,n,r)=>{let i=e[e.length-1],a=i.leaving&&e.length>1?e.slice(0,-1):e,o=a[a.length-1];if(o.value===t)return n?o.waits&&!r?gf(e):e:e.length===1&&!o.waits?e:[{...o,waits:!1}];let s={key:i.key+1,value:t,leaving:!1,comesIn:n,waits:n&&r};if(!n)return[s];let c=a.length>1?a[a.length-2]:null;return o.waits?c?c.value===t?[{...c,leaving:!1,waits:!1}]:[{...c,waits:s.waits},s]:[s]:c?.value===t?[{...c,leaving:!1,waits:!1},{...o,leaving:!0,waits:!1}]:[{...o,leaving:!0,waits:s.waits},s]},vf=(e,t)=>{let n=e[e.length-1];return n.key===t&&n.waits?gf(e):e},yf=1e3,bf=(e,t,n)=>{let[r,i]=(0,I.useState)(()=>[{key:0,value:e,leaving:!1,comesIn:!1,waits:!1}]),a=_f(r,e,t,n);return a!==r&&i(a),[a,(0,I.useCallback)(e=>{i(t=>t.filter(t=>t.key!==e))},[]),(0,I.useCallback)(e=>{i(t=>vf(t,e))},[])]},xf=(e,t,n,r,i)=>{let a=(0,I.useRef)(null),o=(0,I.useRef)(null),[s]=(0,I.useState)(()=>t.comesIn&&n?{...n.enter,progress:n.progress}:null),{key:c,leaving:l,waits:u}=t;(0,I.useLayoutEffect)(()=>{let t=e.current;if(!s||!t||typeof t.animate!=`function`)return;let{from:n,delay:r,duration:c,easing:l}=s,u=t.animate([{...n,offset:0}],{delay:r,duration:c,easing:l,fill:`backwards`});a.current=u;let d=i?.();return d&&u.finished.then(d,d),()=>{o.current?.(),u.cancel(),d?.()}},[e,s,i]);let d=u&&!l,f=!!s?.progress&&n?.progress===s?.progress;(0,I.useLayoutEffect)(()=>{let e=a.current;e&&(d?e.pause():f&&s?.progress?o.current??=mf(e,s.progress,(s.delay??0)+s.duration)??hf:(o.current?.(),o.current=hf,e.playState===`paused`&&e.play()))},[s,d,f]),(0,I.useLayoutEffect)(()=>{if(!l)return;let t=e.current;if(!n||!t||typeof t.animate!=`function`){r(c);return}if(u)return;let s=a.current;if(s?.playState===`running`||s?.playState===`paused`){try{s.commitStyles()}catch{}o.current?.(),s.cancel()}let{to:d,...f}=n.leave,p=t.animate([{...d,offset:1}],{...f,fill:`forwards`});p.onfinish=()=>r(c);let m=(f.delay??0)+f.duration,h=n.progress?mf(p,n.progress,m):null,g=h?void 0:window.setTimeout(()=>r(c),m+yf),_=i?.();return()=>{window.clearTimeout(g),h?.(),p.cancel(),_?.()}},[e,l,u,n,r,c,i])},Sf=1e3,Cf=(e,t)=>t&&!e?.transparent?e?.mode??`latent`:null,wf=(e,t)=>Cf(e,!0)===t?e:{...e,mode:t,transparent:!1},Tf=(e,t,n)=>{let r=Cf(e.config,t);if(r===null)return null;let i=n?Rd(r).song?.({...e,config:wf(e.config,r)})??[]:[];return JSON.stringify([r,...i])},Ef=e=>JSON.parse(e)[0],Df=e=>({...e,leave:{to:{opacity:1,filter:`none`,transform:`none`},duration:(e.enter.delay??0)+e.enter.duration,easing:`linear`}}),Of=({background:e,inputs:t,now:n,transition:r,styleWaits:i,onLeft:a,onStart:o,render:s})=>{let c=(0,I.useRef)(null);xf(c,e,r,a);let{key:l,value:u,leaving:d}=e,f=d||i||u!==n,p=(0,I.useRef)(t),m=p.current,h=f?{...t,config:m.config,coverUrl:m.coverUrl,seed:m.seed,theme:m.theme}:t;(0,I.useLayoutEffect)(()=>{p.current=h});let g=e.waits&&!d,_=(0,I.useRef)(!1),v=(0,I.useRef)(i),y=(0,I.useRef)(!1),b=(0,I.useRef)(!1),x=(0,I.useCallback)(()=>{_.current&&y.current&&!v.current&&o(l)},[o,l]),S=(0,I.useMemo)(()=>({claim:()=>{b.current=!0},drawn:()=>{y.current=!0,x()}}),[x]);if((0,I.useLayoutEffect)(()=>{b.current||(y.current=!0)},[]),(0,I.useLayoutEffect)(()=>(_.current=g,v.current=i,x(),()=>{_.current=!1}),[g,i,x]),(0,I.useEffect)(()=>{if(!g)return;let e=window.setTimeout(()=>S.drawn(),Sf);return()=>window.clearTimeout(e)},[g,S]),u===null)return null;let C=Ef(u);return(0,L.jsx)(`div`,{ref:c,className:`absolute inset-0`,inert:d,"data-visualizer-background":C,children:(0,L.jsx)(En.Provider,{value:S,children:(0,L.jsx)(On.Provider,{value:e.waits&&!d,children:s({...h,config:wf(h.config,C)})})})})},kf=({inputs:e,drawn:t,transition:n,waits:r,render:i})=>{let a=n!==null,o=Tf(e,t,a),[s,c,l]=bf((0,I.useDeferredValue)(o),a,a),u=(0,I.useMemo)(()=>n?Df(n):null,[n]),d=s.findIndex(e=>!e.leaving),f=d>=0&&s[d].value!==null;return(0,L.jsx)(L.Fragment,{children:s.map((t,a)=>(0,L.jsx)(Of,{background:t,inputs:e,now:o,transition:t.leaving&&f&&a<d?u:n,styleWaits:r,onLeft:c,onStart:l,render:i},t.key))})},Af=!1,jf=new Set,Mf=e=>(jf.add(e),()=>{jf.delete(e)}),Nf=()=>Af,Pf=()=>(0,I.useSyncExternalStore)(Mf,Nf,()=>!1),Ff=(0,I.createContext)(null),If=({theme:e,audioPower:t,audioBands:n,sharedProps:i,renderBackground:a,transition:o=null,waits:s=!1})=>{let c=i?.staticMode??!1,l=i?.paused??!1;return(0,L.jsxs)(L.Fragment,{children:[(0,L.jsx)(kf,{inputs:{config:i?.background,theme:e,isDaylight:i?.isDaylight??!1,coverUrl:qt(i?.coverUrl,1024)||void 0,audioPower:t,audioBands:n,seed:i?.seed,staticMode:c||(i?.backgroundStaticMode??!1),paused:l,blendMs:o?(o.enter.delay??0)+o.enter.duration:0,blendProgress:o?.progress},drawn:a,transition:o,waits:s,render:e=>(0,L.jsx)(Hd,{...e})}),!i?.isPreviewMode&&!c&&r&&(0,L.jsx)(ff,{paused:l})]})},Lf=({entry:e,props:t,transition:n,waits:r,children:i})=>{let[a,o]=(0,I.useState)(null),s=(0,I.useMemo)(()=>({pointerArea:a}),[a]),c=!t.isPreviewMode&&!t.staticMode,l={theme:t.theme,isDaylight:t.isDaylight??!1,paused:t.paused??!1},u=Pf()&&!t.isPreviewMode&&!t.staticMode;return(0,L.jsxs)(`div`,{ref:o,className:`relative w-full h-full overflow-hidden`,style:{opacity:t.visualizerOpacity??1},children:[(0,L.jsx)(If,{theme:t.theme,audioPower:t.audioPower,audioBands:t.audioBands,sharedProps:e.background?{...t,background:e.background(t)}:t,renderBackground:e.background!==!1&&!u,transition:n,waits:r}),c&&(0,L.jsx)(nt,{slot:`player.stage.back`,...l}),(0,L.jsx)(Ff.Provider,{value:s,children:i}),c&&(0,L.jsx)(nt,{slot:`player.stage.front`,...l,className:`absolute inset-0 pointer-events-none z-20`})]})};export{qt as A,fn as C,bn as D,Cn as E,bt as F,Et as M,Ot as N,$t as O,wt as P,pn as S,wn as T,Zr as _,pf as a,En as b,sf as c,Bd as d,zd as f,Xr as g,Vd as h,Pf as i,Dt as j,en as k,Hd as l,Ld as m,Ff as n,xf as o,Rd as p,If as r,bf as s,Lf as t,Fd as u,Zn as v,Tn as w,Dn as x,jn as y};