"""KinoCam. Optical pin and cylinder transport at 365 nm. Dimensions in mm.
Run with CuPy on CUDA, or NumPy with GPU=0. Powers normalized to one bar.
X runs along the row. u is transverse. w is distance towards the target.
"""
import os
import numpy as np
if os.getenv('GPU','1')=='1':
    import cupy as xp
    cpu=xp.asnumpy
else:
    xp=np
    cpu=np.asarray
def newray(n=6,t=1,g=3.2,N=2**19,seed=42,span=44,mode='bridge',tau=.83,em=1.,m=1.,dx=.5,dz=.25,heat=False,offset=0.,face=2.65,rad=4.,positions=None,lines=None):
    # deterministic common pseudo-random numbers for comparative trials
    rng=xp.random.RandomState(seed)
    def rand():return rng.random_sample(N).astype('f')
    source=xp.minimum((rand()*n).astype('i'),n-1)
    legacy=mode.startswith('old')
    if positions is not None:
        assert len(positions)==n
        x=xp.asarray(positions,dtype='f')[source]+(rand()-.5)*em
    else:
        x=(source.astype('f')-(n-1)/2)*(51/n if legacy else span/max(1,n-1))+(rand()-.5)*em
    u=(rand()-.5)*em
    b=rand()**(1/(m+1)); p=rand()*(2*np.pi); s=xp.sqrt(1-b*b)
    a=s*xp.cos(p);c=s*xp.sin(p) # x,u,w directions = a,c,b
    z=.6 if legacy else face-t
    after=(mode=='after')
    if after:z=0
    samples=[]
    def record(x,u,w):
        if lines is not None:samples.append(xp.stack([x[:8192],u[:8192],xp.broadcast_to(xp.asarray(w),x.shape)[:8192]],axis=1))
    record(x,u,0.)
    x+=a*z/b; u+=c*z/b
    if not after:record(x,u,z)
    # legacy approximation neglects the slot and the finite glass length
    mask=(xp.abs(u)<=6) if legacy else ((xp.abs(u)<=2.75)&(xp.abs(x)<=25))
    def F(ci,n1,n2):
        ct=xp.sqrt(xp.maximum(0,1-(n1/n2)**2*(1-ci*ci)))
        tr=1-0.5*(((n1*ci-n2*ct)/(n1*ci+n2*ct+1e-20))**2+((n1*ct-n2*ci)/(n1*ct+n2*ci+1e-20))**2)
        return ct,xp.where(ct>0,tr,0)
    if after:
        # A separate downstream design has no intervening glass.
        original_t=t
        t=0
    nf=1.54 if not after else 1.0
    ct,T=F(b,1,nf)
    q=mask*T
    d=t/ct
    ax=a/nf;cx=c/nf
    if not legacy:
        d=xp.minimum(d,(25-xp.sign(ax)*x)/(xp.abs(ax)+1e-20))
        d=xp.maximum(0,xp.minimum(d,(6-xp.sign(cx)*u)/(xp.abs(cx)+1e-20)))
    trans=tau**d
    fp=float(xp.mean((1-trans)*q))
    vol=None
    if heat and not after:
        nx,nu,nz=[round(y) for y in (50/dx,12/dx,t/dz)]
        vol=np.empty((nz,nu,nx))
        for j in range(nz):
            h=xp.minimum(j*dz/ct,d); k=xp.minimum((j+1)*dz/ct,d)
            ix=xp.clip(xp.floor((x+ax*((h+k)*.5)+25)/dx).astype('i'),0,nx-1)
            iu=xp.clip(xp.floor((u+cx*((h+k)*.5)+6)/dx).astype('i'),0,nu-1)
            vol[j]=cpu(xp.bincount(ix+iu*nx,weights=q*(tau**h-tau**k),minlength=nx*nu)).reshape(nu,nx)/N
        vol=(vol+vol[:,:,::-1]+vol[:,::-1,:]+vol[:,::-1,::-1])/4
        assert abs(vol.sum()-fp)<5e-5
    x+=ax*d; u+=cx*d; w=z+t
    if not after:record(x,u,w)
    q*=T*trans
    if not legacy:q*=((d>=t/ct-1e-5)&(xp.abs(x)<=24.5)&(xp.abs(u)<=4.4))
    else:q*=xp.abs(u)<=6
    # ray-circle intersection, then vector Snell at entry and exit
    y=u-offset; wc=g+rad; v=w-wc
    A=b*b+c*c; B=y*c+v*b; D=B*B-A*(y*y+v*v-rad*rad)
    step=(-B-xp.sqrt(xp.maximum(D,0)))/xp.maximum(A,1.e-14)
    q*=(D>0)&(step>=-1e-5)
    if not legacy:
        cut=xp.minimum(step,(5.2-w)/b)
        q*=(xp.abs(u+c*cut)<4.4)&(xp.abs(x+a*step)<24.5)
    x+=a*step; y+=c*step; v+=b*step
    record(x,y+offset,v+wc)
    def bend(a,c,b,y,v,n1,n2,side):
        ny,nw=side*y/rad,side*v/rad
        ci=xp.clip(-c*ny-b*nw,0,1);ct,T=F(ci,n1,n2)
        f=n1/n2; k=f*ci-ct
        return f*a,f*c+k*ny,f*b+k*nw,T
    nr=1.4746
    a,c,b,T=bend(a,c,b,y,v,1,nr,1)
    q*=T
    D=xp.clip(-2*(y*c+v*b)/xp.maximum(1e-10,b*b+c*c),0,100)
    x+=D*a;y+=D*c;v+=D*b
    q*=.999**(D/10)
    a,c,b,T=bend(a,c,b,y,v,nr,1,-1)
    q*=T
    if not legacy:
        q*=(xp.abs(x)<24.5)
        out=xp.maximum(0,(12.6-wc-v)/xp.maximum(b,.00001))
        q*=xp.abs(x+out*a)<24.5
    q*=b>0
    record(x,y+offset,v+wc)
    if after:
        # 12 mm glass behind a 9 mm wide black entrance & exit stop
        t=original_t
        u=y+offset; w=v+wc
        dist=(wc+rad+1.-w)/xp.maximum(b,.0001)
        x+=dist*a; u+=dist*c
        q*=(xp.abs(u)<=4.5)&(xp.abs(x)<24.5)
        record(x,u,wc+rad+1.)
        ct,T=F(xp.clip(b,0,1),1,1.54);q*=T
        d=t/ct;ax=a/1.54;cx=c/1.54
        d=xp.maximum(0,xp.minimum(d,(25-xp.sign(ax)*x)/(xp.abs(ax)+1e-20)))
        d=xp.maximum(0,xp.minimum(d,(6-xp.sign(cx)*u)/(xp.abs(cx)+1e-20)))
        fp=float(xp.mean((1-tau**d)*q))
        if heat:
            nx,nu,nz=[round(r) for r in (50/dx,12/dx,t/dz)]
            vol=np.empty((nz,nu,nx))
            for j in range(nz):
                h=xp.minimum(j*dz/ct,d); k=xp.minimum((j+1)*dz/ct,d)
                ix=xp.floor(xp.clip((x+ax*((h+k)*.5)+25)/dx,0,nx-1)).astype('i')
                iu=xp.floor(xp.clip((u+cx*((h+k)*.5)+6)/dx,0,nu-1)).astype('i')
                vol[j]=cpu(xp.bincount(ix+iu*nx,weights=q*(tau**h-tau**k),minlength=nx*nu)).reshape(nu,nx)/N
            vol=(vol+vol[:,:,::-1]+vol[:,::-1,:]+vol[:,::-1,::-1])/4
            assert abs(vol.sum()-fp)<5e-5
        x+=d*ax
        y=u+d*cx-offset
        q*=T*tau**d*((xp.abs(y+offset)<4.5)&(xp.abs(x)<24.5)&(d>=t/ct-1e-5))
        v=xp.full_like(b,rad+1+t)
        record(x,y+offset,v+wc)
    keep=q>0
    if lines is not None:
        idx=xp.flatnonzero(keep[:8192])[:480]
        lines.extend([cpu(z[idx]) for z in samples])
        lines.append(cpu(xp.stack([a[idx],c[idx],b[idx]],axis=1)))
    return tuple(arr[keep] for arr in (x,y+offset,v+wc,a,c,b,q)),fp,vol,N,mode

