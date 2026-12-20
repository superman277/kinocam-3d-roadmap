"""Half-model spatial finite volumes in mm. Positive w points at the flour."""
from math import ceil, sqrt
from functools import lru_cache
import numpy as np
from section import section
from PIL import Image,ImageDraw
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

def grid(a,b,d):
    return np.linspace(a,b,max(1,int(ceil((b-a)/d)))+1)
def mid(a):return (a[:-1]+a[1:])*.5
def overlaps(a,b):
    v=np.maximum(np.minimum(a[1:,None],b[None,1:])-np.maximum(a[:-1,None],b[None,:-1]),0)
    return [(i,j,v[i,j]) for i,j in zip(*np.where(v>1.e-7))]

class Model:
    def __init__(self):
        self.items=[];self.loss=[];self.vol=[];self.pairs=[];self.links=[]
    def node(self,tag,x,y,z,dx,dy,dz,volume=None):
        self.items.append((tag,x,y,z,dx,dy,dz))
        self.loss.append(0.)
        cap={1:2.43,2:2.45,3:2.39,4:2.0,5:1.62,6:2.43}
        self.vol.append(cap[tag]*.001*(volume if volume is not None else dx*dy*dz))
        return len(self.items)-1
    def link(self,i,j,g):
        if g>0 and i!=j:self.pairs.append((i,j,g))
    def block(self,tag,X,U,W,k):
        edges=[X,U,W];cent=list(map(mid,edges));ds=list(map(np.diff,edges))
        ids=np.empty(tuple(map(len,cent)),int)
        for key in np.ndindex(ids.shape):
            a,b,c=key; size=[d[l] for d,l in zip(ds,key)]
            ids[key]=self.node(tag,*(d[l] for d,l in zip(cent,key)),*size)
            for m in range(3):
                if key[m]==0:continue
                idx=list(key);idx[m]-=1
                self.link(ids[key],ids[tuple(idx)],.001*k*size[m-1]*size[m-2]/(.5*(size[m]+ds[m][idx[m]])))
        return ids,edges
    def join(self,A,B,ha,ia=-1,ib=0):
        a,(x,y,z)=A;b,(X,Y,Z)=B
        for i,j,dx in overlaps(x,X):
            for m,n,dy in overlaps(y,Y):
                self.link(a[i,m,ia],b[j,n,ib],ha*dx*dy*1e-6)
    def finish(self):
        self.items=np.array(self.items)
        self.vol=np.array(self.vol);self.loss=np.array(self.loss)
        i,j,g=np.asarray(self.pairs).T;i=i.astype(int);j=j.astype(int)
        n=len(self.items)
        co=coo_matrix((np.r_[-g,-g],(np.r_[i,j],np.r_[j,i])),shape=(n,n)).tocsr()
        cnt,labels=connected_components(co)
        if cnt!=1: raise RuntimeError(f'{cnt} disconnected solids')
        co.setdiag(self.loss-np.asarray(co.sum(axis=1)).ravel())
        self.K=co
        return self

