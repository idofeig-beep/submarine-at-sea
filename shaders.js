// All GLSL for the scene. Everything is WebGL2 / GLSL ES 3.00.
export const HEAD = `precision highp float; precision highp int; precision highp sampler2D;
#define PI 3.14159265359
`;
export const FS_VERT = HEAD + `in vec3 position; out vec2 vUv; void main(){ vUv = position.xy*.5+.5; gl_Position = vec4(position.xy, 0., 1.); }`;

/* ---------- shared helpers ---------- */
export const COMMON = `
uniform sampler2D uSky; uniform float uSkyRot, uSkyGain, uSkySat;
uniform vec3 uSunDir, uSunCol, uSunW, uSkyIrr;      // uSunDir points to the sun; uSunW is the refracted sun direction
uniform vec3 uSunU; uniform float uCamH; uniform vec3 uCam; uniform float uTime, uScroll, uSurf, uSubY, uChopFoam;
uniform vec3 uSigma, uKd, uWaterCol, uTopCol;
uniform sampler2D uD0,uD1,uD2,uS0,uS1,uS2, uWake, uCaus, uNoise, uFoamTex;
uniform sampler2D uShA, uShW; uniform mat4 uShAM, uShWM;
const vec3 LL = vec3(341., 61., 11.);
float sat(float x){ return clamp(x,0.,1.); }
float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
vec3 sky(vec3 d, float lod){
  vec2 uv = vec2(atan(d.z,d.x)/(2.*PI)+uSkyRot, asin(clamp(d.y,0.004,1.))/(PI*.5));
  uv.y = clamp(uv.y, exp2(lod)*.5/2048., 1.-exp2(lod)*.5/2048.);
  vec3 e = pow(textureLod(uSky, uv, lod).rgb, vec3(2.2));
  e = e/(1.-min(e, vec3(.982))) * uSkyGain; float l = lum(e);
  return max(mix(vec3(l), e, uSkySat), 0.);
}
vec2 wakeUV(vec2 p){ return vec2((p.x+420.)/540., (p.y+135.)/270.); }
vec4 wake(vec2 p){ vec2 u = wakeUV(p); vec2 e = smoothstep(vec2(0.), vec2(.12,.08), u)*smoothstep(vec2(0.), vec2(.04,.08), 1.-u); return textureLod(uWake, u, 0.)*e.x*e.y*uSurf; }
vec2 wuv(vec2 p){ return p+vec2(uScroll,0.); }
vec3 disp(vec2 p, float lod){
  vec2 q = wuv(p);
  return textureLod(uD0, q/LL.x, lod).xyz + textureLod(uD1, q/LL.y, max(0.,lod+2.48)*step(.001,lod)).xyz + (lod<.6 ? textureLod(uD2, q/LL.z, 0.).xyz : vec3(0.));
}
float waterH(vec2 p, float lod){ vec2 q=p; for(int i=0;i<3;i++) q = p-disp(q,lod).xz; return disp(q,lod).y + wake(q).x; }
float waterHx(vec2 p){ vec2 q=p; for(int i=0;i<8;i++) q = mix(q,p-disp(q,0.).xz,.88); return disp(q,0.).y + wake(q).x; }
float shadowTap(sampler2D m, vec3 c){ return step(c.z, textureLod(m, c.xy, 0.).r); }
float shadow(sampler2D m, mat4 M, vec3 p, float bias, float rad, float rot){
  vec3 c = (M*vec4(p,1.)).xyz; if(any(lessThan(c.xy,vec2(0.)))||any(greaterThan(c.xy,vec2(1.)))) return 1.;
  c.z -= bias; vec2 px = rad/vec2(textureSize(m,0)); float s=0., cs=cos(rot), sn=sin(rot); mat2 r=mat2(cs,sn,-sn,cs);
  s+=shadowTap(m, c+vec3(r*vec2(-.94,-.4)*px,0.)); s+=shadowTap(m, c+vec3(r*vec2(.94,-.77)*px,0.)); s+=shadowTap(m, c+vec3(r*vec2(-.09,-.93)*px,0.)); s+=shadowTap(m, c+vec3(r*vec2(.34,.29)*px,0.));
  s+=shadowTap(m, c+vec3(r*vec2(-.91,.46)*px,0.)); s+=shadowTap(m, c+vec3(r*vec2(-.38,.28)*px,0.)); s+=shadowTap(m, c+vec3(r*vec2(.97,.1)*px,0.)); s+=shadowTap(m, c+vec3(r*vec2(.2,.95)*px,0.));
  return s/8.;
}
float shadow1(sampler2D m, mat4 M, vec3 p, vec2 j){ vec3 c=(M*vec4(p,1.)).xyz; if(any(lessThan(c.xy,vec2(0.)))||any(greaterThan(c.xy,vec2(1.)))) return 1.; return shadowTap(m, c+vec3(j/vec2(textureSize(m,0)),0.)); }
float caustic(vec3 p, float lod){ vec2 q = p.xz - uSunW.xz/uSunW.y*p.y; return textureLod(uCaus, wuv(q)/LL.y, lod).r; }
// radiance the water body itself sends along a direction, at a given depth
vec3 bodyLight(vec3 d, float depth){ return uWaterCol*(uSunU*max(uSunDir.y,.05)*.55+uSkyIrr)*exp(-uKd*max(depth,0.))*mix(.22,1.5,smoothstep(-1.,1.,d.y)); }
float D_ggx(float nh, float a2){ float d = nh*nh*(a2-1.)+1.; return a2/(PI*d*d); }
float V_smith(float nl,float nv,float a2){ return .5/(nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2)+1e-5); }
`;

/* ---------- ocean: Tessendorf spectrum evolved on the GPU ---------- */
export const EVOLVE = HEAD + `uniform sampler2D uH0; uniform float uL, uT; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
vec2 cm(vec2 x, vec2 y){ return vec2(x.x*y.x-x.y*y.y, x.x*y.y+x.y*y.x); }
void main(){ ivec2 id=ivec2(gl_FragCoord.xy); vec4 h0=texelFetch(uH0,id,0); vec2 n=vec2(id); n-=step(vec2(128.),n)*256.; vec2 k=n*2.*PI/uL; float kl=max(length(k),1e-5);
 float w=sqrt(9.81*kl); vec2 e=vec2(cos(w*uT),sin(w*uT)); vec2 h=cm(h0.xy,e)+cm(h0.zw,vec2(e.x,-e.y)); vec2 ih=vec2(-h.y,h.x); float ik=1./kl;
 vec2 Dx=ih*k.x*ik, Dz=ih*k.y*ik, Dy=h, Dxz=-h*k.x*k.y*ik, Yx=ih*k.x, Yz=ih*k.y, Xx=-h*k.x*k.x*ik, Zz=-h*k.y*k.y*ik;
 #define PK(p,q) vec2(p.x-q.y, p.y+q.x)
 a=vec4(PK(Dx,Dz), PK(Dy,Dxz)); b=vec4(PK(Yx,Yz), PK(Xx,Zz)); }`;
