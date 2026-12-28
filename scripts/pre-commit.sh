#!/bin/sh
# Okxmoney pre-commit hook (no husky needed): blocks commits that contain likely secrets.
# Install once:   ln -sf ../../scripts/pre-commit.sh .git/hooks/pre-commit && chmod +x scripts/pre-commit.sh
# Bypass (only if you are sure it's a false positive): add `secret-scan:ignore` to that line.
set -e
FILES=$(git diff --cached --name-only --diff-filter=ACMR)
[ -z "$FILES" ] && exit 0
# shellcheck disable=SC2086
node scripts/secret-scan.mjs $FILES
