#!/bin/sh
set -e

# Regenerates assets/env.js from real container environment variables at
# startup. This is what makes the same built image deployable to UAT, live,
# or any other environment — nothing API-related is baked into the JS bundle.
#
# Portainer / devops sets these as the service's environment variables:
#   API_BASE_URL, KEYCLOAK_URL, KEYCLOAK_REALM, KEYCLOAK_CLIENT_ID, AUTH_ENABLED

ENV_FILE=/usr/share/nginx/html/assets/env.js

cat > "$ENV_FILE" <<EOF2
window.__env = {
  apiBaseUrl: '${API_BASE_URL:-http://10.111.0.100:27598}',
  keycloakUrl: '${KEYCLOAK_URL:-https://keycloak-up.octans.ai}',
  keycloakRealm: '${KEYCLOAK_REALM:-mdm}',
  keycloakClientId: '${KEYCLOAK_CLIENT_ID:-mdm-web}',
  authEnabled: '${AUTH_ENABLED:-true}',
  similarityApiBaseUrl: '${SIMILARITY_API_BASE_URL:-http://10.111.0.108:26301}',
};
EOF2

echo "Generated $ENV_FILE:"
cat "$ENV_FILE"

exec "$@"