// Each pass does two radix-2 stages at once (radix 4), so 256 points take 4 passes per direction.
export const FFT = HEAD + `uniform sampler2D uA,uB; uniform float uSub; uniform int uDir; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
vec4 cm(vec2 x, vec4 y){ return vec4(x.x*y.x-x.y*y.y, x.x*y.y+x.y*y.x, x.x*y.z-x.y*y.w, x.x*y.w+x.y*y.z); }
#define P(k) (uDir==0?ivec2(k,id.y):ivec2(id.x,k))
void half1(ivec2 id,int e,int s,out vec4 ra,out vec4 rb){ int h=s/2, k=(e/s)*h+(e%h); float t=2.*PI*float(e%s)/float(s); vec2 w=vec2(cos(t),sin(t)); ra=texelFetch(uA,P(k),0)+cm(w,texelFetch(uA,P(k+128),0)); rb=texelFetch(uB,P(k),0)+cm(w,texelFetch(uB,P(k+128),0)); }
void main(){ ivec2 id=ivec2(gl_FragCoord.xy); int i=uDir==0?id.x:id.y, S=int(uSub), h=S/2, e=(i/S)*h+(i%h); vec4 a0,b0,a1,b1; half1(id,e,h,a0,b0); half1(id,e+128,h,a1,b1); float t=2.*PI*float(i%S)/uSub; vec2 w=vec2(cos(t),sin(t)); a=a0+cm(w,a1); b=b0+cm(w,b1); }`;
export const ASSEMBLE = HEAD + `uniform sampler2D uA,uB,uPrev; uniform float uChop,uDt,uThr; layout(location=0) out vec4 d; layout(location=1) out vec4 s;
void main(){ ivec2 id=ivec2(gl_FragCoord.xy); vec4 a=texelFetch(uA,id,0), b=texelFetch(uB,id,0); float xx=1.+uChop*b.z, zz=1.+uChop*b.w, xz=uChop*a.w; float J=xx*zz-xz*xz;
 vec2 sl=b.xy/max(vec2(xx,zz),.35); float pf=texelFetch(uPrev,id,0).w; pf=0.; ivec2 o; for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) pf+=texelFetch(uPrev,(id+ivec2(i,j)+256)%256,0).w*(i==0&&j==0?.6:.05);
 float f=max(pf*exp(-uDt*.32)-uDt*.012, clamp((uThr-J)*2.4,0.,1.));
 d=vec4(uChop*a.x, a.z, uChop*a.y, f); s=vec4(sl, dot(sl,sl), J); }`;

/* ---------- one-time textures ---------- */
const TILE_NOISE = `
vec2 h2(vec2 p, float per, float sd){ p=mod(p,per); vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)+sd*.317); a+=dot(a,a.yzx+33.33); return fract((a.xx+a.yz)*a.zy); }
float gn(vec2 p,float per,float sd){ vec2 i=floor(p),f=p-i; vec2 u=f*f*f*(f*(f*6.-15.)+10.);
 #define G(o) dot(normalize(h2(i+o,per,sd)-.5+1e-4), f-o)
 return mix(mix(G(vec2(0,0)),G(vec2(1,0)),u.x),mix(G(vec2(0,1)),G(vec2(1,1)),u.x),u.y)*1.4; }
float fbm(vec2 u,float per,float sd,int o){ float s=0.,a=.5; for(int i=0;i<o;i++){ s+=a*gn(u*per,per,sd+float(i)*7.3); per*=2.; a*=.5; } return s; }
vec3 wor(vec2 p,float per,float sd){ vec2 i=floor(p),f=p-i; float a=9.,b=9.,id=0.; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 o=vec2(x,y); vec2 h=h2(i+o,per,sd); vec2 r=o+h-f; float d=dot(r,r); if(d<a){b=a;a=d;id=h.x;} else if(d<b) b=d; } return vec3(sqrt(a),sqrt(b),id); }
`;
export const NOISE = HEAD + TILE_NOISE + `in vec2 vUv; out vec4 o; void main(){ o=vec4(fbm(vUv,4.,1.,8), fbm(vUv,8.,2.,7), fbm(vUv,32.,3.,5), fbm(vUv,3.,4.,9))*.5+.5; }`;
export const FOAM = HEAD + TILE_NOISE + `in vec2 vUv; out vec4 o; void main(){ vec2 u=vUv; vec2 w=vec2(fbm(u,6.,11.,5),fbm(u,6.,12.,5)); vec2 q=u+w*.055; float s=0.,t=0.,a=1.; float per=13.;
 for(int i=0;i<5;i++){ vec3 v=wor(q*per,per,20.+float(i)); float e=1.-smoothstep(.0,.34,v.y-v.x); e*=.55+.45*smoothstep(-.35,.35,fbm(u,8.,40.+float(i),4)); s+=a*e; t+=a; a*=.74; per*=2.; q+=w*.012; }
 float lace=s/t, mass=fbm(u+w*.03,9.,60.,8)*.5+.5, fine=fbm(u,64.,70.,5)*.5+.5; float v=lace*.40+mass*.62+(fine-.5)*.34; o=vec4(smoothstep(.22,.82,v), lace, mass, 1.); }`;
export const PLATE = HEAD + TILE_NOISE + `in vec2 vUv; out vec4 o; 
float rid(vec2 c){ return h2(c,96.,77.).x; }
float H(vec2 u){ u=fract(u); vec2 g=u*vec2(12.,16.); g.x+=.5*mod(floor(g.y),2.); vec2 c=vec2(mod(floor(g.x),12.),floor(g.y)), f=fract(g)-.5; vec2 d=(.5-abs(f))*vec2(.8,.6); float e=min(d.x,d.y);
 float r=rid(c), r2=rid(c+31.); float h=smoothstep(.003,.0125,e)*.0052 + (r-.5)*.0022 + dot(f,vec2(r2-.5,r-.5))*.003; h+=smoothstep(.0,.09,e)*.0011; h+=fbm(u,24.,5.,6)*.0017; return h; }
void main(){ float e=1./2048.; float h=H(vUv); vec2 n=vec2(H(vUv+vec2(e,0.))-H(vUv-vec2(e,0.)), H(vUv+vec2(0.,e))-H(vUv-vec2(0.,e)))/(2.*e*9.6);
 vec2 g=vUv*vec2(12.,16.); g.x+=.5*mod(floor(g.y),2.); vec2 c=vec2(mod(floor(g.x),12.),floor(g.y)), f=fract(g)-.5; vec2 d=(.5-abs(f))*vec2(.8,.6);
 o=vec4(n*.5+.5, smoothstep(.002,.016,min(d.x,d.y)), rid(c)); }`;
// Kelvin ship wave: superposed plane waves that stand still in the boat's frame
export const WAKE = HEAD + `in vec2 vUv; uniform float uU; out vec4 o;
float src(vec2 p, float a){ float k0=9.81/(uU*uU), s=0.; const int N=220; for(int i=0;i<N;i++){ float t=(float(i)+.5)/float(N)*PI-PI*.5; float c=cos(t), k=k0/(c*c); float ph=-p.x*c+p.y*sin(t); float g=exp(-.5*pow(k*a,2.)*.5); s+=g*smoothstep(-2.,3.,ph)*sin(k*ph)/(c*c)*exp(-max(ph,0.)*.0035); } return s*PI/float(N); }
float H(vec2 p){ float h=.62*src(p-vec2(47.,0.),2.3)*-1. + .40*src(p-vec2(-38.,0.),2.8); h*=.42;
 h+=1.15*exp(-pow((p.x-51.5)/5.2,2.)-pow(p.y/5.4,2.)) - .55*exp(-pow((p.x-37.)/8.,2.)-pow(p.y/9.,2.)); return h; }
void main(){ o=vec4(H(vUv*vec2(540.,270.)-vec2(420.,135.)),0.,0.,1.); }`;

