#!/usr/bin/env bash
# 绕过 Ollama 自带下载器在代理环境下 unexpected EOF 的问题：
# 直接按 registry manifest 逐层 curl 断点续传，并校验 SHA256 后注册清单。
set -euo pipefail

MODEL="$1"
NAME="${MODEL%%:*}"
TAG="${MODEL##*:}"
BASE="https://registry.ollama.ai/v2/library/$NAME"
BLOBS="D:/ollama/models/blobs"
MANIFESTS="D:/ollama/models/manifests/registry.ollama.ai/library/$NAME"

mkdir -p "$BLOBS" "$MANIFESTS"
TMP="$(mktemp)"
LIST="$(mktemp)"
trap 'rm -f "$TMP" "$LIST"' EXIT

echo "[$(date +%H:%M:%S)] fetch manifest $MODEL"
curl -sS -L --retry 10 --retry-delay 2 --retry-all-errors --max-time 60 \
  -H "Accept: application/vnd.docker.distribution.manifest.v2+json" \
  "$BASE/manifests/$TAG" -o "$TMP"

python - "$TMP" <<'PY' > "$LIST"
import json, sys
d = json.load(open(sys.argv[1], encoding='utf-8'))
print(d['config']['digest'], d['config']['size'], sep='\t')
for layer in d['layers']:
    print(layer['digest'], layer['size'], sep='\t')
PY

while IFS=$'\t' read -r digest size; do
  hash="${digest#sha256:}"
  final="$BLOBS/sha256-$hash"
  part="$final.downloading"

  if [ -f "$final" ] && [ "$(stat -c %s "$final")" = "$size" ] \
     && [ "$(sha256sum "$final" | cut -d' ' -f1)" = "$hash" ]; then
    echo "[$(date +%H:%M:%S)] cached $hash"
    continue
  fi

  echo "[$(date +%H:%M:%S)] downloading $hash ($size bytes)"
  [ -f "$part" ] || : > "$part"
  curl -sS -L --retry 40 --retry-delay 2 --retry-all-errors -C - \
    -o "$part" "$BASE/blobs/$digest"

  if [ "$(sha256sum "$part" | cut -d' ' -f1)" != "$hash" ]; then
    echo "[$(date +%H:%M:%S)] hash mismatch, retry once: $hash"
    rm -f "$part"
    : > "$part"
    curl -sS -L --retry 40 --retry-delay 2 --retry-all-errors -C - \
      -o "$part" "$BASE/blobs/$digest"
  fi
  [ "$(sha256sum "$part" | cut -d' ' -f1)" = "$hash" ] || {
    echo "FATAL hash mismatch after retry: $hash" >&2
    exit 1
  }
  mv -f "$part" "$final"
done < "$LIST"

cp "$TMP" "$MANIFESTS/$TAG"
echo "[$(date +%H:%M:%S)] INSTALLED $MODEL"
