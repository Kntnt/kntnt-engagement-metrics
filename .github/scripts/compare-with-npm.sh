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
# The files are not all that npm serves (#52). npm installs a package by
# the manifest in its registry, which a version published by hand can make
# differ from the package.json in its tarball, so that manifest must be the
# one this run packs, in the fields npm installs from. And the files would
# match also if someone with the maintainer's npm account had published
# this build by hand, which npm tells by the version's provenance alone. So
# npm's version must carry npm's provenance, naming this repository,
# release.yml and the release's tag, for the tarball npm serves.
#
# It writes to <list> each version it found on npm, as name@version, one
# per line, and the publish step skips those alone. That step does not ask
# npm again: a version that appeared on npm since would be skipped without
# being compared. It is published instead, which npm refuses for a version
# it has, and the run fails.
#
# Each package is packed with npm pack in its directory, as npm publish
# packs it there. Exits with 1 when npm's package lacks a file this run
# packs, holds one it does not, or has one with other bytes, when npm's
# manifest differs from the package.json packed here, and when the
# version's provenance is missing or names another run, package or
# tarball, saying why. Fails when npm cannot say whether it has the
# version, as in an outage, and when it has the version but its manifest,
# its tarball or its provenance cannot be fetched. npm checks the tarball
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

# The predicate type of npm's provenance, SLSA v1, and its build type for
# a workflow run of GitHub Actions.
slsa=https://slsa.dev/provenance/v1
github=https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1

# The run that publishes a release: release.yml in this repository, on the
# release's tag, as npm's trusted publisher names the first two.
repository=https://github.com/Kntnt/kntnt-engagement-metrics
workflow=.github/workflows/release.yml
ref=refs/tags/v$version

# The fields of a version's manifest that npm installs it by: those of the
# registry's abbreviated metadata, and scripts, from which npm tells
# whether the version has an install script. Since 10.4.0 npm installs
# from the full manifest, and reads four more fields there: libc, which
# like os and cpu stops an install on a platform it leaves out;
# bundledDependencies, which npm reads as bundleDependencies when that is
# missing; gypfile, which decides whether npm builds a binding.gyp; and
# man, the manual pages it links for a global install. npm installs a
# package by the registry's manifest, not by the package.json in its
# tarball, and a version published by hand can have a manifest that
# differs from its tarball's, with a dependency or a script that the
# tarball lacks. Left out: deprecated, which npm deprecate sets after
# publishing, directories, which npm adds empty and reads only from a
# package on disk, and what the registry writes itself, dist,
# _hasShrinkwrap and hasInstallScript.
install_fields='["name", "version", "dependencies", "acceptDependencies", "optionalDependencies",
  "devDependencies", "bundleDependencies", "bundledDependencies", "peerDependencies",
  "peerDependenciesMeta", "bin", "man", "engines", "os", "cpu", "libc", "gypfile", "funding",
  "scripts"]'

# Whether npm's manifest of a version is the package.json packed here, in
# the fields npm installs from: returns 0 when it is, and 1, naming each
# field that differs, when it is not.
same_manifest() {
  local spec=$1 manifest=$2 packed=$3 fields
  fields=$(jq -rn --argjson fields "$install_fields" --slurpfile npm "$manifest" --slurpfile here "$packed" \
    '[$fields[] | select($npm[0][.] != $here[0][.])] | join(", ")')
  if [ -n "$fields" ]; then
    echo "::error::npm's manifest of $spec has other $fields than the package.json packed here, and npm installs from its manifest."
    return 1
  fi
}

# The registry that npm view and npm pack ask, with its provenance.
registry=$(npm config get registry)
registry=${registry%/}/

