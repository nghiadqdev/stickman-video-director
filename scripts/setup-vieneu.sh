#!/usr/bin/env bash
# Install the VieNeu-TTS v3 Turbo local server used by Stickman Studio.
# Model weights (~2.2 GB) download on the first synthesis, not here.
set -euo pipefail

TARGET="${VIENEU_DIR:-$HOME/tools/VieNeu-TTS}"
REPO="https://github.com/pnnbao97/VieNeu-TTS.git"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

command -v git >/dev/null || { echo "Cần git."; exit 1; }

if ! command -v uv >/dev/null; then
  say "Chưa có uv. Cài bằng Homebrew:"
  echo "  brew install uv"
  echo "Hoặc: curl -LsSf https://astral.sh/uv/install.sh | sh"
  exit 1
fi

mkdir -p "$(dirname "$TARGET")"

if [ -d "$TARGET/.git" ]; then
  say "Cập nhật VieNeu-TTS tại $TARGET"
  git -C "$TARGET" pull --ff-only
else
  say "Clone VieNeu-TTS vào $TARGET"
  git clone --depth 1 "$REPO" "$TARGET"
fi

say "Cài phụ thuộc (Python 3.12 do uv quản lý, không cần torch cho CPU)"
cd "$TARGET"
uv sync

say "Xong. Mỗi phiên làm việc chạy:"
echo "  cd \"$TARGET\""
echo "  uv run python -m apps.openai_speech"
echo
echo "Máy chủ sẽ ở http://127.0.0.1:8000"
echo "Kiểm tra: curl -s http://127.0.0.1:8000/health"
