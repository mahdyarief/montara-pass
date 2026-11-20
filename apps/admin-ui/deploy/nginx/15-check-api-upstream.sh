#!/bin/sh
# Runs before 20-envsubst-on-templates.sh. Without API_UPSTREAM the rendered
# config contains a literal ${API_UPSTREAM} and nginx dies with the cryptic
# "unknown api_upstream variable" — fail first, with the real reason.
if [ -z "$API_UPSTREAM" ]; then
    echo "ERROR: API_UPSTREAM is not set. It is the origin nginx proxies /api to," >&2
    echo '       e.g. docker run -e API_UPSTREAM=https://app.montarapass.com ...' >&2
    exit 1
fi
