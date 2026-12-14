#!/usr/bin/env bash
set -euo pipefail

changed_files="not a pull request, so everything"
if [ "$GITHUB_EVENT_NAME" = pull_request ]; then
  changed_files=$(git diff --name-only --no-renames HEAD^1 HEAD)
fi

reaches_no_test='docs/|brand/|fastlane/|README\.md$|LICENSE$|Gemfile(\.lock)?$|renovate\.json$'
reaches_no_swift_test="^($reaches_no_test|apps/|packages/|tooling/|package\.json$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|biome\.json$)"
reaches_no_web_test="^($reaches_no_test|core/|apps/desktop/src-tauri/|apps/web/)"

changed_beyond() {
  if grep -qvE "$1" <<<"$changed_files"; then echo true; else echo false; fi
}

{
  echo "swift=$(changed_beyond "$reaches_no_swift_test")"
  echo "web=$(changed_beyond "$reaches_no_web_test")"
} | tee -a "$GITHUB_OUTPUT"
