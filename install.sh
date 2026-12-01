#!/usr/bin/env bash
DOTFILES="$HOME/.dotfiles"

# Helper: backs up existing file if it's not already a symlink, then links
link() {
  local src="$1"   # file inside dotfiles repo
  local dst="$2"   # where it should appear on the system

  # Create parent directory if needed
  mkdir -p "$(dirname "$dst")"

  if [ -L "$dst" ]; then
    # Already a symlink, just re-point it
    ln -sfn "$src" "$dst"
  elif [ -f "$dst" ] || [ -d "$dst" ]; then
    # Real file exists — back it up before overwriting
    echo "Backing up $dst → $dst.bak"
    mv "$dst" "$dst.bak"
    ln -sfn "$src" "$dst"
  else
    # Nothing there, just link
    ln -sfn "$src" "$dst"
  fi
}

# Shell
link "$DOTFILES/shell/.zshrc"            "$HOME/.zshrc"

# Git
link "$DOTFILES/shell/.gitconfig"          "$HOME/.gitconfig"

# Mise
link "$DOTFILES/mise/config.toml"        "$HOME/.config/mise/config.toml"

# Ghostty (path differs per OS)
case "$(uname -s)" in
  Darwin)
    link "$DOTFILES/ghostty/config" \
      "$HOME/Library/Application Support/com.mitchellh.ghostty/config"
    link "$DOTFILES/sublimetext" \
      "$HOME/Library/Application Support/Sublime Text/Packages/User"
    ;;
  Linux)
    link "$DOTFILES/ghostty/config"      "$HOME/.config/ghostty/config"
    ;;
esac

# Ghostty themes (Ghostty looks here on every OS)
link "$DOTFILES/ghostty/themes"        "$HOME/.config/ghostty/themes"

# Claude Code status line
link "$DOTFILES/claude/statusline-command.sh" "$HOME/.claude/statusline-command.sh"
link "$DOTFILES/claude/herdr-statusline.sh"   "$HOME/.claude/herdr-statusline.sh"

# Herdr: link each file, since herdr writes its own files into these folders
find "$DOTFILES/herdr-app" -type f ! -name .DS_Store | while read -r src; do
  link "$src" "$HOME/.config/herdr-app/${src#"$DOTFILES/herdr-app/"}"
done
