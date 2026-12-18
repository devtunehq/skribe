#!/usr/bin/env bash
# Run after building. Keep the tested tarball for the separate staging job.
set -euo pipefail

version=$(node -p "require('./package.json').version")
test "$(node -p "require('./package.json').name")" = skribe-editor
test "$(node -p "require('./package-lock.json').packages[''].version")" = "$version"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
npm pack --silent --ignore-scripts --pack-destination "$tmp"
archive="$tmp/skribe-editor-$version.tgz"
tar -xzf "$archive" -C "$tmp"
test -s "$tmp/package/dist/index.html"
test -x "$tmp/package/bin/skribe.mjs"
test "$("$tmp/package/bin/skribe.mjs" --version)" = "$version"
mv "$archive" skribe-editor.tgz
echo "Verified skribe-editor@$version"
