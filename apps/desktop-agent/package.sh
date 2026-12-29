#!/bin/sh
set -eu
cd "$(dirname "$0")"
out=${1:-dist}
mkdir -p "$out"
CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o "$out/montara-pass" .
archive="$out/montara-pass-linux-$(go env GOARCH).tar.gz"
tar -czf "$archive" -C "$out" montara-pass
for file in "$out/montara-pass" "$archive"; do
  size=$(wc -c < "$file")
  echo "$file $size bytes"
  test "$size" -lt 20000000 || { rm -f "$archive"; exit 1; }
done
