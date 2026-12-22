import * as T from 'three';
import {rayDensityVolume} from '../../js/shaders.js';
import {toWorld} from './lens_config.js';

// Convert the two bar frames into (X, transverse Y, height above flour).
// Reuse the instrument's track-length field, with 96 additive view slices.
export function densityMesh(paths,d,spill,{flow={value:0},flowOn={value:0},gain={value:1}}={}) {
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
  const axis=new T.Vector3(),extent=new T.Vector3(60,height,halfY*2);
  const material=new T.ShaderMaterial({
    uniforms:{density:{value:tex},axis:{value:axis},extent:{value:extent},
      tint:{value:new T.Color(d.led==='nir'?0xff5523:0x9c60ff)},flow,flowOn,gain},
    vertexShader:`
      uniform vec3 axis,extent;
      varying vec3 uvw;
      void main(){
        float layer=(float(gl_InstanceID)+0.5)/96.0-0.5;
        vec3 p=axis.x>0.5 ? vec3(layer,position.xy) :
               axis.y>0.5 ? vec3(position.x,layer,position.y) : vec3(position.xy,layer);
        uvw=p.xzy+0.5;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p*extent,1.);
      }`,
    fragmentShader:`
      uniform highp sampler3D density;
      uniform vec3 tint,axis,extent;
      uniform float flow,flowOn,gain;
      varying vec3 uvw;
      void main(){
        float a=texture(density,uvw).r;
        // soft waves travel with the light, from the LEDs down to the flour
        a*=1.+flowOn*.30*sin(6.2832*(uvw.z*extent.y/13.+flow*1.1));
        gl_FragColor=vec4(mix(tint,vec3(1.),smoothstep(0.25,1.,a)),a*gain*dot(axis,extent)*0.0015);
      }`,
    transparent:true,blending:T.AdditiveBlending,side:T.DoubleSide,depthWrite:false,forceSinglePass:true
  });
  const geo=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1,1));
  geo.instanceCount=96;
  const mesh=new T.Mesh(geo,material);
  mesh.position.y=d.hFlour+height/2;mesh.frustumCulled=false;
  mesh.onBeforeRender=(_r,_s,cam)=>{
    const v=cam.getWorldDirection(axis);
    const x=Math.abs(v.x),y=Math.abs(v.y),z=Math.abs(v.z);
    if(x>=y&&x>=z)axis.set(1,0,0);
    else if(y>=z)axis.set(0,1,0);
    else axis.set(0,0,1);
  };
  material.addEventListener('dispose',()=>tex.dispose());
  return mesh;
}
