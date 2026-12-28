#!/usr/bin/env bash
# Optional local installation. No system changes or background service.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$(uname -sm)" == "Linux x86_64" ]] || { echo "Use the official Freenet installer for your platform."; exit 1; }
mkdir -p .tools
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for tool in freenet fdev; do
 if [[ "$tool" == "freenet" ]]; then
   digest=c4b7d1bda2b5fc06fc01bbea9a247c70bbf64b13c7ea44df81d557377077affc
 else
   digest=0e6ab0e18f6cead5db497001f8aad6f51393f63e241cacdf857400ee6659888f
 fi
 file="$tool-x86_64-unknown-linux-musl.tar.gz"
 curl -fsSL --retry 2 --proto '=https' --proto-redir '=https' "https://github.com/freenet/freenet-core/releases/download/v1.0.0/$file" -o "$tmp/$file"
 echo "$digest  $tmp/$file" | sha256sum -c -
 tar -xzf "$tmp/$file" -C "$tmp" "$tool"
 install -m 0755 "$tmp/$tool" ".tools/$tool"
 ".tools/$tool" --version
done
