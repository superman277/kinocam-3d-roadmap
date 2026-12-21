"""KinoCam light bar B01. Millimetres, X along bar, +Z to sink. Design review only."""
from pathlib import Path
import math, json, os, sys
import numpy as np
from OCP.gp import gp_Pnt as P,gp_Dir as D,gp_Vec,gp_Trsf,gp_Ax1,gp_Ax2
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox as Box,BRepPrimAPI_MakeCylinder as Cyl,BRepPrimAPI_MakeCone as Cone
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut,BRepAlgoAPI_Common,BRepAlgoAPI_Fuse
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform as Move,BRepBuilderAPI_MakePolygon as Polygon,BRepBuilderAPI_MakeFace as Face
from OCP.BRepPrimAPI import BRepPrimAPI_MakePrism
from OCP.BRepFilletAPI import BRepFilletAPI_MakeFillet
from OCP.TopExp import TopExp_Explorer,TopExp
from OCP.TopAbs import TopAbs_EDGE
from OCP.BRep import BRep_Builder,BRep_Tool
from OCP.TopoDS import TopoDS_Compound,TopoDS
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.BRepBndLib import BRepBndLib
from OCP.Bnd import Bnd_Box
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.StlAPI import StlAPI_Writer
from OCP.STEPControl import STEPControl_Writer,STEPControl_AsIs,STEPControl_Reader
from OCP.IFSelect import IFSelect_RetDone
import trimesh,ezdxf
O=Path('outputs/KinoCam-B01')
out=O/'CAD'
web=Path('work/KinoRevB/bar/assets')
for f in [out,web,Path('work/meshes')]:f.mkdir(exist_ok=True,parents=True)
def box(x,y,z,a,b,h,r=0):
 s=Box(P(x-a/2,y-b/2,z),a,b,h).Shape()
 if r:
  f=BRepFilletAPI_MakeFillet(s); it=TopExp_Explorer(s,TopAbs_EDGE)
  while it.More():
   e=TopoDS.Edge(it.Current());v=[BRep_Tool.Pnt_s(g(e)).Z() for g in [TopExp.FirstVertex_s,TopExp.LastVertex_s]]
   if abs(v[0]-v[1])>h*.99:f.Add(r,e)
   it.Next()
  s=f.Shape()
 return s
def cyl(x,y,z,d,h,dr=(0,0,1)):return Cyl(gp_Ax2(P(x,y,z),D(*dr)),d/2,h).Shape()
def cut(s,*neg):
 for n in neg:s=BRepAlgoAPI_Cut(s,n).Shape()
 return s
def join(s,*others):
 for p in others:s=BRepAlgoAPI_Fuse(s,p).Shape()
 return s
def positions(x,y):return [(i*x,j*y) for i in [-1,1] for j in [-1,1]]
def drill(s,pts,diam,z=-25,h=50):
 return cut(s,*[cyl(x,y,z,diam,h) for x,y in pts])
def prism(x0,x1,yz):
 poly=Polygon()
 for y,z in yz:poly.Add(P(x0,y,z))
 poly.Close();return BRepPrimAPI_MakePrism(Face(poly.Wire()).Face(),gp_Vec(x1-x0,0,0)).Shape()
def compound(ss):
 b=BRep_Builder();t=TopoDS_Compound();b.MakeCompound(t)
 for s in ss:b.Add(t,s)
 return t
def step(name,s):
 w=STEPControl_Writer();w.Transfer(s,STEPControl_AsIs)
 assert w.Write(str(out/(name+'.step')))==IFSelect_RetDone
def vol(s):
 p=GProp_GProps();BRepGProp.VolumeProperties_s(s,p);return p.Mass()
def bounds(s):
 b=Bnd_Box();BRepBndLib.AddOptimal_s(s,b,False,False);return np.array((*b.CornerMin().Coord(),*b.CornerMax().Coord()))
def shift(s,x=0,y=0,z=0):
 t=gp_Trsf();t.SetTranslation(gp_Vec(x,y,z));return Move(s,t,True).Shape()
