#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一键发布 GitHub Release（上传 course-picker-v2.0.2.zip）。
用法：
    cd course-picker
    python tools/publish_release.py --token <YOUR_GITHUB_PAT>

前置条件：
1. 本地已有 tag v2.0.2 且已经 push 到 origin（或本脚本会先尝试 push）。
2. 上一级目录存在 course-picker-v2.0.2.zip（由 tools/build_zips.py 生成）。
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.request
import urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = "liv09343-cs/course_picker"  # 与 remote 保持一致
ASSET_NAME = "course-picker-v2.0.2.zip"
TAG = "v2.0.2"


def run(cmd, cwd=None):
    print("$ " + " ".join(cmd))
    subprocess.check_call(cmd, cwd=cwd)


def api_request(method, url, token, data=None, headers=None):
    h = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, method=method, headers=h, data=data)
    try:
        with urllib.request.urlopen(req) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="ignore")
        print("GitHub API error:", e.code, body[:500])
        raise


def main():
    parser = argparse.ArgumentParser(description="Create GitHub Release and upload asset")
    parser.add_argument("--token", help="GitHub Personal Access Token (or set GITHUB_TOKEN env)")
    parser.add_argument("--no-push", action="store_true", help="Skip git push (assume already pushed)")
    args = parser.parse_args()

    token = args.token or os.environ.get("GITHUB_TOKEN")
    if not token:
        print("Error: 需要提供 GitHub Personal Access Token（--token 或 GITHUB_TOKEN 环境变量）")
        sys.exit(1)

    # 1. push（如果用户没跳过）
    if not args.no_push:
        try:
            run(["git", "push", "origin", "main", "--tags"], cwd=ROOT)
        except subprocess.CalledProcessError:
            print("\n注意：git push 失败。请检查你的 git 凭证（ssh key / credential helper）后再试，或先手动 push 后加 --no-push 运行本脚本。")
            sys.exit(1)

    # 2. 检查附件
    asset_path = os.path.join(os.path.dirname(ROOT), ASSET_NAME)
    if not os.path.exists(asset_path):
        print("Error: 找不到附件", asset_path)
        print("请先运行：python tools/build_zips.py")
        sys.exit(1)

    # 3. 创建 Release
    release_url = f"https://api.github.com/repos/{REPO}/releases"
    release_notes_path = os.path.join(ROOT, "发布说明-v2.0.2.md")
    body = ""
    if os.path.exists(release_notes_path):
        with open(release_notes_path, "r", encoding="utf-8") as f:
            body = f.read()

    release_data = json.dumps({"tag_name": TAG, "name": TAG, "body": body}).encode("utf-8")
    print("Creating release", TAG, "...")
    release = api_request("POST", release_url, token, data=release_data,
                          headers={"Content-Type": "application/json"})
    upload_url = release["upload_url"].replace("{?name,label}", f"?name={ASSET_NAME}")
    print("Release created:", release["html_url"])

    # 4. 上传附件
    with open(asset_path, "rb") as f:
        asset_data = f.read()
    print("Uploading asset", ASSET_NAME, "...")
    asset = api_request("POST", upload_url, token, data=asset_data,
                        headers={"Content-Type": "application/zip"})
    print("Asset uploaded:", asset["browser_download_url"])
    print("\n发布完成：", release["html_url"])


if __name__ == "__main__":
    main()