export const WAKE2 = HEAD + `in vec2 vUv; uniform sampler2D uA; out vec4 o; float h(vec2 d){ return textureLod(uA,vUv+d/vec2(1080.,540.),0.).r; } void main(){ o=vec4(h(vec2(0.)), h(vec2(1.,0.))-h(vec2(-1.,0.)), h(vec2(0.,1.))-h(vec2(0.,-1.)), 1.); }`;

/* ---------- caustics: a sheet of rays refracted by the waves, brightness = area ratio ---------- */
export const CAUS_V = HEAD + `in vec3 position; uniform sampler2D uD1,uS1,uS2; uniform vec3 uSunDir,uSunW; uniform float uDepth; out vec2 vO;
void main(){ vec2 u=position.xy*1.3-.15; vec2 p=u*61.; vec3 d=textureLod(uD1,u,0.).xyz; vec2 s=textureLod(uS1,u,0.).xy; vec3 n=normalize(vec3(-s.x,1.,-s.y)); vec3 r=refract(-uSunDir,n,1./1.333);
 vec2 q=p+d.xz+r.xz/(-r.y)*(uDepth+d.y); q-= -uSunW.xz/uSunW.y*uDepth; vO=p; gl_Position=vec4(q/61.*2.-1.,0.,1.); }`;
export const CAUS_F = HEAD + `in vec2 vO; uniform float uTexel; out vec4 o; void main(){ vec2 a=dFdx(vO), b=dFdy(vO); float A=abs(a.x*b.y-a.y*b.x); o=vec4(min(A/(uTexel*uTexel), 14.)); }`;

export const PROBE = HEAD + COMMON + `uniform vec4 uPts[2]; out vec4 o; void main(){ int i=int(gl_FragCoord.x); vec2 p=i==0?uPts[0].xy:i==1?uPts[0].zw:i==2?uPts[1].xy:uPts[1].zw; o=vec4(waterH(p,0.),0.,0.,1.); }`;

/* ---------- background ---------- */
export const SKY_F = HEAD + COMMON + `in vec2 vUv; uniform mat4 uInvVP; uniform float uDisc; out vec4 o;
void main(){ vec4 f=uInvVP*vec4(vUv*2.-1.,1.,1.); vec3 d=normalize(f.xyz/f.w-uCam); vec3 c=min(sky(d,0.),vec3(14.)); 
 float m=dot(d,uSunDir); c+=uSunCol*uDisc*smoothstep(.99994,.99998,m)*3.; if(uCamH<-.4) c=vec3(0.); o=vec4(c,1.); }`;

