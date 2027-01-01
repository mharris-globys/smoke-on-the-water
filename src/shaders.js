/* Smoke on the Water: all GLSL. World units: y = 0 is the water, y up. "cells" = velocity cells.
   Velocity is staggered: texel (i,j).r is the horizontal speed on the left face of cell (i,j), .g the vertical speed on its
   bottom face. The current velocity lives in one layer of a history array. */
(function () {
  const HEAD =
    '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;precision highp sampler2DArray;\n' +
    /* smoothstep with its edges in falling order or equal, atan(0,0) and pow of a negative base are undefined in GLSL and differ from one GPU to the next. So: sst takes edges
       in any order, ang gives an angle everywhere, and bases are kept at 0 or above. test/shader.test.cjs watches over it */
    ['float', 'vec2', 'vec3', 'vec4']
      .map(
        (t) =>
          (t === 'float'
            ? ''
            : t +
              ' sst(' +
              t +
              ' a,' +
              t +
              ' b,' +
              t +
              ' x){' +
              t +
              ' d=b-a,t=clamp((x-a)/mix(d,' +
              t +
              '(1e-6),lessThan(abs(d),' +
              t +
              '(1e-6))),0.,1.);return t*t*(3.-2.*t);}\n') +
          t +
          ' sst(float a,float b,' +
          t +
          ' x){float d=b-a;' +
          t +
          ' t=clamp((x-a)/(abs(d)<1e-6?1e-6:d),0.,1.);return t*t*(3.-2.*t);}\n',
      )
      .join('') +
    'float ang(vec2 v){return atan(v.y,abs(v.x)+abs(v.y)<1e-9?1.:v.x);}\n';
  const S = {};

  S.VS_FULL =
    HEAD +
    'void main(){vec2 c=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(c*2.-1.,0.,1.);}';

  /* speed at a point given in cells; k = layer of the history */
  const VEL =
    'uniform sampler2DArray uV;uniform vec2 uN;uniform float uK,uC,uH;\n' +
    'vec2 vel(vec2 p,float k){return vec2(texture(uV,vec3((p+vec2(.5,0.))/uN,k)).r,texture(uV,vec3((p+vec2(0.,.5))/uN,k)).g);}\n';

  /* sharp lookup: Catmull-Rom in five bilinear taps, held inside the range of the taps */
  const CR = String.raw`
float gk=0.;
vec4 cr(sampler2D t,vec2 uv,vec2 M){vec2 s=uv*M,c=floor(s-.5)+.5,f=s-c;
 vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2;
 vec2 a=(c-1.)/M,b=(c+w2/w)/M,d=(c+2.)/M;
 vec4 A=textureLod(t,vec2(b.x,a.y),0.),B=textureLod(t,vec2(a.x,b.y),0.),C=textureLod(t,b,0.),D=textureLod(t,vec2(d.x,b.y),0.),E=textureLod(t,vec2(b.x,d.y),0.);
 float p=w.x*w0.y,q=w0.x*w.y,r=w.x*w.y,u=w3.x*w.y,v=w.x*w3.y;
 /* gk: gives back some of the sharpness that being carried a part of a texel takes away. Nothing where nothing moves */
 vec4 k=(A*p+B*q+C*r+D*u+E*v)/(p+q+r+u+v);k+=gk*(f.x*(1.-f.x)+f.y*(1.-f.y))*(k-.25*(A+B+D+E));
 return clamp(k,min(min(min(A,B),min(D,E)),C),max(max(max(A,B),max(D,E)),C));}
`;

  /* tiling noise, drawn once. rg: a swirl field without divergence, b: soft noise 0..1, a: ridged noise 0..1 */
  S.FS_NOISE =
    HEAD +
    String.raw`
out vec4 o;uniform float uSize;
float h1(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 gr(vec2 p){float a=6.2831853*h1(p);return vec2(cos(a),sin(a));}
float gn(vec2 p,float n,float sd){vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);
 vec2 a=mod(i,n)+sd,b=mod(i+vec2(1,0),n)+sd,c=mod(i+vec2(0,1),n)+sd,d=mod(i+vec2(1,1),n)+sd;
 return mix(mix(dot(gr(a),f),dot(gr(b),f-vec2(1,0)),u.x),mix(dot(gr(c),f-vec2(0,1)),dot(gr(d),f-vec2(1,1)),u.x),u.y);}
float pot(vec2 u){float s=0.,a=1.,n=5.;for(int i=0;i<5;i++){s+=a*gn(u*n,n,float(i)*19.+3.);n*=2.;a*=.36;}return s;}
float fb(vec2 u){float s=0.,a=.8,n=4.;for(int i=0;i<6;i++){s+=a*gn(u*n,n,float(i)*23.+101.);n*=2.;a*=.5;}return clamp(.5+.62*s,0.,1.);}
float rd(vec2 u){float s=0.,a=.55,n=5.,w=1.;for(int i=0;i<5;i++){float r=1.-abs(2.*gn(u*n,n,float(i)*31.+211.));r=r*r*w;w=clamp(r*1.6,0.,1.);s+=a*r;n*=2.;a*=.5;}return clamp(s,0.,1.);}
void main(){vec2 u=gl_FragCoord.xy/uSize;float e=.7/uSize;
 o=vec4(vec2(pot(u+vec2(0,e))-pot(u-vec2(0,e)),pot(u-vec2(e,0))-pot(u+vec2(e,0)))/(2.*e)*.13,fb(u),rd(u));}`;

  /* one field into a new grid after a resize: uA maps new uv to old uv */
  S.FS_COPY =
    HEAD +
    'uniform sampler2D uT;uniform vec4 uA;uniform vec2 uR;out vec4 o;void main(){vec2 u=gl_FragCoord.xy*uR*uA.zw+uA.xy;vec2 e=step(vec2(0.),u)*step(u,vec2(1.));o=textureLod(uT,u,0.)*e.x*e.y;}';
  S.FS_COPYA =
    HEAD +
    'uniform sampler2DArray uV;uniform float uK;uniform vec4 uA;uniform vec2 uR;out vec4 o;void main(){vec2 u=gl_FragCoord.xy*uR*uA.zw+uA.xy;vec2 e=step(vec2(0.),u)*step(u,vec2(1.));o=textureLod(uV,vec3(u,uK),0.)*e.x*e.y;}';

  /* ---- velocity ---- */
  S.FS_ADV1 =
    HEAD +
    VEL +
    String.raw`
out vec4 o;
vec2 bk(vec2 p){float k=uH/uC;return p-k*vel(p-.5*k*vel(p,uK),uK);}
void main(){vec2 c=gl_FragCoord.xy;o=vec4(vel(bk(c-vec2(.5,0.)),uK).x,vel(bk(c-vec2(0.,.5)),uK).y,0.,1.);}`;
  /* MacCormack: take the plain result back again, and correct by half the error. Held inside the four values it came from */
  S.FS_ADV2 =
    HEAD +
    VEL +
    String.raw`
uniform sampler2D uF;out vec4 o;
float ln(vec2 q,int c){vec2 b=floor(q-.5);ivec2 i=ivec2(b),m=ivec2(uN)-1;int k=int(uK);float A=texelFetch(uV,ivec3(clamp(i,ivec2(0),m),k),0)[c],B=texelFetch(uV,ivec3(clamp(i+ivec2(1,0),ivec2(0),m),k),0)[c],C=texelFetch(uV,ivec3(clamp(i+ivec2(0,1),ivec2(0),m),k),0)[c],D=texelFetch(uV,ivec3(clamp(i+1,ivec2(0),m),k),0)[c];
 float f=o.x;return clamp(f,min(min(A,B),min(C,D)),max(max(A,B),max(C,D)));}
void main(){vec2 c=gl_FragCoord.xy;float k=uH/uC;vec2 r;
 for(int j=0;j<2;j++){vec2 off=j==0?vec2(.5,0.):vec2(0.,.5),p=c-off,m=k*vel(p-.5*k*vel(p,uK),uK),q=p-m;
  float f=texelFetch(uF,ivec2(c),0)[j],b=texture(uF,(p+m+off)/uN)[j],a=texelFetch(uV,ivec3(ivec2(c),int(uK)),0)[j];
  o.x=f+.5*(a-b);r[j]=ln(q+off,j);}
 o=vec4(r,0.,1.);}`;
  S.FS_CURL =
    HEAD +
    String.raw`
uniform sampler2D uF;uniform float uC;out vec4 o;
void main(){ivec2 i=ivec2(gl_FragCoord.xy),l=max(i-1,ivec2(0));vec2 a=texelFetch(uF,i,0).xy;o=vec4((a.y-texelFetch(uF,ivec2(l.x,i.y),0).y-a.x+texelFetch(uF,ivec2(i.x,l.y),0).x)/uC,0.,0.,1.);}`;
  /* uP: lift, weight, confinement, baseline swirl. uQ: velocity kept per step, time, how much more strongly fine strands feel their weight than wide clouds, once they are on their way: young smoke keeps its shape, old smoke unfolds. uE: edge width in cells.
     The water is a closed wall and the grid ends there: the lowest row of cells stands on y = 0, so nothing can be read from below or carried there */
  S.FS_FORCE =
    HEAD +
    String.raw`
uniform sampler2D uF,uW,uHt,uS,uNoise;uniform vec2 uN;uniform vec3 uQ;uniform vec4 uP,uDom;uniform vec4 uWd;uniform float uC,uH,uTb,uE,uWp;out vec4 o;
float w(vec2 c){return abs(textureLod(uW,(c+.5)/uN,0.).r);}
void main(){vec2 c=gl_FragCoord.xy,v=texelFetch(uF,ivec2(c),0).xy,x=uDom.xy+c*uC;
 vec2 cv=(c-vec2(0.,.5))/uN,ha=textureLod(uHt,cv,0.).rg;float ht=ha.x,ds=textureLod(uS,cv,0.).a;
 if(uQ.z>0.){vec2 r=3.2/uN,h=1./uN;
  /* a trace of thickness in the medium, enough to keep single cells from swinging against each other */
  ivec2 i=ivec2(c),m=ivec2(uN)-1;v+=.05*(.25*(texelFetch(uF,max(i-ivec2(1,0),ivec2(0)),0).xy+texelFetch(uF,min(i+ivec2(1,0),m),0).xy+texelFetch(uF,max(i-ivec2(0,1),ivec2(0)),0).xy+texelFetch(uF,min(i+ivec2(0,1),m),0).xy)-v);ds=.25*(textureLod(uS,cv+h,0.).a+textureLod(uS,cv-h,0.).a+textureLod(uS,cv+vec2(h.x,-h.y),0.).a+textureLod(uS,cv+vec2(-h.x,h.y),0.).a);ds=max(ds+uQ.z*sst(.25,2.6,ha.y)*(ds-.25*(textureLod(uS,cv+vec2(r.x,0.),0.).a+textureLod(uS,cv-vec2(r.x,0.),0.).a+textureLod(uS,cv+vec2(0.,r.y),0.).a+textureLod(uS,cv-vec2(0.,r.y),0.).a)),-1.);ds*=mix(.45,1.,sst(0.,1.3,ha.y));}
 v.y+=uH*(uP.x*ht-uP.y*min(ds,2.));
 float om=textureLod(uW,(c+.5)/uN,0.).r;vec2 e=vec2(w(c+vec2(1,0))-w(c-vec2(1,0)),w(c+vec2(0,1))-w(c-vec2(0,1)));e/=length(e)+.4;
 vec2 f=uP.z*4.*uC*om*vec2(e.y,-e.x);float fl=length(f);f*=min(1.,2.2/max(fl,1e-4));v+=uH*f*min(1.,.15+ds*1.5);
 vec2 n=textureLod(uNoise,x*.21+vec2(uQ.y*.011,-uQ.y*.007),2.).rg+.6*textureLod(uNoise,x*.47-vec2(uQ.y*.013,uQ.y*.010)+.3,2.).rg;
 vec2 near=vec2(1.,sst(0.,6.,c.y-.5));v+=n*uP.w*near*uH*2.6;
 v+=uH*uTb*min(ds*2.5,1.)*(.35+.65*clamp(abs(ht),0.,1.))*(textureLod(uNoise,x*2.1+vec2(uQ.y*.09,-uQ.y*.13),0.).rg+textureLod(uNoise,x*3.7-vec2(uQ.y*.17,uQ.y*.08)+.4,0.).gr*vec2(-.7,.7))*near;
 /* uWd: two winds, one above the other: seam height, half its thickness, speed above, speed below. uWp: pulled towards per step, harder at the open sides, which feed them.
    Drag then slows only what differs from the wind */
 vec2 W=vec2(0.);if(uWp>0.){W.x=mix(uWd.w,uWd.z,.5+.5*tanh(clamp((x.y-uWd.x)/uWd.y,-9.,9.)));v.x+=(W.x-v.x)*max(uWp,min(uWp*20.,.25)*(1.-sst(.3,1.,min(c.x,uN.x-c.x)/uE)));}
 v-=W;v*=uQ.x;if(c.y<1.)v.y=0.;
 /* the open sides: whatever leaves may leave, what would come back in is slowed down */
 vec3 b=.12*(1.-sst(0.,1.,vec3(c.x,uN.x-c.x,uN.y-c.y)/uE));v.x*=1.-max(v.x>0.?b.x:b.y,b.z*.5);v.y*=1.-max(v.y<0.?b.z:0.,max(b.x,b.y)*.5);v+=W;
 float l=length(v);v*=min(1.,3./max(l,1e-4));o=vec4(l<1e4?v:vec2(0.),0.,1.);}`;

  /* everything an emitter does is a capsule from where it was to where it is */
  S.VS_SRC =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec4 aB;layout(location=2)in vec4 aC;layout(location=3)in vec4 aD;
uniform vec4 uDom;uniform float uGrow;out vec2 vP;flat out vec4 vA,vB,vC,vD;
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);float r=aB.x*uGrow;vP=mix(min(aA.xy,aA.zw)-r,max(aA.xy,aA.zw)+r,c);vA=aA;vB=aB;vC=aC;vD=aD;gl_Position=vec4((vP-uDom.xy)/uDom.zw*2.-1.,0.,1.);}`;
  const SRC =
    'in vec2 vP;flat in vec4 vA,vB,vC,vD;out vec4 o;uniform float uH,uTm;\nvec2 cap(vec2 p){vec2 d=vA.zw-vA.xy;float t=clamp(dot(p-vA.xy,d)/max(dot(d,d),1e-9),0.,1.);return p-vA.xy-d*t;}\n';
  S.FS_SRCV =
    HEAD +
    SRC +
    String.raw`
