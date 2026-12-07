#!/usr/bin/env bash
#
# Lists the findings in the SARIF files that CodeQL, zizmor and osv-scanner
# write, as annotations on the run and in the job's summary. Whether a high
# or critical finding fails CI is decided in one place, SECURITY_FINDINGS at
# the top of .github/workflows/ci.yml: "warn" lets the job pass, and "fail"
# fails it (#49, #51). A finding of a lower grade only warns.
#
# High or critical is GitHub's measure: a security severity of 7.0 or more,
# which CodeQL and osv-scanner give their rules, and of 9.0 or more for
# critical. zizmor gives none, so its own severity "High", its highest,
# counts as high. Below them, 4.0 or more is medium and anything above 0
# low, zizmor's own severities count as they are, and a finding with
# neither is unrated.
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

# One finding per line: grade, the finding as a row of the summary's table,
# path, line, rule and the first line of the message, separated by tabs.
# CodeQL keeps its rules in tool.extensions and the others in tool.driver,
# so both are searched. osv-scanner gives absolute file: URIs, so paths are
# made relative to the checkout, as annotations need them.
findings=$(jq -r --arg root "${GITHUB_WORKSPACE:-$PWD}" '
  # Text that Markdown shows as it is, in one cell of a table. A pull
  # request controls the paths and what a message quotes, which could
  # otherwise add a link, emphasis, a code span, HTML or a cell. CommonMark
  # shows an ASCII punctuation character with a backslash before it as the
  # character itself, and GitHub ends no cell at such a |. A tab or a line
  # break, which would end the row, becomes a space. The filters that
  # GitHub runs after Markdown still link an email address, a mailto: or
  # xmpp: address and an @ mention, which no escape stops.
  def markdown: gsub("[\t\n\r]"; " ") | gsub("(?<c>[!-/:-@\\[-`{-~])"; "\\\(.c)");
  .runs[]
  | ([.tool.driver.rules[]?] + [.tool.extensions[]?.rules[]?]) as $rules
  | .results[]?
  | . as $result
  | ($result.ruleId // $result.rule.id // "") as $id
  | (first($rules[] | select(.id == $id)) // {}) as $rule
  | (($rule.properties["security-severity"] // $result.properties["security-severity"])
      | try tonumber catch null) as $score
  | ($result.properties["zizmor/severity"] // "" | ascii_downcase) as $zizmor
  | if $score != null and $score >= 9 then "critical"
    elif $score != null and $score >= 7 then "high"
    elif $zizmor == "high" then "high"
    elif $score != null and $score >= 4 then "medium"
    elif $score != null and $score > 0 then "low"
    elif $zizmor != "" then $zizmor
    else "unrated" end
  | . as $severity
  | ($result.locations[0].physicalLocation // {}) as $where
  | [
      $severity,
      ($where.artifactLocation.uri // "" | sub("^file://"; "")
        | ltrimstr($root + "/")),
      ($where.region.startLine // 1 | tostring),
      $id,
      ($result.message.text // "" | split("\n")[0] | gsub("\t"; " "))
    ]
  | . as [$severity, $path, $line, $rule, $message]
  # The row goes in as it is, because @tsv would double its backslashes, and
  # it holds no tab or line break. It comes second, where it cannot shift:
  # read takes the two tabs around an empty field for one, and neither the
  # grade nor the row is ever empty.
  | ([$severity] | @tsv) + "\t"
    + "| \([$severity, "\($path):\($line)", $rule, $message] | map(markdown) | join(" | ")) |"
    + "\t" + ([$path, $line, $rule, $message] | @tsv)
' "$@")

# The high and critical findings, which SECURITY_FINDINGS decides about,
# and the lower ones, which only warn.
major=$(grep -E $'^(critical|high)\t' <<< "$findings" || true)
minor=$(grep -vE $'^(critical|high)\t' <<< "$findings" | grep -v '^$' || true)

# The number of findings in a list of them, one per line.
count_of() {
  if [ -z "$1" ]; then
    echo 0
  else
    printf '%s\n' "$1" | wc -l | tr -d ' '
  fi
}
count=$(count_of "$major")
lower=$(count_of "$minor")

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

# Writes each finding in a list as an annotation of the given level.
annotate() {
  local level=$1 severity path line rule message
  [ -n "$2" ] || return 0
  while IFS=$'\t' read -r severity _ path line rule message; do
    printf '::%s file=%s,line=%s,title=%s::%s\n' "$level" \
      "$(escape_property "$path")" "$(escape_property "$line")" \
      "$(escape_property "$tool ($severity)")" \
      "$(escape_data "$rule: $message")"
  done <<< "$2"
}

# The high and critical findings first: GitHub shows only the first few
# annotations of each level in a step, and with SECURITY_FINDINGS=warn they
# are warnings too.
annotate "$level" "$major"
annotate warning "$minor"

# Writes a list of findings as a table in Markdown, from the rows that jq
# escaped (above).
table() {
  local row
  [ -n "$1" ] || return 0
  echo "| Severity | Place | Rule | Message |"
  echo "|---|---|---|---|"
  while IFS=$'\t' read -r _ row _; do
    printf '%s\n' "$row"
  done <<< "$1"
  echo
}

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### $tool: $count high or critical finding(s)"
    echo
    table "$major"
    echo "#### $tool: $lower finding(s) of a lower grade, which only warn"
    echo
    table "$minor"
    echo "SECURITY_FINDINGS is \`$mode\` in \`.github/workflows/ci.yml\`. Every finding is also under Security → Code scanning."
  } >> "$GITHUB_STEP_SUMMARY"
fi

echo "$tool: $count high or critical finding(s), and $lower of a lower grade, SECURITY_FINDINGS=$mode."
if [ "$count" -gt 0 ] && [ "$mode" = fail ]; then
  exit 1
fi
