# Wasserwege eines Landes verdichten. Aufruf: wasser.py <geojsonseq> <land> <zielordner>
import json, sys, gzip
from collections import Counter
JA = {'yes','designated','permissive','permit','private_yes','official'}
NEIN = {'no','private'}
def merkmale(p):
    w = p.get('waterway')
    boot = [p.get(k) for k in ('boat','motorboat','ship')]
    ja = any(b in JA for b in boot) or bool(p.get('CEMT')) and p.get('CEMT') != '0' or w == 'fairway'
    nein = p.get('motorboat') in NEIN or (p.get('boat') in NEIN and p.get('motorboat') not in JA)
    schleuse = p.get('lock') == 'yes'
    streng = not nein and (ja or schleuse)
    kanal = not nein and w == 'canal' and p.get('usage') not in ('irrigation','drainage','headrace','tailrace','penstock') and p.get('intermittent') != 'yes' and p.get('tunnel') != 'culvert'
    return streng, streng or kanal
def duenn(pts, fest):
    n = len(pts)
    halt = [i == 0 or i == n-1 or pts[i] in fest for i in range(n)]
    anker = [i for i in range(n) if halt[i]]
    stapel = list(zip(anker, anker[1:]))
    while stapel:
        a, b = stapel.pop()
        (x1,y1), (x2,y2) = pts[a], pts[b]
        dx, dy = (x2-x1)*0.66, y2-y1
        L = dx*dx+dy*dy
        best, bd = -1, 10.0**2   # ca. 11 m
        for i in range(a+1, b):
            px, py = (pts[i][0]-x1)*0.66, pts[i][1]-y1
            t = 0 if L == 0 else max(0, min(1, (px*dx+py*dy)/L))
            d = (px-t*dx)**2 + (py-t*dy)**2
            if d > bd: bd, best = d, i
        if best >= 0:
            halt[best] = True
            stapel += [(a,best),(best,b)]
    return [pts[i] for i in range(n) if halt[i]]
wege = []
for z in open(sys.argv[1], encoding='utf-8'):
    z = z.strip('\x1e\n ')
    if not z: continue
    f = json.loads(z)
    if f['geometry']['type'] != 'LineString': continue
    p = f['properties']
    if p.get('waterway') not in ('river','canal','fairway') and p.get('lock') != 'yes': continue
    pts = [(round(x*1e5), round(y*1e5)) for x,y in f['geometry']['coordinates']]
    wege.append((f.get('id'), p, pts))
zaehl = Counter(pt for _,_,pts in wege for pt in set(pts))
fest = {pt for pt,c in zaehl.items() if c > 1}
alle, netz = [], []
for wid, p, pts in wege:
    streng, weit = merkmale(p)
    d = duenn(pts, fest)
    flach = [d[0][0], d[0][1]]
    for a, b in zip(d, d[1:]): flach += [b[0]-a[0], b[1]-a[1]]
    e = [wid, 1 if streng else (2 if weit else 0), p.get('name'), 1 if p.get('lock') == 'yes' else 0, flach]
    alle.append(e)
    if weit: netz.append(e)
def pack(l): return gzip.compress(json.dumps(l, ensure_ascii=False, separators=(',',':')).encode(), 9)
streng = [e for e in netz if e[1] == 1]
a, w, s = pack(alle), pack(netz), pack(streng)
open(f'{sys.argv[3]}/{sys.argv[2]}.json.gz','wb').write(w)
print(f'Wege alle {len(alle)}, gepackt {len(a)}')
print(f'Wege befahrbar+Kanaele {len(netz)}, gepackt {len(w)}')
print(f'Wege nur befahrbar gekennzeichnet {len(streng)}, gepackt {len(s)}')