void main(){vec2 d=cap(vP)/vB.x;float q=dot(d,d),g=exp(-1.6*q)*sst(2.05,1.4,sqrt(q)),w=g*(1.-exp(-uH*13.*vB.w));vec2 t=vC.xy+vC.z*vec2(-d.y,d.x);o=vec4(t*w,0.,w);}`;
  S.FS_SRCH =
    HEAD +
    SRC +
    String.raw`
void main(){if((vB.y<=0.&&abs(vB.z)<1e-3)||vB.w<=0.)discard;vec2 d=cap(vP)/vB.x;float q=dot(d,d),g=exp(-2.2*q)*sst(2.05,1.4,sqrt(q)),w=g*(1.-exp(-uH*18.));o=vec4(vB.z*w,0.,w*.6,w);}`;
  /* smoke leaves the emitter in threads, not as an even disc: the flow then draws them out into sheets */
  S.FS_SRCS =
    HEAD +
    SRC +
    String.raw`
uniform sampler2D uNoise;uniform float uBi,uDe;
void main(){vec2 r=cap(vP),d=r/vB.x;float q=length(d),g=1.-sst(mix(.25,0.,uBi),1.15,q);if(g<=0.||vB.y<=0.)discard;
 float s=vC.w,z=1./max(vB.x*12.,.3),a=textureLod(uNoise,r*5.*z+vec2(s*3.7,s*1.3+uTm*.055),0.).a,b=textureLod(uNoise,r*2.4*z+vec2(uTm*.047,s*5.1),0.).b;
 float m=sst(.12,.72,a)*2.2+.10;m*=sst(.32,.66,b+.10*(1.-q))*1.5;if(uBi>0.){float lump=textureLod(uNoise,r*.55/max(vB.x,.03)*.35+vec2(s*7.7,s*3.3+uTm*.012),2.).b-.5;/* ink: a few round lobes instead of a torn rim */if(uDe>0.)lump=mix(lump,.13*(sin(d.x*3.4+s*17.+uTm*.22)+sin(d.y*4.1+s*29.-uTm*.17)+sin((d.x-d.y)*4.7+s*41.+uTm*.13)),uDe);m=mix(m,1.25,uBi);g=mix(g,sst(0.,mix(.75,.10,uDe),1.-q*1.05+lump*1.5)*sst(1.2,.95,q),uBi);
  /* layers of the ink's own thickness, with firm borders between them: the flow folds and rolls them up, which is where sheets and creases come from */
  if(uDe>0.)m*=mix(1.,mix(.5,1.45,sst(.44,.56,textureLod(uNoise,r*vec2(2.6,1.5)+vec2(s*5.3,s*2.9+uTm*.03),1.5).r)),uDe*sst(.98,.55,q));}o=vec4(vD.rgb,1.)*vB.y*uH*g*m*.32;}`;

  /* threads: hundreds of moving points, each leaving a hair. What a round spot gives off on its way is added up exactly, end to end, so steps leave no beads.
     Never thinner than uMin, the finest line the grid can hold; a thinner one gets paler instead */
  S.VS_THREAD =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec2 aB;layout(location=2)in vec3 aC;uniform vec4 uDom;uniform float uMin,uH;out vec2 vC;flat out vec2 vK;flat out vec4 vA;
void main(){vec2 d=aA.xy-aA.zw;float l=length(d),w=max(aB.x,uMin);vec2 e=l>1e-6?d/l:vec2(1.,0.),n=vec2(-e.y,e.x),c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;float h=max(.5*l/w,1e-3);
 vC=c*vec2(h+2.4,2.4);vK=vec2(h,max(.4431/h,.5)*aB.y*uH*aB.x/w);vA=vec4(aC,1.);gl_Position=aA.y<-.001||aB.y<=0.?vec4(2.,2.,0.,1.):vec4(((aA.xy+aA.zw)*.5+(e*vC.x+n*vC.y)*w-uDom.xy)/uDom.zw*2.-1.,0.,1.);}`;
  S.FS_THREAD =
    HEAD +
    String.raw`
in vec2 vC;flat in vec2 vK;flat in vec4 vA;out vec4 o;
float erf(float x){float a=abs(x),t=1.+a*(.278393+a*(.230389+a*(.000972+a*.078108)));t*=t;return sign(x)*(1.-1./(t*t));}
void main(){o=vA*vK.y*(erf(vC.x+vK.x)-erf(vC.x-vK.x))*exp(-vC.y*vC.y);}`;
  S.VS_THRUST =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec2 aB;uniform vec4 uDom;uniform float uMin,uH,uA;out vec2 vC;flat out vec3 vV;
void main(){vec2 v=(aA.xy-aA.zw)/uH;v*=min(1.,1.5/max(length(v),1e-4));vV=vec3(v,uA);vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*2.;gl_Position=aA.y<-.001?vec4(2.,2.,0.,1.):vec4((aA.xy+vC*max(aB.x,uMin)-uDom.xy)/uDom.zw*2.-1.,0.,1.);}`;
  S.FS_THRUST =
    HEAD +
    'in vec2 vC;flat in vec3 vV;out vec4 o;void main(){float w=vV.z*exp(-dot(vC,vC));o=vec4(vV.xy*w,0.,w);}';

  /* ---- pressure ---- */
  /* how much more leaves the cell than enters. Nothing passes the lower face of the lowest row: that is the water. Sides and top are open */
  S.FS_DIV =
    HEAD +
    String.raw`
