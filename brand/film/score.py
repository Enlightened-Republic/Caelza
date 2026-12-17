# The score: synthesized from scratch (numpy), 100 BPM, D minor. Bars are 2.4 s; cuts sit on bar lines.
import numpy as np, wave
SR=44100; D=62.4; N=int(SR*D); BEAT=0.6; BAR=2.4
rng=np.random.default_rng(7)
L=np.zeros(N); R=np.zeros(N)
def hz(n): return 440*2**((n-69)/12)
def fftfilt(x, lo=None, hi=None, order=4):
    X=np.fft.rfft(x); f=np.fft.rfftfreq(len(x),1/SR); g=np.ones_like(f)
    if hi: g*=1/np.sqrt(1+(f/hi)**(2*order))
    if lo: g*=1-1/np.sqrt(1+(f/lo)**(2*order))
    return np.fft.irfft(X*g,len(x))
def add(buf_l, buf_r, t, pan=0.0):
    i=int(t*SR); n=min(len(buf_l), N-i)
    if n<=0 or i<0: return
    L[i:i+n]+=buf_l[:n]*np.cos((pan+1)*np.pi/4); R[i:i+n]+=buf_r[:n]*np.sin((pan+1)*np.pi/4)
def mono(x,t,pan=0.0,g=1.0): add(x*g*1.414,x*g*1.414,t,pan)
def tt(d): return np.arange(int(d*SR))/SR
def saw(f,d,det=0.0,ph=0.0):
    t=tt(d); x=np.zeros_like(t)
    for k in range(1,int(min(40, 9000/f))+1): x+=np.sin(2*np.pi*f*(1+det)*k*t+ph*k)/k
    return x*0.6
def env(d,a,r,curve=1.0):
    t=tt(d); e=np.minimum(1,t/a)*np.minimum(1,(d-t)/r); return np.clip(e,0,1)**curve

# ---- harmony
CH={'Dm':[50,57,62,65,69],'Bb':[46,53,58,62,65],'F':[41,53,57,60,65],'C':[48,55,60,64,67],'D':[50,57,62,66,69],'Dsus':[50,57,62,64,69]}
def chord_at(bar):
    if bar<5: return 'Dm'
    if bar>=24: return 'D'
    if bar>=22: return ['Bb','C'][bar-22]
    return ['Dm','Bb','F','C'][(bar-5)%4]
# ---- pad
for bar in range(26):
    t0=bar*BAR; ch=CH[chord_at(bar)]
    lvl = 0.06 if bar<2 else 0.09 if bar<3 else 0.14 if bar<5 else 0.12 if bar<20 else 0.15 if bar<22 else 0.2
    d=BAR+1.2
    for j,n in enumerate(ch):
        for det,pan in ((-0.004,-0.7),(0.004,0.7),(0,0)):
            x=saw(hz(n),d,det,ph=rng.random()*6)*env(d,0.9,1.1)
            x=fftfilt(x,hi=700 if bar<3 else 1100 if bar<17 else 1800,lo=60)
            mono(x,t0-0.3,pan,lvl*(0.9 if j else 1.2)/3)
# ---- cold-open drone + air
d=7.6; t=tt(d)
dr=(np.sin(2*np.pi*36.71*t)+0.5*np.sin(2*np.pi*73.42*t+np.sin(t*0.7)))*env(d,2.5,0.6)
mono(dr,0,0,0.055)
air=fftfilt(rng.standard_normal(len(t)),lo=2500,hi=9000)*env(d,3,0.4)*(0.6+0.4*np.sin(t*0.9))
add(air*0.012,np.roll(air,900)*0.012,0)
# ---- bells (the four stars), and a soft one on each title
def bell(n,d=2.6):
    t=tt(d); f=hz(n); x=np.sin(2*np.pi*f*t)+0.45*np.sin(2*np.pi*f*2.76*t)*np.exp(-t*6)+0.25*np.sin(2*np.pi*f*5.4*t)*np.exp(-t*10)
    return x*np.exp(-t*2.2)*np.minimum(1,t/0.004)
for i,n in enumerate([74,77,81,86]): mono(bell(n),4.8+i*BEAT,[-0.5,0.2,0.5,-0.1][i],0.22)
for tc in (12.0,19.2,24.0,28.8,33.6,40.8,48.0): mono(bell(86,2.0),tc+0.25,0.3,0.05)
# ---- riser + impact
def riser(d):
    t=tt(d); k=t/d; n=rng.standard_normal(len(t)); out=np.zeros_like(t)
    for j,(lo,hi) in enumerate([(200,700),(600,2000),(1800,5000),(4000,11000)]):
        w=np.clip(1-abs(k*4.2-j-0.6)/1.4,0,1); out+=fftfilt(n,lo=lo,hi=hi)*w
    tone=np.sin(2*np.pi*np.cumsum(110*2**(k*2.2))/SR)*0.25
    return (out*0.5+tone)*k**2.2
def impact():
    d=5.0; t=tt(d)
    sub=np.sin(2*np.pi*np.cumsum(38+70*np.exp(-t*9))/SR)*np.exp(-t*1.6)
    crash=fftfilt(rng.standard_normal(len(t)),lo=300,hi=9000)*np.exp(-t*2.4)*0.35
    thud=fftfilt(rng.standard_normal(len(t)),hi=180)*np.exp(-t*7)*1.5
    return sub*0.9+crash+thud
for ti,g in ((7.2,0.5),(52.8,0.55)):
    r=riser(1.8); add(r*0.22,np.roll(r,300)*0.22,ti-1.8); mono(impact(),ti,0,g)
