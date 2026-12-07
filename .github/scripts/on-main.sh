#!/usr/bin/env bash
#
# Fails unless the commit a release is cut from is on main: the commit at
# the tip of origin/main or one before it. Every release is cut from main,
# since a fix comes only as the latest 2.x (SECURITY.md), so a release tag
# on a commit that main does not have is a mistake, such as a tag pushed
# before main was fast-forwarded to its commit, and would publish code that
# main does not have. If a maintenance branch ever appears, loosen this
# check to let its commits through too.
#
# It stops such a mistake, not someone who holds the maintainer's account:
# GitHub runs the release.yml of the tagged commit, from which they could
# remove the check.
#
# Needs the history of the commit and of origin/main, as a checkout with
# fetch-depth: 0 has them. Run it from the repository's root.
#
# Usage: on-main.sh [<commit>]    (default: $GITHUB_SHA)

set -euo pipefail

commit=${1:-${GITHUB_SHA:-}}
if [ -z "$commit" ]; then
  echo "Usage: $0 [<commit>], or set GITHUB_SHA" >&2
  exit 2
fi

if ! git rev-parse --quiet --verify 'origin/main^{commit}' > /dev/null; then
  echo "::error::This checkout has no origin/main, so the release cannot be checked against main. Check out with fetch-depth: 0."
  exit 1
fi
if ! git rev-parse --quiet --verify "$commit^{commit}" > /dev/null; then
  echo "::error::$commit is not in this checkout, so it cannot be checked against main."
  exit 1
fi

# 0 when the commit is origin/main or one before it, 1 when it is not, and
# anything else when git cannot tell.
status=0
git merge-base --is-ancestor "$commit" origin/main || status=$?
case "$status" in
  0) echo "$commit is on main." ;;
  1)
    echo "::error::$commit is not on main. Every release is cut from main: land the commit on main, then release it."
    exit 1
    ;;
  *)
    echo "::error::git could not tell whether $commit is on main."
    exit 1
    ;;
esac
