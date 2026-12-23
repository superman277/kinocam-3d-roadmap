import * as T from 'three';
import {rayDensityVolume} from '../../js/shaders.js';
import {toWorld} from './lens_config.js';

/** Slices of the light volume, always square to the view. Every pixel starts at its own depth, so few slices are enough. MOVING: the most while the picture is drawn at full size. */
export const SLICES = {value: 40}, MOVING = 48;
/** 1: a lot of light turns pale and covers what lies behind it. 0: light is simply added, the tone curve of High Rendering does the rest. */
export const COVER = {value: 1};
// Convert the two bar frames into (X, transverse Y, height above flour).
// Reuse the instrument's track-length field.
export function densityMesh(paths,d,spill,{flow={value:0},flowOn={value:0},gain={value:1},haze={value:1}}={}) {
  const segments=[];
  for(const {pts,status} of paths){
    if(pts.length<2)continue;
    const [x,u,w]=pts.at(-1), [y]=toWorld(d,u,w);
    if(!spill&&(status!=='flour'||Math.abs(x)>25||Math.abs(y)>2))continue;
    if(Math.abs(x)>110||Math.abs(y)>64)continue;
    const a=[],b=[];
    for(const [x,u,w] of pts){
      const [y,z]=toWorld(d,u,w);
      a.push(x,y,z-d.hFlour);b.push(x,-y,z-d.hFlour);
    }
    segments.push(a,b);
  }
  if(!segments.length)return;
  const {data,nx,ny,nz,halfY,height}=rayDensityVolume(segments);
  const tex=new T.Data3DTexture(data,nx,ny,nz);
  tex.format=T.RedFormat; tex.minFilter=tex.magFilter=T.LinearFilter;
  tex.unpackAlignment=1;tex.needsUpdate=true;
  const extent=new T.Vector3(60,height,halfY*2),way=new T.Vector3(0,0,1),a=new T.Vector3(),b=new T.Vector3(),reach=new T.Vector3(),centre=new T.Vector3(),up=new T.Vector3();
  const geo=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1,1));
  geo.instanceCount=SLICES.value;
  const slices={value:geo.instanceCount};
  const material=new T.ShaderMaterial({
    uniforms:{density:{value:tex},extent:{value:extent},way:{value:way},a:{value:a},b:{value:b},reach:{value:reach},slices,cover:COVER,
      tint:{value:new T.Color(d.led==='nir'?0xff5523:0x9c60ff)},thin:{value:new T.Vector3(...(d.led==='nir'?[.98,.30,.13]:[.47,.25,.95]))},thick:{value:new T.Vector3(...(d.led==='nir'?[1,.66,.55]:[.76,.65,1]))},flow,flowOn,gain,haze},
    vertexShader:`
      uniform vec3 way,a,b,reach;
      uniform float slices;
      varying vec3 at;
      #include <clipping_planes_pars_vertex>
      void main(){
        float layer=(float(gl_InstanceID)+.5)/slices-.5;     // from the back to the front
        at=a*(position.x*reach.x)+b*(position.y*reach.y)-way*(layer*reach.z);
        vec4 mvPosition=modelViewMatrix*vec4(at,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader:`
      uniform highp sampler3D density;
      uniform vec3 tint,thin,thick,extent,way,reach;
      uniform float flow,flowOn,gain,haze,slices,cover;
      varying vec3 at;
      #include <clipping_planes_pars_fragment>
      void main(){
        #include <clipping_planes_fragment>
        float start=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
        vec3 q=(at+way*(start*reach.z/slices))/extent+.5;
        if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.))))discard;
        float v=texture(density,q.xzy).r;
        if(v<.004)discard;
        // soft waves travel with the light, from the LEDs down to the flour
        v*=1.+flowOn*.30*sin(6.2832*(q.y*extent.y/13.+flow*1.1));
        float a=v*gain*haze*(reach.z/slices)*.144;
        // the sum of all slices ends at a pale violet or a pale red, never with one colour channel clipped before the others
        if(cover>.5){a=1.-exp(-a);gl_FragColor=vec4(mix(thin,thick,smoothstep(.06,.55,v))*a,a);}
        else gl_FragColor=vec4(mix(tint,vec3(1.),smoothstep(.25,1.,v))*a,0.);
      }`,
    transparent:true,blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneMinusSrcAlphaFactor,blendEquation:T.AddEquation,side:T.DoubleSide,depthWrite:false,forceSinglePass:true,toneMapped:false,clipping:true
  });
  const mesh=new T.Mesh(geo,material);
  mesh.position.y=d.hFlour+height/2;mesh.frustumCulled=false;mesh.renderOrder=5;mesh.userData.stage='haze';
  const span=v=>Math.abs(v.x)*extent.x+Math.abs(v.y)*extent.y+Math.abs(v.z)*extent.z;
  mesh.onBeforeRender=(renderer,_s,cam)=>{
    way.copy(centre.setFromMatrixPosition(mesh.matrixWorld)).sub(up.setFromMatrixPosition(cam.matrixWorld)).normalize();
    a.crossVectors(way,Math.abs(way.y)<.95?up.set(0,1,0):up.set(1,0,0)).normalize();b.crossVectors(a,way);
    reach.set(span(a),span(b),span(way));
    geo.instanceCount=slices.value=renderer.getRenderTarget()?.isMist?SLICES.value:Math.min(SLICES.value,MOVING);
    material.uniformsNeedUpdate=true;
  };
  material.addEventListener('dispose',()=>tex.dispose());
  return mesh;
}
