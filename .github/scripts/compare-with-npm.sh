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
# It writes to <list> each version it found on npm, as name@version, one
# per line, and the publish step skips those alone. That step does not ask
# npm again: a version that appeared on npm since would be skipped without
# being compared. It is published instead, which npm refuses for a version
# it has, and the run fails.
#
# Each package is packed with npm pack in its directory, as npm publish
# packs it there. Exits with 1 when npm's package lacks a file this run
# packs, holds one it does not, or has one with other bytes. Fails when npm
# cannot say whether it has the version, as in an outage, and when it has
# the version but its tarball cannot be fetched. npm checks the tarball
# against the integrity hash in its registry, and runs no script.
#
# Usage: compare-with-npm.sh <version> <list>

set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <version> <list>" >&2
  exit 2
fi

version=$1
list=$2
: > "$list"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Whether npm has a version: returns 0 when it has, and 1 when npm answers
# that it has not (E404). npm view exits with 1 also when npm cannot be
# asked, as in an outage. Taken for "not on npm", that would leave a
# version that npm has uncompared, so any other answer stops the run.
on_npm() {
  local spec=$1 answer code=''
  if answer=$(npm view "$spec" version --json 2> /dev/null); then
    if [ "$(jq -r . <<< "$answer" 2> /dev/null)" = "${spec##*@}" ]; then
      return 0
    fi
  else
    code=$(jq -r '.error.code? // empty' <<< "$answer" 2> /dev/null || true)
    if [ "$code" = E404 ]; then
      return 1
    fi
  fi
  echo "::error::npm could not say whether it has $spec (${code:-no answer it could read}), so the run stops."
  exit 1
}

status=0
for dir in core matomo gtag overlay; do
  name=$(jq -r .name "packages/$dir/package.json")
  if ! on_npm "$name@$version"; then
    echo "$name@$version is not on npm, so this run publishes it from this build."
    continue
  fi
  echo "$name@$version" >> "$list"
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
