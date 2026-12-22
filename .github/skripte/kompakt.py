import json, sys, gzip
def flat(c):
    if isinstance(c[0], (int, float)): yield c
    else:
        for x in c: yield from flat(x)
aus = []
for f in json.load(open(sys.argv[1]))['features']:
    p = list(flat(f['geometry']['coordinates']))
    lon = [a[0] for a in p]; lat = [a[1] for a in p]
    aus.append([f.get('id'), round(min(lat),5), round(min(lon),5), round(max(lat),5), round(max(lon),5), f['properties']])
b = json.dumps(aus, ensure_ascii=False, separators=(',', ':')).encode()
print(f"Eintraege {len(aus)}; Bytes {len(b)}; gepackt {len(gzip.compress(b, 9))}")