uniform sampler2D uF;out vec4 o;
void main(){ivec2 i=ivec2(gl_FragCoord.xy),m=textureSize(uF,0)-1;
 vec2 a=texelFetch(uF,i,0).xy;float r=texelFetch(uF,ivec2(min(i.x+1,m.x),i.y),0).x,t=texelFetch(uF,ivec2(i.x,min(i.y+1,m.y)),0).y;if(i.y==0)a.y=0.;
 bool e=i.x==0||i.x==m.x||i.y==m.y;o=vec4(e?0.:r-a.x+t-a.y,0.,0.,1.);}`;
  /* a sink: more air goes in than comes out, so the solver draws it in from all round. aA: place, radius, speed inwards at that radius */
  S.VS_SINK =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;uniform vec4 uDom;out vec2 vC;flat out vec4 vA;
void main(){vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*2.4;vA=aA;gl_Position=vec4((aA.xy+vC*aA.z-uDom.xy)/uDom.zw*2.-1.,0.,1.);}`;
  S.FS_SINK =
    HEAD +
    'in vec2 vC;flat in vec4 vA;uniform float uC;out vec4 o;void main(){o=vec4(2.*vA.w/vA.z*uC*exp(-dot(vC,vC)),0.,0.,0.);}';
  /* with a speed below 0 the same is a puff that swells: air comes out, and what is around it is pushed apart */
  /* and what reaches its core is gone */
  S.FS_GONE =
    HEAD +
    'in vec2 vC;flat in vec4 vA;uniform float uH;out vec4 o;void main(){o=vec4(0.,0.,0.,1.-exp(-uH*9.*min(vA.w*12.,1.)*exp(-3.*dot(vC,vC))));}';
  /* one relaxation; uWt follows a Chebyshev sequence, which clears an error in far fewer rounds than equal steps */
  S.FS_JAC =
    HEAD +
    String.raw`
uniform sampler2D uP,uD;uniform float uWt;out vec4 o;
void main(){ivec2 i=ivec2(gl_FragCoord.xy),m=textureSize(uP,0)-1;if(i.x==0||i.x==m.x||i.y==m.y){o=vec4(0.);return;}
 float p=texelFetch(uP,i,0).r,b=i.y==0?0.:texelFetch(uP,i-ivec2(0,1),0).r;
 float q=(texelFetch(uP,i-ivec2(1,0),0).r+texelFetch(uP,i+ivec2(1,0),0).r+b+texelFetch(uP,i+ivec2(0,1),0).r-texelFetch(uD,i,0).r)/(i.y==0?3.:4.);o=vec4(mix(p,q,uWt),0.,0.,1.);}`;
  /* what the fine level has not solved yet, summed over 2 x 2 cells */
  S.FS_RES =
    HEAD +
    String.raw`
uniform sampler2D uP,uD;out vec4 o;
float pp(ivec2 i){return texelFetch(uP,i,0).r;}
void main(){ivec2 c=ivec2(gl_FragCoord.xy)*2,m=textureSize(uP,0)-1;float s=0.;
 for(int k=0;k<4;k++){ivec2 i=c+ivec2(k&1,k>>1);if(i.x==0||i.x==m.x||i.y==m.y)continue;float p=pp(i);
  s+=texelFetch(uD,i,0).r-(pp(i-ivec2(1,0))+pp(i+ivec2(1,0))+pp(i+ivec2(0,1))-3.*p+(i.y==0?0.:pp(i-ivec2(0,1))-p));}
 o=vec4(s,0.,0.,1.);}`;
  S.FS_HALF =
    HEAD +
    'uniform sampler2D uD;out vec4 o;void main(){o=vec4(texture(uD,gl_FragCoord.xy*2./vec2(textureSize(uD,0))).r*4.,0.,0.,1.);}';
  S.FS_UP =
    HEAD +
    'uniform sampler2D uP,uD;uniform vec2 uR;uniform float uAdd;out vec4 o;void main(){ivec2 i=ivec2(gl_FragCoord.xy);float a=uAdd>0.?texelFetch(uP,i,0).r:0.;o=vec4(a+texture(uD,gl_FragCoord.xy*uR).r,0.,0.,1.);}';
  S.FS_PROJ =
    HEAD +
    String.raw`
uniform sampler2D uF,uP;out vec4 o;
void main(){ivec2 i=ivec2(gl_FragCoord.xy);vec2 v=texelFetch(uF,i,0).xy;float p=texelFetch(uP,i,0).r;if(i.x>0)v.x-=p-texelFetch(uP,i-ivec2(1,0),0).r;if(i.y>0)v.y-=p-texelFetch(uP,i-ivec2(0,1),0).r;else v.y=0.;o=vec4(v,0.,1.);}`;

  /* ---- things the flow carries ---- */
  /* r: heat, g: age, b: how much the flow has been stirring here (drives the fine detail) */
  S.FS_HEAT =
    HEAD +
    VEL +
    String.raw`
uniform sampler2D uT;uniform vec2 uP;uniform float uCap;out vec4 o;
void main(){vec2 p=gl_FragCoord.xy;float k=uH/uC;vec2 q=p-k*vel(p-.5*k*vel(p,uK),uK);q.y=max(q.y,0.);vec2 e=step(vec2(0.),q)*step(q,uN);vec4 a=texture(uT,q/uN)*e.x*e.y;
 vec2 r=vel(p+vec2(1,0),uK),l=vel(p-vec2(1,0),uK),t=vel(p+vec2(0,1),uK),b=vel(p-vec2(0,1),uK);vec2 s=vec2(r.x-l.x-t.y+b.y,r.y-l.y+t.x-b.x)/(2.*uC);float w=abs(r.y-l.y-t.x+b.x)/(2.*uC);
 a.r*=uP.x;a.g=min(a.g+uH,uCap);a.b=max(a.b*(1.-uH*.8),min(1.,(length(s)+.5*w)*.09));o=vec4(a.rgb,uP.y>0.?mix(1.,a.a,e.x*e.y):1.);}`;
  /* old smoke, with a margin of three cells round it */
  S.FS_MARK =
    HEAD +
    String.raw`
uniform sampler2D uT,uS;out vec4 o;
void main(){ivec2 i=ivec2(gl_FragCoord.xy);vec2 n=vec2(textureSize(uT,0)),u=gl_FragCoord.xy/n;float m=0.;for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){vec4 s=textureLod(uS,u+vec2(x,y)/n,0.);m=max(m,max(s.a,s.r+s.g+s.b));}
 o=vec4(texelFetch(uT,i,0).rgb,1.-sst(.002,.02,m));}`;
  /* how far the smoke at this spot has been carried since the last restart, two sets restarting in turn */
  S.FS_DET =
    HEAD +
    VEL +
    String.raw`
uniform sampler2D uT;uniform vec2 uR,uKeep;out vec4 o;
void main(){vec2 p=gl_FragCoord.xy*uR*uN;float k=uH/uC;vec2 q=p-k*vel(p-.5*k*vel(p,uK),uK),d=(q-p)*uC;o=clamp(texture(uT,q/uN)*uKeep.xxyy+d.xyxy,-4.,4.);}`;
  /* uP: kept per step, taken away per step, layered, share that spreads to the surroundings per step (billow). The echo build reads each channel along its own delayed flow */
  /* how much sooner or later than its surroundings a small spot of an old trail goes, s */
  const FLO =
    'float flo(sampler2D n,vec2 x){return (textureLod(n,x*6.1,3.2).b-.5)*3.6+(textureLod(n,x*1.7,1.).b-.5)*1.2;}\n' +
    /* from when on a trail turns to dust: its age in seconds, f: sooner or later */
    'float old(float g,float f){return sst(5.7,9.3,g+1.6*f);}\n';
  const SMOKE = (echo) =>
    HEAD +
    (echo ? '#define ECHO\n' : '') +
    VEL +
    CR +
    FLO +
    String.raw`
uniform sampler2D uT,uDt,uNoise,uHt;uniform vec2 uM;uniform vec4 uP,uDom;uniform vec3 uLay,uWan,uLf;uniform float uTm,uCr,uDe,uOld,uDu;out vec4 o;vec2 gq;
vec4 at(vec2 p,float l,float wan,float sd){float k=uH/uC;vec2 a=vel(p,l),w=vec2(0.);
 if(wan>0.){vec2 x=uDom.xy+p*uC;w=wan*(textureLod(uNoise,x*.42+vec2(uTm*.021+sd,-uTm*.017),1.).rg+.5*textureLod(uNoise,x*1.1+vec2(-uTm*.03,sd+uTm*.022),1.).rg);}
 w.y*=sst(0.,6.,p.y);vec2 q=p-k*(vel(p-.5*k*(a+w),l)+w);q.y=max(q.y,0.);gq=p-q;vec2 e=step(vec2(0.),q)*step(q,uN);return cr(uT,q/uN,uM)*e.x*e.y;}
void main(){gk=uCr;vec2 u=gl_FragCoord.xy/uM,p=u*uN;vec4 s;float nw=uOld<1.?sst(.85,.995,textureLod(uHt,u,0.).a):1.;gk*=nw;
#ifdef ECHO
 float ag=sst(.15,2.5,textureLod(uHt,u,0.).g);
 vec4 a=at(p,uLay.x,uWan.x*ag,.1);s=vec4(a.r,at(p,uLay.y,uWan.y*ag,.37).g,at(p,uLay.z,uWan.z*ag,.73).b,a.a);
#else
 s=at(p,uLay.x,0.,0.);
 if(uP.w>0.){vec2 a=u-gq/uN,d=vec2(.0065)/uDom.zw;s=mix(s,.25*(textureLod(uT,a+vec2(d.x,0.),0.)+textureLod(uT,a-vec2(d.x,0.),0.)+textureLod(uT,a+vec2(0.,d.y),0.)+textureLod(uT,a-vec2(0.,d.y),0.)),uP.w*(1.-uDe*sst(.6,1.6,s.a)));}/* ink: only its thin rim is rounded, or the shear would comb it into teeth */
 /* ink hardly diffuses. What being carried from grid point to grid point takes from an edge is given back, never beyond what lies next to it: a border stays
    two cells wide, no halo and no ripple can grow, and a sheet drawn thinner than a cell fades by itself */
 if(uDe>0.){vec2 a=u-gq/uN,d=1.25/uM;vec4 l=textureLod(uT,a-vec2(d.x,0.),0.),r=textureLod(uT,a+vec2(d.x,0.),0.),t=textureLod(uT,a+vec2(0.,d.y),0.),b=textureLod(uT,a-vec2(0.,d.y),0.);
  s=mix(s,clamp(s+.0*(s-.25*(l+r+t+b)),min(s,min(min(l,r),min(t,b))),max(s,max(max(l,r),max(t,b)))),uDe);}
#endif
 float e=mix(s.a,s.r+s.g+s.b,uP.z),n=textureLod(uNoise,(uDom.xy+u*uDom.zw+textureLod(uDt,u,0.).xy)*2.3,0.).a;
 float f=max(e-uP.y*(.12+2.2*n*n)*(1.-.75*sst(.3,1.4,e)),0.)/max(e,1e-4)*uP.x*mix(uOld,1.,nw);s*=f;
 /* a trail that turns to dust: from a certain age on it goes, in tufts, each a little sooner or later than the next. VS_DUST makes the dust at the same places */
 if(uDu>0.)s*=exp(-uH*uDu*5.*old(textureLod(uHt,u,0.).g,flo(uNoise,uDom.xy+u*uDom.zw+textureLod(uDt,u,0.).xy)));
 if(!(e>=0.)||e>1e4)s=vec4(0.);
#ifdef ECHO
 s.rgb*=uLf;s=min(s,vec4(9.));
#else
 /* the most there can be in one place. All four together, or very thick smoke would lose its colour */
 s*=9./max(9.,max(s.a,max(s.r,max(s.g,s.b))));
#endif
#ifdef ECHO
 /* three layers: each is worn at its own thin edges, not only where all three are thin */
 s.rgb=max(s.rgb-uP.z*uP.y*.5*(.12+2.2*n*n)*(1.-sst(.1,.5,s.rgb)),0.);
#endif
 ivec2 i=ivec2(gl_FragCoord.xy),m=ivec2(uM)-1;if(i.x==0||i.x==m.x||i.y==m.y)s=vec4(0.);
 /* a film left lying on the water, with nothing above it, goes; the foot of a cloud stays */
 if(p.y<1.6)s*=mix(1.,min(1.,(textureLod(uT,(p+vec2(0.,2.2))/uN,0.).a+.01)/max(e,1e-4)),.10*(1.-sst(.8,1.6,p.y)));
 /* outside the picture it thins out, so that nothing gathers there and drifts back in. What a wind brings in stays */
 float side=p.x<uN.x*.5?p.x+max(gq.x,0.)*300.:uN.x-p.x+max(-gq.x,0.)*300.;
 o=s*(1.-.06*(1.-sst(1.,8.,min(side,uN.y-p.y))));}`;
  S.FS_SMOKE = SMOKE(false);
  S.FS_SMOKE3 = SMOKE(true);

  /* ---- ripples: r height now, g height one step before ---- */
  S.FS_WAVE =
    HEAD +
    String.raw`
uniform sampler2D uT;uniform vec2 uP;out vec4 o;
void main(){ivec2 i=ivec2(gl_FragCoord.xy),m=textureSize(uT,0)-1;vec2 a=texelFetch(uT,i,0).xy;
 float l=texelFetch(uT,ivec2(max(i.x-1,0),i.y),0).x+texelFetch(uT,ivec2(min(i.x+1,m.x),i.y),0).x+texelFetch(uT,ivec2(i.x,max(i.y-1,0)),0).x+texelFetch(uT,ivec2(i.x,min(i.y+1,m.y)),0).x-4.*a.x;
 vec2 d=min(gl_FragCoord.xy,vec2(m+1)-gl_FragCoord.xy)/(.12*vec2(m));float b=sst(0.,1.,min(d.x,d.y)),h=a.x+(a.x-a.y)*uP.y+uP.x*l;o=vec4(h*mix(.93,1.,b),a.x*mix(.93,1.,b),0.,1.);if(!(abs(h)<9.))o=vec4(0.);}`;
  const HAT =
    'in vec2 vC;flat in float vA;out vec4 o;void main(){float s=dot(vC,vC);o=vec4(vA*(1.-s)*exp(-s)*sst(9.,6.,s),0.,0.,0.);}';
  S.FS_HAT = HEAD + HAT;
  S.VS_DROP =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;uniform vec4 uG;out vec2 vC;flat out float vA;
void main(){vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*3.;vA=aA.w;gl_Position=vec4((aA.xy+vC*aA.z-uG.xy)/uG.zw*2.-1.,0.,1.);}`;
  /* air pressed down onto the water: a few dozen spots along the contact line, each reading how hard it blows down there and bobbing once */
  S.VS_FLUX =
    HEAD +
    VEL +
    String.raw`
uniform vec4 uG,uDom,uP;uniform vec2 uSpan;out vec2 vC;flat out float vA;
float h1(float a,float b){vec3 q=fract(vec3(a,b,a)*vec3(.1031,.1130,.0973)+.17);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){float i=float(gl_InstanceID),T=.38+.30*h1(i,3.),t=uP.x/T+h1(i,7.),n=floor(t),f=t-n,x=mix(uSpan.x,uSpan.y,(i+h1(i+n*17.,11.))/uP.w),z=(h1(i+n*13.,5.)-.5)*.14;
 float c=(x-uDom.x)/uC,d=0.;for(int k=-1;k<=1;k++)d+=max(-textureLod(uV,vec3((c+float(k)*1.5)/uN.x,(.035/uC+.5)/uN.y,uK),0.).g,0.)/3.;
 float A=uP.y*(1.-exp(-d/uP.z)),r=.027*(.8+.4*h1(i,n));vA=-A*r*sin(6.2831853*f)*sin(3.14159*f);if(d<uP.z*.15)r=0.;
 vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*3.;gl_Position=vec4((vec2(x,z)+vC*r-uG.xy)/uG.zw*2.-1.,0.,1.);}`;
  S.FS_SLOPE =
    HEAD +
    String.raw`
uniform sampler2D uT;uniform vec2 uP;out vec4 o;
float h(ivec2 i){vec2 a=texelFetch(uT,clamp(i,ivec2(0),textureSize(uT,0)-1),0).xy;return mix(a.y,a.x,uP.x);}
void main(){ivec2 i=ivec2(gl_FragCoord.xy);vec2 s=vec2(h(i+ivec2(1,0))-h(i-ivec2(1,0)),h(i+ivec2(0,1))-h(i-ivec2(0,1)))*uP.y;s/=1.+length(s)/.35;o=vec4(s,0.,1.);}`;

  /* ---- sparks, kept in vertex buffers ---- */
  S.VS_SPARK =
    HEAD +
    VEL +
    String.raw`
layout(location=0)in vec4 aP;layout(location=1)in vec4 aQ;layout(location=2)in vec4 aC;out vec4 tP,tQ,tC;
uniform sampler2D uS,uHt,uNew;uniform vec4 uDom,uP;uniform vec3 uCol;uniform vec4 uTr[16];uniform ivec2 uBorn;
float h1(float a,float b){vec3 q=fract(vec3(a,b,a)*vec3(.1031,.1130,.0973)+.31);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){vec4 p=aP,q=aQ,c=aC;int nw=(gl_VertexID-uBorn.x+2048)&2047;if(nw<uBorn.y){p=texelFetch(uNew,ivec2(nw,0),0);q=texelFetch(uNew,ivec2(nw,1),0);c=texelFetch(uNew,ivec2(nw,2),0);}if(c.w>50.)c.w-=100.;float i=float(gl_VertexID),sw=q.z<0.||q.w>500.?0.:q.w;/* a size below zero: it blinks, and q.w is how often a second. q.w above 500: it is water */
 if(q.x>0.){vec2 g=(p.xy-uDom.xy)/uC,a=vel(g,uK)*step(0.,p.y);float t=q.y-q.x,ph=6.2831853*(sw*t+h1(i,2.)),wet=step(p.y,0.);
  p.zw+=(a-p.zw)*min(1.,uH*mix(c.w<-1.?.6:5.,12.,wet));p.w+=uH*c.w;vec2 sp=.013*6.2831853*sw*vec2(cos(ph),sin(ph))*sst(0.,.15,t);
  float y0=p.y;p.xy+=(p.zw+sp)*uH;if(y0>0.&&p.y<=0.){c.w+=100.;q.x=min(q.x,.05);}q.x-=uH*(1.+7.*wet);}
 else if(uP.x>0.){float r1=h1(i,uP.y),r2=h1(i+91.,uP.y+3.),r3=h1(i+17.,uP.y+7.);vec2 x=uDom.xy+vec2(r1,r2)*uDom.zw;
  if(r3<.5){vec4 e=uTr[int(r3*32.)&15];float a=r1*6.2831853;x=e.xy+vec2(cos(a),sin(a))*sqrt(r2)*e.z;}
  vec2 u=(x-uDom.xy)/uDom.zw;if(x.y>.01&&u.x>0.&&u.x<1.&&u.y<1.){vec3 h=textureLod(uHt,u,0.).rgb;float d=textureLod(uS,u,0.).a;
   if(h1(i+5.,uP.y+13.)<uP.x*min(d,1.)*clamp(h.r,0.,1.)*h.b*.10){float L=.35+.75*h1(i+3.,uP.y+1.);p=vec4(x,vel(u*uN,uK));q=vec4(L,L,.0013+.0016*r2*r2,(r1<.5?-1.:1.)*(1.+1.5*h1(i,uP.y+19.)));c=vec4(uCol,-.3);}}}
 tP=p;tQ=q;tC=c;gl_Position=vec4(0.);}`;
  /* dust: a trail of smoke that grows old falls into it. Every grain that is not in use looks at four random places a step; if smoke is just going there because of its
     age, it is born there in the colour of that smoke. Then the air carries it, it sinks a little, and it winds round the way it goes, in a screw seen from the side: each has
     its own width, rate and sense of turning, and the width breathes slowly. Where it meets the water it goes out and leaves a small ring. aQ: time left, life, size, twinkles a second, aC: colour, seed */
  S.VS_DUST =
    HEAD +
    VEL +
    FLO +
    String.raw`
