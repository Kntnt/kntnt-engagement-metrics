#!/usr/bin/env bash
#
# Lists the high and critical findings in the SARIF files that CodeQL, zizmor
# and osv-scanner write, as annotations on the run and in the job's summary.
# Whether such a finding fails CI is decided in one place, SECURITY_FINDINGS
# at the top of .github/workflows/ci.yml: "warn" lets the job pass, and
# "fail" fails it (#49, #51).
#
# High or critical is GitHub's measure: a security severity of 7.0 or more,
# which CodeQL and osv-scanner give their rules, and of 9.0 or more for
# critical. zizmor gives none, so its own severity "High", its highest,
# counts as high.
#
# The tools' own files leave out a finding the maintainer has accepted, such
# as osv-scanner.toml, so the SARIF holds only the findings still open.
#
# Usage: security-findings.sh <tool> <file.sarif>...

set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: $0 <tool> <file.sarif>..." >&2
  exit 2
fi

tool=$1
shift

mode=${SECURITY_FINDINGS:-warn}
case "$mode" in
  warn) level=warning ;;
  fail) level=error ;;
  *)
    echo "::error::SECURITY_FINDINGS must be warn or fail, not '$mode'."
    exit 1
    ;;
esac

# One finding per line: severity, path, line, rule and the first line of the
# message, separated by tabs. CodeQL keeps its rules in tool.extensions and
# the others in tool.driver, so both are searched. osv-scanner gives absolute
# file: URIs, inside its container on CI, so paths are made relative to the
# checkout, as annotations need them.
findings=$(jq -r --arg root "${GITHUB_WORKSPACE:-$PWD}" '
  .runs[]
  | ([.tool.driver.rules[]?] + [.tool.extensions[]?.rules[]?]) as $rules
  | .results[]?
  | . as $result
  | ($result.ruleId // $result.rule.id // "") as $id
  | (first($rules[] | select(.id == $id)) // {}) as $rule
  | (($rule.properties["security-severity"] // $result.properties["security-severity"])
      | try tonumber catch null) as $score
  | if $score != null and $score >= 9 then "critical"
    elif $score != null and $score >= 7 then "high"
    elif $result.properties["zizmor/severity"] == "High" then "high"
    else empty end
  | . as $severity
  | ($result.locations[0].physicalLocation // {}) as $where
  | [
      $severity,
      ($where.artifactLocation.uri // "" | sub("^file://"; "")
        | ltrimstr($root + "/") | ltrimstr("/github/workspace/")),
      ($where.region.startLine // 1 | tostring),
      $id,
      ($result.message.text // "" | split("\n")[0] | gsub("\t"; " "))
    ]
  | @tsv
' "$@")

count=0
if [ -n "$findings" ]; then
  count=$(printf '%s\n' "$findings" | wc -l | tr -d ' ')
fi

# Workflow commands end at a line break and read % as an escape, and their
# properties also end at a comma or a colon. A message can quote the scanned
# files, which a pull request controls, so it is kept to one line (above) and
# escaped here.
escape_data() {
  local s=${1//'%'/'%25'}
  s=${s//$'\r'/'%0D'}
  printf '%s' "${s//$'\n'/'%0A'}"
}
escape_property() {
  local s
  s=$(escape_data "$1")
  s=${s//':'/'%3A'}
  printf '%s' "${s//','/'%2C'}"
}

if [ "$count" -gt 0 ]; then
  while IFS=$'\t' read -r severity path line rule message; do
    printf '::%s file=%s,line=%s,title=%s::%s\n' "$level" \
      "$(escape_property "$path")" "$(escape_property "$line")" \
      "$(escape_property "$tool ($severity)")" \
      "$(escape_data "$rule: $message")"
  done <<< "$findings"
fi

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### $tool: $count high or critical finding(s)"
    echo
    if [ "$count" -gt 0 ]; then
      echo "| Severity | Place | Rule | Message |"
      echo "|---|---|---|---|"
      while IFS=$'\t' read -r severity path line rule message; do
        echo "| $severity | \`$path:$line\` | \`$rule\` | ${message//|/\\|} |"
      done <<< "$findings"
      echo
    fi
    echo "SECURITY_FINDINGS is \`$mode\` in \`.github/workflows/ci.yml\`. Every finding, whatever its severity, is under Security → Code scanning."
  } >> "$GITHUB_STEP_SUMMARY"
fi

echo "$tool: $count high or critical finding(s), SECURITY_FINDINGS=$mode."
if [ "$count" -gt 0 ] && [ "$mode" = fail ]; then
  exit 1
fi
