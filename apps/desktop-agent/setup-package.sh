#!/bin/sh
set -eu
cd "$1"
case "$2" in
  linux)
    cat > Montara-Pass-Setup.sh <<'SCRIPT'
#!/bin/sh
exec "$(dirname "$0")/montara-pass" setup
SCRIPT
    chmod 755 Montara-Pass-Setup.sh
    ;;
  darwin)
    contents=Montara-Pass-Setup.app/Contents
    mkdir -p "$contents/MacOS"
    # Keep the app self-contained when launched from Finder. Tar stores
    # the executable only once when montara-pass is archived first.
    ln -f montara-pass "$contents/MacOS/montara-pass"
    cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.montara.pass.setup</string>
<key>CFBundleName</key><string>Montara Pass Setup</string>
<key>CFBundleExecutable</key><string>montara-pass</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
</dict></plist>
PLIST
    ;;
  *) exit 1 ;;
esac
