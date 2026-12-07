#!/usr/bin/env bash
#
# Compares each package, as this run packs it, with npm's tarball of the
# same version, for each package whose version is already on npm (#51).
# release.yml skips such a version, as when a failed release is re-run, so
# npm's package must be the one this run would have published: every file,
# its ESM entry, its declarations and its manifest, not only its script-tag
# file. The release also attaches the script-tag files this run built, so
# they must be the bytes npm has. Run it from the repository's root, after
# the build and before anything is published.
#
# Each package is packed with npm pack in its directory, as npm publish
# packs it there. Exits with 1 when npm's package lacks a file this run
# packs, holds one it does not, or has one with other bytes, and fails when
# npm has the version but its tarball cannot be fetched. npm checks the
# tarball against the integrity hash in its registry, and runs no script.
#
# Usage: compare-with-npm.sh <version>

set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 <version>" >&2
  exit 2
fi

version=$1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

status=0
for dir in core matomo gtag overlay; do
  name=$(jq -r .name "packages/$dir/package.json")
  if ! npm view "$name@$version" version > /dev/null 2>&1; then
    echo "$name@$version is not on npm, so this run publishes it from this build."
    continue
  fi
  mkdir -p "$work/$dir/here" "$work/$dir/npm"
  (cd "packages/$dir" && npm pack --ignore-scripts --loglevel=warn --pack-destination "$work/$dir/here") > /dev/null
  npm pack "$name@$version" --ignore-scripts --loglevel=warn --pack-destination "$work/$dir/npm" > /dev/null
  tar -xzf "$work/$dir"/here/*.tgz -C "$work/$dir/here"
  tar -xzf "$work/$dir"/npm/*.tgz -C "$work/$dir/npm"
  # Relative paths, so that each difference names the file, as in
  # "Files here/package/dist/index.js and npm/package/dist/index.js differ".
  if differences=$(cd "$work/$dir" && diff -rq here/package npm/package); then
    echo "$name@$version as packed here is the one on npm."
  else
    echo "::error::$name@$version as packed here differs from the one on npm."
    printf '%s\n' "$differences"
    status=1
  fi
done

exit "$status"
