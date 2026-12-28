#!/bin/sh
# 只创建独立的 Web 配置。使用方式见 docs/ASTRA63.md。
set -eu
export DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
case "$DSH_HOME" in
  /*) ;;
  *) DSH_HOME="$PWD/$DSH_HOME" ;;
esac
cd "$(dirname "$0")/.."
version=$(dsh --version)
if [ "$version" != '0.4.0-rc.1' ]; then
  echo "此兼容配置只验证过 DSH 0.4.0-rc.1，当前为 ${version}，未安装。" >&2
  exit 1
fi
profile=collab-astra63
dir="$DSH_HOME/profiles/$profile"

# Archive an incomplete profile so another run can start cleanly.
save_failed_profile() {
  [ -d "$dir" ] || return 0
  failed="$dir.failed"
  suffix=0
  while [ -e "$failed" ] || [ -L "$failed" ]; do
    suffix=$((suffix + 1))
    failed="$dir.failed.$suffix"
  done
  mv "$dir" "$failed" && echo "安装失败，已保留未完成配置 ${failed}。" >&2
}
# Claim the profile atomically. Only its creator may archive it on failure.
mkdir -p "$DSH_HOME/profiles"
if ! mkdir "$dir" 2>/dev/null; then
  if [ -e "$dir" ] || [ -L "$dir" ]; then
    echo "保留已有配置 ${dir}。若已装好，请用 dsh --profile $profile 启动。" >&2
  else
    echo "无法创建配置目录 ${dir}。" >&2
  fi
  exit 1
fi
trap save_failed_profile EXIT

dsh --profile "$profile" --from-default-profile web --dump-config >/dev/null
cat >>"$dir/pnpm-workspace.yaml" <<'YAML'

overrides:
  '@deepseek-ai/dsh-subagent-codex@0.4.0-rc.1>@openai/codex': '0.180.0'
YAML
bundle=$(npm pack --ignore-scripts --silent --pack-destination "$dir")
dsh plugin --profile "$profile" add -w --ignore-scripts --save-exact \
  @deepseek-ai/dsh-subagent-codex@0.4.0-rc.1 "$dir/$bundle"
cat >"$dir/cordis.patch.yml" <<'YAML'
- id: agent-preset-registry
  config:
    default: standard
    selectedDefault: collab
- id: subagent-codex
  config:
    model: gpt-6.3-astra
    permissionMode: approve-for-me
YAML
dsh --profile "$profile" --dump-config >/dev/null
"$dir/node_modules/.bin/codex" --version | grep -Fx 'codex-cli 0.180.0'
trap - EXIT
echo "已创建 ${profile}。启动命令为 dsh --profile $profile"
