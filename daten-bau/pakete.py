# MobiMory Laenderpakete aus OpenStreetMap. Aufruf: pakete.py <orte.geojsonseq> <wasser.geojsonseq> <code> <zielordner>
import json, sys, gzip, math, datetime
from collections import Counter, defaultdict
TAGS = {'name','seamark:name','operator','leisure','harbour','seamark:type','man_made','mooring','waterway','amenity','boat','fee','power_supply',
 'drinking_water','shower','phone','contact:phone','website','contact:website','url','fuel','seamark:small_craft_facility:category','lock','lock_name',
 'bridge','bridge:movable','bridge:name','maxheight:physical','maxwidth','maxlength','maxdraft','seamark:bridge:clearance_height',
 'seamark:bridge:clearance_height_closed','access','industrial','opening_hours','seamark:harbour:category','harbour:category'}
JA = {'yes','designated','permissive','permit','private_yes','official'}
NEIN = {'no','private'}
def kennung(fid):
    a, n = fid[0], int(fid[1:])
    if a == 'n': return 'node', n
    if a == 'w': return 'way', n
    if a == 'r': return 'relation', n
    return ('way', n // 2) if n % 2 == 0 else ('relation', (n - 1) // 2)
def flach(c):
    if isinstance(c[0], (int, float)): yield c
    else:
        for x in c: yield from flach(x)
def lies(pfad):
    for z in open(pfad, encoding='utf-8'):
        z = z.strip('\x1e\n ')
        if z: yield json.loads(z)
def zelle(p): return (p[0] // 1000, p[1] // 1000)   # rund 1 km; p = (lon, lat) * 1e5
def nahe(netz, x, y):
    cx, cy = zelle((x, y))
    return any((cx+i, cy+j) in netz for i in (-1, 0, 1) for j in (-1, 0, 1))
def nur_am_wasser(t):
    """Stege, Kais und Liegestellen zaehlen nur an befahrbarem Wasser; Haefen und Ankerplaetze immer."""
    if t.get('leisure') == 'marina' or t.get('harbour') == 'yes' or t.get('seamark:type') in ('harbour', 'anchorage'): return False
    return t.get('man_made') in ('pier', 'quay') or 'mooring' in t or t.get('seamark:type') in ('berth', 'mooring')
def orte(pfad, netz):
    aus = {}
    for f in lies(pfad):
        p = f['properties']
        t = {k: v for k, v in p.items() if k in TAGS or k.startswith('fuel:')}
        if not t: continue
        if t.get('amenity') == 'fuel' and t.get('boat') not in ('yes', 'only') and t.get('waterway') != 'fuel': continue
        typ, nr = kennung(f['id'])
        if (typ, nr) in aus: continue
        g = f['geometry']; pts = list(flach(g['coordinates']))
        if nur_am_wasser(t) and not any(nahe(netz, round(q[0]*1e5), round(q[1]*1e5)) for q in pts[::max(1, len(pts)//8)]): continue
        e = {'type': typ, 'id': nr, 'tags': t}
        if g['type'] == 'Point': e['lat'], e['lon'] = round(pts[0][1], 5), round(pts[0][0], 5)
        else:
            x = [q[0] for q in pts]; y = [q[1] for q in pts]
            e['bounds'] = {'minlat': round(min(y), 5), 'minlon': round(min(x), 5), 'maxlat': round(max(y), 5), 'maxlon': round(max(x), 5)}
        aus[(typ, nr)] = e
    return list(aus.values())
def befahrbar(p):
    w = p.get('waterway')
    ja = any(p.get(k) in JA for k in ('boat','motorboat','ship')) or (p.get('CEMT') not in (None, '0')) or w == 'fairway'
    if p.get('motorboat') in NEIN or (p.get('boat') in NEIN and p.get('motorboat') not in JA): return False
    if ja or p.get('lock') == 'yes': return True
    return w == 'canal' and p.get('usage') not in ('irrigation','drainage','headrace','tailrace','penstock') and p.get('intermittent') != 'yes' and p.get('tunnel') != 'culvert'
def schnitt(a, b, c, d):
    def s(p, q, r): return (q[0]-p[0])*(r[1]-p[1]) - (q[1]-p[1])*(r[0]-p[0])
    d1, d2, d3, d4 = s(c, d, a), s(c, d, b), s(a, b, c), s(a, b, d)
    return d1*d2 <= 0 and d3*d4 <= 0 and not (d1 == 0 and d2 == 0)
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
        best, bd = -1, 100.0
        for i in range(a+1, b):
            px, py = (pts[i][0]-x1)*0.66, pts[i][1]-y1
            t = 0 if L == 0 else max(0, min(1, (px*dx+py*dy)/L))
            d = (px-t*dx)**2 + (py-t*dy)**2
            if d > bd: bd, best = d, i
        if best >= 0:
            halt[best] = True
            stapel += [(a,best),(best,b)]
    return [pts[i] for i in range(n) if halt[i]]
def wasser(pfad):
    wege, sperren, punkte, gesehen = [], defaultdict(list), set(), set()
    for f in lies(pfad):
        p, g = f['properties'], f['geometry']
        if p.get('waterway') in ('weir', 'dam'):
            if g['type'] == 'Point': punkte.add((round(g['coordinates'][0]*1e5), round(g['coordinates'][1]*1e5))); continue
            if g['type'] == 'LineString': ringe = [g['coordinates']]
            else: ringe = [r for poly in ([g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']) for r in poly]
            for r in ringe:
                q = [(round(x*1e5), round(y*1e5)) for x, y in r]
                for a, b in zip(q, q[1:]):
                    x1, y1 = zelle(a); x2, y2 = zelle(b)
                    for i in range(min(x1,x2), max(x1,x2)+1):
                        for j in range(min(y1,y2), max(y1,y2)+1): sperren[(i,j)].append((a,b))
            continue
        if g['type'] != 'LineString' or f['id'] in gesehen: continue
        if p.get('waterway') not in ('river','canal','fairway') and p.get('lock') != 'yes': continue
        if not befahrbar(p): continue
        gesehen.add(f['id'])
        wege.append((f['id'], p, [(round(x*1e5), round(y*1e5)) for x, y in g['coordinates']]))
    stuecke, gesperrt = [], []
    for wid, p, pts in wege:
        frei = p.get('lock') == 'yes' or p.get('waterway') == 'fairway'
        teil = [pts[0]]
        art = 1 if p.get('lock') == 'yes' else 0
        for a, b in zip(pts, pts[1:]):
            zu = False
            if not frei:
                x1, y1 = zelle(a); x2, y2 = zelle(b)
                zu = b in punkte or any(schnitt(a, b, c, d) for i in range(min(x1,x2), max(x1,x2)+1) for j in range(min(y1,y2), max(y1,y2)+1) for c, d in sperren.get((i,j), ()))
            if zu:
                # Nicht trennen, nur markieren (Art 2): Die Berechnung nimmt diesen Schritt nur, wenn es keinen Weg ueber eine Schleuse gibt.
                gesperrt.append(f'{wid} {p.get("name")} {b[1]/1e5:.4f},{b[0]/1e5:.4f}')
                if len(teil) > 1: stuecke.append((wid, p, teil, art))
                stuecke.append((wid, p, [a, b], 2))
                teil = [b]
            else: teil.append(b)
        if len(teil) > 1: stuecke.append((wid, p, teil, art))
    zaehl = Counter(pt for _,_,pts,_ in stuecke for pt in set(pts))
    fest = {pt for pt, c in zaehl.items() if c > 1}
    aus, netz = [], set()
    for wid, p, pts, art in stuecke:
        for a, b in zip(pts, pts[1:]):
            k = max(1, int(max(abs(b[0]-a[0]), abs(b[1]-a[1])) // 800))
            for i in range(k+1): netz.add(zelle((a[0]+(b[0]-a[0])*i//k, a[1]+(b[1]-a[1])*i//k)))
        d = duenn(pts, fest)
        flachl = [d[0][0], d[0][1]]
        for a, b in zip(d, d[1:]): flachl += [b[0]-a[0], b[1]-a[1]]
        aus.append([wid, p.get('name'), art, flachl])
    return aus, gesperrt, netz
def schreibe(pfad, obj):
    b = gzip.compress(json.dumps(obj, ensure_ascii=False, separators=(',',':')).encode(), 9, mtime=0)
    open(pfad, 'wb').write(b); return len(b)
code, ziel = sys.argv[3], sys.argv[4]
stand = datetime.date.today().isoformat()
w, gesperrt, netz = wasser(sys.argv[2]); o = orte(sys.argv[1], netz)
zellen = set()
for _, _, _, c in w:
    x, y = c[0], c[1]
    for i in range(0, len(c), 2):
        if i: x += c[i]; y += c[i+1]
        zellen.add('%d,%d' % (math.floor(y/25000), math.floor(x/25000)))
for e in o:
    la, lo = (e['lat'], e['lon']) if 'lat' in e else (e['bounds']['minlat'], e['bounds']['minlon'])
    zellen.add('%d,%d' % (math.floor(la*4), math.floor(lo*4)))
a = schreibe(f'{ziel}/{code}.json.gz', {'code': code, 'stand': stand, 'elements': o})
b = schreibe(f'{ziel}/{code}-wasser.json.gz', {'code': code, 'stand': stand, 'wege': w})
json.dump({'code': code, 'stand': stand, 'orte': a, 'wasser': b, 'zellen': sorted(zellen)}, open(f'{ziel}/{code}.info.json', 'w'), separators=(',',':'))
open(f'{ziel}/{code}.gesperrt.txt', 'w', encoding='utf-8').write('\n'.join(gesperrt))
print(f'{code}: Orte {len(o)} ({a} B), Wege {len(w)} ({b} B), an Wehren markiert {len(gesperrt)}')
