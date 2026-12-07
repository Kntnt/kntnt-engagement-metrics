#!/usr/bin/env bash
#
# Prints the SRI hash of each file as a line of a release's SRI.txt: the
# file's name, then sha384- and its SHA-384 in base64. release.yml writes
# SRI.txt with it in the publish and dry-run jobs.
#
# Fails, and prints nothing, when hashing fails or a digest is not a
# SHA-384 in base64: 64 characters, since its 48 bytes need no padding. A
# site copies a hash from SRI.txt into integrity, and Chromium runs a
# script whose hash it cannot parse, such as "sha384-" alone, as if it had
# none, so such a line must stop the release before it is attested.
#
# Usage: sri.sh <file>...

set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <file>..." >&2
  exit 2
fi

lines=()
for file in "$@"; do
  if ! digest=$(openssl dgst -sha384 -binary "$file" | openssl base64 -A); then
    echo "Cannot hash $file." >&2
    exit 1
  fi
  if ! [[ $digest =~ ^[A-Za-z0-9+/]{64}$ ]]; then
    echo "The SHA-384 of $file is not 64 characters of base64: '$digest'." >&2
    exit 1
  fi
  lines+=("${file##*/} sha384-$digest")
done
printf '%s\n' "${lines[@]}"