def whoosh(d=0.7):
    t=tt(d); k=t/d; n=fftfilt(rng.standard_normal(len(t)),lo=700,hi=6000); return n*np.sin(np.pi*k)**2
for tc in (12.0,19.2,28.8,33.6,40.8,48.0):
    w=whoosh(); add(w*0.07*np.linspace(1,0.2,len(w)),w*0.07*np.linspace(0.2,1,len(w)),tc-0.4)
# ---- drums
def kick():
    t=tt(0.45); return np.sin(2*np.pi*np.cumsum(44+110*np.exp(-t*28))/SR)*np.exp(-t*8)
def hat(d=0.06):
    t=tt(d); return fftfilt(rng.standard_normal(len(t)),lo=7000)*np.exp(-t*70)
def clap():
    t=tt(0.3); n=fftfilt(rng.standard_normal(len(t)),lo=900,hi=5000); e=np.exp(-t*22)+0.6*np.exp(-((t-0.012)*400)**2)+0.5*np.exp(-((t-0.024)*400)**2); return n*e
K=kick(); kick_times=[]
b=19.2
while b<D-5:
    on = (19.2<=b<48.0) or (52.8<=b<57.6 and round((b-52.8)/BEAT)%2==0)
    if on: mono(K,b,0,0.42 if b>=28.8 else 0.3); kick_times.append(b)
    if 28.8<=b<48.0: mono(hat(),b+0.3,0.3,0.10)
    if 33.6<=b<48.0:
        mono(hat(),b+0.15,-0.4,0.05); mono(hat(),b+0.45,0.5,0.05)
    if 40.8<=b<48.0 and round((b-40.8)/BEAT)%2==1: mono(clap(),b,0.05,0.16)
    b+=BEAT
# ---- bass
for bar in range(5,24):
    t0=bar*BAR; root=CH[chord_at(bar)][0]; f=hz(root-12 if root>45 else root)
    if 20<=bar<22: continue
    for k in range(4 if bar>=8 else 1):
        d=BEAT*0.95 if bar>=8 else BAR; t=tt(d)
        x=(np.sin(2*np.pi*f*t)+0.3*np.sin(4*np.pi*f*t))*env(d,0.02,0.12)
        mono(x,t0+k*BEAT+(0.3 if bar>=8 else 0),0,0.13 if bar>=8 else 0.07)
# ---- arp
def pluck(n,d=0.5,bright=1.0):
    t=tt(d); f=hz(n); x=np.sin(2*np.pi*f*t)+0.5*bright*np.sin(4*np.pi*f*t)*np.exp(-t*9)+0.25*bright*np.sin(6*np.pi*f*t)*np.exp(-t*14)
    return x*np.exp(-t*7)*np.minimum(1,t/0.003)
for bar in range(5,26):
    t0=bar*BAR; ch=CH[chord_at(bar)]; notes=[ch[1]+12,ch[2]+12,ch[3]+12,ch[4]+12,ch[2]+24,ch[4]+12,ch[3]+12,ch[2]+12]
    step=0.3 if bar<14 or bar>=20 else 0.15
    g=0.08 if bar<8 else 0.10 if bar<17 else 0.12 if bar<20 else 0.085 if bar<22 else 0.11
    if bar>=24: g*=max(0,1-(bar-24)*0.45)
    for k in range(int(round(BAR/step))):
        n=notes[k%8]+(12 if (step<0.2 and k%16>=8) else 0); p=pluck(n,0.5,1.3 if bar>=17 else 0.8)
        pan=0.55*(1 if k%2 else -1)
        mono(p,t0+k*step,pan,g); mono(p,t0+k*step+0.45,-pan,g*0.35); mono(p,t0+k*step+0.9,pan,g*0.14)
# final chord shimmer
for n in (62,66,69,74,78,81): mono(bell(n,5.5),57.6+rng.random()*0.05,rng.uniform(-0.6,0.6),0.05)
mono(bell(86,5),57.6,0,0.05)

# ---- reverb (convolution with decaying noise), sidechain pump, master
def reverb(x, sec=2.8, seed=1):
    r=np.random.default_rng(seed); n=int(sec*SR); t=np.arange(n)/SR
    ir=r.standard_normal(n)*np.exp(-t*2.6); ir=fftfilt(ir,lo=250,hi=6000); ir/=np.sqrt((ir**2).sum())
    m=len(x)+n; return np.fft.irfft(np.fft.rfft(x,m)*np.fft.rfft(ir,m),m)[:len(x)]
wetL=reverb(L,seed=1); wetR=reverb(R,seed=2)
L=L+0.30*wetL; R=R+0.30*wetR
pump=np.ones(N)
for kt in kick_times:
    i=int(kt*SR); n=int(0.32*SR); pump[i:i+n]=np.minimum(pump[i:i+n], 0.62+0.38*(np.arange(n)/n)**1.5)
L*=pump; R*=pump
fade=np.ones(N); n=int(1.6*SR); fade[-n:]=np.linspace(1,0,n)**1.5; n=int(0.4*SR); fade[:n]=np.linspace(0,1,n)
L*=fade; R*=fade
pk=max(abs(L).max(),abs(R).max()); L=np.tanh(L/pk*1.25)/np.tanh(1.25); R=np.tanh(R/pk*1.25)/np.tanh(1.25)
st=np.stack([L,R],1)*0.89
with wave.open('score.wav','wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st*32767).astype('<i2').tobytes())
print('score.wav', D, 's peak', abs(st).max())
