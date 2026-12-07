#!/usr/bin/env bash
#
# Compares each package's script-tag file, as this run built it, with the
# one in npm's tarball of the same version, for each package whose version
# is already on npm (#51). release.yml skips such a version, as when a
# failed release is re-run, but still attaches the files it built to the
# release, so they must be the bytes that npm has. Run it from the
# repository's root, after the build and before anything is published.
#
# Exits with 1 when a file differs or npm's tarball lacks it, and fails when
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
  if [ "$dir" = core ]; then
    file=kntnt-engagement-metrics.min.js
  else
    file=kntnt-engagement-metrics-$dir.min.js
  fi
  if ! npm view "$name@$version" version > /dev/null 2>&1; then
    echo "$name@$version is not on npm, so this run publishes it from this build."
    continue
  fi
  mkdir "$work/$dir"
  npm pack "$name@$version" --ignore-scripts --loglevel=warn --pack-destination "$work/$dir" > /dev/null
  tar -xzf "$work/$dir"/*.tgz -C "$work/$dir"
  on_npm="$work/$dir/package/dist/$file"
  if [ ! -f "$on_npm" ]; then
    echo "::error::$name@$version on npm has no dist/$file."
    status=1
  elif ! cmp -s "packages/$dir/dist/$file" "$on_npm"; then
    echo "::error::$file as built here differs from the one in $name@$version on npm."
    status=1
  else
    echo "$file as built here is the one in $name@$version on npm."
  fi
done

exit "$status"
