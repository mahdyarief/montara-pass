#!/bin/sh
set -eu
cd "$(dirname "$0")"
out=${1:-dist}
mkdir -p "$out"
platform=$(go env GOOS)
arch=$(go env GOARCH)
case "$platform" in
  linux|darwin|windows) ;;
  *) echo "Only Linux, macOS and Windows are supported" >&2; exit 1 ;;
esac
version=${BUILD_VERSION:-0}
case "$version" in *[!0-9]*) exit 1 ;; esac
if [ "$platform" = windows ]; then
  GOOS=$(go env GOHOSTOS) GOARCH=$(go env GOHOSTARCH) go run ./cmd/winassets
  exe="$out/montara-pass-windows-$arch.exe"
  CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -H windowsgui -X main.buildVersion=$version -X main.previewChannel=true" -o "$exe" .
  size=$(wc -c < "$exe")
  echo "$exe $size bytes"
  test "$size" -lt 20000000 || { rm -f "$exe"; exit 1; }
  exit 0
fi
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X main.buildVersion=$version -X main.previewChannel=true" -o "$out/montara-pass" .
archive="$out/montara-pass-$platform-$arch.tar.gz"
sh setup-package.sh "$out" "$platform"
case "$platform" in
  linux) installer=Montara-Pass-Setup.sh ;;
  darwin) installer=Montara-Pass-Setup.app ;;
esac
tar -czf "$archive" -C "$out" montara-pass "$installer"
for file in "$out/montara-pass" "$archive"; do
  size=$(wc -c < "$file" | tr -d " ")
  echo "$file $size bytes"
  test "$size" -lt 20000000 || { rm -f "$archive"; exit 1; }
done
