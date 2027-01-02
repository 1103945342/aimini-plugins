#!/usr/bin/env python3
"""AIiMini plugin market validator, index generator, and PR report builder.

Pure Python 3 standard library. Uses `node --check` when a working Node.js binary
is available in PATH (GitHub Actions CI always installs Node 20).
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
PLUGINS_DIR = ROOT / "plugins"
INDEX_FILE = ROOT / "index.json"
README_FILE = ROOT / "README.md"

TABLE_START = "<!-- PLUGINS_TABLE_START -->"
TABLE_END = "<!-- PLUGINS_TABLE_END -->"

ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,63}$")
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")
ALLOWED_RUNTIMES = {"js", "node-cordis", "node", "cordis"}
ALLOWED_PERMISSIONS = {
    "ui.slot",
    "overlay",
    "system.overlay",
    "page",
    "theme",
    "hooks",
    "commands",
    "tools",
    "app",
    "channel",
    "cron",
    "network",
    "net.server",
    "http",
    "shell",
    "fs",
    "*",
}
ALLOWED_CONFIG_TYPES = {"string", "number", "boolean"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
FORBIDDEN_BINARY_EXTS = {".exe", ".dll", ".so", ".dylib", ".apk", ".dex", ".jar"}
MAX_PLUGIN_BYTES = 2 * 1024 * 1024  # 2 MB
MAX_ICON_BYTES = 512 * 1024  # 512 KB

SECRET_PATTERNS = [
    ("OpenAI-like key", re.compile(r"sk-[A-Za-z0-9_-]{20,}")),
    ("GitHub classic token", re.compile(r"ghp_[A-Za-z0-9]{20,}")),
    ("GitHub fine-grained token", re.compile(r"github_pat_[A-Za-z0-9_]{20,}")),
    ("Google API key", re.compile(r"AIza[0-9A-Za-z_-]{35}")),
]

ENTRY_EXPORT_RE = re.compile(
    r"(export\s+(?:async\s+)?function\s+apply\b|module\.exports\b|\bfunction\s+apply\s*\()"
)


def detect_working_node() -> str | None:
    node = shutil.which("node")
    if not node:
        return None
    try:
        res = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=5)
        return node if res.returncode == 0 else None
    except Exception:
        return None


def is_relative_image(icon: str) -> bool:
    s = icon.strip()
    if not s or s.startswith(("http://", "https://", "data:")):
        return False
    return Path(s).suffix.lower() in IMAGE_EXTS


def check_js_syntax(node_bin: str, entry_path: Path) -> str | None:
    src = entry_path.read_text(encoding="utf-8")
    # Try ESM (.mjs) first, then CJS (.cjs) so both export styles pass.
    last_err = ""
    for suffix in (".mjs", ".cjs"):
        with tempfile.NamedTemporaryFile("w", suffix=suffix, encoding="utf-8", delete=False) as tmp:
            tmp.write(src)
            tmp_path = tmp.name
        try:
            res = subprocess.run([node_bin, "--check", tmp_path], capture_output=True, text=True, timeout=10)
            if res.returncode == 0:
                return None
            last_err = (res.stderr or res.stdout).strip().splitlines()[0] if (res.stderr or res.stdout) else "syntax error"
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
    return last_err


def validate_plugin(
    plugin_dir: Path,
    node_bin: str | None,
) -> tuple[dict[str, Any] | None, list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    folder = plugin_dir.name
    prefix = f"[{folder}]"

    if not ID_RE.match(folder):
        errors.append(f"{prefix} invalid directory name (must match {ID_RE.pattern})")

    manifest_path = plugin_dir / "manifest.json"
    if not manifest_path.is_file():
        errors.append(f"{prefix} missing manifest.json")
        return None, errors, warnings

    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"{prefix} invalid JSON in manifest.json: {exc}")
        return None, errors, warnings

    if not isinstance(manifest, dict):
        errors.append(f"{prefix} manifest.json root must be an object")
        return None, errors, warnings

    # Required string fields
    for field in ("id", "name", "version", "description", "author", "entry"):
        val = manifest.get(field)
        if not isinstance(val, str) or not val.strip():
            errors.append(f"{prefix} missing or empty required field: {field}")

    pid = str(manifest.get("id", "")).strip()
    if pid and pid != folder:
        errors.append(f"{prefix} manifest.id '{pid}' must match folder name '{folder}'")

    version = str(manifest.get("version", "")).strip()
    if version and not SEMVER_RE.match(version):
        errors.append(f"{prefix} invalid SemVer version '{version}'")

    runtime = str(manifest.get("runtime", "js")).strip().lower() or "js"
    if runtime not in ALLOWED_RUNTIMES:
        errors.append(f"{prefix} unsupported runtime '{runtime}' (allowed: {sorted(ALLOWED_RUNTIMES)})")

    perms = manifest.get("permissions", [])
    if not isinstance(perms, list):
        errors.append(f"{prefix} permissions must be an array")
        perms = []
    else:
        for perm in perms:
            if not isinstance(perm, str) or perm not in ALLOWED_PERMISSIONS:
                errors.append(f"{prefix} invalid permission '{perm}'")
            elif perm == "*":
                warnings.append(f"{prefix} declares wildcard permission '*'; prefer minimal permissions")

    # Icon checks
    icon = str(manifest.get("icon", "")).strip()
    if icon.startswith("http://"):
        errors.append(f"{prefix} icon URL must use https://")
    elif is_relative_image(icon):
        if ".." in Path(icon).parts or icon.startswith("/"):
            errors.append(f"{prefix} unsafe relative icon path '{icon}'")
        else:
            icon_file = (plugin_dir / icon).resolve()
            if not str(icon_file).startswith(str(plugin_dir.resolve()) + os.sep) or not icon_file.is_file():
                errors.append(f"{prefix} relative icon file not found: '{icon}'")
            elif icon_file.stat().st_size > MAX_ICON_BYTES:
                errors.append(f"{prefix} icon file exceeds 512 KB limit: '{icon}'")

    # configSchema checks
    cfg_schema = manifest.get("configSchema", {})
    if cfg_schema is not None:
        if not isinstance(cfg_schema, dict):
            errors.append(f"{prefix} configSchema must be an object")
        else:
            for k, spec in cfg_schema.items():
                if not isinstance(spec, dict):
                    errors.append(f"{prefix} configSchema.{k} must be an object")
                    continue
                t = str(spec.get("type", "")).lower()
                if t not in ALLOWED_CONFIG_TYPES:
                    errors.append(f"{prefix} configSchema.{k}.type '{t}' must be one of {sorted(ALLOWED_CONFIG_TYPES)}")

    # Entry file check + JS syntax check
    entry_rel = str(manifest.get("entry", "main.js")).strip()
    if ".." in Path(entry_rel).parts or entry_rel.startswith("/"):
        errors.append(f"{prefix} unsafe entry path '{entry_rel}'")
    else:
        entry_path = (plugin_dir / entry_rel).resolve()
        if not str(entry_path).startswith(str(plugin_dir.resolve()) + os.sep) or not entry_path.is_file():
            errors.append(f"{prefix} entry file not found: '{entry_rel}'")
        elif runtime == "js":
            try:
                entry_src = entry_path.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                errors.append(f"{prefix} entry file '{entry_rel}' must be valid UTF-8")
                entry_src = ""
            if entry_src and not ENTRY_EXPORT_RE.search(entry_src):
                errors.append(f"{prefix} entry file '{entry_rel}' must export apply(ctx) or define function apply(ctx)")
            if node_bin and entry_src:
                syntax_err = check_js_syntax(node_bin, entry_path)
                if syntax_err:
                    errors.append(f"{prefix} JS syntax error in '{entry_rel}': {syntax_err}")

    # Directory size, forbidden binaries, and secret scanning
    total_bytes = 0
    for fpath in sorted(plugin_dir.rglob("*")):
        if not fpath.is_file():
            continue
        rel = fpath.relative_to(plugin_dir)
        size = fpath.stat().st_size
        total_bytes += size
        if fpath.suffix.lower() in FORBIDDEN_BINARY_EXTS:
            errors.append(f"{prefix} forbidden binary file: {rel}")
        if fpath.suffix.lower() in {".js", ".mjs", ".cjs", ".ts", ".json", ".md", ".txt", ".html", ".css"} and size <= 512 * 1024:
            try:
                content = fpath.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            for label, pat in SECRET_PATTERNS:
                if pat.search(content):
                    errors.append(f"{prefix} potential leaked secret ({label}) in {rel}")

    if total_bytes > MAX_PLUGIN_BYTES:
        errors.append(f"{prefix} plugin size {total_bytes} bytes exceeds 2 MB limit")

    if errors:
        return None, errors, warnings

    highlights = manifest.get("highlights", [])
    if not isinstance(highlights, list):
        highlights = []
    highlights = [str(x).strip() for x in highlights if str(x).strip()]

    entry_obj: dict[str, Any] = {
        "id": pid,
        "name": manifest["name"].strip(),
        "version": version,
        "category": str(manifest.get("category", "")).strip(),
        "icon": icon,
        "summary": str(manifest.get("summary") or manifest["description"]).strip(),
        "highlights": highlights,
        "author": manifest["author"].strip(),
        "path": f"plugins/{pid}",
        "entry": entry_rel,
        "runtime": runtime,
    }
    return entry_obj, errors, warnings


def build_index(entries: list[dict[str, Any]]) -> dict[str, Any]:
    existing: dict[str, Any] = {}
    if INDEX_FILE.is_file():
        try:
            existing = json.loads(INDEX_FILE.read_text(encoding="utf-8"))
        except Exception:
            existing = {}

    sorted_entries = sorted(entries, key=lambda x: x["id"])
    old_plugins = existing.get("plugins")
    if old_plugins == sorted_entries and isinstance(existing.get("updatedAt"), str):
        updated_at = existing["updatedAt"]
    else:
        updated_at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")

    return {
        "version": 1,
        "name": existing.get("name") or "AIiMini Plugin Market",
        "updatedAt": updated_at,
        "plugins": sorted_entries,
    }


def render_plugins_table(entries: list[dict[str, Any]]) -> str:
    if not entries:
        return (
            "_暂无上架插件 — 欢迎提交你的第一个插件 PR！_\n\n"
            "> 只需在 `plugins/<plugin-id>/` 下添加 `manifest.json` 和 `main.js`，"
            "合并后 CI 会自动更新本列表与 `index.json`。"
        )
    lines = [
        "| 图标 | 插件 | ID | 版本 | 分类 | 作者 | 简介 |",
        "| :---: | --- | --- | :---: | :---: | --- | --- |",
    ]
    for p in sorted(entries, key=lambda x: x["id"]):
        icon = p.get("icon", "")
        if icon.startswith("https://"):
            icon_cell = f'<img src="{icon}" width="24" height="24" />'
        elif is_relative_image(icon):
            icon_cell = f'<img src="{p["path"]}/{icon}" width="24" height="24" />'
        else:
            icon_cell = icon or "🧩"
        summary = p.get("summary", "").replace("|", "\\|").replace("\n", " ")
        lines.append(
            f'| {icon_cell} | {p["name"]} | `{p["id"]}` | `v{p["version"]}` | '
            f'{p.get("category") or "-"} | {p.get("author") or "-"} | {summary} |'
        )
    return "\n".join(lines)


def update_readme_table(entries: list[dict[str, Any]]) -> None:
    if not README_FILE.is_file():
        return
    text = README_FILE.read_text(encoding="utf-8")
    if TABLE_START not in text or TABLE_END not in text:
        return
    before, rest = text.split(TABLE_START, 1)
    _, after = rest.split(TABLE_END, 1)
    table = render_plugins_table(entries)
    new_text = f"{before}{TABLE_START}\n{table}\n{TABLE_END}{after}"
    README_FILE.write_text(new_text, encoding="utf-8")


def write_report_md(
    path: Path,
    entries: list[dict[str, Any]],
    errors: list[str],
    warnings: list[str],
    node_bin: str | None,
) -> None:
    ok = not errors
    badge = "✅ **校验通过**" if ok else "❌ **校验未通过**"
    lines = [
        "<!-- aimini-plugin-ci -->",
        f"### {badge}",
        "",
        f"- 扫描插件数量：**{len(entries)}**",
        f"- JS 语法检查：{'已启用 (`node --check`)' if node_bin else '跳过（当前环境未提供可用 Node）'}",
        "",
    ]
    if entries:
        lines.extend(
            [
                "| 插件 | ID | 版本 | 入口 | 运行时 |",
                "| --- | --- | :---: | --- | :---: |",
            ]
        )
        for p in sorted(entries, key=lambda x: x["id"]):
            lines.append(
                f'| {p["name"]} | `{p["id"]}` | `v{p["version"]}` | `{p["entry"]}` | `{p["runtime"]}` |'
            )
        lines.append("")
    if warnings:
        lines.append("#### ⚠️ 提示")
        for w in warnings:
            lines.append(f"- {w}")
        lines.append("")
    if errors:
        lines.append("#### ❌ 错误")
        for e in errors:
            lines.append(f"- {e}")
        lines.append("")
    path.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate AIiMini plugins and manage index.json")
    parser.add_argument("--rebuild-index", action="store_true", help="Rebuild index.json and README plugin table")
    parser.add_argument("--check-index", action="store_true", help="Verify index.json matches plugins/*")
    parser.add_argument("--report-md", type=Path, help="Write Markdown validation summary for PR comments")
    args = parser.parse_args()

    node_bin = detect_working_node()
    plugin_dirs = (
        sorted(p for p in PLUGINS_DIR.iterdir() if p.is_dir() and not p.name.startswith("."))
        if PLUGINS_DIR.is_dir()
        else []
    )

    entries: list[dict[str, Any]] = []
    all_errors: list[str] = []
    all_warnings: list[str] = []
    seen_ids: set[str] = set()

    for pdir in plugin_dirs:
        entry, errs, warns = validate_plugin(pdir, node_bin)
        all_errors.extend(errs)
        all_warnings.extend(warns)
        if entry:
            if entry["id"] in seen_ids:
                all_errors.append(f"[{pdir.name}] duplicate plugin id '{entry['id']}'")
            else:
                seen_ids.add(entry["id"])
                entries.append(entry)

    if args.check_index:
        expected = build_index(entries)["plugins"]
        if not INDEX_FILE.is_file():
            all_errors.append("index.json is missing")
        else:
            try:
                actual = json.loads(INDEX_FILE.read_text(encoding="utf-8")).get("plugins", [])
                if actual != expected:
                    all_errors.append("index.json is out of sync with plugins/* (run --rebuild-index)")
            except Exception as exc:
                all_errors.append(f"index.json parse error: {exc}")

    if args.rebuild_index and not all_errors:
        index_obj = build_index(entries)
        INDEX_FILE.write_text(json.dumps(index_obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        update_readme_table(entries)

    if args.report_md:
        write_report_md(args.report_md, entries, all_errors, all_warnings, node_bin)

    for w in all_warnings:
        print(f"WARN: {w}")
    for e in all_errors:
        print(f"ERROR: {e}", file=sys.stderr)

    status = "PASS" if not all_errors else "FAIL"
    print(f"{status}: validated {len(plugin_dirs)} plugin(s), {len(all_errors)} error(s), {len(all_warnings)} warning(s).")
    if not node_bin:
        print("INFO: working `node` binary not found locally; JS syntax check will run in CI.")
    return 0 if not all_errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
