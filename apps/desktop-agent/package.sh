#!/bin/sh
set -eu
cd "$(dirname "$0")"
out=${1:-dist}
mkdir -p "$out"
platform=$(go env GOOS)
arch=$(go env GOARCH)
case "$platform" in
  linux|darwin) ;;
  *) echo "Only Linux and macOS are supported" >&2; exit 1 ;;
esac
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$out/montara-pass" .
archive="$out/montara-pass-$platform-$arch.tar.gz"
tar -czf "$archive" -C "$out" montara-pass
for file in "$out/montara-pass" "$archive"; do
  size=$(wc -c < "$file" | tr -d " ")
  echo "$file $size bytes"
  test "$size" -lt 20000000 || { rm -f "$archive"; exit 1; }
done
