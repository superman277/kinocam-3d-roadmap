"""Local CUDA model for the two-bar KinoCam head."""
import os,time
from pathlib import Path
os.environ['GPU']='1'
os.environ.setdefault('CUPY_CACHE_DIR',str(Path(__file__).parent.resolve()/'cuda_cache'))
import numpy as np
from mesh import build
from trace import newray,target,xp as cp
from functools import lru_cache

default=dict(n=8,I=.35,Ta=35.,sink='cut',layout='uniform',t=2,position='before',g=3.2,face=2.65,L=33.,deg=35.,h=0.,
    depth=50.,base=10.,height=30.,fins=21,thick=2.,inset=17.,R=1.42,span=200.,gp=3.5,
    mount='center',land=7.,gap=.08,air=9.,bolt=.01,tim=2.5,glassK=1.,rc=.0005,back=600.,
    fine=False,lambert=1.,em=1.,tau=.83,offset=0.,rjs=5.7,rb=2.5,flux=1.,dv=0.,rays=19)
ranges=dict(n=(4,8),I=(.1,1.),Ta=(10,50),t=(1,2),g=(2.8,6),face=(2.1,4.5),L=(20,120),deg=(15,65),h=(-5,5),
    depth=(32,105),base=(4,18),height=(8,70),fins=(4,32),thick=(.8,4),inset=(12,50),R=(.25,8),span=(50,2000),
    gp=(1,9),land=(.5,12),gap=(.02,.8),air=(2,100),bolt=(.001,.08),tim=(.5,10),glassK=(.5,2),rc=(.0001,.004),back=(1,1500),
    lambert=(.6,2.),em=(.5,2.),tau=(.5,.98),offset=(-.4,.4),rjs=(3.9,5.7),rb=(.5,10),flux=(.65,1.3),dv=(-.3,.35),rays=(17,21))
def config(a):
    d=default.copy()
    for k in ranges:
        if k not in a:continue
        lo,hi=ranges[k]; v=float(a[k])
        if not lo<=v<=hi:raise ValueError(f'{k} must be in [{lo}, {hi}]')
        d[k]=int(v) if k in ('n','t','fins','rays') else v
    for k,options in dict(sink=['cut','wide','compact','eff','custom'],layout=['uniform','edge'],position=['before','after'],mount=['center','lands','gap','full']).items():
        if k in a:
            if a[k] not in options:raise ValueError('Check '+k)
            d[k]=a[k]
    d['fine']=bool(a.get('fine',False))
    if d['sink']!='eff':
        if d['span']>300 or d['span']<72:raise ValueError('Rear plate needs a span of 72 to 300 mm.')
        if d['inset']>d['depth']-12 or d['fins']*d['thick']>=d['span']*.9:raise ValueError('Invalid plate offset or fin spacing.')
    if d['position']=='before' and d['g']-d['face']<.10-1e-8:raise ValueError('Rod is too close to the glass. Allow at least 0.1 mm nominal.')
    n=d['n']
    d['xs']=list(np.linspace(-22,22,n)) if d['layout']=='uniform' else {4:[-20.5,-14,14,20.5],5:[-22,-15.5,0,15.5,22],6:[-21,-16,-11,11,16,21],7:[-22,-17,-12,0,12,17,22],8:[-22,-17,-12,-7,7,12,17,22]}[n]
    return d

def device():
    return cp.cuda.runtime.getDeviceProperties(0)['name'].decode()