def angle(s,deg):
 t=gp_Trsf();t.SetRotation(gp_Ax1(P(0,0,0),D(1,0,0)),math.radians(deg));return Move(s,t,True).Shape()
groups={}; labels={};B={}
def add(grp,name,shape,finish,save=False):
 assert BRepCheck_Analyzer(shape).IsValid() and vol(shape)>.0001,name
 if save:step(name,shape)
 groups.setdefault(grp,{})[name]=shape
 labels[name]=finish;B[name]=bounds(shape);return shape
def bolt(grp,x,y,z,d,l,i):
 sh=join(cyl(x,y,z,d-.15,l),cyl(x,y,z-.8*d,1.8*d,.8*d))
 hexagon=Polygon()
 for j in range(6):hexagon.Add(P(x+.5*d*math.cos(j*math.pi/3),y+.5*d*math.sin(j*math.pi/3),z-.85*d))
 hexagon.Close()
 add(grp,grp+'_Hex'+str(i),cut(sh,BRepPrimAPI_MakePrism(Face(hexagon.Wire()).Face(),gp_Vec(0,0,.5*d)).Shape()),'steel')
# Reference screw holes are nominal thread envelopes, not drill diameters.
bb=positions(25.5,4.35);cl=positions(18.5,8.35);sk=positions(37,6);op=positions(30,7.5)
base=drill(drill(box(0,0,2.93,80,24,4,1.5),bb+cl,2.01),sk,3.4)
# Two blind M2 threads in the cable-end face, clear of the vertical sink screws.
for u in (-9.5,9.5):base=cut(base,cyl(-41,u,4.93,2.01,6,(1,0,0)))
add('core','01_spreader',base,'ink',True)
add('core','02_board_TIM',drill(box(0,0,2.83,56,14,.1,1),bb,2.3),'tim')
pcb=drill(box(0,0,1.23,56,14,1.6,.6),bb,2.2)
for i,(x,y) in enumerate(bb):
 cone=Cone(gp_Ax2(P(x,y,1.23),D(0,0,1)),2.1,1.1,1.).Shape()
 pcb=cut(pcb,cone)
 shaft=cyl(x,y,2.23,1.85,3)
 screw=join(shaft,Cone(gp_Ax2(P(x,y,1.23),D(0,0,1)),2.,1.,1.).Shape())
 add('core','board_M2_'+str(i),cut(screw,box(x,y,1,2.6,.45,.6)),'steel')
add('core','03_MCPCB',pcb,'board',True)
for n in range(4,9):
 for i in range(n):
  x=50*((i+.5)/n-.5)
  add('row%d'%n,'ceramic%d_%02d'%(n,i),box(x,0,.18,3.5,3.5,1.05,.2),'white')
  add('row%d'%n,'bezel%d_%02d'%(n,i),cut(box(x,0,.02,3.42,3.42,.16,.17),cyl(x,0,0,2.75,.4)),'gold')
  add('row%d'%n,'die%d_%02d'%(n,i),cyl(x,0,0,2.65,.18),'die')
 d=ezdxf.new('R2010');d.units=4;m=d.modelspace()
 m.add_lwpolyline([(-28,-7),(28,-7),(28,7),(-28,7)],close=True)
 for x,y in bb:m.add_circle((x,y),1.1)
 d.layers.add('LED_CENTRES')
 for i in range(n):m.add_circle((50*((i+.5)/n-.5),0),.35,dxfattribs={'layer':'LED_CENTRES'})
 d.saveas(out/f'PCB_{n}_reference.dxf')
# The cable rebate is in the left end only. Rear connector stays outside the optical volume.
body=box(0,0,-3.2,68,21,6.13,1.25)
body=cut(body,box(0,0,.93,56.4,14.3,3,1),box(0,0,-4,48.2,7,8,.6),
         box(0,0,-4,50.5,12.5,3.6,.65),box(-30.4,0,-.5,9,4.6,3.6))