# Whether release.yml published npm's version: returns 0 when the version
# carries npm's provenance, and 1, saying why, when it does not, as when
# someone with the maintainer's npm account published it by hand.
published_by_release() {
  local spec=$1 manifest=$2 name=${1%@*} attestations statement subject sha512
  if [ "$(jq -r '.dist.attestations.provenance.predicateType // empty' "$manifest")" != "$slsa" ]; then
    echo "::error::$spec on npm has no provenance, so release.yml did not publish it, as when it is published by hand."
    return 1
  fi
  # The registry's own address for the version's attestations, which
  # dist.attestations.url gives, but built here, so that the provenance
  # comes from npm's registry whatever the version's manifest says.
  if ! attestations=$(curl -fsS --retry 3 "${registry}-/npm/v1/attestations/${name/\//%2f}@${spec##*@}"); then
    echo "::error::npm's registry could not give the provenance of $spec, so the run fails."
    return 1
  fi
  # The provenance's statement, the payload of its Sigstore bundle, in
  # base64. npm's registry verifies the bundle before it accepts a version
  # with provenance, and refuses the version otherwise, so the statement is
  # read here without checking its signature again, which would need
  # Sigstore's tools.
  if ! statement=$(jq -er --arg type "$slsa" \
    '[.attestations[]? | select(.predicateType == $type)] | if length == 1 then .[0].bundle.dsseEnvelope.payload else error end' \
    <<< "$attestations" | base64 -d) || ! jq -e . <<< "$statement" > /dev/null 2>&1; then
    echo "::error::npm's registry gave no provenance of $spec that could be read, so the run fails."
    return 1
  fi
  # What the provenance is of: the version, as a package URL with the
  # scope's @ written %40, and the tarball, by its SHA-512, which
  # dist.integrity gives in base64 and npm pack checks the tarball against.
  # Without it, the provenance of another package or version could pass.
  subject="pkg:npm/%40${name#@}@${spec##*@}"
  sha512=$(jq -r '.dist.integrity // empty' "$manifest" | sed -n 's/^sha512-//p' | base64 -d | od -An -v -tx1 | tr -d ' \n') || sha512=''
  if ! jq -e --arg name "$subject" --arg sha512 "$sha512" \
    '$sha512 != "" and any(.subject[]?; .name == $name and .digest.sha512 == $sha512)' <<< "$statement" > /dev/null; then
    echo "::error::The provenance of $spec on npm is of $(jq -r '[.subject[]? | "\(.name) with SHA-512 \(.digest.sha512)"] | join(", ")' <<< "$statement"), not of $subject with SHA-512 ${sha512:-unknown}, the tarball npm serves."
    return 1
  fi
  if ! jq -e --arg type "$github" --arg repository "$repository" --arg path "$workflow" --arg ref "$ref" \
    '.predicate.buildDefinition | .buildType == $type and (.externalParameters.workflow | .repository == $repository and .path == $path and .ref == $ref)' \
    <<< "$statement" > /dev/null; then
    echo "::error::The provenance of $spec on npm names $(jq -r '.predicate.buildDefinition.externalParameters.workflow // {} | "\(.repository) \(.path) at \(.ref)"' <<< "$statement"), not $repository $workflow at $ref, so release.yml did not publish it at the release's tag."
    return 1
  fi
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
  if ! npm view "$name@$version" --json > "$work/$dir/manifest.json" 2> /dev/null; then
    echo "::error::npm could not give its manifest of $name@$version, so the run stops."
    exit 1
  fi
  (cd "packages/$dir" && npm pack --ignore-scripts --loglevel=warn --pack-destination "$work/$dir/here") > /dev/null
  npm pack "$name@$version" --ignore-scripts --loglevel=warn --pack-destination "$work/$dir/npm" > /dev/null
  tar -xzf "$work/$dir"/here/*.tgz -C "$work/$dir/here"
  tar -xzf "$work/$dir"/npm/*.tgz -C "$work/$dir/npm"
  # Relative paths, so that each difference names the file, as in
  # "Files here/package/dist/index.js and npm/package/dist/index.js differ".
  same=true
  if ! differences=$(cd "$work/$dir" && diff -rq here/package npm/package); then
    echo "::error::$name@$version as packed here differs from the one on npm."
    printf '%s\n' "$differences"
    same=false
  fi
  same_manifest "$name@$version" "$work/$dir/manifest.json" "$work/$dir/here/package/package.json" || same=false
  published_by_release "$name@$version" "$work/$dir/manifest.json" || same=false
  if $same; then
    echo "$name@$version as packed here is the one on npm, which release.yml published at $ref."
  else
    status=1
  fi
done

exit "$status"