def optical(d):
    lines=[]
    n=d['n'];L=d['L'];h=d['h'];deg=d['deg']
    r=newray(n=n,t=d['t'],g=d['g'],face=d['face'],positions=d['xs'],mode='after' if d['position']=='after' else 'bridge',
        seed=2477,N=2**d['rays'],dx=.5,dz=.25,heat=True,tau=d['tau'],m=d['lambert'],em=d['em'],offset=d['offset'],lines=lines)
    res,along,across,im=target(r,L=L,h=h,deg=deg,mapout=True)
    heights=[target(r,L=L,h=hh,deg=deg)['eta'] for hh in [-2.5,-1,0,1,2.5]]
    st,ct=np.sin(np.deg2rad(deg)),np.cos(np.deg2rad(deg))
    x,u,w=lines[-2].T;a,c,b=lines.pop().T
    dist=((L-w)*ct-u*st-h)/np.maximum(.00001,b*ct+c*st)
    keep=(dist>0)&(dist<200)&(abs(x+a*dist)<66)
    lines.append(np.stack([x+a*dist,u+c*dist,w+b*dist],1))
    paths=np.stack(lines,axis=1)[keep][:190]
    # Fold symmetrically at x=0. Preserve energy for a laterally shifted rod.
    q=r[2][:,:,50:]
    f=1 if d['fine'] else 2
    q=q.reshape(d['t']*2,2,12,2,50//f,f).sum(axis=(1,3,5)).transpose(2,1,0)
    return dict(**{k:float(v) for k,v in res.items()},heights=heights,along=along,across=across,im=im,paths=paths),q

class Spectrum:
    def __init__(self,m):
        # Symmetric mass scaling of C dT/dt + K T = Q.
        self.m=m
        if len(m.items)>6400:raise ValueError('Use normal resolution, or shorten the sink.')
        self.inv=1/cp.sqrt(cp.asarray(m.vol))
        a=m.K.tocoo()
        A=cp.zeros(m.K.shape,dtype=cp.float64,order='F')
        A[cp.asarray(a.row),cp.asarray(a.col)]=cp.asarray(a.data)
        A*=self.inv[None,:];A*=self.inv[:,None]
        eig,vec=cp.linalg.eigh(A)
        if float(eig[0])<=0:raise RuntimeError('Invalid conductance network')
        self.e=eig
        self.V=vec*self.inv[:,None]

spectrum=None
lastkey=None
def getbasis(d):
    global spectrum,lastkey
    key=tuple(d[k] for k in 'sink span depth base height fins thick inset R gp gap land mount tim air bolt t face position g glassK rc back fine n layout'.split())
    if lastkey!=key:
        spectrum=None;lastkey=None
        cp.get_default_memory_pool().free_all_blocks()
        spectrum=Spectrum(build(d));lastkey=key
    return spectrum

def solve(d,op,q):
    spec=getbasis(d)
    m=spec.m;e=spec.e;V=spec.V
    nodes=len(m.items);ns=len(m.spread)
    # First ns columns deposit nonradiative heat into the Al board.
    # Distributed UV deposition is normalized to all emitted watts per full bar.
    P=np.zeros((nodes,ns+1));sp=np.zeros((nodes,ns))
    for k,(idx,w,f) in enumerate(m.spread):
        P[idx,k]=w*f;sp[idx,k]=w
    P[m.glass.ravel(),-1]=q.ravel()
    rest=1-op['exit']-q.sum()*2
    assert rest>=0
    rod=min(.0004,rest)
    P[m.rod,-1]=rod*.5/len(m.rod)
    # Captured stray UV is conservatively retained, shared over both rails and the board.
    for rail in m.holders:P[rail.ravel(),-1]+=(rest-rod)*.5*.4/rail.size
    P[m.board.ravel(),-1]+=(rest-rod)*.5*.2/m.board.size
    I=d['I'];Ta=d['Ta'];rb=d['rb'];rj=d['rjs'];n=d['n']
    B=V.T@cp.asarray(P)
    sensors=cp.asarray(sp.T)@V
    J=cp.asarray([z[2]*2 for z in m.spread])
    def power(ts):
        delta=cp.clip(ts,25.,85.)-25
        pel=I*(3.35+.5*I-.002*delta+d['dv'])
        rad=1.45*I**.96*(1-.0025*delta)*d['flux']
        return pel,cp.concatenate([pel-rad,cp.array([0.])])
    def loads(ts):
        pel,F=power(ts)
        F[-1]=J@(pel-F[:-1])
        return pel,F
    # Exact steady response, iterating the LED operating point.
    steady=B/e[:,None]
    rth=sensors@steady
    ts=cp.full(ns,float(Ta))
    for _ in range(18):
        pe,F=loads(ts)
        ts=Ta+rth@F+rb*F[:-1]
    pe,F=loads(ts);equil=steady@F
    y=V@equil
    residual=np.max(abs(m.K@cp.asnumpy(y)-P@cp.asnumpy(F)))
    # Exact exponential propagation for piecewise constant heat, with explicit
    # updates to the electrical/optical load at each interval.
    times=np.unique(np.r_[0,.1,.25,.5,1,2,4,6,8,10,15,20,30,45,60,90,np.arange(120,721,30),np.arange(780,3601,60),np.arange(3720,7201,120)])
    expo=cp.exp(-e[:,None]*cp.asarray(np.diff(times))[None,:])
    modes=cp.zeros((len(e),len(times)+1))
    states=cp.empty((len(times)+1,ns*2+2))
    tss=cp.full(ns,float(Ta))
    for j in range(len(times)):
        if j:
            v=expo[:,j-1];modes[:,j]=v*modes[:,j-1]+(1-v)*(steady@f0)
        base=Ta+sensors@modes[:,j]
        for _ in range(3):
            p0,f0=loads(tss);tss=base+rb*f0[:-1]
        states[j,:ns]=tss
        states[j,ns:ns*2]=tss+rj*p0
        states[j,-2]=J@p0;states[j,-1]=f0[-1]
    modes[:,-1]=equil
    states[-1,:ns]=ts;states[-1,ns:ns*2]=ts+rj*pe
    states[-1,-2]=J@pe;states[-1,-1]=F[-1]
    values=cp.asnumpy((V@modes).T)+Ta
    metrics=cp.asnumpy(states)
    def maxes(idx):return values[:,np.ravel(idx)].max(axis=1)
    pj=metrics[:,-2];uv=metrics[:,-1];heat=pj-uv*op['exit']
    energy=(values[-1]-Ta)@m.loss*2
    if residual>1.e-5 or abs(heat[-1]-energy)>.0002:raise RuntimeError('Energy balance failed')
    links=np.array(m.links)
    flow=links[:,2]*(values[-1,links[:,0].astype(int)]-values[-1,links[:,1].astype(int)])
    drop=np.sum(flow**2/links[:,2])/max(1e-10,flow.sum())
    hist=np.stack([np.r_[times,-1],maxes(m.sinkids),maxes(m.board),maxes(m.glass),metrics[:,:ns].max(1),metrics[:,ns:2*ns].max(1),metrics[:,2*ns-1],pj,uv,heat,maxes(np.array(m.holders))],axis=1)
    return m,values,hist,metrics,dict(nodes=nodes,energyError=abs(heat[-1]-energy),maxResidual=residual,
        interfaceDrop=drop,contact=m.contact,fasteners=m.cfast,gcontact=m.gcontact,modeMin=float(e[0]))
def simulate(a):
    d=config(a)
    start=time.perf_counter()
    op,q=optical(d);t1=time.perf_counter()
    m,values,hist,metrics,info=solve(d,op,q)
    info.update(opticsSec=t1-start,heatSec=time.perf_counter()-t1,device=device())
    return d,op,m,values,hist,metrics,info
if __name__=='__main__':
    for opt in [{},{'I':.5},{'sink':'eff','span':300,'L':70,'I':1.}]:
        d,op,m,values,hist,metrics,info=simulate(opt)
        print(d['sink'],op['eta'],info,hist[-1],flush=True)