body=drill(drill(body,cl,2.2),op,2.01)
lockholes=[(0,-8.35),(0,8.35)]
body=drill(body,lockholes,1.61,-3.3,3.8)
# Shallow face groove outside the fasteners. The seal crosses the flat of the moulded cable insert.
seal=cut(box(0,0,2.63,66,20.6,.30,1.35),box(0,0,2.5,63,19.3,.6,.8))
body=cut(body,seal)
add('core','rear_seal',seal,'seal',True)
add('core','04_enclosure',body,'graphite',True)
boot=join(box(-39,0,-1.7,10,6,4.4,.75),box(-31.1,0,-.5,5.8,4.6,3.43))
for i,yy in enumerate([-1.05,1.05]):
 wire=cyl(-44,yy,.58,1.18,18,(1,0,0))
 add('core','tail_'+str(i),wire,'rubber' if i else 'red')
 boot=cut(boot,wire)
add('core','05_cable_boot',cut(boot,seal),'rubber',True)
for j,(z,t,hole) in enumerate([(-.6,.2,7),(-3.2,.6,9.7)]):
 add('core','edge_pad_'+str(j),cut(box(0,0,z,50,12,t,.35),box(0,0,z-.1,48.2,hole,t+.2,.4)),'seal',True)
add('core','06_ZWB2_50x12x2',box(0,0,-2.6,50,12,2,.15),'filter')
keeper=drill(cut(box(0,0,-3.8,51.9,21,.6,.7),box(0,0,-4,48.2,9.7,1,.6)),cl,2.2)
keeper=drill(keeper,lockholes,1.8)
for i,(x,y) in enumerate(lockholes):bolt('core',x,y,-3.8,1.6,4,i+8)
add('core','07_keeper',keeper,'ink',True)
for i,(x,y) in enumerate(cl):bolt('core',x,y,-3.8,2,10,i)
add('core','08_rear_TIM',drill(box(0,0,6.93,80,24,.1,1.5),sk,3.4),'tim')
for i,(x,y) in enumerate(sk):bolt('core',x,y,2.93,3,8,i+4)
# Complete front cassette slides off with its two end shoes.
def pcx(length):
 return BRepAlgoAPI_Common(cyl(-length/2,0,-5.55,7.3,length,(1,0,0)),box(0,0,-9.2,length,7,3.4)).Shape()
def ellipse(length,pad=0):
 t=np.linspace(3.8-pad,12+pad,48)
 a=math.hypot(16.65,6.6)
 p=6.6*np.sqrt(1-((t-17.35)/a)**2)
 return [prism(-length/2,length/2,[(sg*(v-pad),-z) for v,z in zip(p,t)]+[(sg*(v+1.25+pad),-z) for v,z in zip(p[::-1],t[::-1])]) for sg in (-1,1)]
for grp in ['rod8','pcx','ellipse']:
 if grp=='rod8':
  glass=cyl(-30.5,0,-8.2,8,61,(1,0,0));tool=cyl(-30.75,0,-8.2,8.35,61.5,(1,0,0))
  add(grp,'09_quartz_rod',glass,'lens',True)
 elif grp=='pcx':
  add(grp,'10_Pcx',pcx(61),'lens',True)
  tool=box(0,0,-9.45,61.5,7.4,3.85)
 else:
  add(grp,'11_mirror',compound(ellipse(54.6)),'mirror',True)
  tool=compound(ellipse(55,.15))
 for sg in [-1,1]:
  tip=13.45
  sh=box(sg*30,0,-tip,8,20,tip-3.2,1.0)
  sh=cut(sh,tool)
  if sg<0:sh=cut(sh,box(-30,0,-.08,11,4.6,3.3))
  xy=[(sg*30,y) for y in [-7.5,7.5]]
  # Shoulder holes stop in the carrier. Mirror tail narrows at its ends.
  sh=drill(drill(sh,xy,2.2),xy,4.05,-14,2.4)
  add(grp,'shoe_'+grp+str(sg),sh,'graphite',True)
  for i,(x,y) in enumerate(xy):bolt(grp,x,y,-11.6,2,12,i+sg*3)
