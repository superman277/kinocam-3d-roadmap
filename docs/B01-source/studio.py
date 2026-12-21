import bpy,math,sys,json
from mathutils import Vector
from pathlib import Path
src=Path('work/KinoRevB/bar/assets').resolve()
O=Path('outputs/KinoCam-B01').resolve()
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
bpy.ops.import_scene.gltf(filepath=str(src/'bar.glb'))
parts=json.loads((src/'groups.json').read_text())
print('objects',len(sc.objects),[o.name for o in sc.objects][:6],flush=True)
def mat(name,rgb,m=0,r=.38):
 x=bpy.data.materials.new(name);x.use_nodes=True;n=x.node_tree.nodes.get('Principled BSDF')
 for k,v in [('Base Color',(*rgb,1)),('Roughness',r),('Metallic',m)]:n.inputs[k].default_value=v
 return x
pal={'alu':mat('anodized graphite',(.057,.074,.102),.78,.34),'graphite':mat('slate',(.069,.089,.125),.77,.27),'ink':mat('onyx',(.021,.027,.043),.66,.3),'steel':mat('socket',(.35,.38,.43),.86,.24),'filter':mat('ZWB2',(.09,.016,.25),.28,.14),'white':mat('ceramic',(.79,.81,.82)),'lens':mat('silica',(.67,.89,1),.01,.066),'die':mat('nitride',(.65,.39,.98),.16,.19),'board':mat('green',(.017,.136,.11),.26),'red':mat('warm',(.85,.082,.021)),'seal':mat('elastomer',(.02,.33,.31),.04,.45),'gold':mat('bezel',(.87,.41,.098),.82,.22)}
n=pal['lens'].node_tree.nodes.get('Principled BSDF')
n.inputs['Transmission Weight'].default_value=.84;n.inputs['IOR'].default_value=1.475
objs=[];mount=[]
for o in list(sc.objects):
 if o.type!='MESH':continue
 k=o.name; group=parts.get(k)
 if not group:group=parts[o.data.name];k=o.data.name
 if group=='mount':
  mount.append(o);o.hide_render=True;continue
 if group not in ('core','rod8','passive','row6'):o.hide_render=True;continue
 pos=o.matrix_world.copy()
 o.parent=None;o.matrix_world=pos
 m=o.data.materials[0].name.split('.')[0]
 if m in pal:o.data.materials[0]=pal[m]
 if m in ('ink','alu','graphite','steel'):
  b=o.modifiers.new('Edge break','BEVEL');b.width=.14 if m!='steel' else .05;b.segments=3;b.limit_method='ANGLE';b.angle_limit=.62
  o.modifiers.new('Normals','WEIGHTED_NORMAL')
 objs.append((o,k,group))
# glTF was authored using XYZ engineering axes in mm. Blender maps (x,y,z) to (x,-z,y).
print([(o.name,tuple(round(q,1) for q in o.dimensions)) for o,_,_ in objs if 'sink_' in o.name])
bpy.ops.mesh.primitive_cylinder_add(vertices=48,radius=2.1,depth=21,location=(-54.5,-.58,0),rotation=(0,math.pi/2,0))
bpy.context.object.data.materials.append(mat('jacket',(.01,.014,.025),.02,.52))
objs.append((bpy.context.object,'tail-jacket','core'))
for j in range(5):
 bpy.ops.mesh.primitive_cylinder_add(vertices=32,radius=2.56-j*.09,depth=.7,location=(-44.4-j*1.1,-.58,0),rotation=(0,math.pi/2,0))
 bpy.context.object.data.materials.append(pal['ink'])
 objs.append((bpy.context.object,'tail-rib','core'))
def mark(label,x,y,z,size,color,rx=0):
 bpy.ops.object.text_add(location=(x,y,z),rotation=(rx,0,math.pi));o=bpy.context.object;o.data.body=label;o.data.align_x='CENTER';o.data.align_y='CENTER';o.data.size=size;o.data.extrude=.01;o.data.materials.append(color)
 return o
