#!/usr/bin/env bash
# The deploy's change gate (mba #r3072, #mba-sites-change-limits-fix-all-sites; Chris, 14 Dec 2026: "We know google bans sites
# that change pages to much"). Runs on the host from the checkout, after the build and before the new slot starts:
#   1. a throwaway Postgres gets a copy of the live database (pg_dump | pg_restore; the live one is only read);
#   2. the new image starts on that copy as live renders it (BASE_URL from .env, no mail, no Discord, no IndexNow, data read-only),
#      inside the throwaway Postgres's own network namespace on Docker's default bridge (server01 has no address pool left for a new
#      network, 14 Dec 2026), not on Caddy's network, so no visitor reaches it;
#   3. scripts/change-gate.mjs (change-gate.json) compares its sitemap and a sample of its pages with the live site: sitemap dates
#      moved, new or dropped URLs and changed page bytes within the rolling budgets. Exit 1 or 2 stops the deploy, live keeps serving;
#   4. scripts/gate-html.mjs compares the HTML (not the JSON the gate is answered) of sampled pages, the indexable submissions outside
#      the sitemap included, and refuses the same way.
# Usage: bash scripts/deploy-check.sh <image> [change-gate flags...]   (e.g. --simulate-bulk for the proof that it refuses)
set -uo pipefail
cd "$(dirname "$0")/.."
img="${1:?image}"; shift
n="solveathome-gate-$$"
cleanup() { docker rm -f "$n-app" "$n-pg" >/dev/null 2>&1; }
trap cleanup EXIT
docker run -d --name "$n-pg" -e POSTGRES_USER=gate -e POSTGRES_PASSWORD=gate -e POSTGRES_DB=gate postgres:16-alpine >/dev/null
ok=0; for i in $(seq 1 60); do docker exec "$n-pg" pg_isready -h 127.0.0.1 -U gate -d gate >/dev/null 2>&1 && { ok=1; break; }; sleep 1; done
[ "$ok" = 1 ] || { echo "gate: the throwaway Postgres never started; the deploy stops"; exit 2; }
t0=$(date +%s)
docker exec solveathome-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  | docker exec -i "$n-pg" pg_restore -U gate -d gate --no-owner --no-acl 2>/tmp/solveathome-gate-restore.log \
  || echo "gate: pg_restore reported $(grep -c 'error' /tmp/solveathome-gate-restore.log) error(s), /tmp/solveathome-gate-restore.log"
echo "gate: database copied in $(( $(date +%s) - t0 ))s"
# The site's own settings that shape a page, without any key that sends something (mail, Discord, OAuth secret) or the live DB.
env=$(mktemp); grep -E '^(NODE_ENV|BASE_URL|SEED_REVIEWERS|OWNER_HANDLES|DUMPS_PUBLIC|MCP_WORK_BETA|GITHUB_CLIENT_ID|UMAMI[A-Z_]*|SPLASH_HOSTS)=' .env > "$env"
printf 'PORT=8600\nDATABASE_URL=postgres://gate:gate@127.0.0.1:5432/gate\nINDEXNOW_ENABLED=0\nEMAIL_ENABLED=0\nANNOUNCE_ENABLED=0\nKEPT_VISITS=0\n' >> "$env"
docker run -d --name "$n-app" --network "container:$n-pg" --env-file "$env" --user 1000:1000 --read-only --tmpfs /tmp --tmpfs /app/data/credentials --memory 4g \
  -v "$PWD/data/dumps:/app/data/dumps:ro" -v "$PWD/data/files:/app/data/files:ro" -v "$PWD/data/overlay:/app/data/overlay:ro" \
  -v "$PWD/data/repos:/app/data/repos:ro" -v "$PWD/data/seed:/app/data/seed:ro" "$img" >/dev/null
rm -f "$env"
ok=0
for i in $(seq 1 90); do
  docker exec "$n-app" wget -qO- http://localhost:8600/healthz 2>/dev/null | grep -q '"ok":true' && { ok=1; break; }
  docker ps -q -f "name=^$n-app$" | grep -q . || break
  sleep 2
done
[ "$ok" = 1 ] || { echo "gate: the candidate never answered; the deploy stops"; docker logs --tail 30 "$n-app" 2>&1; exit 2; }
mkdir -p data/gate
docker run --rm --network "container:$n-pg" -v "$PWD:/w:ro" -v "$PWD/data/gate:/gate" -w /w node:22-alpine \
  node scripts/change-gate.mjs --candidate http://127.0.0.1:8600 --ledger /gate/ledger.json "$@"
r=$?
# 4. scripts/gate-html.mjs (mba ask 13056): the HTML Google gets, which the change gate does not see on this site (it is answered
#    JSON), for the sitemap's pages and the record-challenge submissions that are indexable outside the sitemap (listed from the copy).
if [ "$r" = 0 ]; then
  docker exec "$n-pg" psql -U gate -d gate -tAc "SELECT '/projects/' || p.slug || '/submissions/' || s.id FROM challenge_submissions s JOIN problems p ON p.id = s.problem_id ORDER BY s.id" > data/gate/outside.txt \
    || { echo "gate: the submission list could not be read; the deploy stops"; exit 2; }
  docker run --rm --network "container:$n-pg" -v "$PWD:/w:ro" -v "$PWD/data/gate:/gate" -w /w node:22-alpine \
    node scripts/gate-html.mjs --candidate http://127.0.0.1:8600 --outside /gate/outside.txt
  r=$?
fi
[ "$r" = 0 ] || echo "change gate refused (exit $r): the deploy stops, the live slot keeps serving"
exit "$r"