for grp,w,height,n,t in [('passive',32,35,6,1.5),('large',38,48,7,1.5),('duct',28,20,8,1.3125)]:
 sink=drill(box(0,0,7.03,80,w,5,1.25 if grp!='duct' else 0),sk,3.01)
 for u in np.linspace(-w/2+t/2,w/2-t/2,n):
  sink=join(sink,box(0,float(u),12.03,80 if grp=='duct' else 74,t,height))
 add(grp,'12_sink_'+grp,sink,'alu',True)
 if grp=='duct':
  add(grp,'duct_top',box(0,0,32.03,80,28,1.5),'ink',True)
  for j in [-1,1]:
   # open rectangular plenum, end spigots. Both hoses lead outside process space.
   cap=cut(box(j*49,0,9.03,18,28,24.5,.8),box(j*47,0,11.03,18,25,20.5))
   cap=join(cap,cyl(j*58,0,21.28,21,14,(j,0,0)))
   cap=cut(cap,cyl(j*54,0,21.28,18,20,(j,0,0)))
   add(grp,'plenum'+str(j),cap,'ink',True)
# Nominal rail adapter. X is along the emitters. This assembly is already
# in station coordinates, with the nominal flour line at Y = Z = 0.
def station(s,side):
 return angle(shift(s,z=34),-35*side)
def across(s,x): # turn a Z-axis fastener onto +X
 t=gp_Trsf();t.SetRotation(gp_Ax1(P(0,0,0),D(0,1,0)),math.pi/2)
 return shift(Move(s,t,True).Shape(),x=x)
def xbolt(name,x,y,z,d,l):
 sh=join(cyl(0,0,0,d-.15,l),cyl(0,0,-d,1.75*d,d))
 poly=Polygon()
 for i in range(6):poly.Add(P(.46*d*math.cos(i*math.pi/3),.46*d*math.sin(i*math.pi/3),-d-.1))
 poly.Close()
 socket=BRepPrimAPI_MakePrism(Face(poly.Wire()).Face(),gp_Vec(0,0,.6*d)).Shape()
 return add('mount',name,shift(across(cut(sh,socket),x),y=y,z=z),'steel')
# Fixed jaw and beam. Two bolts clamp the existing 18 x 16 cross rail from behind.
fork=join(box(-87,0,1,8,24,38,1),box(-64.5,0,13,37,14,14),box(-43,0,13,6,20,30))
jaw=box(-112,0,1,6,24,38,1)
for z in [6.5,33.5]:
 fork=cut(fork,cyl(-92,0,z,4.01,10,(1,0,0)))
 jaw=cut(jaw,cyl(-116,0,z,4.5,8,(1,0,0)))
 xbolt('rail_M4_'+str(int(z)),-115,0,z,4,30)
add('mount','14_clamp_jaw',jaw,'graphite',True)
for side in [-1,1]:
 lug=box(-43,-side*4,2.93,6,31,4)
 for u in [-9.5,9.5]:
  lug=cut(lug,cyl(-47,u,4.93,2.25,8,(1,0,0)))
  p=station(cyl(-46,u,4.93,1,.1,(1,0,0)),side)
  _,y,z=(bounds(p)[3:]+bounds(p)[:3])/2
  xbolt('yoke_M2_'+str(side)+'_'+str(int(u*2)),-46,y,z,2,10)
 fork=join(fork,station(lug,side))
# Independent lanyard eye in the central web, away from the beam and optical axes.
fork=cut(fork,cyl(-47,0,36,5,8,(1,0,0)))
add('mount','13_rail_yoke',fork,'ink',True)
step('B01_rail_mount',compound(groups['mount'].values()))
def choose(n=6,opt='rod8',sink='passive'):
 return {k:v for g in ['core',f'row{n}',opt,sink] for k,v in groups.get(g,{}).items()}
def check(parts):
 errors=[]
 for i,(key,s) in enumerate(parts.items()):
  for key2,q in list(parts.items())[:i]:
   a,b=B[key],B[key2]
   if min(np.minimum(a[3:],b[3:])-np.maximum(a[:3],b[:3]))<1e-5:continue
   pair=tuple(sorted([key,key2]))
   if pair not in cache:
    cache[pair]=vol(BRepAlgoAPI_Common(s,q).Shape())
   if cache[pair]>1e-5:errors.append((pair,round(cache[pair],4)))
 return errors