/* ---------- submarine ---------- */
export const SUB_V = HEAD + `in vec3 position, normal; in vec2 coord, mat; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform float uMir; out vec3 vP, vN, vL; out vec2 vC, vM;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=mat3(modelMatrix)*normal; vL=position; vC=coord; vM=mat; vec4 q=w; q.y*=uMir; gl_Position=projectionMatrix*viewMatrix*q; }`;
export const DEPTH_F = HEAD + `out vec4 o; void main(){ o=vec4(1.); }`;
export const SUB_F = HEAD + COMMON + `in vec3 vP,vN,vL; in vec2 vC,vM; uniform sampler2D uPlate; uniform float uMir; out vec4 o;
vec4 N4(vec2 u){ return texture(uNoise,u); }
mat3 frame(vec3 N, vec3 p, vec2 uv){ vec3 d1=dFdx(p), d2=dFdy(p); vec2 u1=dFdx(uv), u2=dFdy(uv); vec3 a=cross(d2,N), b=cross(N,d1); vec3 T=a*u1.x+b*u2.x, B=a*u1.y+b*u2.y; float m=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-12)); return mat3(T*m,B*m,N); }
float line(float x, float w){ float f=fwidth(x); return 1.-smoothstep(w, w+max(f,.004), abs(x)); }
float rect(vec2 p, vec2 c, vec2 h, float w){ vec2 d=abs(p-c)-h; float e=length(max(d,0.))+min(max(d.x,d.y),0.); return line(e,w); }
float digitBar(vec2 p, vec2 a, vec2 b){ return step(a.x,p.x)*step(p.x,b.x)*step(a.y,p.y)*step(p.y,b.y); }
void main(){
  if(uMir<0. && vP.y<-.6) discard;
  vec3 cam=uCam; cam.y*=uMir; vec3 V=normalize(cam-vP); vec3 N=normalize(vN); if(dot(N,V)<0.) N=-N; vec3 Ng=N;
  int id=int(vM.x+.5); float ao=vM.y; float dist=length(cam-vP);
  vec3 alb=vec3(.03); float rough=.6, metal=0., f0=.04; vec2 bump=vec2(0.); float cav=1.;
  float cy=vL.y; vec4 nA=N4(vL.xz*.021+vL.y*.013), nB=N4(vC*.11), nC=N4(vC*.47+.3);
  if(id<=1||id==4){
    vec2 c=vC; vec2 g= id==0 ? c : c+vec2(3.3,1.7);
    vec4 pl=texture(uPlate, g/9.6, -.4); float cover = id==4 ? .15 : 1.;
    float worn=smoothstep(.35,.65,N4(vL.xz*.034+vL.y*.03).y); bump=(pl.xy*2.-1.)*cover*mix(.42,.85,worn)+(nC.xy-.5)*.035+(nB.zw-.5)*.03; float tr=pl.w; cav=mix(1.,.72+.28*pl.z,cover*mix(.45,1.,worn));
    // rubber coating: near black, each tile aged a little differently
    vec3 top=mix(vec3(.020,.021,.023),vec3(.040,.040,.041),tr*.20+nB.x*.80); top*=mix(.70,1.35,smoothstep(.3,.7,nA.x)); top*=mix(.80,1.22,smoothstep(.3,.7,nC.z));
    top=mix(top,vec3(.066,.064,.060),smoothstep(.56,.8,nA.w)*.45);
    // boot topping and antifouling below the surfaced waterline
    float wl=cy-(2.72+(nB.y-.5)*.10); float below=1.-smoothstep(-.03,.03,wl);
    vec3 red=mix(vec3(.105,.026,.017),vec3(.070,.024,.018),nB.x); red=mix(red,vec3(.030,.040,.022),smoothstep(.45,.75,nA.y+ .25*smoothstep(-2.2,.2,wl))*.75); red=mix(red,vec3(.12,.105,.085),smoothstep(.60,.80,nC.y)*.30);
    if(id==0) alb=mix(top,red,below); else alb=top;
    // run-off streaks and salt
    float strk=N4(vec2(c.x*.9,(id==0?abs(cy):c.y)*.035)).z, strk2=N4(vec2(c.x*.23+.4,cy*.02)).y; float side=id==0?smoothstep(.98,.55,abs(N.y)):1.;
    float salt=smoothstep(.55,.82,strk)*smoothstep(.42,.66,strk2)*side*(1.-below); alb=mix(alb,vec3(.20,.20,.19),salt*.42); float scum=smoothstep(1.3,.1,abs(wl-.35+ (nB.x-.5)*1.2))*(1.-below)*side*smoothstep(.35,.7,nC.y+.3*strk); alb=mix(alb,vec3(.115,.112,.095),scum*.45);
    float rust=smoothstep(.66,.83,strk)*smoothstep(.60,.75,N4(vL.xy*.045+.2).x)*side; alb=mix(alb,vec3(.13,.045,.016),rust*.38*(1.-below));
    alb*=mix(1.,mix(.86,.66,worn),(1.-pl.z)*cover); rough=mix(.58,.88,tr*.12+nC.x*.5+nB.y*.38); rough=mix(rough,.55,below);
    if(id==0){
      vec2 h=vec2(c.x, min(c.y, 2.*PI*5.2-c.y)); float ring=0.; 
      for(int i=0;i<9;i++) ring+=line(c.x-(38.-float(i)*9.6),.012);
      ring+=rect(h,vec2(17.,8.6),vec2(3.6,1.25),.02)+rect(h,vec2(1.,8.6),vec2(3.6,1.25),.02)+rect(h,vec2(-14.,8.4),vec2(3.6,1.2),.02);
      for(int i=0;i<3;i++) ring+=rect(vec2(c.x,vL.z),vec2(4.6-float(i)*2.2,0.),vec2(.75,.55),.012)*step(0.,vL.y);
      ring=min(ring,1.); cav*=1.-.55*ring; alb*=1.-.45*ring;
      // painted marks: rescue-hatch circle and draught figures
      float paint=0.; if(vL.y>0.){ float q=length(vL.xz-vec2(9.5,0.)); paint+=line(q-1.55,.055)*step(.18,abs(fract(atan(vL.z,vL.x-9.5)/(2.*PI)*4.)-.5)); q=length(vL.xz-vec2(-8.5,0.)); paint+=line(q-1.55,.055)*step(.18,abs(fract(atan(vL.z,vL.x+8.5)/(2.*PI)*4.)-.5)); }
      { vec2 q=vec2((c.x-41.2)*(vL.z>0.?1.:-1.),cy-1.3); float r=floor(q.y/.5); vec2 f=vec2(q.x,mod(q.y,.5)); if(r>=0.&&r<5.&&abs(q.x)<.4){ float t=.03; paint+=digitBar(f,vec2(-.20,.04),vec2(-.15,.34)); f.x-=.06; bool a=r!=4.-3.5+3.5&&r!=2., b=r!=3., cc=r!=1., dd=r!=2., e=true, g=r!=0., ff=r!=1.;
        if(r==4.) a=true; if(b) paint+=digitBar(f,vec2(.11,.19),vec2(.16,.34)); if(cc) paint+=digitBar(f,vec2(.11,.04),vec2(.16,.19)); if(a) paint+=digitBar(f,vec2(-.04,.29),vec2(.16,.34)); if(g) paint+=digitBar(f,vec2(-.04,.165),vec2(.16,.215)); if(dd) paint+=digitBar(f,vec2(-.04,.04),vec2(.16,.09)); if(ff) paint+=digitBar(f,vec2(-.04,.19),vec2(.01,.34)); if(r!=2.) paint+=digitBar(f,vec2(-.04,.04),vec2(.01,.19)); } }
      alb=mix(alb,vec3(.50,.49,.46),sat(paint)*(.55+.35*nC.x));
    }
    if(id==1){ float ring=rect(vec2(vL.x,vL.y),vec2(23.,8.2),vec2(.42,.95),.014)+rect(vec2(vL.x,vL.y),vec2(19.6,9.9),vec2(1.5,.55),.012)+line(vL.y-7.0,.01)+line(vL.x-24.6,.008); ring=min(ring,1.); cav*=1.-.5*ring; alb*=1.-.4*ring; }
  } else if(id==2){ alb=mix(vec3(.62,.40,.19),vec3(.33,.27,.15),smoothstep(.35,.7,nC.x)); alb=mix(alb,vec3(.10,.17,.12),smoothstep(.55,.75,nB.y)*.5); metal=.85; rough=mix(.28,.55,nC.y); bump=(nC.xy-.5)*.05; }
  else if(id==3){ alb=mix(vec3(.10,.105,.11),vec3(.16,.16,.155),nC.x); rough=.48; bump=(nC.xy-.5)*.04; metal=.15; }
  else if(id==5){ alb=vec3(.004); rough=.06; f0=.06; }
  else { alb=mix(vec3(.028),vec3(.055),nC.x); rough=.82; bump=(N4(vC*2.3).xy-.5)*.10; }
  bump*=1.-smoothstep(90.,260.,dist)*.6;
  mat3 F=frame(N,vP*vec3(1.,1.,1.),vC); vec3 Nb=normalize(F*vec3(-bump*1.0,1.)); N=dot(Nb,V)>.0?Nb:N;

  float wh=(vP.y>7.5||vP.y<-9.)?0.:waterH(vP.xz,1.); float dep=wh-vP.y; vec3 col;
  // wetness: everything the sea has just left is dark and glossy
  float wet=1.-smoothstep(-.2,1.6+1.3*nA.x+2.2*smoothstep(28.,52.,vL.x),-dep); wet=max(wet,.55*smoothstep(.46,.60,N4(vL.xz*.035+vL.y*.05+.31).x)*step(vL.y,R0())); if(uSurf<.5) wet=1.;
  if(id!=5&&id!=2){ alb*=mix(1.,.62,wet); rough=mix(rough,.24+.22*nC.x+.10*nB.y,wet*.9); bump*=1.-.35*wet; }
  float nv=max(dot(N,V),.02), a=rough*rough, a2=max(a*a,.0004); float rot=ign(gl_FragCoord.xy)*6.28;
  vec3 F0=mix(vec3(f0),alb,metal), dif=alb*(1.-metal);
  if(dep<0.){
    vec3 L=uSunDir, H=normalize(L+V); float nl=max(dot(N,L),0.), nh=max(dot(N,H),0.); float sh=shadow(uShA,uShAM,vP+Ng*.06,.0006,2.2,rot)*smoothstep(-.02,.08,dot(Ng,L));
    vec3 Fr=F0+(1.-F0)*pow(1.-max(dot(H,V),0.),5.);
    col=uSunCol*nl*sh*(dif/PI+Fr*D_ggx(nh,a2)*V_smith(nl,nv,a2));
    // sky light, and light coming back up off the sea
    float up=N.y*.5+.5; vec3 sea=mix(uTopCol*(uSkyIrr+uSunCol*uSunDir.y)*1.0, sky(normalize(vec3(N.x,.12,N.z)),7.)*.30, .6);
    vec3 amb=mix(sea, sky(normalize(vec3(N.x,max(N.y,0.)+.35,N.z)),8.6), smoothstep(.12,.88,up)); col+=dif*amb*ao*cav;
    vec3 Rf=reflect(-V,N); float lod=clamp(log2(a*8192./6.28*1.5),0.,9.5); vec3 rs=sky(normalize(vec3(Rf.x,abs(Rf.y)+.02,Rf.z)),lod); rs=min(rs,vec3(8.)); vec3 rsea=mix(uTopCol*2.,sky(normalize(vec3(Rf.x,.16,Rf.z)),7.),.32); vec3 er=mix(rsea,rs,smoothstep(-.12-a*.3,.10+a*.3,Rf.y));
    vec2 ab=vec2(-1.04,1.04)*(min(pow(1.-rough,2.),exp2(-9.28*nv))*(1.-rough)+.0425*(1.-rough)+.0)+vec2(1.04-.572*(1.-rough)-.0,-.04+.022*(1.-rough)); 
    vec4 kr=rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04); float a004=min(kr.x*kr.x,exp2(-9.28*nv))*kr.x+kr.y; ab=vec2(-1.04,1.04)*a004+kr.zw;
    col+=er*(F0*ab.x+ab.y)*mix(ao,1.,.3)*mix(cav,1.,.4);
  } else {
    alb=alb*1.5+vec3(.022,.024,.024)*(1.-metal)*cav; dif=alb*(1.-metal*.6); vec3 L=uSunW; float nl=max(dot(N,L),0.); float sh=shadow(uShW,uShWM,vP+Ng*.08,.0012,2.6,rot)*smoothstep(-.02,.08,dot(Ng,L));
    vec3 E=uSunU*.9*max(uSunDir.y,.12)/max(uSunW.y,.3)*exp(-uKd*dep/uSunW.y); float ca=mix(1.,caustic(vP,clamp(dep*.075,0.,4.2)),.92); ca=mix(ca,1.,.10);
    vec3 H=normalize(L+V); col=E*nl*sh*ca*1.9*(dif/PI+.03*D_ggx(max(dot(N,H),0.),max(a2,.02))*V_smith(nl,nv,max(a2,.02)));
    vec3 A=PI*bodyLight(N,dep); col+=dif/PI*A*(ao*cav)*1.5 + bodyLight(reflect(-V,N),dep)*(.02+.35*pow(1.-nv,5.))*ao; col*=mix(1.,.42,smoothstep(-.2,.8,uCamH));
  }
  o=vec4(col,1.);
}`.replace('R0()', '99.');