def target(rays,L=33,h=0,deg=35,mapout=False):
    (x,u,w,a,c,b,q),fp,vol,N,mode=rays
    si=np.sin(np.deg2rad(deg)).item();co=np.cos(np.deg2rad(deg)).item()
    den=b*co+c*si; z=(L-w)*co-u*si
    dist=(z-h)/xp.maximum(den,1e-8)
    X=x+dist*a; Y=(L-w-dist*b)*si+(u+dist*c)*co
    wt=q*((den>0)&(dist>0))
    if mode=='oldIdeal' or mode=='oldFinite':
        # optimistic truncation: fold through a continuous mirror to Z=6,
        # ignore the bore & missing mirror area. Below the lip, rays are free.
        d=dist if mode=='oldIdeal' else xp.clip((z-6)/xp.maximum(den,1e-8),0,dist)
        hi=x+a*d
        k=xp.floor((hi+25.5)/51)
        sign=1-2*(k%2)
        X=(hi-k*51+a*(dist-d))*sign;wt*=.88**xp.abs(k)
    elif mode=='oldBlack':wt*=(xp.abs(x)<25.5)
    X=xp.clip(X,-1e5,1e5);Y=xp.clip(Y,-1e5,1e5)
    line=(xp.abs(X)<25)&(xp.abs(Y)<2)
    ix=xp.clip(xp.floor(X+25).astype('i'),0,49)
    prof=cpu(xp.bincount(ix,weights=wt*line,minlength=50))/N
    prof=.5*(prof+prof[::-1])
    across=cpu(xp.bincount(xp.clip(xp.floor(Y*8+96).astype('i'),0,191),weights=wt*((xp.abs(X)<25)&(xp.abs(Y)<12)),minlength=192))/N
    across=.5*(across+across[::-1]); js=np.where(across>=.5*across.max())[0]
    def uni(f):return f.min()/max(1e-12,f.max())
    result=dict(eta=prof.sum(),eta05=across[94:98].sum(),u46=uni(prof[2:-2]),u50=uni(prof),width=(js[-1]-js[0]+1)/8,exit=float(wt.sum())/N,absorb=fp,mid=across[95:97].mean()/across.max())
    if mapout:
        im=cpu(xp.histogram2d(X,Y,bins=(128,96),range=((-32,32),(-12,12)),weights=wt)[0])/N
        im=(im+im[::-1]+im[:,::-1]+im[::-1,::-1])*.25
        assert abs(im[14:114,40:56].sum()-prof.sum())<.0002
        return result,prof,across,im
    return result
if __name__=='__main__':
    if xp!=np:print(xp.cuda.runtime.getDeviceProperties(0)['name'])
    for mode in ('oldIdeal','oldFinite','oldBlack','bridge'):
        for t in (1,2):
            r=newray(mode=mode,g=3 if mode!='bridge' else 3.2,t=t,heat=True)
            print(mode,t,target(r,23 if mode!='bridge' else 33,mapout=True)[0])