layout(location=0)in vec4 aP;layout(location=1)in vec4 aQ;layout(location=2)in vec4 aC;out vec4 tP,tQ,tC;uniform sampler2D uS,uHt,uNoise;uniform vec4 uDom;uniform vec2 uP;
float h1(float a,float b){vec3 q=fract(vec3(a,b,a)*vec3(.1031,.1130,.0973)+.31);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){vec4 p=aP,q=aQ,c=aC;float i=float(gl_VertexID);
 if(q.x>0.){float t=q.y-q.x,k=fract(c.w*7.31),l=fract(c.w*23.7),m=fract(c.w*61.3),a=c.w*6.2831853+.6*sin(t*.5+k*6.);q.x-=uH;
  if(c.w<50.){vec2 v=vel((p.xy-uDom.xy)/uC,uK)+vec2(cos(a),.4*sin(a))*(.010+.015*l)-vec2(0.,(.011+.027*m)*(1.-exp(-t*.8))),e=v/max(length(v),.004);
   float w=(k<.5?-6.2831853:6.2831853)*(.55+.6*l),r=(.009+.012*fract(c.w*37.9))*sst(0.,.8,t)*(.72+.28*sin(t*(.7+.6*m)+k*40.)),f=w*t+c.w*90.;
   p.zw=v+r*w*(vec2(e.y,-e.x)*sin(f)+.85*e*cos(f));p.xy+=p.zw*uH;if(p.y<=.002){p=vec4(p.x,.002,0.,0.);q.x=min(q.x,.05);c.w+=100.;}}}
 else if(uP.x>0.)for(float j=0.;j<4.;j++){vec2 u=vec2(h1(i,uP.y+j*23.7),h1(i+91.,uP.y+3.+j*31.1)),x=uDom.xy+u*uDom.zw;if(x.y<.012)continue;float ag=textureLod(uHt,u,0.).g;if(ag<1.)continue;vec4 s=textureLod(uS,u,0.);
  if(s.a>.015&&h1(i+17.,uP.y+7.+j)<uP.x*old(ag,flo(uNoise,x))*min(s.a*2.2,1.)){float r=h1(i+5.,uP.y+13.),r2=h1(i+3.,uP.y+1.),L=2.+3.4*r*r;p=vec4(x,0.,0.);q=vec4(L,L,.0010+.0016*r2*r2*r2,.8+2.*h1(i+7.,uP.y));c=vec4(max(s.rgb,0.)/s.a,h1(i+29.,uP.y));break;}}
 tP=p;tQ=q;tC=c;gl_Position=vec4(0.);}`;
  /* a grain: a sharp point that glints now and then, each in its own time. uP: picture, size of a pixel, how strongly it twinkles. With the limit on flashing the dust is
     paler by night as well: where much of it is born at once it would light up its surroundings again and again */
  S.VS_GRAIN =
    HEAD +
    String.raw`