cache={};errors=set()
for k in ['rod8','pcx','ellipse','bare']:
 for n in range(4,9):
  for mode in ['duct','passive','large']:
   errors.update(check(choose(n,k,mode)))
 step('B01_'+k,compound(choose(6,k).values()))
step('B01_ducted_rod',compound(choose(6,'rod8','duct').values()))
def pair(s):
 return compound([station(s,i) for i in [-1,1]]+list(groups['mount'].values()))
# Check mount against both bars, including the duct ends and cable overmould.
mount=dict(groups['mount'])
mount['rail_reference']=box(-100,0,12,18,80,16)
B['rail_reference']=bounds(mount['rail_reference'])
for i in [-1,1]:
 for k,v in {**choose(),**groups['large'],**groups['duct']}.items():
  name='station_'+str(i)+'_'+k
  B[name]=bounds(station(v,i))
  errors.update(check({**mount,name:station(v,i)}))
for mode in ['passive','large','duct']:
 unit=compound(choose(sink=mode).values())
 assert vol(BRepAlgoAPI_Common(station(unit,1),station(unit,-1)).Shape())<1e-5
assert not errors,errors
step('B01_twin',pair(compound(choose().values())))
# NIR has the same keeper and no glass or loose perimeter seals.
def nir(n=6,opt='rod8',sink='passive'):
 return {k:v for k,v in choose(n,opt,sink).items() if not k.startswith(('edge_pad','06_ZWB2'))}
step('NIR_twin',pair(compound(nir().values())))
step('NIR_ducted_rod',compound(nir(sink='duct').values()))
step('B01_both_heads',compound([pair(compound(choose().values())),shift(pair(compound(nir().values())),y=160)]))
print('Checks:',len(cache),'pairs, issues',list(errors)[:20],flush=True)
rd=STEPControl_Reader()
assert rd.ReadFile(str(out/'B01_twin.step'))==IFSelect_RetDone
rd.TransferRoots()
assert BRepCheck_Analyzer(rd.OneShape()).IsValid()
for project in ['NIR_twin','B01_both_heads']:
 rd=STEPControl_Reader()
 assert rd.ReadFile(str(out/(project+'.step')))==IFSelect_RetDone
 rd.TransferRoots()
 assert BRepCheck_Analyzer(rd.OneShape()).IsValid()
# Derive display triangles directly from the exact STEP solids.
def mesh(k,s):
 path='work/meshes/'+k+'.stl'
 BRepMesh_IncrementalMesh(s,.035,False,.16,False).Perform()
 wr=StlAPI_Writer();wr.ASCIIMode=False;wr.Write(s,path)
 m=trimesh.load(path,force='mesh')
 m.visual=trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(name=labels[k],baseColorFactor=list(bytes.fromhex(colors[labels[k]]))+[255],metallicFactor=.64 if labels[k] in ('ink','steel','graphite','alu','gold','mirror') else .04,roughnessFactor=.32))
 return m
colors=dict(ink='151D26',graphite='344050',alu='35404B',steel='B5C0CB',tim='9EADC1',lens='85CDF3',filter='6B32A7',mirror='D6DEEB',red='DC6237',board='26524E',die='B9A0F0',white='EEE7CF',gold='C99B42',rubber='14181D',seal='298C85')
sc=trimesh.Scene();mapgroup={}
for g,part in groups.items():
 for k,s in part.items():
  sc.add_geometry(mesh(k,s),node_name=k,geom_name=k)
  mapgroup[k]=g
sc.export(str(web/'bar.glb'))
(web/'groups.json').write_text(json.dumps(mapgroup))
for opt in ['rod8','ellipse','bare','pcx']:
 s=trimesh.Scene()
 for k in choose(6,opt):s.add_geometry(sc.geometry[k].copy(),node_name=k,geom_name=k)
 s.export(str(out/(opt+'.glb')))
(O/'checks.json').write_text(json.dumps(dict(combinations=60,pairs=len(cache),overlaps=list(errors),reimport='PASS',units='mm',extents={k:B[k].round(5).tolist() for k in B}),indent=1))
print('End CAD',flush=True)
if errors:sys.exit(2)
