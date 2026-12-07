import gzip,json,math,collections,numpy as np
from scipy.optimize import minimize
S='/tmp/claude-0/s/823060966158/scratchpad'
L=lambda n: json.load(gzip.open(f'{S}/full/st/{n}.json.gz','rt'))
months,prof,stats=L('months'),L('profiles'),L('stats')
lv=json.load(open(f'{S}/eng/levels.json'))
FP='closed:fair_play_violations'
byopp=collections.defaultdict(list)
for v in months.values():
    for g in v['g']: byopp[g['opp']].append(g)
AGE=[("0–2 days",2),("3–7 days",7),("8–14 days",14),("15–30 days",30),("1–3 months",90),("3–12 months",365),("1–3 years",1095),("3+ years",1e9)]
exp_acc=lambda r: min(92,52+0.015*(r or 1200))
def feats(u):
    gs,p=byopp[u],prof[u];f=set()
    tc=collections.Counter(g['time_class'] for g in gs).most_common(1)[0][0]
    last=max((g for g in gs if g['time_class']==tc),key=lambda g:g['end_time'])
    if p['j']:
        a=(max(g['end_time'] for g in gs)-p['j'])/86400;lab=next(l for l,m in AGE if a<=m)
        if lab!="3+ years": f.add('age:'+lab)
    if tc in('bullet','rapid','daily'): f.add('tc:'+tc)
    xs=[g['opp_acc']-exp_acc(g['opp_rating']) for g in gs if isinstance(g.get('opp_acc'),(int,float))]
    if xs:
        b=max(xs); f|={'acc:15'} if b>15 else {'acc:8'} if b>8 else {'acc:4'} if b>4 else set()
    s=stats.get(u,{}).get('tc',{}).get(tc)
    if s and s[0] and last['opp_rating']:
        d=s[0]-last['opp_rating']; f|={'jump:300'} if d>300 else {'jump:150'} if d>150 else set()
    if s and s[1]+s[2]+s[3]>=50 and s[1]/(s[1]+s[2]+s[3])>0.7: f.add('wr70')
    e=lv[u]['level']
    if e in('high','moderate'): f.add('eng:'+e)
    return f
users=[u for u in lv if u in prof and byopp[u]]
y=np.array([1.0 if prof[u]['s']==FP else 0.0 for u in users])
print('opponents',len(users),'banned',int(y.sum()))
tab=collections.defaultdict(lambda:[0,0])
for u,yy in zip(users,y): tab[lv[u]['level']][0]+=yy; tab[lv[u]['level']][1]+=1
for k,(b,n) in sorted(tab.items()): print(f'  {k:9s} n={n:4d} banned={int(b):4d} share_banned={b/n:.2f}')
F=[f'age:{l}' for l,_ in AGE[:-1]]+['tc:bullet','tc:rapid','tc:daily','acc:4','acc:8','acc:15','jump:150','jump:300','wr70','eng:moderate','eng:high']
X=np.array([[1.0]+[1.0 if k in feats(u) else 0.0 for k in F] for u in users])
LAM=0.5
nll=lambda b: float(np.sum(np.logaddexp(0,X@b)-y*(X@b))+LAM*np.sum(b[1:]**2))
def grad(b):
    p=1/(1+np.exp(-(X@b)));g=X.T@(p-y);g[1:]+=2*LAM*b[1:];return g
b=minimize(nll,np.zeros(X.shape[1]),jac=grad,method='L-BFGS-B').x
W=dict(zip(F,b[1:]))
# bootstrap CI for engine weights
rng=np.random.default_rng(0);bs=[]
for _ in range(200):
    i=rng.integers(0,len(y),len(y));Xb,yb=X[i],y[i]
    f=lambda c: float(np.sum(np.logaddexp(0,Xb@c)-yb*(Xb@c))+LAM*np.sum(c[1:]**2))
    gg=lambda c:(lambda p:(Xb.T@(p-yb))+np.r_[0,2*LAM*c[1:]])(1/(1+np.exp(-(Xb@c))))
    bs.append(minimize(f,b,jac=gg,method='L-BFGS-B').x[-2:])
bs=np.array(bs)
res={'eng:moderate':W['eng:moderate'],'eng:high':W['eng:high'],'ci_moderate':list(np.percentile(bs[:,0],[2.5,97.5])),'ci_high':list(np.percentile(bs[:,1],[2.5,97.5])),'n':len(users),'banned':int(y.sum()),'levels':{k:v for k,v in tab.items()}}
print(json.dumps(res,indent=1,default=float))
json.dump(res,open(f'{S}/eng/engine_fit.json','w'),default=float)
