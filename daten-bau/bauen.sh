#!/usr/bin/env bash
# Baut alle Laenderpakete nach $1. Ein Land, das scheitert, behaelt sein altes Paket.
set -uo pipefail
ziel="$1"; skript="$(cd "$(dirname "$0")" && pwd)/pakete.py"; arbeit=$(mktemp -d)
for paar in fr:france lu:luxembourg be:belgium nl:netherlands de:germany at:austria sk:slovakia hu:hungary hr:croatia rs:serbia ro:romania bg:bulgaria md:moldova ua:ukraine; do
  code=${paar%%:*}; land=${paar#*:}
  (
    set -e
    mkdir -p "$arbeit/$code/neu"
    cd "$arbeit/$code"
    curl -fsSL --retry 3 -o land.pbf "https://download.geofabrik.de/europe/$land-latest.osm.pbf"
    osmium tags-filter land.pbf w/lock=yes n/waterway=lock_gate nwr/bridge:movable w/bridge=movable nwr/seamark:bridge:clearance_height nwr/seamark:bridge:clearance_height_closed \
      nwr/leisure=marina nwr/harbour=yes nwr/seamark:type=harbour,berth,anchorage,mooring nwr/man_made=pier,quay nwr/mooring nwr/waterway=fuel nwr/amenity=fuel nwr/seamark:small_craft_facility:category -o o.pbf
    osmium export o.pbf --add-unique-id=type_id -f geojsonseq -o o.seq
    osmium tags-filter land.pbf w/waterway=river,canal,fairway w/lock=yes nw/waterway=weir,dam r/waterway=weir,dam -o w.pbf
    osmium export w.pbf --add-unique-id=type_id -f geojsonseq -o w.seq
    python3 -I "$skript" o.seq w.seq "$code" neu
    cp neu/* "$ziel/"
  ) || echo "FEHLER $code"
  rm -rf "${arbeit:?}/${code:?}"
done
python3 -I - "$ziel" <<'PY'
import json, sys, glob
l = [json.load(open(f)) for f in sorted(glob.glob(sys.argv[1] + '/*.info.json'))]
json.dump({'version': 1, 'laender': l}, open(sys.argv[1] + '/index.json', 'w'), separators=(',',':'))
PY
