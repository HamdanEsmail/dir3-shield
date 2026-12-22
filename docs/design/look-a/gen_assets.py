"""Seals (rosettes drawn from a record entry's hash), the security-paper pattern and the barcodes, as SVG files."""
import hashlib, json, math, os
OUT='/tmp/mock/assets/'
entries=[
 {"n":145,"at":"2026-12-22T09:30:02+04:00","what":"email cleared","ref":"um-rashid"},
 {"n":146,"at":"2026-12-22T09:41:07+04:00","what":"hidden order stopped","ref":"MP-7790"},
 {"n":147,"at":"2026-12-22T09:41:09+04:00","what":"invoice details cleared","ref":"MP-7790"},
 {"n":148,"at":"2026-12-22T09:41:15+04:00","what":"reply held","ref":"MP-7790"},
]
prev='0'*64; H={}
for e in entries:
    prev=hashlib.sha256((prev+json.dumps(e,sort_keys=True)).encode()).hexdigest(); H[e['n']]=prev
json.dump(H,open(OUT+'hashes.json','w'))
def wave(R,a,n,ph=0,step=None):
    # closed curve r = R(1 + a sin(n t)), as smooth cubic pieces (Catmull-Rom through 8 points a wave)
    N=n*8; pts=[]
    for i in range(N):
        t=2*math.pi*i/N; r=R*(1+a*math.sin(n*t+ph)); pts.append((r*math.cos(t),r*math.sin(t)))
    d=f'M{pts[0][0]:.2f} {pts[0][1]:.2f}'
    for i in range(N):
        p0,p1,p2,p3=pts[i-1],pts[i],pts[(i+1)%N],pts[(i+2)%N]
        c1=(p1[0]+(p2[0]-p0[0])/6,p1[1]+(p2[1]-p0[1])/6); c2=(p2[0]-(p3[0]-p1[0])/6,p2[1]-(p3[1]-p1[1])/6)
        d+=f'C{c1[0]:.2f} {c1[1]:.2f} {c2[0]:.2f} {c2[1]:.2f} {p2[0]:.2f} {p2[1]:.2f}'
    return d+'Z'
def rosette(h,ink,ink2,size=200,w=.55):
    b=bytes.fromhex(h); s=[]
    s.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200" width="{size}" height="{size}"><g fill="none" stroke-width="{w}" stroke-linejoin="round">')
    rings=[(74,.24,ink),(47,.30,ink2),(24,.40,ink)]
    for k,(R,a0,c) in enumerate(rings):
        q=b[k*4:k*4+4]
        n=(5+q[0]%9,4+q[0]%7,3+q[0]%4)[k]; a=a0*(.62+.38*q[1]/255); m=(15,14,10)[k]; spread=(.34+.4*q[2]/255)
        s.append(f'<g stroke="{c}"><path id="r{k}" d="{wave(R,a,n,q[3]/40)}"/>')
        for j in range(1,m): s.append(f'<use href="#r{k}" transform="rotate({360/n*spread*j/m:.3f})"/>')
        s.append('</g>')
    s.append(f'<circle r="97" stroke="{ink}" stroke-width="1.1"/>')
    s.append('</g></svg>')
    return ''.join(s)
for n,h in H.items():
    open(OUT+f'seal-{n}.svg','w').write(rosette(h,'#17274B','#3E7C86'))
# the security paper: braided sine families whose colour changes along the line, as in passports
def sine(W,A,k,ph,N=None):
    N=N or int(W/14); pts=[(W*i/N, A*math.sin(k*2*math.pi*i/N+ph)) for i in range(-1,N+2)]
    d=f'M{pts[1][0]:.1f} {pts[1][1]:.2f}'
    for i in range(1,len(pts)-2):
        p0,p1,p2,p3=pts[i-1],pts[i],pts[i+1],pts[i+2]
        c1=(p1[0]+(p2[0]-p0[0])/6,p1[1]+(p2[1]-p0[1])/6); c2=(p2[0]-(p3[0]-p1[0])/6,p2[1]-(p3[1]-p1[1])/6)
        d+=f'C{c1[0]:.1f} {c1[1]:.2f} {c2[0]:.1f} {c2[1]:.2f} {p2[0]:.1f} {p2[1]:.2f}'
    return d
def paper(W,Hh,name,rows,amp,k,lines,w=.6,op=1):
    s=[f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {Hh}" width="{W}" height="{Hh}" preserveAspectRatio="none"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="{W}" y2="0"><stop offset="0" stop-color="#5DA7A6"/><stop offset=".38" stop-color="#7C9BC4"/><stop offset=".7" stop-color="#C98BA4"/><stop offset="1" stop-color="#B9A766"/></linearGradient><path id="a" d="{sine(W,amp,k,0)}"/><path id="b" d="{sine(W,amp,k*1.5,1.1)}"/></defs><g fill="none" stroke="url(#g)" stroke-width="{w}" opacity="{op}" >']
    for r in range(rows):
        y=Hh*(r+.5)/rows
        for j in range(lines):
            f=-1+2*j/(lines-1)
            s.append(f'<g transform="translate(0 {y:.1f}) scale(1 {f:.3f})"><use href="#{"ab"[r%2]}" vector-effect="non-scaling-stroke"/></g>')
    s.append('</g></svg>')
    open(OUT+name,'w').write(''.join(s))
paper(760,84,'band.svg',1,40,7,27,.55)
paper(760,620,'ground.svg',7,52,5,13,.5,.42)
# barcodes for the second direction: bar widths are the hash's 4-bit parts
def bars(h,name,colour,W=150,Hh=34):
    x=0; u=[]; 
    for i,c in enumerate(h[:40]):
        v=int(c,16); bw=1+v%4; gap=1+(v>>2)%3
        u.append((x,bw)); x+=bw+gap
    s=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {x} 10" width="{W}" height="{Hh}" preserveAspectRatio="none"><g fill="{colour}">'+''.join(f'<rect x="{a}" width="{b}" height="10"/>' for a,b in u)+'</g></svg>'
    open(OUT+name,'w').write(s)
for n,h in H.items(): bars(h,f'bars-{n}.svg','#10272C')
print({f:os.path.getsize(OUT+f) for f in sorted(os.listdir(OUT))}); print(H)
