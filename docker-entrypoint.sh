#!/bin/sh
set -e

#testing by adding this comment to see if it will trigger a rebuild of the image

# Regenerates assets/env.js from real container environment variables at

# startup. This is what makes the same built image deployable to UAT, live,
# or any other environment — nothing API-related is baked into the JS bundle.
#
# Portainer / devops sets these as the service's environment variables:
#   API_BASE_URL, KEYCLOAK_URL, KEYCLOAK_REALM, KEYCLOAK_CLIENT_ID, AUTH_ENABLED,
#   SIMILARITY_API_BASE_URL, CMS_API_BASE_URL
#
# NOTE on KEYCLOAK_URL: it is used TWICE, for two different purposes —
#  1. Below, to render nginx's /kc/ proxy_pass target (server-to-server,
#     nginx -> real Keycloak).
#  2. It is deliberately NOT written into env.js as an absolute URL anymore.
#     The browser always calls this app's own origin at /kc/... (relative),
#     which nginx then proxies to KEYCLOAK_URL. This avoids a direct
#     browser->Keycloak cross-origin call, which Keycloak's /token endpoint
#     does not reliably support with CORS headers for the ROPC login flow.

# ── Environment selector ─────────────────────────────────────────────────
# APP_ENV chooses the Keycloak + API pair for this deployment. Each API
# validates tokens from ITS Keycloak only, so they must move together:
#   prod -> Keycloak :9091 + gateway :27599 (serves core, oracle, datatex, cms)
#   uat  -> Keycloak :9090 + API     :27598
# API_BASE_URL / KEYCLOAK_URL, when set explicitly, still win over these
# defaults. Unset APP_ENV means uat, i.e. exactly what this image did before.
APP_ENV="${APP_ENV:-uat}"
case "$APP_ENV" in
  prod|production)
    APP_ENV=prod
    ENV_API_BASE_URL=http://10.111.0.100:27599
    ENV_KEYCLOAK_URL=http://10.111.0.100:9091
    ;;
  uat)
    ENV_API_BASE_URL=http://10.111.0.100:27598
    ENV_KEYCLOAK_URL=http://10.111.0.100:9090
    ;;
  *)
    echo "Unknown APP_ENV='$APP_ENV' (expected 'prod' or 'uat')" >&2
    exit 1
    ;;
esac
: "${API_BASE_URL:=$ENV_API_BASE_URL}"
: "${KEYCLOAK_URL:=$ENV_KEYCLOAK_URL}"
: "${SIMILARITY_API_BASE_URL:=http://10.111.0.108:26301}"
export KEYCLOAK_URL SIMILARITY_API_BASE_URL
echo "APP_ENV=$APP_ENV  API_BASE_URL=$API_BASE_URL  KEYCLOAK_URL=$KEYCLOAK_URL"

ENV_FILE=/usr/share/nginx/html/assets/env.js

cat > "$ENV_FILE" <<EOF2
window.__env = {
  apiBaseUrl: '${API_BASE_URL:-https://mdm.interloop.com.pk}',
  keycloakUrl: '/kc',
  keycloakRealm: '${KEYCLOAK_REALM:-mdm}',
  keycloakClientId: '${KEYCLOAK_CLIENT_ID:-mdm-web}',
  authEnabled: '${AUTH_ENABLED:-true}',
  similarityApiBaseUrl: '/sim',
  cmsApiBaseUrl: '${CMS_API_BASE_URL:-${API_BASE_URL:-https://mdm.interloop.com.pk}}',
};
EOF2

echo "Generated $ENV_FILE:"
cat "$ENV_FILE"

# ── Render nginx config from template — fills in KEYCLOAK_URL as the
# /kc/ proxy_pass upstream target (see nginx.conf.template for the full
# explanation of why this proxy exists).
envsubst '${KEYCLOAK_URL} ${SIMILARITY_API_BASE_URL}' < /etc/nginx/nginx.conf.template > /etc/nginx/conf.d/default.conf
echo "Rendered nginx config with KEYCLOAK_URL=$KEYCLOAK_URL SIMILARITY_API_BASE_URL=$SIMILARITY_API_BASE_URL"

# ── Self-signed TLS (stopgap only) ──────────────────────────────────────
# PKCE (used for Keycloak login) requires a secure context — browsers only
# expose crypto.subtle on HTTPS or localhost, never on plain HTTP from a raw
# IP. This generates a throwaway self-signed cert at container startup so
# HTTPS is available immediately; browsers will show a one-time trust
# warning until this is replaced by a real cert from existing domain/CA
# infrastructure (preferred long-term fix — see deployment notes).
#
# Set TLS_SAN to whatever IP or hostname this container is actually reached
# at (must match exactly, or the browser will still reject the cert).
CERT_DIR=/etc/nginx/tls
if [ ! -f "$CERT_DIR/server.crt" ]; then
  mkdir -p "$CERT_DIR"
  SAN="${TLS_SAN:-10.111.0.100}"
  openssl req -x509 -nodes -days 825 \
    -newkey rsa:2048 \
    -keyout "$CERT_DIR/server.key" \
    -out "$CERT_DIR/server.crt" \
    -subj "/CN=$SAN" \
    -addext "subjectAltName=IP:$SAN" 2>&1 | tail -5
  echo "Generated self-signed cert for SAN=$SAN"
fi

exec "$@"
