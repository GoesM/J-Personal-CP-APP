#!/bin/bash
# Only the administrator receives a device code. Never log its output.
set -euo pipefail
[ "$(id -u)" = 0 ] || exit 1
[ "$#" = 1 ] || { echo 'Supply a unique device label' >&2; exit 1; }
pin=$(openssl x509 -in /etc/jcp/server.crt -outform der | sha256sum | cut -d' ' -f1)
secret=$(runuser -u jcp -- python3 -B /opt/jcp/manage.py issue "$1")
printf 'jcp1.%s.%s\n' "$pin" "$secret"
