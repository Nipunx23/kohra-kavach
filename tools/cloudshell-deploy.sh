#!/usr/bin/env bash
# One-command deploy from AWS CloudShell (or any shell with the AWS CLI v2, SAM CLI and Node.js 20+):
#
#   git clone https://github.com/Nipunx23/kohra-kavach.git && cd kohra-kavach && bash tools/cloudshell-deploy.sh
#
# 1. installs and runs the tests
# 2. deploys the backend stack (WebSocket + HTTP API, Lambda, DynamoDB, Scheduler)
# 3. creates a browser key for the Amazon Location map (restricted to *.amplifyapp.com and localhost)
# 4. writes the deployed URLs into web/js/config.js
# 5. makes the Hindi and English voice clips with Amazon Polly
# 6. publishes web/ to Amplify Hosting (manual deployment, no Git connection needed)
#
# Safe to re-run: it reuses the stack, map key, Amplify app and demo key that already exist.
set -euo pipefail

REGION="${REGION:-ap-south-1}"
STACK="${STACK:-kohra-kavach}"
APP_NAME="${APP_NAME:-kohra-kavach}"
BRANCH="${BRANCH:-main}"
MAP_KEY_NAME="${MAP_KEY_NAME:-kohra-kavach-maps}"
DEMO_KEY_FILE="${DEMO_KEY_FILE:-$HOME/kohra-kavach-demo-key.txt}"
SUMMARY_FILE="${SUMMARY_FILE:-$HOME/kohra-kavach-links.txt}"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION" AWS_PAGER=""
export SAM_CLI_TELEMETRY=0

cd "$(dirname "$0")/.."
step() { printf '\n=== %s\n' "$*"; }

step "1/6 Install and test"
echo "node $(node --version), $(aws --version 2>&1 | cut -d' ' -f1), $(sam --version)"
npm ci --no-audit --no-fund --loglevel=error
npm test 2>&1 | tail -n 9

step "2/6 Deploy the backend (3-5 minutes the first time)"
if [ ! -s "$DEMO_KEY_FILE" ]; then
  (umask 077 && openssl rand -hex 8 > "$DEMO_KEY_FILE")
  echo "New demo key saved in $DEMO_KEY_FILE"
fi
DEMO_KEY="$(cat "$DEMO_KEY_FILE")"
node backend/scripts/bundle.mjs
(cd backend && sam deploy --region "$REGION" --stack-name "$STACK" \
  --no-confirm-changeset --no-fail-on-empty-changeset \
  --parameter-overrides "DemoKey=$DEMO_KEY")
output() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}
WS_URL="$(output WebSocketUrl)"
API_URL="$(output HttpApiUrl)"
echo "WebSocket API: $WS_URL"
echo "HTTP API:      $API_URL"
echo "Health check:  $(curl -fsS "$API_URL/health" || echo FAILED)"

step "3/6 Map key (Amazon Location Service)"
MAP_KEY=""
if aws location describe-key --key-name "$MAP_KEY_NAME" >/dev/null 2>&1; then
  MAP_KEY="$(aws location describe-key --key-name "$MAP_KEY_NAME" --query Key --output text)"
  echo "Reusing map key $MAP_KEY_NAME"
else
  RESTRICTIONS="{\"AllowActions\":[\"geo-maps:*\"],\"AllowResources\":[\"arn:aws:geo-maps:${REGION}::provider/default\"],\"AllowReferers\":[\"https://*.amplifyapp.com/*\",\"http://localhost:8080/*\"]}"
  if MAP_KEY="$(aws location create-key --key-name "$MAP_KEY_NAME" --no-expiry \
      --restrictions "$RESTRICTIONS" --query Key --output text)"; then
    echo "Created map key $MAP_KEY_NAME"
  else
    MAP_KEY=""
    echo "Could not create a map key; the dashboard will use OpenStreetMap tiles instead."
  fi
fi

step "4/6 Point the web app at this deployment"
sed -i \
  -e "s|wsUrl: '[^']*'|wsUrl: '${WS_URL}'|" \
  -e "s|apiBase: '[^']*'|apiBase: '${API_URL}'|" \
  -e "s|locationApiKey: '[^']*'|locationApiKey: '${MAP_KEY}'|" \
  -e "s|region: '[^']*'|region: '${REGION}'|" \
  web/js/config.js
grep -nE "^\s*(wsUrl|apiBase|region):" web/js/config.js

step "5/6 Voice clips (Amazon Polly)"
if [ "${SKIP_AUDIO:-0}" = "1" ]; then
  echo "Skipped (SKIP_AUDIO=1)"
else
  node tools/make-audio.mjs | tail -n 4
fi

step "6/6 Publish web/ to Amplify Hosting"
APP_ID="$(aws amplify list-apps --query "apps[?name=='${APP_NAME}'].appId | [0]" --output text)"
if [ -z "$APP_ID" ] || [ "$APP_ID" = "None" ]; then
  APP_ID="$(aws amplify create-app --name "$APP_NAME" --query app.appId --output text)"
  echo "Created Amplify app $APP_ID"
fi
if ! aws amplify get-branch --app-id "$APP_ID" --branch-name "$BRANCH" >/dev/null 2>&1; then
  aws amplify create-branch --app-id "$APP_ID" --branch-name "$BRANCH" >/dev/null
fi
ZIP="$(mktemp -d)/site.zip"
(cd web && zip -qr "$ZIP" .)
read -r JOB_ID UPLOAD_URL < <(aws amplify create-deployment --app-id "$APP_ID" --branch-name "$BRANCH" \
  --query '[jobId, zipUploadUrl]' --output text)
curl -fsS -X PUT -H "Content-Type: application/zip" --upload-file "$ZIP" "$UPLOAD_URL" >/dev/null
aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" >/dev/null
STATUS="PENDING"
for _ in $(seq 1 60); do
  STATUS="$(aws amplify get-job --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" \
    --query job.summary.status --output text)"
  case "$STATUS" in SUCCEED | FAILED | CANCELLED) break ;; esac
  sleep 5
done
echo "Amplify deployment: $STATUS"
[ "$STATUS" = "SUCCEED" ] || exit 1
SITE="https://${BRANCH}.$(aws amplify get-app --app-id "$APP_ID" --query app.defaultDomain --output text)"

step "Done"
cat > "$SUMMARY_FILE" <<EOF
Kohra Kavach is live ($(date -u '+%Y-%m-%d %H:%M UTC'))
Phone app:      $SITE/drive.html
Dashboard:      $SITE/dashboard.html
Simulator:      $SITE/sim.html
Landing page:   $SITE/
WebSocket API:  $WS_URL
HTTP API:       $API_URL
Demo key:       cat $DEMO_KEY_FILE   (paste it into the dashboard's demo key box)
Demo traffic:   node tools/fleet.mjs --ws $WS_URL --api $API_URL --key "\$(cat $DEMO_KEY_FILE)" --fog 50
EOF
cat "$SUMMARY_FILE"
echo "(saved in $SUMMARY_FILE)"