layout(location=0)in vec4 aP;layout(location=1)in vec4 aQ;layout(location=2)in vec4 aC;uniform vec4 uView;uniform vec3 uP;uniform float uDay;out vec2 vC;flat out vec4 vK;flat out vec4 vD;flat out vec4 vH;flat out vec3 vG;
void main(){float lf=aQ.x+uP.x;vG=vec3(0.);if(lf<=0.){gl_Position=vec4(2.,2.,0.,1.);return;}
 float t=aQ.y-lf,f=clamp(lf/aQ.y,0.,1.),size=aQ.z,r=max(size,uP.y*.62),k=min(size*1.1/r,1.),g=.5+.5*sin(6.2831853*(aQ.w*t+aC.w)),tw=mix(1.,.45+3.6*g*g*g*g*g*g,uP.z),env=sst(0.,.10,t)*sst(0.,.55,f),young=exp(-t*3.2),rd=max(size,uP.y*1.4),kd=min(size*1.3/rd,1.),R=mix(r,rd,uDay),E=mix(2.2,3.,uDay);
 vec3 h=aC.rgb/max(max(aC.r,max(aC.g,aC.b)),.01);vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*E;
 vK=vec4((mix(h,vec3(1.,.86,.62),.10+.25*young)+.03)*env*(tw+1.3*young)*2.*k*mix(.2,1.,uP.z),0.);vD=vec4(h*h*h*.9,env*kd*clamp(.45+.4*tw,0.,1.));vH=vec4(mix(h*h*1.1,mix(sqrt(h),vec3(1.),.22)*3.4,clamp(tw*.6-.1+young,0.,1.)),.85);
 gl_Position=vec4((aP.xy-aP.zw*uP.x+vC*R-uView.xy)/uView.zw*2.-1.,0.,1.);}`;
  /* the age of the smoke starts anew where the threads of a trail lie. The smallest age counts */
  S.FS_YOUNG =
    HEAD +
    'in vec2 vC;flat in vec2 vK;flat in vec4 vA;out vec4 o;void main(){o=vec4(0.,14.*sst(1.2,2.4,length(vec2(max(abs(vC.x)-vK.x,0.),vC.y))),0.,0.);}';
  /* stars, drawn behind whatever stands in the picture of the smoke. aA: place (-1..1 across, 0..1 up) | place in units, size | heading, strength | length, aB: colour, phase; a phase below zero is
     a shooting star. uS: half width and height of the scene, size of a pixel, time, uM: place of the moon, how strongly they twinkle, strength */
  S.VS_STAR =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec4 aB;uniform vec4 uView,uS,uM;uniform float uDay,uMir;uniform sampler2D uPl,uNoise;out vec2 vC;flat out vec4 vK;flat out vec2 vM;
/* how the air makes a star flicker, -1..1: two curves through random heights, the quick one weaker. Irregular, without corners, and every star has its own */
float hs(float a,float b){vec3 q=fract(vec3(a,b,a)*vec3(.1031,.1130,.0973)+.31);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float way(float x,float s){float i=floor(x),f=x-i;return mix(hs(i,s),hs(i+1.,s),f*f*f*(f*(f*6.-15.)+10.))*2.-1.;}
float air(float t,float s){float k=1.7+1.9*fract(s*13.7);return .68*way(t*k,s*71.+1.)+.42*way(t*k*2.63,s*53.+2.);}
/* uMir: height of the horizon for their image in the water, 0 for the sky itself. They are far away, so their image lies as far below the horizon as they stand above it. What
   stands at the water hides it, the waves pull it long, move it and break it up */
float wet(inout vec2 x){x.y=2.*uMir-x.y;vec2 n=textureLod(uNoise,x*vec2(.9,1.7)+vec2(uS.w*.021,uS.w*.033),2.).rg;x.x+=n.x*.022;float y=-x.y;vec2 u=(vec2(x.x,y)-uView.xy)/uView.zw;return y<.015?0.:.24*(1.-.8*uDay)*(1.+uM.z*.9*n.y)*sst(.015,.12,y)*(1.-min(textureLod(uPl,clamp(u,.001,.999),0.).a*1.15,1.));}
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vM=vec2(uMir>0.?1.:0.,aB.w*40.+uS.w*1.9);float m=1.;
 if(aB.w<0.){float a=aA.z;vec2 p=aA.xy;if(uMir>0.){m=wet(p);a=-a;}vec2 e=vec2(cos(a),sin(a)),n=vec2(-e.y,e.x);float r=max(.0011,uS.z*.7),L=aA.w;vC=vec2(c.x*.5*(L+r*6.)+.5*L-L,c.y*r*3.)/r;vK=vec4(aB.rgb*uM.w*m,L/r);gl_Position=vec4((p+(e*vC.x+n*vC.y)*r-uView.xy)/uView.zw*2.-1.,0.,1.);return;}
 vec2 x=aA.xy*uS.xy,d=x-uM.xy;
 /* never so small that the grid of pixels decides how bright it is; what it is drawn larger it is paler, so that it is the same star at every size of the picture */
 float r0=.0011*aA.z,r=max(r0,uS.z*.85),t=uS.w,b=aA.w*(1.-.97*exp(-dot(d,d)*11.))*r0*r0/(r*r),big=sst(.15,1.4,aA.w),
  /* bright ones more than faint ones, low ones more than high ones. The brightest also change their colour a little */
  w=exp(uM.z*air(t,aB.w)*mix(.95,1.55,big)*mix(1.25,.8,sst(.45,.95,aA.y)));vec3 hue=1.+vec3(.14,0.,-.14)*uM.z*big*way(t*2.1,aB.w*31.+7.);b*=mix(1.,step(.55,aA.w)*.35,uDay);if(uMir>0.)b*=wet(x);
 if(b<.004){gl_Position=vec4(2.,2.,0.,1.);vC=vec2(0.);vK=vec4(0.);return;}
 vC=c*2.6;vK=vec4(aB.rgb*hue*b*w*uM.w,0.);gl_Position=vec4((x+vC*r*mix(vec2(1.),vec2(1.5,2.6),vM.x)-uView.xy)/uView.zw*2.-1.,0.,1.);}`;
  S.FS_STAR =
    HEAD +
    String.raw`
in vec2 vC;flat in vec4 vK;flat in vec2 vM;out vec4 o;
void main(){vec3 c;if(vK.w>0.){float s=clamp(1.+vC.x/vK.w,0.,1.),h=max(vC.x,0.),q=vC.y*vC.y*mix(3.,1.,s)+h*h;c=vK.rgb*(s*s*s*exp(-q*1.3)+1.6*exp(-(vC.x*vC.x+vC.y*vC.y)*.5));}else{float q=dot(vC,vC);c=vK.rgb*exp(-q*1.5)*sst(6.7,4.,q);}
 /* the image in the water goes straight onto the finished picture, so it is given in the values of the screen */
 if(vM.x>0.)c=sqrt(min(c*(.55+.45*sin((vK.w>0.?vC.x*.35:vC.y*4.)+vM.y)),1.))*.8;o=vec4(c,0.);}`;
  S.FS_NIL = HEAD + 'out vec4 o;void main(){o=vec4(0.);}';
  S.VS_PLOP =
    HEAD +
    String.raw`
layout(location=0)in vec4 aP;layout(location=1)in vec4 aQ;layout(location=2)in vec4 aC;uniform vec4 uG;uniform float uA;out vec2 vC;flat out float vA;
void main(){float r=aC.w>50.?.013:0.;vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*3.;vA=uA*r;float z=(fract(aP.x*91.7)-.5)*.06;gl_Position=vec4((vec2(aP.x,z)+vC*r-uG.xy)/uG.zw*2.-1.,0.,1.);}`;
  /* a streak as long as the way it goes in one frame, rising fast and cooling as it fades. uHide: how well smoke hides it, 0 not at all.
     uDay: against a bright sky it is drawn differently, see FS_SPK, and a little larger: its core is never narrower than a pixel and a half, what is smaller covers less instead */
  S.VS_SPK =
    HEAD +
    String.raw`
layout(location=0)in vec4 aP;layout(location=1)in vec4 aQ;layout(location=2)in vec4 aC;uniform vec4 uView,uDom;uniform vec3 uP;uniform sampler2D uB;uniform float uHide;uniform sampler2D uE;uniform vec4 uL[8],uLc[8];uniform int uNL;uniform vec3 uAm,uSk;uniform float uDay;out vec2 vC;flat out vec4 vK;flat out vec4 vD;flat out vec4 vH;flat out vec3 vG;
float h1(float a,float b){vec3 q=fract(vec3(a,b,a)*vec3(.1031,.1130,.0973)+.31);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){float ahead=-uP.x,lf=aQ.x-ahead;if(lf<=0.){gl_Position=vec4(2.,2.,0.,1.);return;}
 float t=aQ.y-lf,f=clamp(lf/aQ.y,0.,1.),id=float(gl_InstanceID),sw=aQ.z<0.||aQ.w>500.?0.:aQ.w,size=abs(aQ.z),tw=1.,ph=6.2831853*(sw*t+h1(id,2.));
 /* blinking: a new draw of on or off in every slot, hard when it is quick, eased when it is slow */
 if(aQ.z<0.){float s=aQ.w*t+h1(id,5.),n=floor(s),a=step(.45,h1(id,n)),b=step(.45,h1(id,n+1.));tw=mix(a,b,aQ.w>4.?0.:sst(0.,1.,s-n));tw=aQ.w>4.?tw:.25+.5*tw;f=sst(0.,.3,f);}
 vec2 v=aP.zw+.013*6.2831853*sw*vec2(cos(ph),sin(ph))*sst(0.,.15,t),x=aP.xy-v*uP.x,d=v*uP.y*mix(1.,1.7,uDay);float l=length(d),r=max(size*.8,uP.z*.75),k=min(size*.9/r,1.),rd=max(size,uP.z*1.4),kd=min(size*1.3/rd,1.),E=mix(2.2,3.,uDay);
 vec2 e=l>1e-5?d/l:vec2(1.,0.),n=vec2(-e.y,e.x);vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;float R=mix(r,rd,uDay),L=l*.5+R*E;vC=vec2(c.x*L/R,c.y*E);
 vec3 h=aQ.z<0.?aC.rgb*(.35+.5*h1(id,9.)):aC.rgb*mix(vec3(1.,.35,.10),vec3(1.,1.1,1.5),f*f);vK=vec4(h*tw*sst(0.,.06,t)*pow(f,1.7)*7.*k*k/(1.+l/r*.35)*exp(-uHide*textureLod(uB,(x-uDom.xy)/uDom.zw,0.).a*step(0.,x.y)),l*.5/R);
  /* for a bright ground. vD: the colour round it, deeper than its own, and how well it covers what is behind it; vH: its core, white while it is hot, and the strength of the
     glow round it. A drop of water is a dark bead, in its own colour if it has one, and only its glint is bright */
  float top=max(aC.r,max(aC.g,aC.b)),heat=sst(.05,.75,f);vec3 own=aC.rgb/max(top,.01);bool water=aQ.w>500.;vD=vec4(water?own*own*mix(.3,.85,sst(.45,.75,1.-min(own.r,min(own.g,own.b)))):own*own*own*mix(vec3(.72,.42,.5),vec3(.92),f),min(tw,1.)*sst(0.,.06,t)*sst(0.,.5,f)*kd*exp(-uHide*textureLod(uB,(x-uDom.xy)/uDom.zw,0.).a*step(0.,x.y)));
  vH=vec4(mix(own*own*1.3,mix(sqrt(own),vec3(1.),.22)*3.4,heat),1.);
  /* water gives no light. It shows what arrives where it is, taken from the light the smoke is lit by, shadows and beams included, and hardly any of the light from
     everywhere, for that goes through it. vG: where on it the glint of the strongest lamp sits, and that it is water */
  vG=vec3(0.);if(aQ.w>500.){vec3 li=max(textureLod(uE,clamp((x-uDom.xy)/uDom.zw,.002,.998),0.).rgb-uAm*.9,0.)+uSk;float best=0.;vec2 to=vec2(0.,1.);
   for(int i=0;i<uNL;i++){vec2 g=uL[i].xy-x;float q=dot(g,g)+uL[i].z*uL[i].z+.012,s=uL[i].w*max(uLc[i].r,max(uLc[i].g,uLc[i].b))/q;if(s>best){best=s;to=g/sqrt(q);}}
   li/=1.+.22*max(li.r,max(li.g,li.b));vK.rgb=li*mix(vec3(1.),aC.rgb/max(top,.01),.6)*(1.1+2.2*h1(id,7.)*h1(id,7.))*sst(0.,.06,t)*sst(0.,.3,f)*k*k/(1.+l/r*.35)*exp(-uHide*textureLod(uB,(x-uDom.xy)/uDom.zw,0.).a*step(0.,x.y));
   vG=vec3(dot(to,e),dot(to,n),1.);}
 gl_Position=vec4((x-d*.5+e*c.x*L+n*c.y*R*E-uView.xy)/uView.zw*2.-1.,0.,1.);}`;
  /* uDay: on a bright ground light that is only added cannot be seen. There a spark is a white-hot point brighter than the sky, in a soft glow of its own colour that
     lets the sky through but takes the other colours out of it. Moving fast it draws a tail. A drop is a dark, thin bead with a glint on the side of the light */
  S.FS_SPK =
    HEAD +
    String.raw`
in vec2 vC;flat in vec4 vK,vD,vH;flat in vec3 vG;uniform float uDay;out vec4 o;
void main(){vec2 d=vec2(max(abs(vC.x)-vK.w,0.),vC.y);float q=dot(d,d);o=vec4(vK.rgb*exp(-q*1.5)*sst(4.8,3.2,q),0.);
 /* a drop: clear in the middle, a faint edge, one narrow glint on the side of the lamp. It takes a little of what is behind it */
 if(vG.z>0.){vec2 g=vec2(vC.x-clamp(vC.x,-vK.w,vK.w),vC.y)-vG.xy*.75;float c=sst(3.2,1.2,q);o=vec4(vK.rgb*(.20*exp(-q*1.6)+.07*sst(.3,1.3,q)*c+1.5*exp(-dot(g,g)*3.6)*c),.14*c*min(vD.a*2.,1.));}
 if(uDay>0.){float w=sst(9.,4.5,q);vec4 b;
  if(vG.z>0.){vec2 g=vec2((vC.x-vK.w*.5)/(1.+vK.w*.6),vC.y)-vG.xy*.7;float a=.74*exp(-q*.95)*w,s=.9*exp(-dot(g,g)*3.4)*w;b=vec4(vD.rgb*a*(1.-s)+vec3(1.5)*s,a+s-a*s)*vD.a;}
  else{float s=clamp(.5+.5*vC.x/max(vK.w,.01),0.,1.),tl=mix(1.,.12+.88*s*s,sst(.4,1.6,vK.w)),a=min(vH.a*1.35*exp(-q*.62),1.)*w*tl,c=exp(-q*3.4)*tl;b=vec4(vD.rgb*a*(1.-c)+vH.rgb*c,a+c-a*c)*vD.a;}
  o=mix(o,b,uDay);}}`;

  /* ---- light ---- */
  S.FS_EXT =
    HEAD +
    'uniform sampler2D uT;uniform vec2 uR,uQ;uniform float uLy;uniform mat3 uMx;out vec4 o;vec4 e(vec2 u){vec4 s=textureLod(uT,u,0.);return vec4(uMx*s.rgb,mix(s.a,s.r+s.g+s.b,uLy));}\nvoid main(){vec2 u=gl_FragCoord.xy*uR;o=.25*(e(u+uQ*vec2(1,.4))+e(u+uQ*vec2(-.4,1))+e(u-uQ*vec2(1,.4))+e(u-uQ*vec2(-.4,1)));}';
  S.FS_BLUR =
    HEAD +
    'uniform sampler2D uT;uniform vec2 uR,uQ;out vec4 o;void main(){vec2 u=gl_FragCoord.xy*uR;vec4 s=texture(uT,u)*2.;for(int i=0;i<4;i++){vec2 d=vec2(i&1,i>>1)*2.-1.;s+=texture(uT,u+d*uQ);}for(int i=0;i<4;i++){vec2 d=(i&1)==0?vec2(1.7,0.):vec2(0.,1.7);s+=.5*texture(uT,u+(i>1?-d:d)*uQ);}o=s/8.;}';
  /* a table per light: rows are directions, columns distances. 128 rows each, the outer two repeat the other end */
  const LT =
    'uniform vec4 uL[8],uF[8];\nfloat far(float t){return t*(.35+.65*t);}\nfloat inv(float r){return (-.35+sqrt(.1225+2.6*max(r,0.)))/1.3;}\n';
  S.FS_FILL =
    HEAD +
    LT +
    String.raw`
uniform sampler2D uB,uB2;uniform vec4 uDom;uniform vec2 uP;uniform int uNL;out vec4 o;
void main(){int l=int(gl_FragCoord.y)>>7;if(l>=uNL){o=vec4(0.);return;}float k=mod(gl_FragCoord.y,128.)-1.,a=uF[l].x+uF[l].y*k/126.,t=gl_FragCoord.x/64.,r=uF[l].z+uF[l].w*far(t),dr=uF[l].w*(.35+1.3*t)/64.;
 vec2 x=uL[l].xy+r*vec2(cos(a),sin(a)),u=(x-uDom.xy)/uDom.zw,e=step(vec2(0.),u)*step(u,vec2(1.));float s=mix(textureLod(uB,u,0.).a,textureLod(uB2,u,0.).a,sst(.15,.7,t))*e.x*e.y;o=vec4(dr*(s*uP.x+(x.y<0.?uP.y*e.x:0.)),0.,0.,1.);}`;
  S.FS_SUM =
    HEAD +
    'uniform sampler2D uT;uniform int uS;out vec4 o;void main(){ivec2 i=ivec2(gl_FragCoord.xy);float a=texelFetch(uT,i,0).r;if(i.x>=uS)a+=texelFetch(uT,i-ivec2(uS,0),0).r;o=vec4(a,0.,0.,1.);}';
  /* rgb: light arriving here, a: thickness of the smoke. uLc: colour, shadow strength. uA: ambient, forward glow */
  S.FS_LIGHT =
    HEAD +
    LT +
    String.raw`
uniform sampler2D uB,uB2,uLT,uGl;uniform vec4 uDom,uLc[8],uA,uView;uniform vec2 uBm[8];uniform vec2 uR;uniform int uNL;uniform float uGk,uFace,uSh;out vec4 o;
float b(vec2 u){return textureLod(uB,u,0.).a;}float c(vec2 u){return textureLod(uB2,u,0.).a;}
void main(){vec2 u=gl_FragCoord.xy*uR,x=uDom.xy+u*uDom.zw,d1=1.5/vec2(textureSize(uB,0)),d2=1.4/vec2(textureSize(uB2,0));float b1=b(u),b2=c(u);
 vec2 g=vec2(b(u+vec2(d1.x,0))-b(u-vec2(d1.x,0)),b(u+vec2(0,d1.y))-b(u-vec2(0,d1.y)))/(b1+.12)*.8+vec2(c(u+vec2(d2.x,0))-c(u-vec2(d2.x,0)),c(u+vec2(0,d2.y))-c(u-vec2(0,d2.y)))/(b2+.12);
 float gl=length(g);vec2 n=-g/(gl+.35);float thin=exp(-1.6*b1);vec3 s=vec3(0.);
 for(int i=0;i<uNL;i++){vec2 d=uL[i].xy-x;float r=length(d),z=uL[i].z,far1=uF[i].z,fall=far1>0.?1.:.11/(r*r+z*z+.012);
  float a=(ang(-d)-uF[i].x)/6.2831853;a=(a-floor(a))*6.2831853/uF[i].y;float t=inv(clamp((r-uF[i].z)/uF[i].w,0.,1.)),v=1.;
  /* a beam: its table covers just the cone, so its shadows are finer. It is bundled, so it loses little on its way */
  float m=1.;if(uBm[i].x>0.){m=a>1.?0.:sst(0.,min(max(uBm[i].y,max(.014,2.2*uDom.z*uR.x)/r),uF[i].y*.5),min(a,1.-a)*uF[i].y)*sst(.0,.05,r);fall=1.1/(1.+1.1*r);}
  if(a<=1.004){float row=(float(i)*128.+1.+clamp(a,0.,1.)*126.)/1024.;v=exp(-uLc[i].w*textureLod(uLT,vec2(t-.25/64.,row),0.).r);}
  float f=dot(n,d/max(sqrt(r*r+z*z+.002),1e-3)),back=sst(.12,-.18,z);
  s+=uLc[i].rgb*uL[i].w*fall*(.80*v+.20*sqrt(sqrt(v)))*(1.+uFace*f*(1.-.5*back))*(1.+uA.w*thin*(.5+1.6*back))*m;}
 s+=uA.rgb*exp(-b2*uSh)*(1.+.25*n.y);vec2 gv=(x-uView.xy)/uView.zw;s+=uGk*textureLod(uGl,clamp(gv,.01,.99),0.).rgb;
 o=vec4(s,.55+.95*sqrt(min(b2,2.5)));}`;

  /* ---- the picture of the smoke plane: sharp smoke, broken up by noise the flow has carried, lit by the light field ---- */
  const PLANE = (echo) =>
    HEAD +
    (echo ? '#define ECHO\n' : '') +
    VEL +
    CR +
    String.raw`
uniform sampler2D uS,uE,uDt,uHt,uNoise,uB1,uB2;uniform vec4 uView,uDom,uP,uQ;uniform vec2 uRes,uM,uWt;uniform vec3 uLay,uL0,uL1,uL2,uHot;uniform float uB,uBi,uFo,uDe;out vec4 o;
/* heaps: rounded noise in three sizes, 0 in the creases to 1 on the crowns. d: how far it has been carried */
float heap(vec2 m){if(uFo>0.)m*=mix(1.,.55,uFo);return 1.-(.52*textureLod(uNoise,m*.8,2.6).a+.40*textureLod(uNoise,m*1.6+.37,3.).a+.08*textureLod(uNoise,m*3.1+.71,3.).a)*1.7;}
void main(){vec2 x=uView.xy+gl_FragCoord.xy/uRes*uView.zw,p=(vec2(x.x,uDe>0.?max(x.y,.006):x.y)-uDom.xy)/uC/* sharp ink touches the water without a gap */,q=p+vel(p,uLay.x)*uB/uC,u=q/uN;
 vec4 dt=textureLod(uDt,u,0.),E=textureLod(uE,u,0.);vec4 ht=textureLod(uHt,u,0.);float act=ht.b,am=uP.x*(.30+1.0*act);vec2 m=uDom.xy+q*uC;
 vec2 W=uWt/sqrt(dot(uWt,uWt));
 vec4 a=texture(uNoise,(m+dt.xy)*1.7),b=texture(uNoise,(m+dt.zw)*1.7+.37);vec2 w=(a.rg*W.x+b.rg*W.y)*.0085;float r=((a.a-.42)*W.x+(b.a-.42)*W.y);
 if(uP.w>1.5){a=texture(uNoise,(m+dt.xy)*5.3+.71);b=texture(uNoise,(m+dt.zw)*5.3+.13);w+=(a.rg*W.x+b.rg*W.y)*.0032;r=r*.62+.50*((a.a-.42)*W.x+(b.a-.42)*W.y);}
 vec2 off=w*am/uDom.zw;
#ifdef ECHO
 vec2 u1=(p+vel(p,uLay.y)*uB/uC)/uN,u2=(p+vel(p,uLay.z)*uB/uC)/uN;vec4 s=cr(uS,u+off,uM);s.g=cr(uS,u1+off,uM).g;s.b=cr(uS,u2+off,uM).b;
#else
 vec4 s=cr(uS,u+off,uM);
 /* the last cells above the water are smoothed sideways, or they would stand there as blocks */
 if(uDe>0.&&x.y<.05){float k=1.-sst(.006,.05,x.y),w=.011*k/uDom.z;vec4 t=s*.28;for(int i=1;i<4;i++)t+=(textureLod(uS,u+vec2(w*float(i),0.),0.)+textureLod(uS,u-vec2(w*float(i),0.),0.))*.12;s=mix(s,t,k);}
#endif
 s=max(s,0.);float e=mix(s.a,s.r+s.g+s.b,uQ.x);
 float k=clamp(1.+r*am*2.3*(1.-.65*sst(.5,2.2,e)),.0,2.2),sub=.032*am*(1.-r*1.4);float e1=max(e*k-sub*(1.-sst(.1,.6,e)),0.);
#ifdef ECHO
 vec3 sq=max(s.rgb*k-sub*(1.-sst(.05,.4,s.rgb)),0.);s.rgb=mix(s.rgb*(e1/max(e,1e-4)),sq,uQ.x);e=mix(e1,sq.r+sq.g+sq.b,uQ.x);
#else
 s*=e1/max(e,1e-4);e=e1;
#endif
 float relief=1.;
 if(uBi>0.){vec2 g=vec2(.017*(1.+.8*uFo),0.),wn=uWt/(uWt.x+uWt.y);/* carried by the flow of a whole lobe, not of each point, or the shear would comb it into hairs */
  vec2 bx=vec2(.07,0.)/uDom.zw,by=vec2(0.,.07)/uDom.zw;vec4 X0=textureLod(uDt,u+bx,0.),X1=textureLod(uDt,u-bx,0.),Y0=textureLod(uDt,u+by,0.),Y1=textureLod(uDt,u-by,0.),dm=(dt+X0+X1+Y0+Y1)*.2;vec2 ma=m+dm.xy,mb=m+dm.zw+.43;
  /* where the flow stretches, the lobes give way to smooth folds */
  if(uFo>0.){vec4 jx=(X0-X1)/.14,jy=(Y0-Y1)/.14;wn/=1.+uFo*1.6*vec2(dot(jx.xy,jx.xy)+dot(jy.xy,jy.xy),dot(jx.zw,jx.zw)+dot(jy.zw,jy.zw));}
  float h=heap(ma)*wn.x+heap(mb)*wn.y+.55*(1.-wn.x-wn.y);
  vec2 gh=vec2(heap(ma+g.xy)-heap(ma-g.xy),heap(ma+g.yx)-heap(ma-g.yx))*wn.x+vec2(heap(mb+g.xy)-heap(mb-g.xy),heap(mb+g.yx)-heap(mb-g.yx))*wn.y;
  /* the outline: a crown stands out of the soft edge, a crease cuts in */
  float lim=mix(.95,-.55,sst(.02,mix(.80,.34,uFo),e));
  float
   /* edges differ, as on a cloud: crisp on a crown, soft and thinning out at the sides and below. Folded ink keeps one edge all round */
   dy=(textureLod(uB1,u-vec2(0.,.035)/uDom.zw,0.).a-textureLod(uB1,u+vec2(0.,.035)/uDom.zw,0.).a)/(textureLod(uB1,u,0.).a+.25),crisp=max(sst(.05,.75,dy),uFo),ew=mix(.62,.24,crisp),
   e2=e*sst(-ew,ew,h-lim)*(1.+.40*(h-.5))*mix(mix(.22,1.,sst(.15,1.5,e)),1.,crisp);
  /* the light: a crown is bright on the side the light comes from, a crease lies in shadow */
  vec2 q2=2.5/vec2(textureSize(uE,0));vec3 lx=textureLod(uE,u+vec2(q2.x,0.),0.).rgb-textureLod(uE,u-vec2(q2.x,0.),0.).rgb,ly=textureLod(uE,u+vec2(0.,q2.y),0.).rgb-textureLod(uE,u-vec2(0.,q2.y),0.).rgb;
  vec2 to=vec2(lx.r+lx.g+lx.b,ly.r+ly.g+ly.b)/(E.r+E.g+E.b+.02);to=to/(length(to)+.06)+vec2(0.,.35);
  vec2 n2=-gh*mix(2.6,2.1,uFo);n2/=sqrt(1.+dot(n2,n2));vec3 rl=mix(vec3(.86,.28,.40),vec3(.72,.46,.62),uFo);relief=mix(1.,clamp(rl.x+rl.y*h+rl.z*dot(n2,to),mix(.45,.66,uFo),1.75),uBi);
  if(uDe>0.){
   /* ink: the border is one line through the carried ink, sharp to the pixel at any size, and the ink is full right up to it. It can only soften where the ink itself has
      become thin and flat, which is where the flow has drawn it out below a cell, or where it has lain for long */
   float age=sst(8.,24.,ht.g),de=max(length(vec2(dFdx(e),dFdy(e))),mix(.03,.16,age)),in1=clamp((e-.16)/de+.5,0.,1.)*sst(0.,.05,e),thin=(1.-sst(.25,.9,e))*sst(2.,7.,ht.g);
   vec2 d1=vec2(.0062)/uDom.zw;float el=textureLod(uS,u-vec2(d1.x,0.),0.).a,er=textureLod(uS,u+vec2(d1.x,0.),0.).a,eb=textureLod(uS,u-vec2(0.,d1.y),0.).a,et=textureLod(uS,u+vec2(0.,d1.y),0.).a;
   /* two colours that meet do not blend either: the change from one to the other is drawn as steep as the outline, never beyond the two themselves */
   vec2 d3=vec2(.012)/uDom.zw;vec4 h0=textureLod(uS,u-vec2(d3.x,0.),0.),h1=textureLod(uS,u+vec2(d3.x,0.),0.),h2=textureLod(uS,u-vec2(0.,d3.y),0.),h3=textureLod(uS,u+vec2(0.,d3.y),0.);
   vec3 c0=s.rgb/max(e,1e-3),q0=mix(c0,h0.rgb/max(h0.a,1e-3),sst(.05,.2,h0.a)),q1=mix(c0,h1.rgb/max(h1.a,1e-3),sst(.05,.2,h1.a)),q3=mix(c0,h2.rgb/max(h2.a,1e-3),sst(.05,.2,h2.a)),q4=mix(c0,h3.rgb/max(h3.a,1e-3),sst(.05,.2,h3.a));
   s.rgb=mix(s.rgb,e*clamp(c0+5.*(c0-.25*(q0+q1+q3+q4)),min(c0,min(min(q0,q1),min(q3,q4))),max(c0,max(max(q0,q1),max(q3,q4)))),uDe*(1.-.7*age));
   /* its surface: thickness taken as height, lit from the side of the light, with a crease in shadow where two folds meet */
   vec2 n3=-vec2(er-el,et-eb)*.9;n3/=sqrt(1.+dot(n3,n3));float dip=clamp(.25*(el+er+eb+et)-e,0.,.7),fr=clamp(.86+.20*sst(.3,2.,e)+.50*dot(n3,to),.55,1.7)*(1.-.55*dip);
   relief=mix(relief,mix(1.,relief,.5)*fr,uDe);e2=mix(e2,in1*(mix(1.25,.30,thin)+.9*e)+e*(1.-in1)*.45*sst(3.,10.,ht.g),uDe);}
  e2=mix(e,e2,uBi);s*=e2/max(e,1e-4);e=e2;}
 float sh=uQ.x*.9;vec3 c=uL0*s.r+uL1*s.g*exp(-sh*s.r)+uL2*s.b*exp(-sh*(s.r+s.g));vec3 al=c/max(e,1e-4);
 float dp=1.-exp(-e*.9);al=mix(al,al*al*(1.15+.5*al)*mix(1.1,.75,dp),uP.z*dp);
 float A=.95*(1.-exp(-e*uP.y*.55*E.a)),bb=(E.a-.55)*(E.a-.55)*1.1+.07,rel=e/bb;vec3 L=E.rgb*(.55+.85*sst(.25,2.1,rel))*(1.+.55*r*am)*relief;if(uFo>0.)L+=uFo*vec3(.26,.26,.28)*relief*(1.+.9*uQ.z);
 /* the body of the smoke behind its sheets: soft, dimmer, torn by the same carried noise */
 vec4 v1=textureLod(uB1,u,0.),v2=textureLod(uB2,u,0.),ve=v1*.45+v2*.55;float vm=min(ve.a,2.4*max(ve.r,max(ve.g,ve.b))),av=uQ.w*.62*(1.-exp(-vm*uP.y*.42*clamp(1.+r*2.2,.15,2.2)));vec3 vc=ve.rgb/max(vm,1e-3);vc=vc*mix(vec3(1.),vc,.5)*E.rgb*.55;
 vec2 fu=sst(vec2(0.,-1.),vec2(.01,-.5),u)*sst(vec2(1.),vec2(.99),u);A*=fu.x*fu.y;av*=fu.x*fu.y;
 /* below the water there is no smoke at all */
 float Z=A+av*(1.-A);o=vec4((al*L+uHot*max(ht.r,0.)*e)*A+vc*av*(1.-A)+E.rgb*uQ.y*(1.-Z),Z+uQ.y*.35*(1.-Z))*step(0.,x.y);}`;
  S.FS_PLANE = PLANE(false);
  S.FS_PLANE3 = PLANE(true);

  /* the bodies of the emitters: a hot core, a coloured skin, dimmed by the smoke in front */
  S.VS_BODY =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec4 aB;layout(location=2)in vec4 aC;uniform vec4 uView;out vec2 vC;out vec2 vX;flat out vec4 vA,vB;flat out float vK;