/* ---------- sea surface ---------- */
export const WATER_V = HEAD + COMMON + `in vec3 position; uniform mat4 viewMatrix, projectionMatrix; uniform float uYaw,uHalf,uRings,uSpokes,uR0; out vec3 vP; out vec2 vQ; out float vH;
void main(){ float c0=uR0+1.2, K=log(7000./c0)/.97; float r=position.y<=.97 ? c0*exp(position.y*K)-1.2 : 7000.*exp((position.y-.97)/.03*1.8); float hf=min(PI,uHalf+4./(r+.5)); float an=uYaw+(position.x*2.-1.)*hf; vec2 q=uCam.xz+vec2(cos(an),sin(an))*r;
 float sp=max((r+1.2)*K/uRings,(r+.5)*2.*hf/uSpokes); vec2 w=wuv(q); vec3 d=vec3(0.); float f0=1.-smoothstep(2500.,9000.,r), f1=1.-smoothstep(400.,1400.,r), f2=1.-smoothstep(18.,70.,r);
 d+=textureLod(uD0,w/LL.x,max(0.,log2(sp*256./LL.x))).xyz*f0; if(f1>0.) d+=textureLod(uD1,w/LL.y,max(0.,log2(sp*256./LL.y))).xyz*f1; if(f2>0.) d+=textureLod(uD2,w/LL.z,max(0.,log2(sp*256./LL.z))).xyz*f2;
 vH=d.y; vQ=q; vec3 p=vec3(q.x+d.x,d.y+wake(q).x,q.y+d.z); vP=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
export const WATER_F = HEAD + COMMON + `in vec3 vP; in vec2 vQ; in float vH; uniform sampler2D uOpaque,uOpaqueZ,uRefl; uniform vec2 uRes; uniform mat4 uInvVP; uniform float uNear,uFar,uGlit,uSSS,uReflK; uniform vec3 uHaze; out vec4 o;
float linZ(float z){ return uNear*uFar/(uFar-z*(uFar-uNear)); }
float hullHalf(float x,float y){ float r=5.2; if(x>40.){ float u=min(1.,(x-40.)/15.); r=5.2*pow(max(0.,1.-pow(u,2.25)),.488); } if(x<-15.){ float u=min(1.,(-15.-x)/37.); r=5.2*(1.-.86*pow(u,1.95)); } return sqrt(max(0.,r*r-y*y)); }
void main(){
  vec3 D=vP-uCam; float dist=length(D); vec3 V=-D/dist; vec2 w=wuv(vQ); vec2 suv=gl_FragCoord.xy/uRes;
  vec4 s0=texture(uS0,w/LL.x), s1=texture(uS1,w/LL.y), s2=texture(uS2,w/LL.z); vec4 wk=wake(vQ);
  float f2=1.-smoothstep(250.,900.,dist);
  vec2 s=s0.xy+s1.xy+s2.xy*f2; float var=max(0.,s0.z-dot(s0.xy,s0.xy))+max(0.,s1.z-dot(s1.xy,s1.xy))+max(0.,s2.z-dot(s2.xy*f2,s2.xy*f2)); s+=wk.yz;
  float J=s0.w+s1.w+s2.w-2.;
  // --- foam: whitecaps, hull wash, wake ---
  vec2 gx=dFdx(w), gy=dFdy(w);
  #define TG(t,uv,k) textureGrad(t,uv,gx*(k),gy*(k))
  float fo=texture(uD0,w/LL.x).w*.85+texture(uD1,w/LL.y).w*.62; fo=smoothstep(.03,.75,fo*uChopFoam);
  float ax=52.-vP.x, bx=-50.-vP.x, wfoam=0.;
  if(uSurf>.25 && ax>-5. && abs(vP.z)<13.+.36*max(ax,0.)){
    float hw=hullHalf(vP.x,vP.y-uSubY), dh=abs(vP.z)-hw; float nz=TG(uNoise,w*.013,.013).x, nz2=TG(uNoise,w*.045+.3,.045).y;
    float along=step(-51.,vP.x)*smoothstep(-1.5,3.,ax); float band=1.5+.052*max(ax,0.)+(3.6+.03*ax)*(nz2-.42)+2.4*(nz-.5); float wash=along*exp(-pow(max(dh,0.)/max(band,.5),1.6))*(1.12-.42*smoothstep(10.,75.,ax));
    float arm=abs(vP.z)-(2.6+.265*max(ax,0.)); wash=max(wash, smoothstep(0.,10.,ax)*exp(-pow(arm/(.9+.030*ax),2.))*.95*exp(-max(ax,0.)/60.)*smoothstep(.36,.60,nz2+.12*nz));
    float trail=0.; if(bx>-3.){ float ww=4.4+.060*max(bx,0.)+6.*(nz-.5)+3.*(nz2-.5); trail=smoothstep(-3.,5.,bx)*(1.-smoothstep(ww*.62,ww*1.3,abs(vP.z)))*(.50+.62*exp(-max(bx,0.)/60.))*exp(-max(bx,0.)/360.); trail*=.80+.35*smoothstep(.45,1.,abs(vP.z)/max(ww,.1)); trail*=.72+.56*smoothstep(.38,.62,textureGrad(uNoise,w*vec2(.006,.02),gx*vec2(.006,.02),gy*vec2(.006,.02)).x); }
    wfoam=max(wash,trail)*smoothstep(.25,.9,uSurf);
    float turb=wfoam*(1.-smoothstep(60.,420.,dist)); if(turb>.004){ vec2 tn=(TG(uNoise,w*.11+uTime*.012,.11).xy-TG(uNoise,w*.11+.013+uTime*.012,.11).xy)*3.+(TG(uNoise,w*.29-uTime*.02,.29).yz-.5)*1.4; s+=tn*turb*.55; }
  }
  float cov=sat(fo+wfoam), fz=1.-smoothstep(120.,900.,dist), p1=0.,p2=0.,p3=0.,pat=0.,fa=0.,thin=0.;
  #define FOAM_PATTERN { float nz=TG(uNoise,w*.013,.013).x; p1=TG(uFoamTex,w/14.+nz*.05,1./14.).r; p2=textureGrad(uFoamTex,w.yx/3.7+.37,gx.yx/3.7,gy.yx/3.7).r; p3=TG(uFoamTex,w/53.,1./53.).b; pat=mix(p1*.8+p2*.2,p1*.55+p2*.45,1.-smoothstep(15.,160.,dist)); pat=pat*.78+p3*.24; }
  if(cov>.003){ FOAM_PATTERN fa=smoothstep(1.02-cov*1.02, 1.42-cov*.98, pat+.06); fa=mix(cov*cov*.75,fa,fz); thin=smoothstep(.92-cov,1.5-cov*.8,pat)*.35*step(.02,cov); }
  // --- geometry ---
  vec3 N=normalize(vec3(-s.x,1.,-s.y)); bool under=!gl_FrontFacing && uCamH<2.5 && (uCamH<0. || dist<60.);
  float sig2=var+.00035; float sg=sqrt(sig2);
  if(under){
    vec3 n=-N; if(dot(n,V)<.02) n=normalize(n+V*(.04-dot(n,V))); vec3 I=-V; vec3 T=refract(I,n,1.333); float cosi=dot(n,V); vec3 up=vec3(0.); float F=1.;
    if(dot(T,T)>.5){ float ct=abs(dot(T,n)); float rs=(1.333*cosi-ct)/(1.333*cosi+ct), rp=(1.333*ct-cosi)/(1.333*ct+cosi); F=sat(.5*(rs*rs+rp*rp)); T.y=abs(T.y)+.01; T=normalize(T); up=min(sky(T,clamp(log2(sg*2200.),1.,7.)),vec3(9.))*1.05; float m=max(dot(T,uSunDir),0.); up+=uSunCol*(pow(m,1400.)*30.+pow(m,90.)*.9+pow(m,12.)*.05); }
    vec3 Rr=reflect(I,n); Rr.y=-abs(Rr.y); vec2 ru=suv+vec2(N.x,N.z)*.05; vec3 refl=bodyLight(Rr,1.)*1.25;
    vec3 c=mix(up,refl,F); float fu=sat(fa*1.1+thin); c=mix(c, (uSunCol*uSunDir.y*.32+uSkyIrr*.30)*vec3(.30,.40,.42)*.55, fu*.9); o=vec4(c,1.); return;
  }
  float nv=dot(N,V); if(nv<.03){ N=normalize(N+V*(.03-nv)); nv=dot(N,V); } nv=max(nv,.02);
  float Fz=.02+.98*pow(1.-nv,5.*exp(-2.69*sg))/(1.+22.7*pow(sg,1.5));
  vec3 Rr=reflect(-V,N); Rr.y=abs(Rr.y); Rr.y+=sg*.55*(1.-Rr.y); Rr=normalize(Rr); vec3 env=min(sky(Rr,clamp(log2(sg*8192./6.28*1.6),0.,8.)),vec3(14.));
  // boat reflection
  vec2 rd=vec2(dot(s,normalize(vec2(-V.z,V.x))), -dot(s,normalize(V.xz))); vec2 ruv=suv+vec2(rd.x*.30,rd.y)*min(.35,uReflK/dist); if(dist<420.){ vec4 rf=textureLod(uRefl,ruv,clamp(log2(1.+sg*60./(1.+dist*.02)),0.,3.)); env=mix(env,rf.rgb/max(rf.a,.001),sat(rf.a)); }
  // sun glitter
  float rot=ign(gl_FragCoord.xy)*6.28; float sh=shadow(uShA,uShAM,vP+vec3(s.x*2.2,.05+dot(s,s)*2.,s.y*2.2),.0010,9.,rot); vec3 H=normalize(V+uSunDir); float nl=max(dot(N,uSunDir),0.01); float a2=clamp(2.*sig2,.0009,.5); float Fh=.02+.98*pow(1.-max(dot(H,V),0.),5.);
  vec3 spec=uSunCol*nl*sh*Fh*D_ggx(max(dot(N,H),0.),a2)*V_smith(nl,nv,a2)*uGlit; spec=min(spec,vec3(60.));
  // body colour + translucent crests
  vec3 E0=uSunCol*max(uSunDir.y,.06)*mix(.35,1.,sh)+uSkyIrr; vec3 deep=uTopCol*E0*(1.+.9*sat(1.-abs(V.y)*1.6)*.3);
  float crest=sat((vH+.35)*.55); float back=pow(sat(dot(-V,normalize(uSunDir+N*.55*0.)))*.5+.5,3.); vec3 sss=vec3(.012,.085,.072)*uSSS*(uSunCol*.55*sh+uSkyIrr*.30)*crest*crest*(.12+back*1.1)*pow(1.-sat(N.y*.98-.02),.5)*.62; deep+=sss;
  float aer=sat(wfoam*1.25+fo*.35); deep+=vec3(.060,.098,.098)*E0*aer*aer*.26; 
  // see-through water over the hull
  float zw=linZ(gl_FragCoord.z); vec2 off=N.xz*.055*min(1.,14./dist)*vec2(1.,1.); vec2 ouv=clamp(suv+off,vec2(.001),vec2(.999)); float zo=texture(uOpaqueZ,ouv).r; if(linZ(zo)<zw){ ouv=suv; zo=texture(uOpaqueZ,ouv).r; }
  vec3 refr=deep; float edge=0.;
  if(zo<.99999){ vec4 q=uInvVP*vec4(vec3(ouv,zo)*2.-1.,1.); vec3 pp=q.xyz/q.w; float th=length(pp-vP); vec3 tr=exp(-uSigma*2.6*th)*(1.-aer*.75); refr=texture(uOpaque,ouv).rgb*tr+deep*(1.-exp(-uSigma*2.6*th)*1.0); edge=exp(-th*1.35); }
  vec3 c=mix(refr,env,Fz)+spec*(1.-.0*fa);
  // foam on top
  float ec=sat(edge*1.15*smoothstep(.2,.9,uSurf));
  if(max(ec,cov)>.003){ if(cov<=.003) FOAM_PATTERN float fe=smoothstep(1.-ec,1.35-ec*.8,pat+.12); fa=max(fa,fe*fz); vec3 nf=normalize(N+vec3((p2-.5)*.5,0.,(p1-.5)*.5)); vec3 fl=(uSunCol*max(dot(nf,uSunDir)*.8+.2*uSunDir.y,0.)*sh+uSkyIrr*1.0)/PI*.86; fl*=.50+.72*pat*(.75+.5*p3); fl=mix(fl,fl*vec3(.80,.93,.95),sat(1.-pat*1.3)); fl+=sky(vec3(0.,1.,0.),9.)*.04;
  c=mix(c,fl,sat(fa)*.93); c=mix(c,mix(c,fl,.6),thin); }
  // distance haze
  float hz=1.-exp(-dist/9500.); vec3 hc=sky(normalize(vec3(D.x,abs(D.y)*.0+dist*.012,D.z)),4.)*uHaze; c=mix(c,hc,hz);
  o=vec4(c,1.);
}`;
export const COPY_F = HEAD + `in vec2 vUv; uniform sampler2D uA,uZ; out vec4 o; void main(){ o=texture(uA,vUv); gl_FragDepth=texture(uZ,vUv).r; }`;

/* ---------- drifting particles in the water ---------- */
export const SNOW_V = HEAD + COMMON + `in vec3 position; uniform mat4 viewMatrix,projectionMatrix; uniform float uPx,uBox; out float vA; out vec3 vC;
void main(){ vec3 s=position*uBox; s.x-=uScroll; s+=vec3(0.,-uTime*.05,0.)+.35*sin(uTime*.23+position.zxy*40.); vec3 p=mod(s-uCam,uBox)-uBox*.5+uCam; vec4 v=viewMatrix*vec4(p,1.); float d=-v.z; gl_Position=projectionMatrix*v; float sz=.010+.030*pow(fract(position.x*91.7),6.); gl_PointSize=clamp(sz*uPx/d,1.2,26.); float fade=min(1.,pow(sz*uPx/d/1.2,2.)); vA=fade*smoothstep(1.2,3.5,d)*(1.-smoothstep(uBox*.3,uBox*.5,d))*step(p.y,-.15); vA*=1.-.75*smoothstep(8.,26.,gl_PointSize);
 float dp=-p.y; vC=(uSunU*uSunDir.y*mix(.4,1.6,smoothstep(.6,2.2,caustic(p,2.)))*exp(-uKd*dp*1.1)*.16+uSkyIrr*exp(-uKd*dp)*.10)*vec3(.7,.95,1.)*exp(-uSigma*d); }`;
export const SNOW_F = HEAD + `in float vA; in vec3 vC; out vec4 o; void main(){ float r=length(gl_PointCoord-.5)*2.; o=vec4(vC*vA*smoothstep(1.,.1,r)*.9,0.); }`;

/* ---------- spray thrown up at the bow ---------- */
export const SPRAY_V = HEAD + COMMON + `in vec4 position; in vec4 seed; uniform mat4 viewMatrix,projectionMatrix; uniform float uPx,uHeave; out float vA,vR; out vec3 vC;
void main(){ float life=1.1+1.5*seed.w; float t=fract(uTime/life+seed.x); float cyc=floor(uTime/life+seed.x); vec4 h=fract(sin(vec4(cyc*12.9+seed.y*78.2,cyc*39.3+seed.z*11.1,cyc*73.1+seed.x*51.7,cyc*17.7+seed.w*93.9))*43758.5453); float sd=h.x>.5?1.:-1.; float x0=50.5-13.*h.y*h.y; 
 float hw=5.2*pow(max(0.,1.-pow(clamp((x0-40.)/15.,0.,1.),2.25)),.488)*.88; vec3 p=vec3(x0,0.,sd*(hw+.25+.9*h.z)); p.y=waterH(p.xz,1.)-.1; float burst=.45+.75*smoothstep(.35,.75,sin(uTime*.9+x0*.12)*.5+.5); vec3 v=vec3(-4.6-1.5*h.w,(1.5+3.4*h.w*h.y)*burst,sd*(1.2+2.6*h.z)); float T=t*life; p+=v*T; p.y-=4.9*T*T*.62; 
 vec4 q=viewMatrix*vec4(p,1.); float d=-q.z; float sz=(seed.y>.45?.03+.055*seed.z:.35+1.1*seed.z)*(.7+1.5*t); gl_Position=projectionMatrix*q; gl_PointSize=clamp(sz*uPx/d,1.,180.); vR=seed.y>.45?0.:1.; vA=smoothstep(0.,.08,t)*pow(1.-t,1.4)*mix(.42,.11,vR)*uSurf*step(1.5,d)*min(1.,sz*uPx/d); 
 float bs=pow(sat(dot(normalize(p-uCam),uSunDir)*.5+.5),4.); vec3 sc=mix(vec3(lum(uSunCol)),uSunCol,.45); vC=(sc*(.10+.42*bs)*shadow(uShA,uShAM,p,.0,2.,0.)+uSkyIrr*1.15)/PI; }`;
export const SPRAY_F = HEAD + `in float vA,vR; in vec3 vC; uniform sampler2D uNoise; out vec4 o; void main(){ vec2 q=gl_PointCoord-.5; float r=length(q)*2.; float a=smoothstep(1.,.0,r); a*=mix(1.,smoothstep(.32,.68,texture(uNoise,gl_PointCoord*.35+vA*3.).y),vR); a*=vA; o=vec4(vC*a,a); }`;

/* ---------- light shafts and fog inside the water ---------- */
export const VOL_F = HEAD + COMMON + `in vec2 vUv; uniform sampler2D uZ; uniform mat4 uInvVP; uniform float uSteps,uShaft,uCheck; out vec4 o;
void main(){ float z=texture(uZ,vUv).r; if(uCheck>.5){ vec4 n=uInvVP*vec4(vUv*2.-1.,-1.,1.); n.xyz/=n.w; if(n.y-waterH(n.xz,0.)>.05){ o=vec4(0.,0.,0.,1e4); return; } } vec4 f=uInvVP*vec4(vUv*2.-1.,z,1.); f=uInvVP*vec4(vec3(vUv,z)*2.-1.,1.); vec3 e=f.xyz/f.w; vec3 D=e-uCam; float T=length(D); D/=T; bool inf=z>.99999; if(inf) T=1e4; float TM=min(T,170.); float j=fract(ign(gl_FragCoord.xy)+fract(uTime*7.31)); vec3 L=vec3(0.); float pt=0.; float c=dot(D,uSunW); float ph=.35+.65*(1.-.55)/pow(1.+.3025-1.1*c,1.5)*1.15;
 vec3 E=uSunU*max(uSunDir.y,.10);
 for(float i=0.;i<uSteps;i++){ float t=TM*pow((i+j+.02)/uSteps,1.55), t1=TM*pow((i+1.)/uSteps,1.55); float dt=t1-pt; vec3 p=uCam+D*t; float dep=max(-p.y,0.); if(p.y<1.5){ float ca=caustic(p,clamp(1.1+dep*.030,1.1,3.2)); ca=pow(max(ca,.0),1.5)*uShaft+(1.-uShaft); float ja=(j+i*.618)*6.28; float sh=shadow1(uShW,uShWM,p,vec2(cos(ja),sin(ja))*2.4);
   vec3 S=uSigma*(bodyLight(D,dep)*.80+uWaterCol*E*exp(-uKd*dep/uSunW.y)*ca*sh*ph*1.25); L+=exp(-uSigma*t)*S*dt; } pt=t1; }
 if(T>TM) L+=exp(-uSigma*TM)*bodyLight(D,max(-(uCam.y+D.y*TM),0.))*.9; o=vec4(L,T); }`;

export const VBLUR_F = HEAD + `in vec2 vUv; uniform sampler2D uA; uniform vec2 uPx; out vec4 o; void main(){ vec4 c=textureLod(uA,vUv,0.); vec3 s=vec3(0.); float w=0.; for(int i=-4;i<=4;i++){ vec4 v=textureLod(uA,vUv+uPx*float(i),0.); float k=exp(-float(i*i)*.11)*exp(-min(abs(v.a-c.a)/(.03*c.a+.4),20.)); s+=v.rgb*k; w+=k; } o=vec4(s/w,c.a); }`;

/* ---------- lens: water line, exposure, bloom, tone ---------- */
export const COMP_F = HEAD + COMMON + `in vec2 vUv; uniform sampler2D uScene,uZ,uVol; uniform mat4 uInvVP; uniform float uNear,uCheck,uExpA,uExpW,uH0; uniform vec2 uVolPx; out vec4 o;
void main(){ vec4 n=uInvVP*vec4(vUv*2.-1.,-1.,1.); vec3 np=n.xyz/n.w; float h=0.; if(uCheck>.5){ h=uH0; if(abs(np.y-h)<.55) h=waterHx(np.xz); } float df=np.y-h; float px=fwidth(df)+1e-5; float uw=1.-smoothstep(-px,px,df);
 vec2 uv=vUv; float men=uCheck>.5?exp(-pow((df+.0045)/.0095,2.)):0.; if(uCheck>.5) uv.y+=men*.03*step(0.,df)-.006*step(df,0.)*(1.-smoothstep(0.,.006,-df)); vec3 c=texture(uScene,uv).rgb;
 vec3 air=c*uExpA; if(uw>.001){ float z=texture(uZ,uv).r; vec4 f=uInvVP*vec4(vec3(uv,z)*2.-1.,1.); vec3 e=f.xyz/f.w; float T=z>.99999?1e4:length(e-uCam); vec3 L=vec3(0.); float ws=0.; for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){ vec4 v=textureLod(uVol,uv+vec2(i,j)*uVolPx,0.); float w=exp(-abs(v.a-T)/(.04*T+.3)*step(v.a+T,1.9e4))+1e-4; L+=v.rgb*w; ws+=w; } L/=ws; vec3 wc=(z>.99999?vec3(0.):c*exp(-uSigma*T))+L; air=mix(air,wc*uExpW,uw); }
 air=mix(air,min(air,vec3(1.2))*.40+.05*uSkyIrr*uExpA,min(1.,men*.95)); o=vec4(min(air,vec3(80.)),1.); }`;
export const DOWN_F = HEAD + `in vec2 vUv; uniform sampler2D uA; uniform vec2 uPx; uniform float uFirst; out vec4 o; vec3 s(vec2 d){ vec3 c=texture(uA,vUv+d*uPx).rgb; if(uFirst>.5) c/=1.+max(c.r,max(c.g,c.b))*.12; return c; }
void main(){ vec3 c=s(vec2(0.))*.125; c+=(s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1)))*.125; c+=(s(vec2(-2,0))+s(vec2(2,0))+s(vec2(0,-2))+s(vec2(0,2)))*.0625; c+=(s(vec2(-2,-2))+s(vec2(2,-2))+s(vec2(-2,2))+s(vec2(2,2)))*.03125; o=vec4(c,1.); }`;
export const UP_F = HEAD + `in vec2 vUv; uniform sampler2D uA; uniform vec2 uPx; uniform float uK; out vec4 o; void main(){ vec3 c=vec3(0.); for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) c+=texture(uA,vUv+vec2(i,j)*uPx).rgb*float((2-abs(i))*(2-abs(j))); o=vec4(c/16.*uK,1.); }`;
export const TONE_F = HEAD + `in vec2 vUv; uniform sampler2D uA,uB; uniform float uBloom,uSat,uCon,uFade; uniform vec3 uTint; out vec4 o;
vec3 agx(vec3 c){ const mat3 M=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104); const mat3 I=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116);
 c=M*max(c,0.); c=(clamp(log2(max(c,1e-10)),-12.47393,4.026069)+12.47393)/16.5; vec3 x2=c*c,x4=x2*x2; c=15.5*x4*x2-40.14*x4*c+31.96*x4-6.868*x2*c+.4298*x2+.1191*c-.00232; float l=dot(c,vec3(.2126,.7152,.0722)); c=pow(max(c,0.),vec3(uCon)); l=dot(c,vec3(.2126,.7152,.0722)); c=l+uSat*(c-l); return clamp(I*c,0.,1.); }