mark('KinoCam      /      U V    3 6 5',0,-9.6,16.018,2.7,pal['white'])
mark('B 0 1    +',28,-9.55,16.018,1.9,pal['red'])
def orient(o,aim):o.rotation_euler=(Vector(aim)-o.location).to_track_quat('-Z','Y').to_euler()
def lamp(name,power,xyz,w,h,rgb):
 l=bpy.data.lights.new(name,'AREA');l.energy=power;l.shape='RECTANGLE';l.size=w;l.size_y=h;l.color=rgb
 o=bpy.data.objects.new(name,l);sc.collection.objects.link(o);o.location=xyz;orient(o,(0,0,0))
for i,(xyz,pow,w,h,c) in enumerate([((-45,42,110),156000,120,54,(.93,.97,1)),((58,-95,50),225000,120,28,(.67,.82,1)),((-88,5,14),68000,80,10,(.69,.87,1)),((20,90,-18),98000,102,40,(1,.86,.75))]):lamp(str(i),pow,xyz,w,h,c)
cam=bpy.data.cameras.new('Studio');cam.type='ORTHO';cam.ortho_scale=142;cam.clip_end=1600
o=bpy.data.objects.new('View',cam);sc.collection.objects.link(o);sc.camera=o
o.location=(100,164,92);orient(o,(-7,-15,0))
bpy.ops.mesh.primitive_plane_add(size=2000,location=(0,0,-16.2));bpy.context.object.data.materials.append(mat('studio',(.09,.119,.155),0,.6))
sc.world=bpy.data.worlds.new('studio');sc.world.color=(.32,.37,.45)
sc.render.engine='CYCLES';sc.cycles.samples=18;sc.cycles.use_denoising=True;sc.cycles.max_bounces=6
sc.render.resolution_x=1440;sc.render.resolution_y=920;sc.render.resolution_percentage=100
sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast'
for name in ['Assembled','Service']:
 if name=='Service':
  for a,k,g in objs:
   if k.startswith(('12_','08_')):a.location.y-=19
   elif g=='rod8':a.location.y+=42
   elif k.startswith(('06_','edge_pad')):a.location.y+=21
   elif k.startswith(('07_','core_Hex0','core_Hex1','core_Hex2','core_Hex3','core_Hex8','core_Hex9')):a.location.y+=29
   elif k.startswith(('04_','05_','tail','rear_seal')):a.location.y+=10
  for a in sc.objects:
   if a.type=='FONT':a.location.y-=19
  o.location=(85,77,215);orient(o,(0,0,0));cam.ortho_scale=217
 sc.render.filepath=str(O/(name+'.png'));bpy.ops.render.render(write_still=True)
# The bracket and the rail use station coordinates. Use Blender Z up for this view.
from mathutils import Matrix
for a in list(sc.objects):
 if a.type=='FONT' or a.name=='Plane':a.hide_render=True
rot=lambda deg:Matrix.Rotation(math.radians(deg),4,'X')
for a,k,g in objs:
 if k.startswith('tail-'):
  a.hide_render=True
  continue
 a.location.y-=(-19 if k.startswith(('12_','08_')) else 42 if g=='rod8' else 21 if k.startswith(('06_','edge_pad')) else 29 if k.startswith(('07_','core_Hex0','core_Hex1','core_Hex2','core_Hex3','core_Hex8','core_Hex9')) else 10 if k.startswith(('04_','05_','tail','rear_seal')) else 0)
bpy.context.view_layer.update()
for a,k,g in objs:
 if a.hide_render:continue
 b=a.copy();sc.collection.objects.link(b)
 m=Matrix.Translation((0,0,34))@rot(-90)@a.matrix_world
 a.matrix_world=rot(-35)@m;b.matrix_world=rot(35)@m
for a in mount:
 a.hide_render=False;a.matrix_world=rot(-90)@a.matrix_world
 a.data.materials[0]=mat('clamp',(.11,.25,.32),.58,.29) if a.name.startswith(('13_','14_')) else pal['steel']
bpy.ops.mesh.primitive_cube_add(size=1,location=(-100,0,20))
rail=bpy.context.object;rail.dimensions=(18,117,16)
rail.data.materials.append(mat('rail',(.22,.27,.34),.6,.33))
bpy.ops.mesh.primitive_plane_add(size=2000,location=(0,0,0))
bpy.context.object.data.materials.append(bpy.data.materials['studio'])
o.location=(-188,-248,171);orient(o,(-44,0,38));cam.ortho_scale=213
sc.render.filepath=str(O/'Mount.png');bpy.ops.render.render(write_still=True)
