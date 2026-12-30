#!/bin/sh
# Run after package.sh with the same output directory.
set -eu
umask 022
out=$(realpath "${1:-dist}")
cd "$(dirname "$0")"
test "$(go env GOHOSTARCH)" = amd64
version=$(sed -n 's/^const Current = "v\(.*\)"/\1/p' internal/version/version.go)
test -n "$version"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
runtime=${APPIMAGE_RUNTIME:-"$work/runtime"}
if [ ! -f "$runtime" ]; then
  curl -fLsS https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64 -o "$runtime"
fi
echo "617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46  $runtime" | sha256sum -c -
root=$work/AppDir
install -Dm755 "$out/montara-pass" "$root/usr/lib/montara-pass/montara-pass"
install -Dm644 montara.png "$root/montara-pass.png"
ln -s montara-pass.png "$root/.DirIcon"
cat > "$root/AppRun" <<'RUN'
#!/bin/sh
set -eu
if [ -x "$HOME/.local/bin/montara-pass" ]; then
  exec "$HOME/.local/bin/montara-pass" desktop
fi
exec "$(dirname "$0")/usr/lib/montara-pass/montara-pass" setup
RUN
chmod 755 "$root/AppRun"
cat > "$root/montara-pass.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Montara Pass
Exec=montara-pass-desktop
Icon=montara-pass
Categories=Utility;Security;
Terminal=false
DESKTOP
install -Dm755 "$root/AppRun" "$root/usr/bin/montara-pass-desktop"
sed -i 's|$(dirname "$0")/usr/|/usr/|' "$root/usr/bin/montara-pass-desktop"
image="$out/montara-pass-linux-amd64.AppImage"
mksquashfs "$root" "$work/root.squashfs" -all-root -noappend -comp gzip -quiet -no-progress
cat "$runtime" "$work/root.squashfs" > "$image"
chmod 755 "$image"
pkg="$work/deb"
mkdir -p "$pkg/DEBIAN"
mv "$root/usr" "$pkg/"
install -Dm644 montara.png "$pkg/usr/share/icons/hicolor/128x128/apps/montara-pass.png"
install -Dm644 "$root/montara-pass.desktop" "$pkg/usr/share/applications/com.montara.pass.desktop"
cat > "$pkg/DEBIAN/control" <<CONTROL
Package: montara-pass-desktop
Version: $version
Architecture: amd64
Maintainer: Montara Pass Desktop <mahdyarief@users.noreply.github.com>
Depends: python3, python3-gi, gir1.2-gtk-3.0, gir1.2-keybinder-3.0
Recommends: gir1.2-ayatanaappindicator3-0.1
Description: Montara Pass per-user desktop installer and launcher
 Open Montara Pass once to install the signed-update agent in your home.
CONTROL
deb="$out/montara-pass-linux-amd64.deb"
chmod 755 "$pkg" "$pkg/DEBIAN"
# Build without fakeroot, including on hosts without GNU tar's openat2.
python3 - "$pkg" "$deb" <<'PYDEB'
from pathlib import Path
import sys, tarfile, subprocess
pkg, dest = map(Path, sys.argv[1:])
def root(info):
    info.uid = info.gid = 0
    info.uname = info.gname = "root"
    return info
(pkg.parent / "debian-binary").write_text("2.0\n")
for name, path in [("control", pkg/"DEBIAN"/"control"), ("data", pkg/"usr")]:
    with tarfile.open(pkg.parent / (name + ".tar.gz"), "w:gz", format=tarfile.GNU_FORMAT) as archive:
        archive.add(path, "./"+path.name, filter=root)
dest.unlink(missing_ok=True)
subprocess.run(["ar", "rcD", dest, "debian-binary", "control.tar.gz", "data.tar.gz"], cwd=pkg.parent, check=True)
PYDEB
dpkg-deb --info "$deb" >/dev/null
for file in "$image" "$deb"; do
  size=$(wc -c < "$file")
  echo "$file $size bytes"
  test "$size" -lt 20000000
done
