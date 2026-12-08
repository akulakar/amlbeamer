#!/bin/bash
# Build AMLBeamer.app and put it in ~/Applications.  Run from this folder:  ./build.sh
set -e
cd "$(dirname "$0")"

# Electron's unzip step (extract-zip/yauzl) silently aborts on Node > 24.
# Prefer a Homebrew LTS Node if one is installed alongside the default.
for v in 22 24 20; do
  if [ -x "/opt/homebrew/opt/node@$v/bin/node" ]; then
    export PATH="/opt/homebrew/opt/node@$v/bin:$PATH"
    break
  fi
done

command -v npm >/dev/null || { echo "Node.js is needed (brew install node@22)."; exit 1; }
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
if [ "$NODE_MAJOR" -gt 24 ]; then
  echo "Node $(node -v) breaks Electron's unzip step. Install an LTS Node:  brew install node@22"
  exit 1
fi
echo "Using Node $(node -v)"

# Remove a half-extracted Electron (left by an earlier run on a newer Node) so it reinstalls.
if [ -d node_modules/electron ] && [ ! -f node_modules/electron/path.txt ]; then
  rm -rf node_modules/electron
fi

npm install --save-dev electron@38.8.6 @electron/packager@18.3.6
npx electron-packager . AMLBeamer --platform=darwin --arch=arm64 --out=dist --overwrite \
  --app-bundle-id=app.amlbeamer.editor --extend-info=build/extend-info.plist \
  --ignore='^/dist' --ignore='^/tests' --ignore='^/build\.sh'

APP=dist/AMLBeamer-darwin-arm64/AMLBeamer.app
[ -d "$APP" ] || { echo "Packaging failed: $APP was not created."; exit 1; }

codesign --force --deep -s - "$APP"
mkdir -p ~/Applications
rm -rf ~/Applications/AMLBeamer.app
cp -R "$APP" ~/Applications/
echo "Installed ~/Applications/AMLBeamer.app"
