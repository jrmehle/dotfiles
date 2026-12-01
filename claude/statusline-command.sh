#!/bin/sh
# Claude Code status line — styled after robbyrussell oh-my-zsh theme
# Shows: directory, git branch, model, context usage, rate limits, session cost.
# Kept near 80 columns: branch names are the only part that grows, so they lose
# their owner prefix and get elided in the middle when long.
input=$(cat)

field() { echo "$input" | jq -r "$1 // empty"; }

# Green under 50%, yellow under 80%, red above.
heat() {
  n=$(printf '%.0f' "$1")
  if [ "$n" -lt 50 ]; then echo 32
  elif [ "$n" -lt 80 ]; then echo 33
  else echo 31
  fi
}

# "5h:13%" in a color that tracks how much of the limit is gone.
pct() {
  [ -n "$1" ] || return 0
  printf '\033[0;%sm%s%.0f%%\033[0m' "$(heat "$1")" "$2" "$1"
}

# jaredmehle/feature/rebuild-the-status-line -> feature/reb…tus-line
shorten() {
  echo "$1" |
    sed 's|^[^/]*/\([^/]*/.*\)$|\1|' |
    awk '{ print (length > 28) ? substr($0, 1, 16) "…" substr($0, length - 10) : $0 }'
}

cwd=$(field '.workspace.current_dir // .cwd')
dir=$(basename "$cwd")

# Git branch: prefer the worktree branch Claude reports, else ask git.
branch=$(field '.worktree.branch')
[ -z "$branch" ] && branch=$(git -C "$cwd" branch --show-current 2>/dev/null)
[ -n "$branch" ] && branch=$(shorten "$branch")

model=$(field '.model.display_name')
ctx=$(field '.context_window.used_percentage')
cost=$(field '.cost.total_cost_usd')

# Rate-limit percentages (Claude.ai subscribers only; absent for API-key users)
limits=$(
  set -- "$(pct "$(field '.rate_limits.five_hour.used_percentage')" 5h:)" \
         "$(pct "$(field '.rate_limits.seven_day.used_percentage')" 7d:)"
  echo "$*" | sed 's/^ *//;s/ *$//'
)

# Save limits for Herdr's usage bar
u="$HOME/.cache/over9k/usage"; mkdir -p "$u"
echo "$input" | jq -ce 'select(.rate_limits != null) | {at: (now | floor), five_hour: .rate_limits.five_hour, seven_day: .rate_limits.seven_day}' \
  > "$u/claude.json.tmp" 2>/dev/null && [ -s "$u/claude.json.tmp" ] && mv "$u/claude.json.tmp" "$u/claude.json" || rm -f "$u/claude.json.tmp"

# Inside Herdr: save the context for the sidebar, then show Over9k's line (a copy).
if [ -n "$HC_TERMINAL_ID" ]; then
  d="$HOME/.cache/herdr-app/claude"; mkdir -p "$d"
  f="$d/$(printf '%s' "$HC_TERMINAL_ID" | tr '/' '_').json"
  echo "$input" | jq -c '{at: (now | floor), ctx: .context_window.used_percentage}' > "$f.tmp" 2>/dev/null \
    && mv "$f.tmp" "$f" || rm -f "$f.tmp"
  line=$(printf '%s' "$input" | sh "$HOME/.claude/herdr-statusline.sh")
  [ -n "$cost" ] && line="$line$(printf '   cost \033[0;90m$%.2f\033[0m' "$cost")"
  printf '%s\n' "$line"
  exit 0
fi

printf '\033[0;36m%s\033[0m' "$dir"                                  # cyan dir
[ -n "$branch" ] && printf ' \033[0;33mgit:(\033[0;31m%s\033[0;33m)\033[0m' "$branch"
[ -n "$model" ]  && printf ' \033[0;35m%s\033[0m' "$model"           # magenta model
[ -n "$ctx" ]    && printf ' %s' "$(pct "$ctx" 'ctx ')"
[ -n "$limits" ] && printf ' %s' "$limits"
[ -n "$cost" ]   && printf ' \033[0;90m$%.2f\033[0m' "$cost"         # grey cost
printf '\n'