void main(){ vec3 c=mix(texture(uA,vUv).rgb,texture(uB,vUv).rgb,uBloom); vec2 q=vUv-.5; c*=1.-dot(q,q)*.62; c*=uTint; o=vec4(agx(c)*uFade,1.); }`;
export const FXAA_F = HEAD + `in vec2 vUv; uniform sampler2D uA; uniform vec2 uPx; uniform float uTime; out vec4 o; float L(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
void main(){ vec3 m=texture(uA,vUv).rgb; vec3 a=texture(uA,vUv+vec2(-1,-1)*uPx).rgb,b=texture(uA,vUv+vec2(1,-1)*uPx).rgb,c=texture(uA,vUv+vec2(-1,1)*uPx).rgb,d=texture(uA,vUv+vec2(1,1)*uPx).rgb; float A=L(a),B=L(b),C=L(c),D=L(d),M=L(m); float mn=min(M,min(min(A,B),min(C,D))),mx=max(M,max(max(A,B),max(C,D))); vec2 dr=vec2(-((A+B)-(C+D)),(A+C)-(B+D)); float rd=max((A+B+C+D)*.03125,.0078125); dr=clamp(dr/(min(abs(dr.x),abs(dr.y))+rd),-8.,8.)*uPx;
 vec3 r=.5*(texture(uA,vUv+dr*(1./3.-.5)).rgb+texture(uA,vUv+dr*(2./3.-.5)).rgb), r2=r*.5+.25*(texture(uA,vUv-dr*.5).rgb+texture(uA,vUv+dr*.5).rgb); float l=L(r2); vec3 k=(l<mn||l>mx)?r:r2; if(mx-mn<.03) k=m;
 o=vec4(k,1.); }`;
export const OUT_F = HEAD + `in vec2 vUv; uniform sampler2D uA; uniform vec2 uPx; uniform float uTime,uSharp; out vec4 o; float L(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
void main(){ // Catmull-Rom reconstruction in 5 taps, then sharpening held inside the local range so edges never ring
 vec2 p=vUv/uPx, c=floor(p-.5)+.5, f=p-c; vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w12=w1+w2; vec2 t0=(c-1.)*uPx, t3=(c+2.)*uPx, t12=(c+w2/w12)*uPx;
 vec3 n=textureLod(uA,vec2(t12.x,t0.y),0.).rgb, e=textureLod(uA,vec2(t3.x,t12.y),0.).rgb, w=textureLod(uA,vec2(t0.x,t12.y),0.).rgb, u=textureLod(uA,vec2(t12.x,t3.y),0.).rgb, m=textureLod(uA,t12,0.).rgb;
 float kn=w12.x*w0.y, ke=w3.x*w12.y, kw=w0.x*w12.y, ku=w12.x*w3.y, km=w12.x*w12.y; vec3 k=(n*kn+e*ke+w*kw+u*ku+m*km)/(kn+ke+kw+ku+km);
 vec3 mn=min(m,min(min(n,e),min(w,u))), mx=max(m,max(max(n,e),max(w,u))); vec3 av=(n+e+w+u)*.25; float con=L(mx-mn); k+=(k-av)*uSharp*(1.-.55*smoothstep(.1,.6,con)); vec3 sl=(mx-mn)*.10+.004; k=clamp(k,mn-sl,mx+sl);
 float g=fract(sin(dot(gl_FragCoord.xy+fract(uTime)*61.,vec2(12.9898,78.233)))*43758.5453)-.5; k+=g*.018*(1.-.6*L(k)); o=vec4(k,1.); }`;