void main(){vK=aC.x;vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*3.;vA=aA;vB=aB;vX=aA.xy+vC*aA.z;gl_Position=vec4((vX-uView.xy)/uView.zw*2.-1.,0.,1.);}`;
  /* figures: birds and a brush, drawn as shapes. aA: place, size, heading, aB: colour, how visible, aC: kind (0 a bird, 1 a brush), then wing beat | half width of the stroke,
     nearness | pressure, bank | bend of the bristles. The brush stands on its tip, its heading runs up the handle */
  S.VS_FIG =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec4 aB;layout(location=2)in vec4 aC;uniform vec4 uView;out vec2 vC;flat out vec4 vB,vK;flat out vec2 vU;
void main(){vec2 k=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.,d=vec2(cos(aA.w),sin(aA.w)),c=aC.x>1.5?k:aC.x<.5?k*1.12:vec2(k.x*.54+.48,k.y*.24);vC=c;vB=aB;vK=aC;vU=vec2(d.y,d.x);vec2 x=aA.xy+aA.z*(c.x*d+c.y*vec2(-d.y,d.x));gl_Position=vec4((x-uView.xy)/uView.zw*2.-1.,0.,1.);}`;
  S.FS_FIG =
    HEAD +
    String.raw`
in vec2 vC;flat in vec4 vB,vK;flat in vec2 vU;uniform float uDay;out vec4 o;
void main(){float x=vC.x,y=vC.y,px=max(fwidth(x)+fwidth(y),1e-4)*.7;vec3 c;float a;
 if(vK.x<.5){
  /* a bird: a slim body and two swept wings, which beat by getting shorter and longer, one more than the other when it banks */
  float s=(.34+.62*abs(cos(vK.y)))*(1.+vK.w*sign(y)),q=abs(y)/s,f=.20-.46*q*q,b=f-.36*pow(max(1.-q,0.),.55),w=q<1.?min(f-x,x-b):-1.,m=.085*(1.-length(vec2((x+.04)/.66,y/.11))),d=max(w,m);
  a=clamp(d/px+.5,0.,1.);float up=dot(vC,vU),r=(1.-sst(0.,.11,d))*sst(-.35,.45,up);c=vB.rgb*(.05+.95*r*mix(1.,.25,uDay))*mix(1.,.45,uDay);
 }else if(vK.x>2.5){
  /* the firebird from above: a slim body with a small head, two wings that shorten as they beat, their hind edge cut into feathers, three long tail feathers.
     It is made of light: gold at the body, crimson further out, violet at the tips */
  float s=vK.y*(1.+vK.z*sign(y)),q=abs(y)/max(s,.05),f=.26-.10*q-.50*q*q,sq=sqrt(max(1.-q,0.)),fe=.5+.5*cos(q*44.),b=f-(.30+.10*fe)*sq-.05*fe*q,w=q<1.?min(f-x,x-b)*.9:-.1*q,bo=.085*(1.-length(vec2((x+.02)/.36,y/.095))),hd=max(.062-length(vec2((x-.34)*.8,y)),min((.50-x)*.28-abs(y),x-.34)),
   t1=abs(y)-.02*sst(-1.,-.3,x),t2=abs(abs(y)-.13*sst(-.1,-.85,x))-.016*sst(-.9,-.4,x),tl=x<-.1&&x>-.97?-min(t1,t2):-1.,d=max(max(w,max(bo,hd)),tl);
  a=clamp(d/px+.5,0.,1.);vec3 g=mix(vec3(1.,.72,.25),vec3(1.,.14,.07),sst(.08,.5,q));g=mix(g,vec3(.55,.18,1.),sst(.5,.95,q));float core=exp(-(y*y*110.+max(-x-.1,0.)*3.+max(x-.36,0.)*14.)),ray=.55+.45*cos(q*44.+2.5*(f-x));
  g=g*(.55+.75*ray*sst(0.,.10,f-x)+1.1*(1.-sst(0.,.035,f-x)))+vec3(1.,.8,.45)*core*1.6;float sh=exp(-dot(vC,vC)*3.2)*.10*(1.-uDay);o=vec4((g*a*mix(1.5,.75,uDay)+vec3(1.,.5,.2)*sh*(1.-a)*sst(1.,.6,length(vC)))*vB.a,a*vB.a);return; }else if(vK.x>1.5){
  /* a dark point with a ring of light: black inside, the ring thin and hot, a second faint one inside it, a soft shine outside */
  float r=length(vC),q=.5+.5*x/max(r,.001)*vK.y,b=mix(.35,1.5,q*q),w=max(px,.012),rg=(r-.47)/w/1.6,ri=(r-.415)/w,ring=exp(-rg*rg),in2=exp(-ri*ri)*.35,shine=exp(-max(r-.47,0.)*11.)*step(.47,r)*sst(1.,.7,r);
  a=sst(.47+w,.47-w,r);c=vec3(0.);vec3 g=vB.rgb*(ring*2.2+in2)*b+vB.rgb*shine*.30*b;g=mix(g,g*.6,uDay);a=max(a,clamp(ring*.9+shine*.25*uDay,0.,1.));o=vec4(g*vB.a,a*vB.a);return;
 }else{
  float L=.25;x-=(vK.x-1.)*2.5*y*max(1.-max(x,0.)/L,0.);float v=y-vK.w*(pow(1.-min(x/L,1.),2.)-1.),t=mix(.006,vK.y,vK.z),h=x<L?mix(mix(t,.058,sst(0.,L*.55,x)),.034,sst(L*.45,L,x)):x<.32?.034:mix(.020,.030,sst(.32,.42,x)*sst(1.,.5,x))*mix(1.,.42,sst(.5,1.,x)),n=v/h;
  float e=x<L?.012*(.5+.5*sin(v*420.)*sin(v*171.+1.)):0.;a=clamp((h-abs(v))/px+.5,0.,1.)*clamp((x-e)/px+.5,0.,1.)*clamp((1.-x)/px+.5,0.,1.);if(a<=0.)discard;
  /* dark, with a rim of light along its upper side and one thin line of shine */
  float side=vU.y>0.?n:-n,rim=sst(.45,1.,side),sq=(side-.30)/.10,sh=exp(-sq*sq);vec3 k=vec3(.62,.68,.80);
  if(x<L){float wet=sst(L*.95,L*.15,x),st=.75+.25*sin(v*300.+2.*sin(x*40.));c=mix(vec3(.10,.09,.085),vB.rgb*.62,wet)*st*(.42+.5*sqrt(max(1.-n*n,0.)))+k*rim*.16;}
  else if(x<.32)c=vec3(.10,.10,.11)*(.4+.6*sqrt(max(1.-n*n,0.)))+k*(rim*.45+sh*.42)*(.72+.28*step(.5,fract(x*42.)));
  else c=vec3(.014,.012,.014)+k*(rim*.40+sh*.20)*sst(1.02,.7,x);
  c*=mix(1.,.8,uDay);
 }
 if(a<=0.)discard;a*=vB.a;o=vec4(c*a,a);}`;
  S.FS_BODY =
    HEAD +
    String.raw`
in vec2 vC,vX;flat in vec4 vA,vB;flat in float vK;uniform sampler2D uB;uniform vec4 uDom;out vec4 o;
void main(){float under=sst(.0,-.03,vA.y),l=length(vC),e=textureLod(uB,(vX-uDom.xy)/uDom.zw,0.).a*step(0.,vX.y),g=vB.w,core=1.-sst(.30,.62,l),skin=1.-sst(.55,1.,l),halo=exp(-l*l*1.3)*sst(3.,1.8,l);
 vec3 h=vB.rgb;vec3 c=(mix(h,vec3(1.),.65)*core*2.4+h*skin*.9+h*halo*.45)*g;float a=skin*.55*min(g,1.);c=mix(c,h*exp(-l*l*1.1)*sst(3.,1.5,l)*1.5*g,under*.85);a*=1.-under;
 if(vK>1.5){c=h*skin*(.12+.5*sst(.3,.95,l));a=skin*.8;}o=vec4(c,a)*vA.w*exp(-e*.55);}`;

  /* smoke inside a bubble. The same function draws it inside the shell and writes it into the smoke when the shell pops, so nothing jumps.
     d: place inside, as a share of the radius; rm: 0 middle .. 1 skin */
  const INSIDE =
    'uniform sampler2D uNoise;\n' +
    String.raw`
float skin(vec2 d,vec4 w){float a=ang(d);return 1.+w.x*cos(2.*a)+w.y*sin(2.*a)+w.z*cos(3.*a)+w.w*sin(3.*a);}
float inside(vec2 d,float rm,float turn,float sd){float a=-turn*(1.35-.6*rm*rm),c=cos(a),s=sin(a);vec2 p=mat2(c,s,-s,c)*d;
 vec2 w=textureLod(uNoise,p*.055+vec2(sd*7.3,sd*3.1),3.).rg*.045;float n=textureLod(uNoise,p*.085+w+vec2(sd*5.7,-sd*2.9),1.6).a,b=textureLod(uNoise,p*.075-w*1.2+vec2(-sd*3.3,sd*8.1),2.).b;
 return (sst(.06,.62,n)*1.15+.16)*sst(.34,.64,b+.10*(1.-rm))*(1.-sst(.70,.97,rm))*sqrt(max(1.-rm*rm*.8,0.))*1.15;}
`;
  const VSB = (extra) =>
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec4 aB;layout(location=2)in vec4 aC;layout(location=3)in vec4 aD;uniform vec4 uView;out vec2 vC;out vec2 vX;flat out vec4 vA,vB,vW,vD;
void main(){vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*1.5;vA=aA;vB=aB;vW=aC;vD=aD;vX=aA.xy+vC*aA.z;gl_Position=vec4((vX-uView.xy)/uView.zw*2.-1.,0.,1.);}`;
  S.VS_BUBBLE = VSB();
  const BIN = 'in vec2 vC,vX;flat in vec4 vA,vB,vW,vD;out vec4 o;\n';
  /* the smoke of a bubble as density: rgb colour, a amount. Into the smoke when it pops, into the shadow field while it lives */
  S.FS_POP =
    HEAD +
    INSIDE +
    BIN +
    'uniform float uK;void main(){float rm=length(vC)/skin(vC,vW);if(rm>1.||vX.y<.0)discard;float e=vA.w*inside(vC,rm,vD.x,vB.w);o=vec4(vB.rgb*uK,1.)*e;}';
  /* the shell: thin at the top, coloured by the thickness of its skin, brightest at the rim, with the main light mirrored twice */
  S.FS_BUBBLE =
    HEAD +
    INSIDE +
    BIN +
    String.raw`
