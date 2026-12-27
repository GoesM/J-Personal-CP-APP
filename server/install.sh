#!/bin/bash
# Run as root from a reviewed deploy branch on Ubuntu 22.04 or newer.
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo "Run as root" >&2; exit 1; }
for tool in nginx gunicorn openssl python3 runuser; do command -v "$tool" >/dev/null; done
python3 -B -c 'from PIL import Image,features; assert features.check("webp") and {"PNG","JPEG","WEBP"}.issubset(Image.registered_extensions().values())' \
  || { echo "Install python3-pil with JPEG, PNG and WebP support before deployment." >&2; exit 1; }
if [ ! -e /etc/nginx/conf.d/jcp.conf ] && ss -lntH 'sport = :443' | grep -q .; then
  echo "443 is in use. Integrate the /jcp/ location into the existing host first." >&2
  exit 1
fi
getent passwd jcp >/dev/null || useradd --system --home /var/lib/jcp --shell /usr/sbin/nologin jcp
install -d -m 700 /etc/jcp
install -d -o jcp -g jcp -m 700 /var/lib/jcp
install -d -m 755 /opt/jcp
if [ ! -e /etc/jcp/server.crt ] && [ ! -e /etc/jcp/server.key ]; then
  ip=$(python3 -c 'import ipaddress,sys;print(ipaddress.ip_address(sys.argv[1]))' "${1:?Supply your public IP for the initial certificate}")
  (umask 077; openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 730 \
    -keyout /etc/jcp/server.key -out /etc/jcp/server.crt -subj '/CN=J Personal Private API' \
    -addext "subjectAltName=IP:$ip" -addext 'extendedKeyUsage=serverAuth' \
    -addext 'basicConstraints=critical,CA:FALSE' -addext 'keyUsage=critical,digitalSignature')
fi
test -s /etc/jcp/server.key && openssl x509 -in /etc/jcp/server.crt -checkend 0 -noout
install -m 644 app.py identity.py likes.py manage.py memories.py originals.py plans.py /opt/jcp/
install -m 755 device.sh /opt/jcp/device.sh
if [ ! -e /var/lib/jcp/jcp.sqlite3 ] && [ -f /etc/jcp/initialized ]; then
  echo "Existing database is missing. Restore it before restarting." >&2
  exit 1
fi
runuser -u jcp -- python3 -B /opt/jcp/manage.py init
touch /etc/jcp/initialized
install -m 644 jcp.service /etc/systemd/system/
# A shared HTTPS listener may also contain other applications' routes.
if [ ! -e /etc/nginx/conf.d/jcp.conf ]; then
  install -m 644 jcp.conf /etc/nginx/conf.d/
elif ! cmp -s jcp.conf /etc/nginx/conf.d/jcp.conf; then
  echo "Preserved existing jcp.conf. Review and merge any Nginx changes manually." >&2
fi
nginx -t
systemctl daemon-reload
systemctl enable jcp nginx
systemctl restart jcp
systemctl reload-or-restart nginx
for attempt in {1..15}; do
  if curl -fsS --unix-socket /run/jcp/api.sock http://localhost/health 2>/dev/null; then exit 0; fi
  sleep 1
done
echo 'Service failed health check' >&2
exit 1
