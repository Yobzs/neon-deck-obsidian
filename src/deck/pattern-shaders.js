/* ---- Pattern shaders (2.5.0): one small WebGL program per pattern, compiled the first time it is shown.
   Each entry: glsl = its functions, a = the GLSL expression for this pixel's strength (0..1), using
   p (page px, scrolls with the view), px (view px, fixed), ph (40 s loop phase, the pre-2.5 patterns) and
   t (seconds, never loops; wrapped hourly). dots: drawn as a halftone dot grid; boost: extra strength between cards (thin-line patterns, like Black ICE). ---- */
const MAX_RECTS = 64; // cards on screen that get a cut-out; the shader stops at the real number
const PAT_VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const PAT_HEAD = `precision highp float;
uniform vec2 uRes;uniform vec2 uView;uniform float uDpr;uniform float uOff;uniform float uT;uniform float uS;uniform vec3 uCol;uniform vec3 uMouse;
uniform float uAOut;uniform float uAIn;uniform float uRad;uniform vec4 uRects[${MAX_RECTS}];uniform float uN;
const float PI=3.14159265;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float sdRR(vec2 p,vec4 r,float rad){vec2 c=r.xy+r.zw*.5;vec2 q=abs(p-c)-r.zw*.5+rad;return length(max(q,0.))+min(max(q.x,q.y),0.)-rad;}
// x*x, not pow(x,2.): pow is undefined for x<0 in GLSL and gave NaN (white pixels) on Mesa
float sq(float x){return x*x;}
float lineAA(float d,float w){return 1.-smoothstep(w-.6,w+.6,d);}
// a soft light band sweeping diagonally across the view every per seconds (2.5.0: every pattern visibly moves)
float wave(vec2 p,float t,float per){float d=dot(p,vec2(.8,.6));float pos=fract(t/per)*2800.-700.;return exp(-sq((d-pos)/150.));}`;
const PAT_NOISE = `float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x),mix(h21(i+vec2(0.,1.)),h21(i+1.),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.1;a*=.5;}return s;}`;
// halftone dot grid over field() (Damascus, Meteorite, Topo, Prism); dots fade in as they grow instead of popping on
const PAT_DOTS = `float dots(vec2 p,float ph){
  float g=6.;float rowH=g*.866;float r0=floor(p.y/rowH);float best=1e9;vec2 bc=vec2(0.);
  for(int k=0;k<2;k++){float rr=r0+float(k);float off=mod(rr,2.)*g*.5;vec2 cc=vec2(floor((p.x-off)/g+.5)*g+off,rr*rowH);
    float dd=distance(p,cc);if(dd<best){best=dd;bc=cc;}}
  float v=field(bc,ph);float rad=v*g*.44;return (1.-smoothstep(rad-.6,rad+.6,best))*smoothstep(.15,.7,rad);
}`;
const PAT_GLSL = {
  damascus: { a: 'dots(p,ph)', dots: true, glsl: `
// lines of a height map, at least 3 px to each side: thinner ones fall between the dots and crumble where they run close
float damascus(vec2 c,float ph){
  // folded: one slow smooth field bends the layers (calm like Topo, no fine noise)
  float f=sin(c.x/240.+.5*sin(ph))+.8*sin(c.y/190.-c.x/430.+.4*cos(ph))+.45*sin((c.x-c.y)/130.+ph);
  // twisted: the layers curl over themselves in slow loops
  float t=sin(c.x/115.+f*1.6)*sin(c.y/145.-f);
  // stacked layers along y; ph/PI drifts exactly 2 layers per loop, so the loop is seamless
  float w=c.y/44.+f*2.6+t*1.3+ph/PI;
  return w;
}
float field(vec2 c,float ph){
  float w=damascus(c,ph);float k=3.*length(vec2(damascus(c+vec2(1.,0.),ph)-w,damascus(c+vec2(0.,1.),ph)-w));
  return (1.-smoothstep(.02,max(.11,min(k*1.6,.34)),abs(fract(w)-.5)))*(1.+.45*wave(c,uS,14.));}` },
  meteorite: { a: 'dots(p,ph)', dots: true, glsl: `
uniform vec4 uSeeds[16];uniform vec4 uSeeds2[16];
float lam(vec2 p,float ang,float per,float wt,float off,float ph){
  float d=p.x*cos(ang)+p.y*sin(ang),q=-p.x*sin(ang)+p.y*cos(ang);
  float wob=sin(q/61.+off)*1.4+sin(d/233.+off*2.)*3.;
  // softer lines (power 4, was 10): wide enough for the dots to show the waves
  return wt*pow(max(0.,sin(d/per+wob+ph)),4.);
}
float meteorite(vec2 c,float ph){
  float bd=1e12,b2=1e12;vec4 G=vec4(0.);vec4 H=vec4(0.);
  for(int i=0;i<16;i++){vec2 s=uSeeds[i].xy;float dd=dot(c-s,c-s);
    if(dd<bd){b2=bd;bd=dd;G=uSeeds[i];H=uSeeds2[i];}else if(dd<b2){b2=dd;}}
  float edge=sqrt(b2)-sqrt(bd);float a=G.z;
  // the lamella lines bend in slow waves that drift through each crystal
  vec2 wv=c+vec2(14.*sin(c.y/90.+ph*.5+H.x*6.2832),14.*sin(c.x/110.-ph*.5+H.y*6.2832));
  float l=max(lam(wv,a,4.6+H.x*3.,1.,H.y*9.,ph),max(lam(wv,a+PI/3.,5.+H.y*4.,.25+H.z*.6,H.x*7.,ph),lam(wv,a+2.*PI/3.,3.8+H.z*3.,.15+H.x*.5,H.z*5.,ph)))*G.w;
  // a gentle swell rolls across the whole surface (no flicker, no flashes)
  l*=.85+.25*sin((c.x*.6+c.y)/260.-ph);
  // a light that follows the mouse
  vec2 dm=c-vec2(uMouse.x,uMouse.y+uOff);
  float mg=uMouse.z*exp(-dot(dm,dm)/(2.*120.*120.));
  l=min(1.,l*(1.+mg*.55));
  // soft seams where crystals meet
  l=max(l,(1.-smoothstep(2.,7.,edge))*(.42+.14*mg));
  return l;
}
float field(vec2 c,float ph){return meteorite(c,ph)*(1.+.5*wave(c,uS,16.));}` },
  topo: { a: 'dots(p,ph)', dots: true, glsl: `
float topo(vec2 c,float ph){
  float n=sin(c.x/210.+sin(c.y/170.)*1.3+.4*sin(ph))+sin(c.y/150.-c.x/330.+.3*cos(ph))+.6*sin((c.x+c.y)/95.+ph)+.5*sin(c.x/57.-c.y/83.);
  return n*2.2;
}
// a pulse ripples outward along the contours from a slowly drifting centre
float field(vec2 c,float ph){vec2 o=vec2(700.+320.*sin(uS*.05),520.+220.*cos(uS*.037));float rp=mod(uS*80.,1800.);
  float n=topo(c,ph);float k=3.*length(vec2(topo(c+vec2(1.,0.),ph)-n,topo(c+vec2(0.,1.),ph)-n)); // as in Damascus
  float l=1.-smoothstep(0.,max(.07,min(k*1.6,.34)),abs(fract(n)-.5));
  return min(1.4,l*(1.+.9*exp(-sq((length(c-o)-rp)/90.))));}` },
  prism: { a: 'dots(p,ph)', dots: true, glsl: `
float prism(vec2 c,float ph){
  // three layers of isometric cubes, near (big, bright, fast) to far; the first cube hit hides the ones behind
  for(int L=0;L<3;L++){
    float fl=float(L);
    float s=150.-45.*fl;
    // each layer circles once per loop, the near one furthest, so they slide past each other (parallax)
    vec2 p=c+vec2(cos(ph+fl*2.1),sin(ph+fl*2.1))*(26.-8.*fl)+vec2(0.,fl*37.);
    vec2 r=vec2(1.,1.7320508)*s;vec2 h=r*.5;
    vec2 a=mod(p,r)-h;vec2 b=mod(p-h,r)-h;vec2 g=dot(a,a)<dot(b,b)?a:b;vec2 id=floor((p-g)/s*2.+.5);
    float hs=h21(id+fl*17.3);
    if(hs<.5+.12*fl)continue;
    float ir=s*.5*(.55+.4*h21(id+fl*5.1+.7))*(.93+.07*sin(ph+hs*6.2832));
    float hd=max(abs(g.x),abs(g.x)*.5+abs(g.y)*.8660254);
    if(hd>ir)continue;
    // lit top, mid left side, dark right side
    float ang=atan(-g.y,g.x);
    float shade=(ang>.5236&&ang<2.618)?.95:(g.x<0.?.6:.32);
    // thin gaps along the three near edges and the outline give the cube its shape
    float e=1e9;
    if(dot(g,vec2(.866,-.5))>0.)e=min(e,abs(g.x*.5+g.y*.866));
    if(dot(g,vec2(-.866,-.5))>0.)e=min(e,abs(g.x*.5-g.y*.866));
    if(g.y>0.)e=min(e,abs(g.x));
    // about a third are wireframes: only the edges, so the layers behind show through
    if(h21(id+fl*3.7+.2)>.66){
      float line=max(1.-smoothstep(2.,5.,e),1.-smoothstep(2.,5.,ir-hd));
      if(line<.05)continue;
      return line*.9*(1.-.28*fl);
    }
    return shade*smoothstep(1.,3.,e)*smoothstep(1.,3.,ir-hd)*(1.-.28*fl);
  }
  return 0.;
}
float field(vec2 c,float ph){return prism(c,ph)*(1.+.5*wave(c,uS,12.));}` },
  hex: { a: 'hexmesh(p+vec2(uS*7.,uS*3.),ph)*(1.+1.6*hexRing(p,uS))+.12*hexRing(p,uS)', glsl: `
// a ring of light spreading from a point that wanders
float hexRing(vec2 p,float t){vec2 o=vec2(500.+400.*sin(t*.043),400.+300.*sin(t*.031+1.));return exp(-sq((length(p-o)-mod(t*95.,1900.))/55.));}
float hexmesh(vec2 p,float ph){
  float s=26.;vec2 r=vec2(1.,1.7320508);vec2 h=r*.5*s;
  vec2 a=mod(p,r*s)-h;vec2 b=mod(p-h,r*s)-h;vec2 g=dot(a,a)<dot(b,b)?a:b;vec2 id=p-g;
  vec2 q=abs(g);float e=max(dot(q,normalize(r)),q.x);float edge=1.-smoothstep(s*.40,s*.47,e);
  float rim=smoothstep(s*.36,s*.46,e);
  float fade=.35+.65*smoothstep(-.6,1.,sin(p.x/420.+p.y/360.));
  float hs=h21(floor(id/s*7.)+.5);float lit=step(.94,hs)*(.6+.4*sin(ph+hs*40.));
  return max(rim*edge*fade,lit*.8*(1.-rim));
}` },
  datastream: { a: 'datastream(p,ph)*(1.+.8*wave(vec2(p.y*1.25,0.),uS,9.))', glsl: `
float datastream(vec2 p,float ph){
  float row=floor(p.y/12.);float rh=h21(vec2(row,3.1));float dir=rh>.5?1.:-1.;
  float x=p.x+dir*ph/(2.*PI)*16.*8.*(1.+floor(rh*3.));
  float seg=floor(x/16.);float on=step(.55,h21(vec2(seg,row)));float fy=mod(p.y,12.);
  float glyph=on*step(3.,fy)*step(fy,9.)*step(2.,mod(x,16.))*step(mod(x,16.),13.);
  float bars=0.;float band=step(.86,h21(vec2(floor(p.y/96.),9.)));
  if(band>0.){float bx=floor((p.x+dir*uS*24.)/3.);bars=step(.5,h21(vec2(bx,floor(p.y/96.))));}
  float scan=step(mod(p.y,4.),1.)*.25;
  return max(max(glyph*(.5+.5*rh),bars*.6),scan);
}` },
  blackice: { a: 'blackice(p,ph)*(1.+1.1*wave(p,uS,11.))', boost: 2.6, glsl: `
// Black ICE: a low-poly mesh whose corners drift, so the triangles keep stretching and re-forming.
// Each grid corner moves on its own slow loop; every cell is two triangles sharing its corners.
vec3 iceV(vec2 c,float ph){
  float h1=h21(c+.13),h2=h21(c+7.7),h3=h21(c+3.1);
  // integer speeds keep the whole animation looping with ph; drift stays under .25 of a cell so no triangle flips
  vec2 o=vec2(sin(ph*(1.+floor(h1*2.))+h2*6.2832),cos(ph*(1.+floor(h2*2.))+h3*6.2832))*.24;
  // z: a slowly rising and falling height, for flat shading
  float z=sin(ph+h3*6.2832)*.5+.5;
  return vec3((c+.5+o)*140.,z);
}
float blackice(vec2 p,float ph){
  vec2 c0=floor(p/140.-.5);
  // the 4x4 corners around this pixel, computed once (the 3x3 cells below share them)
  vec3 V[16];
  for(int j=0;j<4;j++)for(int i=0;i<4;i++)V[j*4+i]=iceV(c0+vec2(float(i-1),float(j-1)),ph);
  for(int j=0;j<3;j++)for(int i=0;i<3;i++){
    vec3 A=V[j*4+i],B=V[j*4+i+1],C=V[j*4+i+5],D=V[j*4+i+4];
    for(int k=0;k<2;k++){
      vec3 P0=A,P1=k==0?B:C,P2=k==0?C:D;
      vec2 e0=P1.xy-P0.xy,e1=P2.xy-P1.xy,e2=P0.xy-P2.xy;
      float s0=e0.x*(p.y-P0.y)-e0.y*(p.x-P0.x),s1=e1.x*(p.y-P1.y)-e1.y*(p.x-P1.x),s2=e2.x*(p.y-P2.y)-e2.y*(p.x-P2.x);
      if(!((s0>=0.&&s1>=0.&&s2>=0.)||(s0<=0.&&s1<=0.&&s2<=0.)))continue;
      // pixel distance to the nearest edge and corner
      float de=min(min(abs(s0)/length(e0),abs(s1)/length(e1)),abs(s2)/length(e2));
      float dv=min(min(distance(p,P0.xy),distance(p,P1.xy)),distance(p,P2.xy));
      // flat shading: the facet's tilt (from the corner heights) against a fixed light
      vec3 n=normalize(cross(vec3(e0,(P1.z-P0.z)*60.),vec3(-e2,(P2.z-P0.z)*60.)));
      float shade=.12+.34*clamp(dot(n,normalize(vec3(-.4,-.6,.7)))*.5+.5,0.,1.);
      float line=(1.-smoothstep(.6,1.9,de))*.9;
      float vtx=(1.-smoothstep(1.8,3.4,dv));
      return max(shade,max(line,vtx)); // a pixel lies in one triangle: done
    }
  }
  return 0.;
}` },
  wormhole: { a: 'wormhole(px,t*.3)', boost: 2.6, glsl: `
// WORMHOLE: perspective grid tunnel, rings flow inward one ring per loop
float wormhole(vec2 p,float ph){
  vec2 C=vec2(uView.x*.62+40.*sin(uS*.07),uView.y*.58+28.*cos(uS*.053));vec2 d=p-C;float r=length(d)+1.;float a=atan(d.y,d.x)+.12*sin(ph)+uS*.015;
  float u=1100./r+ph/(2.*PI);float f=fract(u);float dpx=min(f,1.-f)/(1100./(r*r));
  float s=a/(2.*PI)*28.;float g=fract(s);float spx=min(g,1.-g)*(2.*PI*r/28.);
  float l=max(lineAA(dpx,.55),lineAA(spx,.55));
  // bright rings travel inward with the flow, every few seconds
  float pulse=exp(-sq((fract(u/7.-uS*.05)-.5)*7.));
  return l*(.65+.9*pulse)*smoothstep(30.,140.,r)*(1.-smoothstep(900.,1300.,r)*.6);
}` },
  wireframe: { a: 'wire(px,t*.157)', boost: 2.6, glsl: `
// WIREFRAME: three slow wire globes (lat/long) + a perspective floor grid
float globe(vec2 p,vec2 c,float R,float ph,float tilt){
  vec2 q=(p-c)/R;float rr=dot(q,q);
  float ring=lineAA(abs(sqrt(rr)-1.)*R,.6);
  if(rr>1.)return ring;
  float z=sqrt(1.-rr);vec3 v=vec3(q,z);
  float ct=cos(tilt),st=sin(tilt);v=vec3(v.x,ct*v.y-st*v.z,st*v.y+ct*v.z);
  float ang=ph/3.;float ca=cos(ang),sa=sin(ang);v=vec3(ca*v.x+sa*v.z,v.y,-sa*v.x+ca*v.z);
  float lat=asin(clamp(v.y,-1.,1.));float lon=atan(v.x,v.z);
  float st15=PI/12.;float px=1./(R*max(z,.18));
  float fl=fract(lat/st15);float fo=fract(lon/st15);
  float dl=min(fl,1.-fl)*st15/px;float dlo=min(fo,1.-fo)*st15/(px/max(cos(lat),.05));
  return max(ring,max(lineAA(dl,.5),lineAA(dlo,.5))*(.45+.55*z));
}
float wire(vec2 p,float ph){
  // the globes float gently, each on its own rhythm
  float a=globe(p,vec2(uView.x*.10,uView.y*.86)+vec2(sin(uS*.31),cos(uS*.23))*9.,190.,ph,.35);
  a=max(a,globe(p,vec2(uView.x*.93,uView.y*.12)+vec2(sin(uS*.27+2.),cos(uS*.19+1.))*8.,140.,ph+2.,-.25));
  a=max(a,globe(p,vec2(uView.x*.55,uView.y*.47)+vec2(sin(uS*.37+4.),cos(uS*.29+3.))*7.,90.,ph+4.,.5));
  float h=uView.y*.70;
  if(p.y>h){float dy=p.y-h;float x=(p.x-uView.x*.5)/dy*40.;float z=900./dy+uS*.12;
    float fx=fract(x/40.);float fz=fract(z);
    float l=max(lineAA(min(fx,1.-fx)*dy,.5),lineAA(min(fz,1.-fz)/(900./(dy*dy)),.5));
    a=max(a,l*smoothstep(0.,120.,dy)*.8);}
  return a;
}` },
  hud: { a: 'hud(p,t)', boost: 2.6, glsl: `
// HUD: sparse markers per 180px cell (crosshair, brackets, ruler, sparkle), soft blink + slow scan band
float hud(vec2 p,float t){float ph=t*.157;
  p+=vec2(t*3.,0.);vec2 id=floor(p/220.);float h=h21(id);float on=step(h,.62);h=h/.62*.7;vec2 q=(p-(id+.5)*220.-(vec2(h21(id+7.),h21(id+3.))-.5)*90.)/(.6+.8*h21(id+2.2));
  float a=0.;
  if(h<.22){a=max(lineAA(abs(q.x),.6)*step(abs(q.y),22.)*step(7.,abs(q.y)),lineAA(abs(q.y),.6)*step(abs(q.x),22.)*step(7.,abs(q.x)));a=max(a,lineAA(abs(length(q)-14.),.6));
    a=max(a,lineAA(abs(length(q)-21.),.5)*step(.45,fract(atan(q.y,q.x)/6.2832*6.+t*.12*(h21(id+5.)>.5?1.:-1.)))*.8);}
  else if(h<.42){vec2 b=abs(q)-vec2(30.);float c=step(14.,max(abs(q.x),abs(q.y)))*step(min(abs(q.x),abs(q.y)),30.)*step(18.,max(abs(q.x),abs(q.y)));
    a=max(lineAA(abs(b.x),.6)*step(18.,abs(q.y))*step(abs(q.y),30.6),lineAA(abs(b.y),.6)*step(18.,abs(q.x))*step(abs(q.x),30.6));}
  else if(h<.58){float on=step(abs(q.x),60.);a=on*max(lineAA(abs(q.y),.6),lineAA(min(mod(q.x+60.+t*6.,10.),10.-mod(q.x+60.+t*6.,10.)),.5)*step(0.,q.y)*step(q.y,(mod(floor((q.x+60.+t*6.)/10.),4.)<.5?9.:5.)));}
  else if(h<.70){float r=length(q);float an=atan(q.y,q.x);float s=pow(abs(cos(2.*an)),18.)*20.+2.;a=lineAA(max(r-s,0.),.8)*step(r,22.);}
  a*=on*(.45+.55*(.5+.5*sin(ph+h*6.2832)));
  float sy=fract(t/40.)*(uView.y+400.)-200.;float band=exp(-sq((p.y-sy)/60.));
  float scan=lineAA(abs(mod(p.y,4.)-2.),.4)*.10*band;
  return min(1.,a*(1.+.8*band)+scan);
}` },
  dunes: { a: 'dunes(p,t)', noise: true, boost: 2.2, glsl: `
// DUNES: wind-blown sand ripples, noise-warped, patchy, drifting (never tiles)
float dunes(vec2 p,float t){
  vec2 q=p*.0025;float w=fbm(q+vec2(t*.03,t*.01));
  float v=p.y*.045+9.*w+2.*sin(p.x*.004+t*.05);float f=fract(v);float dpx=min(f,1.-f)/.07;
  float th=.35+1.1*vn(q*3.+5.);
  return lineAA(dpx,th)*smoothstep(.32,.62,fbm(q*.8+3.1+t*.015));
}` },
  signal: { a: 'signal(px,t)', noise: true, boost: 2.6, glsl: `
// SIGNAL: oscilloscope traces with noisy envelopes and rare spikes, scrolling at different speeds
float trace(vec2 p,float t,float i){
  float y0=uView.y*(.14+.24*i)+30.*sin(t*.03+i*1.7);
  float env=6.+20.*vn(vec2(p.x*.003-t*.07,i*7.3));
  env*=1.+3.*pow(vn(vec2(p.x*.012-t*.4,i*3.1)),8.);
  float k=.018*(1.+.35*i),sp=.5+.17*i;
  float y=y0+sin(p.x*k-t*sp)*env;float y2=y0+sin((p.x+1.)*k-t*sp)*env;
  float d=abs(p.y-y)/sqrt(1.+(y2-y)*(y2-y));
  float base=lineAA(abs(p.y-y0),.4)*step(.5,fract(p.x/8.))*.35;
  return max(lineAA(d,.9)*(.6+.4*smoothstep(6.,30.,env)),base);
}
float signal(vec2 p,float t){float a=0.;for(int i=0;i<4;i++)a=max(a,trace(p,t,float(i)));return a*smoothstep(0.,180.,p.x)*smoothstep(0.,180.,uView.x-p.x);}` },
  sparkle: { a: 'sparkle(p,t)', boost: 2.6, glsl: `
// SPARKLE: sparse 4-point stars that twinkle and rise slowly; random spots, sizes and rhythm
float sparkle(vec2 p,float t){
  p+=vec2(0.,t*5.);vec2 id=floor(p/150.);float h=h21(id);if(h>.38)return 0.;h/=.38;
  vec2 c=(id+.5)*150.+(vec2(h21(id+1.3),h21(id+8.7))-.5)*90.+vec2(sin(t*.45+h*20.)*7.,0.);vec2 q=p-c;
  float sz=6.+18.*h21(id+4.4);float r=length(q);float an=atan(q.y,q.x);
  float s=pow(abs(cos(2.*an)),14.)*sz+1.2;
  float tw=pow(.5+.5*sin(t*(.25+h*2.)+h*40.),3.);if(h<.5){sz*=.35;}
  return (lineAA(max(r-s,0.),.7)*step(r,sz+2.)+exp(-r*r/(sz*sz*.6))*.25)*tw;
}` },
  ridgeline: { a: 'ridgeline(px,t)', noise: true, boost: 2.6, glsl: `
// RIDGELINE: wireframe terrain ridges (Joy-Division style), nearer ridges hide farther ones, terrain flows toward you
float ridgeline(vec2 p,float t){
  float a=0.;float occ=0.;
  for(int k=0;k<16;k++){float i=15.-float(k);float f=i/15.;
    float y0=uView.y*(.40+.52*f);float amp=25.+150.*f*f;
    float xs=(p.x-uView.x*.5)/(.55+.9*f);
    float n=vn(vec2(xs*.006,i*.55-t*.06))*.7+vn(vec2(xs*.018,i*1.3-t*.06))*.3;n=n*n*1.6;
    float mid=1.-smoothstep(0.,uView.x*.55,abs(p.x-uView.x*.5));
    float ry=y0-amp*n*mid;
    if(occ<.5)a=max(a,lineAA(abs(p.y-ry),.5)*(.35+.65*f));
    if(p.y>ry+1.)occ=1.;}
  return a;
}` },
  planet: { a: 'planet(px,t)', noise: true, boost: 1.6, glsl: `
// PLANET: halftone gas giant with drifting bands + a thin ring, a small moon orbits
float planet(vec2 p,float t){
  vec2 c=vec2(uView.x*.8,uView.y*.28);float R=230.;vec2 q=(p-c)/R;float rr=dot(q,q);
  float g=6.;vec2 cell=floor(p/g)*g+g*.5;vec2 qc=(cell-c)/R;float val=0.;
  if(dot(qc,qc)<1.){float z=sqrt(1.-dot(qc,qc));float lon=atan(qc.x,z)+t*.04;
    float band=.5+.5*sin(qc.y*16.+3.*fbm(vec2(lon*1.5+t*.06,qc.y*5.)));
    float light=clamp(dot(normalize(vec3(qc,z)),normalize(vec3(-.5,-.5,.7))),0.,1.);
    val=band*(.25+.75*light);}
  float dot_=1.-smoothstep(val*g*.45-.6,val*g*.45+.6,distance(p,cell));
  vec2 rq=q*mat2(cos(.35),-sin(.35),sin(.35),cos(.35));float er=length(rq/vec2(1.9,.32));
  vec2 AB=vec2(1.9,.32);vec2 u=rq/AB;float gr=length((u/max(er,.001))/AB)/R;
  float ring=lineAA(abs(er-1.)/gr,.6);float ring2=lineAA(abs(er-1.12)/gr,.4)*.6;if(rr<1.&&rq.y<0.){ring=0.;ring2=0.;}
  vec2 mc=c+vec2(cos(t*.18),sin(t*.18)*.35)*R*2.3;float moon=lineAA(abs(distance(p,mc)-14.),.6);
  return max(dot_*smoothstep(1.02,.98,sqrt(rr)),max(max(ring,ring2),moon));
}` },
  orbits: { a: 'orbits(px,t)', boost: 2.6, glsl: `
// ORBITS: three small "atom" systems, tilted ellipses precessing slowly, a dot travelling on each
float orb(vec2 p,vec2 c,float s,float t,float sd){
  c+=vec2(sin(t*.05+sd*3.),cos(t*.041+sd*2.))*22.; // each system drifts slowly
  float a=0.;
  for(int k=0;k<3;k++){float fk=float(k);float ang=sd+fk*1.05+t*.05*(1.+fk);mat2 m=mat2(cos(ang),-sin(ang),sin(ang),cos(ang));
    vec2 q=m*(p-c);vec2 r=vec2(s,s*(.28+.1*fk));float e=length(q/r);
    a=max(a,lineAA(abs(e-1.)*r.y,.5)*.8);
    float w=t*(.3+.13*fk+sd*.05)+fk*2.;vec2 dp=c+(vec2(cos(w),sin(w))*r)*m;//(vec2(cos(w),sin(w))*r);
    a=max(a,1.-smoothstep(2.2,3.6,distance(p,dp)));}
  return max(a,1.-smoothstep(3.,4.5,distance(p,c)));
}
float orbits(vec2 p,float t){
  float a=orb(p,vec2(uView.x*.18,uView.y*.25),120.,t,.3);
  a=max(a,orb(p,vec2(uView.x*.78,uView.y*.7),170.,t,1.9));
  return max(a,orb(p,vec2(uView.x*.5,uView.y*.12),70.,t,4.1));
}` },
  sonar: { a: 'sonar(px,t)', boost: 2.6, glsl: `
// SONAR: two off-screen emitters send rings that fade out; a slow sweep with a soft trail; range ticks
float sonar1(vec2 p,vec2 c,float t,float sd){
  vec2 d=p-c;float r=length(d);float a=0.;
  for(int k=0;k<3;k++){float rk=fract(t*.025+float(k)/3.+sd)*1100.;a=max(a,lineAA(abs(r-rk),1.)*(1.-.75*rk/1100.)*smoothstep(1100.,900.,rk));}
  float sw=mod(atan(d.y,d.x)-t*.12-sd*6.,6.2832);float trail=exp(-sw*5.)*.55*(1.-smoothstep(200.,1000.,r));
  float ticks=lineAA(sw*r,.6)*.5*(1.-smoothstep(300.,1100.,r));
  return max(max(a,trail),ticks);
}
float sonar(vec2 p,float t){return max(sonar1(p,vec2(-80.,uView.y+60.),t,0.),sonar1(p,vec2(uView.x+120.,-100.),t,.47)*.8);}` },
  glitch: { a: 'glitch(p,t)', boost: 2.2, glsl: `
// GLITCH: mostly empty; random thin bands of dithered noise blocks flash for ~1-2 s at their own times
float glitch(vec2 p,float t){
  float a=0.;
  for(int k=0;k<2;k++){float bh=k==0?18.:6.;float row=floor(p.y/bh);float hr=h21(vec2(row,float(k)*9.));
    float tt=t*(.4+.5*hr)+hr*10.;float seg=floor(tt);float ft=fract(tt);float hs=h21(vec2(row,seg+float(k)*3.));
    if(hs<.035){float x0=h21(vec2(seg,row))*uView.x+ft*40.*(hr-.5);float len=80.+h21(vec2(row,seg*1.7))*360.;
      float inx=step(x0,p.x)*step(p.x,x0+len);float blk=step(.55,h21(floor(p/vec2(3.,3.))+seg));
      float edge=lineAA(abs(p.y-row*bh),.5)*.6;a=max(a,inx*max(blk*.7,edge)*smoothstep(0.,.08,ft)*(1.-smoothstep(.8,1.,ft)));}}
  return a;
}` },
  zebra: { a: 'zebra(p,t)', noise: true, glsl: `
// ZEBRA: liquid zebra/marble stripes in drifting patches (filled, so kept faint)
float zebra(vec2 p,float t){
  vec2 q=p*.0016;float w=fbm(q*1.3+vec2(t*.03,-t*.02));
  float v=(p.x*.6+p.y)*.018+7.*w+1.5*sin(q.y*6.+t*.09);
  float s=smoothstep(-.08,.08,sin(v*3.14159));
  return s*smoothstep(.42,.66,fbm(q*.9+5.+t*.012))*.55;
}` },
};
/** Full fragment shader for one pattern: shared head, its functions, then the card cut-outs and strength. */
function patFrag(name) {
  const e = PAT_GLSL[name];
  return `${PAT_HEAD}\n${e.noise ? PAT_NOISE : ''}\n${e.glsl}\n${e.dots ? PAT_DOTS : ''}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y)/uDpr;vec2 p=px+vec2(0.,uOff);float ph=uT*2.*PI;float t=uS;
  float a=${e.a};
  float inside=0.;
  for(int i=0;i<${MAX_RECTS};i++){if(float(i)>=uN)break;float d=sdRR(px,uRects[i],uRad);inside=max(inside,1.-smoothstep(-1.,1.,d));}
  float al=min(1.,a*mix(uAOut*${(e.boost || 1).toFixed(2)},uAIn,inside));
  gl_FragColor=vec4(uCol*al,al);
}`;
}
