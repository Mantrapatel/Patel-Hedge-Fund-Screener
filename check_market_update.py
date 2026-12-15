"""Check whether the existing public workflow needs a price refresh.

Read-only by default. The explicit dispatch mode never commits local files.
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from refresh import API, PRICES, TARGET, fetch, require, release_time

REPO = "Mantrapatel/Patel-Stock-Universe"
SITE = "https://mantrapatel.github.io/Patel-Stock-Universe/"
WORKFLOW = "daily-market.yml"
PRICE_URL = "https://www.kaggle.com/datasets/" + PRICES + "/versions/"
LICENSE = "CC0: Public Domain"


def github(path):
    raw = subprocess.check_output(
        ["gh", "api", "repos/" + REPO + ("/" + path if path else "")], timeout=30)
    return json.loads(raw)


def decision(prices, provider, runs, now):
    """Compare versions, never infer a close date from a publication date."""
    match = re.fullmatch(re.escape(PRICE_URL) + r"([1-9][0-9]*)", prices["url"])
    require(match and provider["ref"] == PRICES, "Unexpected price source")
    require(provider["licenseName"] == prices["license"] == LICENSE, "License changed")
    version = provider["currentVersionNumber"]
    require(type(version) is int and version >= int(match[1]), "Invalid or regressed version")
    published = release_time(provider["lastUpdated"], now)
    previous = release_time(prices["updated"], now)
    if version == int(match[1]):
        require(published == previous, "Version timestamp changed")
        return "current"
    require(published > previous, "Release time did not advance")
    require(runs, "No workflow history")
    if any(run["status"] != "completed" for run in runs):
        return "busy"
    latest = max(runs, key=lambda run: run["created_at"])
    if latest["conclusion"] != "success":
        return "review-failure"
    started = release_time(latest["created_at"], now)
    if started >= published:
        return "review-unpublished"
    if now - started < timedelta(hours=2) or now - published < timedelta(minutes=30):
        return "defer"
    return "ready"


def check_head():
    head = github("commits/main")["sha"]
    require(re.fullmatch("[a-f0-9]{40}", head), "Invalid main revision")
    # The legacy Pages build record can lag a successful Actions deployment.
    deployments = github("deployments?environment=github-pages&per_page=1")
    require(deployments and deployments[0]["sha"] == head and
            deployments[0]["ref"] == "main" and deployments[0]["environment"] == "github-pages",
            "Wait for main and Pages to agree")
    deployment_id = deployments[0]["id"]
    require(type(deployment_id) is int and deployment_id > 0, "Invalid deployment ID")
    statuses = github(f"deployments/{deployment_id}/statuses")
    require(statuses and statuses[0]["state"] == "success" and
            statuses[0]["environment"] == "github-pages" and statuses[0]["environment_url"] == SITE,
            "Latest Pages deployment is not verified")
    log = re.fullmatch(re.escape(f"https://github.com/{REPO}/actions/runs/") +
                       r"([1-9][0-9]*)/job/[0-9]+", statuses[0]["log_url"])
    require(log, "Unrecognized Pages deployment log")
    run = github("actions/runs/" + log[1])
    require(run["path"] == "dynamic/pages/pages-build-deployment" and
            run["head_branch"] == "main" and run["head_sha"] == head and
            run["status"] == "completed" and run["conclusion"] == "success",
            "Pages workflow does not confirm main")
    return head


def check(dispatch=False):
    head = check_head()
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        raw = TARGET.read_bytes()
        blob = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
        remote = github("contents/docs/daily.json?ref=" + head)
        require(blob == remote["sha"], "Local snapshot differs from deployed revision")
        live = fetch(SITE + "daily.json", root / "live.json").read_bytes()
        require(live == raw, "Live Pages snapshot differs from main")
        snapshot = json.loads(raw)
        provider = json.loads(fetch(API + "view/" + PRICES, root / "metadata.json").read_bytes())
    history_path = "actions/workflows/" + WORKFLOW + "/runs?branch=main&per_page=20"
    history = github(history_path)
    state = decision(snapshot["sources"]["prices"], provider,
                     history["workflow_runs"], datetime.now(timezone.utc))
    if dispatch and state == "ready":
        repo = github("")
        require(repo["id"] == 1494807068 and repo["private"] is False
                and repo["default_branch"] == "main", "Unexpected deployment target")
        require(github("actions/workflows/" + WORKFLOW)["state"] == "active", "Workflow inactive")
        require(check_head() == head, "Main changed during check")
        require(decision(snapshot["sources"]["prices"], provider,
                         github(history_path)["workflow_runs"], datetime.now(timezone.utc)) == "ready",
                "Workflow state changed during check")
        subprocess.run(["gh", "workflow", "run", WORKFLOW, "--repo", REPO, "--ref", "main"],
                       check=True, timeout=30)
        state = "requested"
    return dict(state=state, publishedClose=snapshot["asOf"],
                publishedSource=snapshot["sources"]["prices"]["url"],
                availableVersion=provider["currentVersionNumber"], revision=head)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dispatch", action="store_true",
                        help="Request the existing refresh workflow only if ready")
    try:
        result = check(parser.parse_args().dispatch)
        print(json.dumps(result, indent=2))
        if result["state"].startswith("review-"):
            sys.exit(2)
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError) as error:
        sys.exit(f"Refresh check stopped: {error}")