@lru_cache(maxsize=1)
def proxy():
    # 0.1 mm raster pooled into cut cells. The photographed rails are not coplanar.
    head=section-[25.5,23.65]
    im=Image.new('L',(510,490))
    ImageDraw.Draw(im).polygon([tuple(np.rint(q*10).astype(int)) for q in section],fill=1)
    a=np.asarray(im).astype(bool)
    # Trim the small lip to a common hypothetical board datum only inside 24 mm.
    z,u=np.indices(a.shape);a[(abs(u-255)<120)&(z>=236)]=False
    q=34
    ids=(z//q)*15+u//q
    # Merge tiny fragments to their nearest electrically connected region.
    ix,inv=np.unique(ids[a],return_inverse=True)
    mask=np.full(a.shape,-1);mask[a]=inv
    area=np.bincount(inv)*.01;u0=(np.bincount(inv,(u[a]+.5)*.1)*.01/area)-25.5
    z0=np.bincount(inv,(z[a]+.5)*.1)*.01/area-23.65
    ns=len(area)
    def adjacency(a,b):
        sel=(a!=b)&(a>=0)&(b>=0)
        pairs,counts=np.unique(a[sel]*ns+b[sel],return_counts=True)
        return [(p//ns,p%ns,.1*c) for p,c in zip(pairs,counts)]
    links=adjacency(mask[:,:-1],mask[:,1:])+adjacency(mask[:-1],mask[1:])
    # External surface weights. Limit contribution from internal grooves.
    external=np.zeros(ns); air=~np.pad(a,1)
    for surround in (air[:-2,1:-1],air[2:,1:-1],air[1:-1,:-2],air[1:-1,2:]):
        weights=np.where((abs(u-255)>175)|(z<112),1.,.15)
        external+=np.bincount(inv,(weights*surround)[a],minlength=ns)
    return head,u0,z0,area,links,external/external.sum()

def build(d):
    m=Model();eff=d['sink']=='eff';t=d['t'];gap=d['gap'] if eff else 0.05
    # 1.6 mm board sheet with in-plane conduction.
    X=np.arange(0,37,2.);U=np.arange(-12,13,2.)
    pcb=m.block(2,X,U,np.array([-2.93,-1.33]),138)
    ib=pcb[0][:,:,0];m.board=ib;m.contact=0.;m.cfast=0
    m.gcontact=0.
    m.spread=[]
    for x in d['xs']:
        if x<-1e-6:continue
        p=np.maximum(0,(np.minimum(X[1:],x+2)-np.maximum(X[:-1],x-2)))[:,None]*np.maximum(0,(np.minimum(U[1:],2)-np.maximum(U[:-1],-2)))[None,:]
        p/=p.sum()
        m.spread.append((ib[p>0],p[p>0],.5 if abs(x)<1.e-6 else 1))
    m.effi=None
    def mount(v,j,h,area,contact):
        if contact:m.contact+=area*2;m.gcontact+=2*h*area*1e-6
        m.link(v,j,h*area*1e-6)
        m.links.append((v,j,h*area*1e-6))
    films=1/(.0008/138+gap*.001/d['tim'])
    if eff:
        head,y,z,areas,links,ext=proxy()
        m.effi=head.copy();m.effi[:,1]-=2.93+gap
        z=z-2.93-gap
        half=d['span']/2
        xe=list(np.linspace(0,min(half,36.),max(2,ceil(min(half,36.)/5)+1)))
        while xe[-1]<half-.001:
            step=max(8.,(xe[-1]-30)*.68)
            xe.append(min(half,xe[-1]+step))
        if len(xe)>21:xe=xe[:9]+list(36+np.geomspace(15,half-36,12))
        xe=np.array(xe)
        # Long rail segments are geometrically expanded beyond the active region.
        ids=[]
        for i,(x,dx) in enumerate(zip(mid(xe),np.diff(xe))):
            block=[]
            for j in range(len(areas)):
                it=m.node(6,x,y[j],z[j],dx,3.4,3.4,areas[j]*dx)
                block.append(it)
                m.loss[it]=ext[j]*d['gp']*dx*.001
                if i:m.link(it,ids[-1][j],.185*areas[j]/(x-mid(xe)[i-1]))
            for a,b,w in links:
                dist=max(1.,np.hypot(y[a]-y[b],z[a]-z[b]))
                m.link(block[a],block[b],.185*w*dx/dist)
            ids.append(block)
        ids=np.array(ids)
        m.eData=[xe.tolist(),ids.tolist(),y.tolist(),z.tolist()]
        # Primary central rib, then two outer lands. Exclude both nut-slot mouths.
        lands=[(-3.5,3.5),(-11.5,-8.),(6.7,8.2)]
        if d['mount']=='full':lands=[(-12,12)]
        if d['mount']=='gap':lands=[]
        if d['mount']=='center':lands=lands[:1]
        areaset=[]
        total=d['land'] if d['mount'] not in ['full','gap'] else 24.
        for a,b in lands:
            use=min(b-a,total); c=(b+a)/2
            if use>0:areaset.append([c-use/2,c+use/2])
            total-=use
        m.lands=areaset
        for i,j,dx in overlaps(X,xe):
            for k,uc in enumerate(mid(U)):
                # Project the thin board interface onto the nearest metal control volume.
                a=np.argmin((y-uc)**2+(z+2.93+gap)**2)
                dy=sum(max(0,min(U[k+1],b)-max(U[k],b0)) for b0,b in areaset)
                if dy>0:mount(ib[i,k],ids[j,a],films,dx*dy,True)
                if dy<2:mount(ib[i,k],ids[j,a],d['air'],dx*(2-dy),False)
        # Assumed paired screw stations, two longitudinal slot centre lines.
        for slot in [-5.,5.]:
            x0=min(19.,half-4)
            i=np.argmin(abs(mid(X)-x0));k=np.argmin(abs(mid(U)-slot))
            j=np.argmin(abs(mid(xe)-x0));a=np.argmin((y-slot)**2+(z+7)**2)
            gg=d['bolt']
            m.link(ib[i,k],ids[j,a],gg);m.links.append((ib[i,k],ids[j,a],gg));m.cfast+=2*gg
        m.sinkids=ids.ravel()
    else:
        span,depth,base,h,N,ft=d['span'],d['depth'],d['base'],d['height'],d['fins'],d['thick']
        inn=d['inset'];half=span/2
        sx=grid(0,half,6);su=grid(-inn,depth-inn,6)
        sw=np.linspace(-2.98-base,-2.98,3)
        slab=m.block(1,sx,su,sw,185)
        m.sinkids=slab[0].ravel()
        hb=1/(1/films+.00025*base/185)
        for i,j,dx in overlaps(X,sx):
            for k,l,dy in overlaps(U,su):mount(ib[i,k],slab[0][j,l,-1],hb,dx*dy,True)
        finX=np.linspace(-half+ft*.5,half-ft*.5,N)
        # Each fin has three height layers and follows the extrusion longitudinally.
        for x in finX:
            if x<-.00001:continue
            fin=m.block(1,np.array([max(0.,x-ft/2),x+ft/2]),su,np.linspace(sw[0]-h,sw[0],4),185.)
            m.join(fin,slab,185000/(base*.25+h/6))
            for j,du in enumerate(np.diff(su)):
                for w in range(3):
                    m.loss[fin[0][0,j,w]]=du*(h/3*2+(ft if not w else 0))*(.5 if x<.00001 else 1)
        for i,dx in enumerate(np.diff(sx)):
            for j,du in enumerate(np.diff(su)):
                m.loss[slab[0][i,j,0]]=dx*du*(1-N*ft/span)
        # Normalize the external conductances to a declared installed R, not zero contact.
        ma=np.array(m.loss)
        m.loss=list(ma*(.5/d['R']/ma.sum()))
    # Rows of clamping rails connect the glass margins to the PCB and sink.
    mx=np.linspace(0,30,11); mz=np.array([-1.33,2.65,5.2])
    face=d['face']; after=d['position']=='after'
    front=d['g']+9+t if after else face
    gs=.5 if d['fine'] else 1.
    gx=grid(0,25,gs); gu=grid(-6,6,1.); gz=np.linspace(front-t,front,int(t*2)+1)
    glass=m.block(4,gx,gu,gz,d['glassK']);m.glass=glass[0]
    m.holders=[]
    for sign in (-1,1):
        rail=m.block(3,mx,np.sort(sign*np.array([6.2,9.,12.])),mz,167.)
        m.holders.append(rail[0])
        m.join(pcb,rail,1/(.0008/138+.002/167+.0001))
        for i,j,l in overlaps(gx,mx):
            for k,u in enumerate(mid(gu)):
                strip=max(0,min(sign*u+.5,6.)-max(sign*u-.5,4.4))
                if strip>0:
                    path=.00025/d['glassK']+d['rc']+.004/167
                    if after:path+=.012/167
                    m.link(glass[0][i,k,-1],rail[0][j,0 if sign>0 else 1,1],strip*l*1e-6/path)
        if not after:
            for i,j,l in overlaps(gx,X):
                for k,kk,du in overlaps(gu,U):
                    u=mid(gu)[k]
                    strip=max(0,min(sign*u+.5,5.75)-max(sign*u-.5,2.75))
                    m.link(glass[0][i,k,0],ib[j,kk],strip*l*1e-6/(.00025/d['glassK']+1/d['back']))
    # A passive quartz cylinder coupled by the ears. Its absorption is very small.
    m.rod=[]
    for i,x in enumerate(mid(mx)):
        idx=m.node(5,x,0,d['g']+4,3,8,8,3*np.pi*16)
        m.rod.append(idx)
        if i:m.link(idx,idx-1,.00138*np.pi*16/3)
    for rail in m.holders:m.link(m.rod[-1],rail[-1,0,1],.008)
    return m.finish()

