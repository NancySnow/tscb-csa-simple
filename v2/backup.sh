#!/bin/bash
set -euo pipefail
cd /opt/tscb-csa-simple
umask 077
mkdir -p backups/daily
exec 9>backups/daily/lock
flock -n 9
d=$(mktemp -d backups/daily/$(date +%Y%m%d-%H%M%S)-XXXXXXXX)
docker exec csa-simple-pg pg_dump -U postgres -Fc simple >"$d/simple.dump"
docker exec -i csa-simple-pg pg_restore -l <"$d/simple.dump" >/dev/null
tar -czf "$d/code.tgz" --exclude=node_modules .env v2 private review.json
cp /etc/systemd/system/csa-simple.service /etc/nginx/sites-available/csa.tiansheng.lan "$d/"
(cd "$d" && sha256sum code.tgz simple.dump csa-simple.service csa.tiansheng.lan >SHA256SUMS && sha256sum -c SHA256SUMS)
echo "$d"
find backups/daily -mindepth 2 -maxdepth 2 -type f -mtime +30 -name 'simple.dump' -printf '%h\n' |while read -r old;do
 if [[ "$old" =~ ^backups/daily/[0-9]{8}-[0-9]{6}-[a-zA-Z0-9]{8}$ && -f "$old/SHA256SUMS" ]];then
 rm -f "$old"/{simple.dump,code.tgz,csa-simple.service,csa.tiansheng.lan,SHA256SUMS}
 rmdir "$old"
 fi
done