uniform sampler2D uE,uBk;uniform vec4 uDom,uView,uP,uLt;uniform vec3 uLc,uSky;
vec3 film(float h){vec3 c=sin(3.14159*h/vec3(640.,535.,445.));return c*c;}
void main(){float sk=skin(vC,vW),l=length(vC),rm=l/sk,px=uP.w/vA.z,cov=sst(1.+px*.8,1.-px*.8,rm);if(cov<=0.)discard;
 float wet=sst(-.004,.004,vX.y);vec4 E=textureLod(uE,(vX-uDom.xy)/uDom.zw,0.);
 float e=vA.w*inside(vC,rm,vD.x,vB.w),bb=(E.a-.55)*(E.a-.55)*1.1+.07,dp=1.-exp(-e*.9);vec3 al=vB.rgb;al=mix(al,al*al*(1.15+.5*al)*mix(1.1,.75,dp),uP.y*dp);
 float A=.95*(1.-exp(-e*uP.x*.55*E.a));vec3 c=al*E.rgb*(.55+.85*sst(.25,2.1,e/bb))*A;
 float q=min(rm,1.),nz=sqrt(max(1.-q*q,0.));vec2 d=vC/max(l,1e-4);vec3 n=vec3(d*q,nz);float f=pow(max(1.-nz,0.),3.);
 float up=n.y*.5+.5,dr=sst(1.25-1.5*vD.y,.85-1.5*vD.y,up);
 vec2 g=textureLod(uNoise,vC*.10+vec2(vB.w*3.+uP.z*.012,uP.z*.021),1.).rg;float th=mix(980.,190.,pow(max(up,0.),.75))+g.x*170.+g.y*90.;vec3 ir=mix(vec3(.42),film(th),.62)*mix(.10,1.,dr);
 vec3 R=reflect(vec3(0.,0.,-1.),n);vec3 env=uSky*(.6+.9*sst(-.5,.9,R.y))+E.rgb*.30;
 float rim=sst(.80,.985,q)*sst(1.02,.99,q);float go=1.-.72*sst(.45,1.,vD.y);c+=(ir*env*(.10+1.5*f)*1.35+env*(rim*.30)*(.4+.6*dr))*go;
 vec3 L=normalize(vec3(uLt.xy-vX,max(uLt.z,.25)*1.0)),h=normalize(L+vec3(0.,0.,1.));float s1=dot(n,h),h2n=dot(n,normalize(vec3(-h.xy*.92,h.z)));
 float a1=sst(.985,.998,s1),a2=sst(.990,.999,h2n)*.35;c+=uLc*(a1*1.1+a2)*(.35+.65*dr)*go;
 float sa=.05+.28*f+.10*rim;o=vec4(c,A+(1.-A)*sa*.6)*cov*mix(0.,1.,wet);}`;

  S.FS_DOWN =
    HEAD +
    'uniform sampler2D uT;uniform vec2 uR,uQ;out vec4 o;void main(){vec2 u=gl_FragCoord.xy*uR;vec4 s=vec4(0.);for(int i=0;i<4;i++){vec2 d=vec2(i&1,i>>1)*2.-1.;s+=min(texture(uT,u+d*uQ),vec4(24.));}o=s*.25;}';
  S.FS_WIDE =
    HEAD +
    'uniform sampler2D uT,uP;uniform vec2 uR,uQ;uniform float uA;out vec4 o;void main(){vec2 u=gl_FragCoord.xy*uR;vec4 s=texture(uT,u)*4.;for(int i=0;i<4;i++){vec2 d=vec2(i&1,i>>1)*2.-1.;s+=texture(uT,u+d*uQ);s+=2.*texture(uT,u+((i&1)==0?vec2(d.y,0.):vec2(0.,d.y))*uQ);}o=mix(texture(uP,u),s/16.,uA);}';

  /* ---- boiling water: its lumps seen from above, the fourth power of height in x, foam in y, summed:
     its fourth root is a soft union, lumps of water run into each other without a crease ---- */
  S.VS_HEAVE =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec4 aB;uniform vec4 uHr;out vec2 vC;flat out vec4 vA;
void main(){vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*1.7;vA=vec4(aA.w,aB.xyz);gl_Position=vec4((aA.xy+vC*aA.z-uHr.xy)/uHr.zw*2.-1.,0.,1.);}`;
  /* seen from above. x: heights to the fourth power, whose sum is a soft maximum, y: where froth gathers, z: clear bubbles, w: how broken the water is.
     A dome is round on top and runs out flat; a bubble is half a ball */
  S.FS_HEAVE =
    HEAD +
    String.raw`
in vec2 vC;flat in vec4 vA;out vec4 o;
void main(){float a=ang(vC),q=dot(vC,vC),s=min(q*(1.+.10*sin(2.*a+vA.z*40.)),1.),h=(1.-s)*(1.-s)*(1.+1.15*s)*vA.x*20.;h*=h;float p=max(1.-q/2.7,0.);
 o=vec4(h*h,vA.y*p*p,0.,p*p*sst(0.,.012,vA.x));}`;
  /* clear bubbles that stand on the boiling water for a moment, drawn last, straight onto the canvas: a thin bright rim, a glint, hardly anything in between.
     Each one takes its height from the water under it and hides behind a dome in front of it. In the end the skin opens into a ring and is gone */
  S.VS_SOAP =
    HEAD +
    String.raw`
layout(location=0)in vec4 aA;layout(location=1)in vec4 aB;uniform vec4 uHr,uView,uCam;uniform sampler2D uHe;out vec2 vC,vX;flat out vec3 vA;
float at(vec2 p){return textureLod(uHe,(p-uHr.xy)/uHr.zw,0.).x;}
void main(){float D=uCam.y,H=uCam.x,q=1.-aA.y/D,u=aB.w,Y=H+(at(aA.xy)-H)/q,o=sst(.86,.9,u),r=aA.z*sst(-.05,.35,u)*(1.+.35*sst(.86,1.,u))/q,v=sst(0.,.12,u)*sst(1.,.9,u)*sst(-.035,.015,aA.y);
 for(int k=1;k<4;k++){vec2 p=aA.xy+vec2(0.,.03*float(k));float f=1.-p.y/D;v*=1.-sst(.2*r,.9*r,H+(at(p)-H)/f-Y);}
 vC=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*1.15;vX=vec2(uCam.z+(aA.x-uCam.z)/q,Y)+vC*r;vA=vec3(v,o,aB.y*40.);gl_Position=vec4((vX-uView.xy)/uView.zw*2.-1.,0.,1.);}`;
  S.FS_SOAP =
    HEAD +
    String.raw`
in vec2 vC,vX;flat in vec3 vA;out vec4 o;uniform sampler2D uBl;uniform vec4 uView;uniform vec3 uHa;uniform float uK;
void main(){float l=length(vC),e=max(fwidth(l),1e-4),in1=clamp((1.-l)/e+.5,0.,1.)*sst(-.42,-.26,vC.y+.10*vC.x*vC.x);if(in1*vA.x<=0.)discard;
 float nz=sqrt(max(1.-l*l,0.)),rim=pow(max(1.-nz,0.),2.2),gl=sst(.20,.06,length((vC-vec2(-.42,.46))*vec2(1.,1.35)))+.45*sst(.13,.04,length(vC-vec2(.45,-.02))),br=sst(.62,.95,l)*(.55+.45*sin(ang(vC)*7.+vA.z));
 vec3 li=uHa*.9+textureLod(uBl,clamp((vX+vec2(0.,.03)-uView.xy)/uView.zw,.001,.999),0.).rgb*1.15;li=li*uK;li/=1.+.9*dot(li,vec3(.3333));vec3 c=li*mix(rim*1.1+gl*1.5+.012,br,vA.y);
 o=vec4(pow(max(c,0.),vec3(1./2.2)),mix(.10+.55*rim+.6*min(gl,1.),br*.5,vA.y))*in1*vA.x;}`;
  /* the sum of the domes made into heights once, so that the last pass, which follows the sight line, needs a single look per step */
  S.FS_HEAP =
    HEAD +
    String.raw`
uniform sampler2D uHe,uNoise;uniform vec4 uHr;uniform float uTm;out vec4 o;
void main(){vec2 R=vec2(textureSize(uHe,0)),p=uHr.xy+gl_FragCoord.xy/R*uHr.zw;vec4 h=textureLod(uHe,(p+(textureLod(uNoise,p*vec2(1.3,1.7)+uTm*.013,5.).rg-.5)*.04-uHr.xy)/uHr.zw,0.);
 o=vec4(sqrt(sqrt(h.x))*.05,1.-exp(-h.y*1.3),0.,1.-exp(-h.w*1.4));}`;

  /* ---- everything together, at the size of the canvas ---- */
  S.FS_FINAL =
    HEAD +
    String.raw`
uniform sampler2D uPl,uBl,uSl,uNoise;uniform vec4 uView,uG,uCam,uK,uM,uGlow;uniform vec3 uTop,uLow,uGc,uWat;uniform vec2 uRes;uniform float uTm,uFr;uniform vec4 uPa[2];uniform vec3 uPc[2];out vec4 o;
uniform sampler2D uHe;uniform vec4 uHr,uHb[6];uniform vec3 uHl[6],uHa;uniform float uHn;
vec4 he(vec2 p){return textureLod(uHe,(p-uHr.xy)/uHr.zw,0.);}
/* froth: how near to the middle of a small bubble, 0 in the middle. Each cell holds one */
float cel(vec2 p){vec2 i=floor(p),f=p-i;float d=2.;for(int k=0;k<9;k++){vec2 g=vec2(k%3-1,k/3-1);vec3 q=fract(vec3((i+g).xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);vec2 e=g+.15+.7*fract((q.xx+q.yz)*q.zy)-f;d=min(d,dot(e,e));}return sqrt(d);}
vec3 sky(vec2 p){float e=(p.y-uCam.x)/uCam.w,n=textureLod(uNoise,p*vec2(.10,.16)+vec2(uTm*.0021,0.),2.5).b+.5*textureLod(uNoise,p*vec2(.23,.41)-vec2(uTm*.0032,.2),2.).b-.75;
 vec3 c=mix(uLow,uTop,1.-exp(-max(e,0.)*2.4))*(1.+.55*n)+uLow*exp(-max(e,0.)*9.)*.8;vec2 d=(p-uGlow.xy)/uGlow.z*vec2(1.,1.6);return c+uGc*uGlow.w*exp(-dot(d,d)*1.4)*(1.+.7*n);}
/* what the mirror and the water see. What lies beside the picture is not known, so it fades out there, never inside the picture */
vec4 pl(vec2 x){vec2 u=(x-uView.xy)/uView.zw,f=sst(vec2(-.03,-.02),vec2(0.,.01),u)*sst(vec2(1.03,1.06),vec2(1.,.86),u);return textureLod(uPl,clamp(u,.001,.999),0.)*f.x*f.y;}
vec3 bl(vec2 x){vec2 u=(x-uView.xy)/uView.zw;return textureLod(uBl,clamp(u,.001,.999),0.).rgb;}
vec3 tone(vec3 c){float p=max(max(c.r,c.g),c.b);const float s=.70,d=1.-s;if(p<s)return c;float n=1.-d*d/(p+d-s);c*=n/p;return mix(vec3(n),c,1./(.13*(p-n)+1.));}
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){vec2 s=gl_FragCoord.xy/uRes,x=uView.xy+s*uView.zw;float H=uCam.x,D=uCam.y,cx=uCam.z;
 /* the picture of the smoke stops at a row of its own pixels: read on this side of it only, so that no empty row shows as a seam */
 float dy=uView.w/float(textureSize(uPl,0).y),yf=uView.y+(ceil(-uView.y/dy-.5)+.5)*dy;vec4 P=textureLod(uPl,(vec2(x.x,max(x.y,yf))-uView.xy)/uView.zw,0.);vec3 c;float oc=1.;
 if(x.y>=H-.002)c=sky(x);
 else{float k=H/(H-x.y),z=D*(1.-k);vec2 w=vec2(cx+k*(x.x-cx),z),gr=vec2(0.);vec4 hv=vec4(0.);float va=0.;
  /* boiling water has a height: the sight line is followed from the front to the first lump it meets */
  if(uHn>0.&&x.y<.13&&x.y>-.08){float m=0.;for(int i=0;i<6;i++)m=max(m,step(abs(x.x-uHb[i].x),uHb[i].y));
   if(m>0.){float a=uHr.y+uHr.w,b=a,st=uHr.w/36.;bool hit=false;for(int i=0;i<=36;i++){float q=1.-b/D,Y=H+(x.y-H)*q,h=he(vec2(cx+(x.x-cx)*q,b)).x;if(h>max(Y,0.)+4e-4){hit=true;break;}if(Y<=0.)break;a=b;b-=st;}
    if(hit){for(int i=0;i<6;i++){float c=.5*(a+b),q=1.-c/D;if(he(vec2(cx+(x.x-cx)*q,c)).x>H+(x.y-H)*q)b=c;else a=c;}z=b;float q=1.-z/D;w=vec2(cx+(x.x-cx)*q,z);k=q;hv=he(w);const float e=.011;
     float h1=he(w+vec2(e,0.)).x,h2=he(w-vec2(e,0.)).x,h3=he(w+vec2(0.,e)).x,h4=he(w-vec2(0.,e)).x;gr=vec2(h1-h2,h3-h4)/(2.*e)*mix(.6,1.,uK.z);va=.25*(h1+h2+h3+h4)-hv.x;gr+=((textureLod(uNoise,vec2(w.x*1.7+uTm*.03,w.y*1.4+hv.x*2.-uTm*.06),2.6).rg-.5)*.16+(textureLod(uNoise,vec2(w.x*4.1-uTm*.05,w.y*3.+hv.x*5.-uTm*.13),2.2).gr-.5)*.09)*sst(0.,.02,hv.x)*uK.z;oc=1.-sst(-.02,.035,z);}else{hv=he(w);hv.x=0.;}}}
  float px=uView.w/uRes.y,fz=D*H/((H-x.y)*(H-x.y))*px,fx=k*px;if(hv.x>0.)fz=min(fz,.012);float wet=sst(.001,.012,hv.x);
  vec2 g=(w-uG.xy)/uG.zw,e=sst(vec2(0.),vec2(.08),g)*sst(vec2(1.),vec2(.92),g);vec2 sl=textureLod(uSl,g,0.).xy*e.x*e.y*uK.z/(1.+pow(fz/.045,2.));
  float t=uTm;vec2 rp=sl;vec2 l=vec2(log2(1.+max(fz,fx)*512.*.9),0.);
  vec2 sw=textureLod(uNoise,w*vec2(.55,.8)+vec2(t*.010,t*.016),l.x-.3).gr*.017+textureLod(uNoise,w*vec2(1.3,1.9)+vec2(-t*.019,t*.027),l.x+.7).rg*.007+textureLod(uNoise,w*vec2(2.9,4.1)+vec2(t*.030,t*.038),l.x+1.8).gr*.0035;sl+=sw*uK.w;sl+=gr;rp+=gr*.015;
  vec3 n=normalize(vec3(-sl.x,1.,-sl.y)),d=normalize(vec3(x.x-cx,x.y-H,-D)),r=reflect(d,n);r.y=max(r.y,.004);r=normalize(r);float co=max(dot(-d,n),0.),F=.02+.98*pow(max(1.-co,0.),5.);F=max(F,hv.x>0.?uK.x*mix(1.,.10,wet):uK.x);
  vec2 q=vec2(cx+(w.x-cx)*0.+r.x/max(-r.z,.05)*D,H+r.y/max(-r.z,.05)*D);vec3 R=sky(q);
  if(hv.x>0.)z=max(z,.03);if(z>0.&&r.z<-.02){float T=z/-r.z;vec2 h=vec2(w.x+r.x*T,r.y*T);float bw=min(.05,.012*T+length(sl)*.03*T);vec4 a=pl(vec2(h.x,max(h.y,yf)))*.4+pl(vec2(h.x,max(h.y+bw,yf)))*.3+pl(vec2(h.x,max(h.y-bw,yf)))*.3;R=R*(1.-a.a)+a.rgb+bl(h)*uM.x;}
  else R+=bl(vec2(x.x,.0))*uM.x*.5*(1.-sst(0.,H*.8,x.y));
  vec3 W=uWat*(.55+.45*sst(H,-.6,x.y));
  if(x.y<0.){vec4 b=pl(vec2(x.x+sl.x*.09,min(x.y+sl.y*.09,yf-dy)));float v=exp(x.y/uK.y)*1.25;vec3 ti=mix(vec3(1.),clamp(uWat*9.,0.,1.2),1.-exp(x.y/uK.y*.7));W=W*(1.-b.a*v*.8)+b.rgb*v*ti;W+=bl(x)*ti*v*uM.x*1.5;}
  /* a dome is the same clear dark water. Where it is thin, the steam behind it shines through, bent into curves */
  if(hv.x>0.){vec2 q2=vec2(x.x+n.x*.22,max(x.y,.0)+.04+.16*max(-n.z,-.25)+.05*n.y);vec4 b=pl(q2);W=mix(W,(sky(vec2(x.x,max(q2.y,.0)))*(1.-b.a)+b.rgb+bl(q2)*uM.x)*vec3(.52,.62,.70),wet*.80*exp(-hv.x*7.)*(.35+.65*sst(-.1,.75,n.y-.55*n.z)));/* and its edge gathers that light into a bright rim */R+=(b.rgb*.55+sky(vec2(x.x,.05))*.6)*wet*sst(.45,.95,1.-co);}
  c=F*R+(1.-F)*W;
  /* the path of a light: the glint of every small slope that turns it towards the eye. uPa: place, spread of the slopes, strength (0: none) */
  for(int i=0;i<2;i++)if(uPa[i].w>0.){vec3 Q=vec3(w.x,0.,z),l3=vec3(uPa[i].xy,0.)-Q,m=normalize(l3+vec3(0.,1e-4,0.))+normalize(vec3(cx,H,D)-Q);vec2 a=m.xz/m.y+sl*vec2(1.,1.6),dr=normalize(vec2(cx-uPa[i].x,D));a=vec2(a.x*dr.y-a.y*dr.x,dot(a,dr))/(uPa[i].z*vec2(.5,3.2));c+=uPc[i]*uPa[i].w*exp(-dot(a,a))/(.35+dot(l3,l3));}
  float lt=dot(rp,vec2(.33,.94));c*=1.+clamp(lt*6.5,-.55,1.5);c+=(uLow*1.6+bl(vec2(x.x,max(-x.y,x.y)*.8))*.55)*max(lt,0.)*2.2;
  /* the glow of the sunken drop comes up through the domes; small curved glints on their shoulders; froth in the valleys and where the edge runs out */
  if(hv.w>.01){vec3 lo=vec3(0.);for(int i=0;i<6;i++){float a=(w.x-uHb[i].x)/max(uHb[i].z*.55,.01);lo+=uHl[i]*exp(-a*a);}
   vec3 li=uHa*.7+bl(vec2(x.x,max(x.y,.05)))*1.+lo*.10,rr=reflect(d,n);float up=max(dot(rr,normalize(vec3(-.3,.75,-.6))),0.),u2=max(dot(rr,normalize(vec3(.45,.7,-.35))),0.);
   /* deepest and warmest low down, where one looks into the water, dark towards the top */
   c+=lo*vec3(1.,.40,.09)*.11*wet*exp(-hv.x*85.)*(1.-F);
   up*=up;up*=up;up*=up;up*=up;u2*=u2;u2*=u2;u2*=u2;u2*=u2;u2*=u2;c+=li*(up*up*1.5+u2*.8)*wet;
   {float ri=pow(1.-clamp(-dot(d,n),0.,1.),4.);c+=li*ri*.35*wet;}
   vec2 fp=vec2(w.x,w.y*.45+hv.x*1.1);float n1=textureLod(uNoise,fp*vec2(3.2,4.2)+vec2(uTm*.02,-uTm*.05),1.6).a,
    A=hv.w*(.02+.55*sst(.0011,.0042,va)+.26*(1.-wet)+.30*hv.y),fr=sst(.0,.30,n1-1.+A+.22);
   if(fr>0.){/* many small, a few large. Lit from above, with a bright spot; the more froth, the closer they lie */
    float k1=cel(fp*105.),k2=cel(fp*210.+7.),b=max(sst(.55,.20,k1)*sst(.45,.8,fr),sst(.62,.15,k2)*.85);
    c=mix(c,li*(.42+.62*b),clamp(fr*1.25,0.,1.)*(.22+.60*b));}}}
 if(x.y>0.){c=c*(1.-P.a*oc)+P.rgb*oc+bl(x)*uM.x;}
 float vg=length((s-.5)*vec2(.9,.8));c*=1.-.45*vg*vg;c=tone(max(c,0.)*uM.y);
 c=mix(c*12.92,1.055*pow(max(c,1e-5),vec3(1./2.4))-.055,step(.0031308,c));
 vec2 f=gl_FragCoord.xy+mod(uFr,64.)*vec2(5.588238,3.27);c+=(vec3(ign(f),ign(f+17.3),ign(f+41.9))-vec3(ign(f+71.7),ign(f+97.1),ign(f+113.5)))/255.;o=vec4(c,1.);}`;

  window.SMOKE_SHADERS = S;
})();
