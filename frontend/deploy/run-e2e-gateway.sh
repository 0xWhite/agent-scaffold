#!/bin/sh
set -eu

compose_file=deploy/gateway.compose.yaml
ZOMELI_GATEWAY_CERT_DIR=$(mktemp -d "${TMPDIR:-/tmp}/zomeli-e2e-tls.XXXXXX")
export ZOMELI_GATEWAY_CERT_DIR

cleanup() {
    docker compose -f "$compose_file" down >/dev/null 2>&1 || true
    rm -f "$ZOMELI_GATEWAY_CERT_DIR/cert.pem" "$ZOMELI_GATEWAY_CERT_DIR/key.pem"
    rmdir "$ZOMELI_GATEWAY_CERT_DIR"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 1 -subj '/CN=127.0.0.1' \
    -addext 'subjectAltName = IP:127.0.0.1' \
    -keyout "$ZOMELI_GATEWAY_CERT_DIR/key.pem" -out "$ZOMELI_GATEWAY_CERT_DIR/cert.pem" 2>/dev/null

docker compose -f "$compose_file" up --abort-on-container-exit
