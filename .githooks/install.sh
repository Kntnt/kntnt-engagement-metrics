#!/bin/sh
# Points Git at the hooks in .githooks, which `bun install` does through the
# root's `prepare` script (#59). Git runs a hook from the top of the working
# tree, so the relative path makes each checkout run its own hooks, and each
# hook runs the lefthook in its own checkout's node_modules.
#
# Only the main checkout sets it. A linked worktree shares the main
# checkout's configuration and hooks, and a `bun install` there left them
# pointing at the worktree's lefthook, gone once the worktree was removed.
# Outside a Git checkout, as in an unpacked tarball, there is nothing to do.

common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || exit 0
own=$(git rev-parse --path-format=absolute --git-dir) || exit 0
[ "$own" = "$common" ] || exit 0

git config core.hooksPath .githooks || exit 1

# lefthook's own hooks, written by `lefthook install` before #59, named the
# absolute path of one checkout's lefthook and let a commit through when it
# was gone. Git no longer runs them, but they would come back to life if
# core.hooksPath were unset, so they go. A hook of anyone else's stays.
for hook in pre-commit pre-push; do
  if grep -q call_lefthook "$common/hooks/$hook" 2>/dev/null; then
    rm -f "$common/hooks/$hook"
  fi
done
