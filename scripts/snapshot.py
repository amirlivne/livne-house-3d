#!/usr/bin/env python3
"""
Snapshot Registry CLI for Livne House 3D plans (public/plans/).
Shared site/world assets live in public/world/ and are shared across all snapshots;
cloning only copies lightweight plan files (house-plan.json, plan-cad.png, plan-colored.png).

Examples:
  python3 scripts/snapshot.py list
  python3 scripts/snapshot.py clone v1-base-floor1 v2-open-kitchen \
      --label "v2 — Open Kitchen Island Option" \
      --description "Removed pantry stub and widened courtyard sliding door"
  python3 scripts/snapshot.py set-default v2-open-kitchen
"""

import argparse
import datetime
import json
import os
import re
import shutil
import sys

PROJECT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PLANS_DIR = os.path.join(PROJECT_DIR, "public", "plans")
INDEX_PATH = os.path.join(PLANS_DIR, "index.json")


def load_index():
    if not os.path.exists(INDEX_PATH):
        return {"defaultPlan": "", "plans": []}
    with open(INDEX_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def save_index(data):
    os.makedirs(PLANS_DIR, exist_ok=True)
    with open(INDEX_PATH, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")


def cmd_list(_args):
    idx = load_index()
    default_id = idx.get("defaultPlan", "")
    plans = idx.get("plans", [])
    if not plans:
        print("No snapshots registered in public/plans/index.json.")
        return
    for p in plans:
        star = "*" if p["id"] == default_id else " "
        print(f" {star} {p['id']:22s} | {p.get('date', ''):10s} | {p.get('label', '')}")
        if p.get("description"):
            print(f"     {p['description']}")


def cmd_clone(args):
    src_id = args.source
    dst_id = args.target
    if not re.match(r"^[a-z0-9][a-z0-9_-]{1,48}$", dst_id):
        sys.exit(f"Invalid target snapshot id '{dst_id}'. Use lowercase a-z, 0-9, '-', '_'.")

    src_dir = os.path.join(PLANS_DIR, src_id)
    dst_dir = os.path.join(PLANS_DIR, dst_id)
    if not os.path.isdir(src_dir):
        sys.exit(f"Source snapshot not found: {src_dir}")
    if os.path.exists(dst_dir) and not args.force:
        sys.exit(f"Target snapshot already exists: {dst_dir} (pass --force to overwrite)")

    if os.path.exists(dst_dir):
        shutil.rmtree(dst_dir)
    shutil.copytree(src_dir, dst_dir, ignore=shutil.ignore_patterns("world", ".DS_Store", "*.tmp"))

    label = args.label or dst_id
    date_str = args.date or datetime.date.today().isoformat()
    desc = args.description or f"Cloned from {src_id}."

    # Update metadata inside the cloned house-plan.json
    plan_json_path = os.path.join(dst_dir, "house-plan.json")
    if os.path.exists(plan_json_path):
        with open(plan_json_path, "r", encoding="utf-8") as f:
            plan = json.load(f)
        plan.setdefault("meta", {})["id"] = dst_id
        plan["meta"]["label"] = label
        plan["meta"]["clonedFrom"] = src_id
        with open(plan_json_path, "w", encoding="utf-8") as f:
            json.dump(plan, f, indent=2, ensure_ascii=False)
            f.write("\n")

    idx = load_index()
    plans = [p for p in idx.get("plans", []) if p.get("id") != dst_id]
    plans.append({
        "id": dst_id,
        "label": label,
        "date": date_str,
        "description": desc,
        "path": f"./plans/{dst_id}",
    })
    idx["plans"] = plans
    if args.set_default or not idx.get("defaultPlan"):
        idx["defaultPlan"] = dst_id
    save_index(idx)
    print(f"Cloned {src_id} -> {dst_id} ({dst_dir})")
    print(f"Open in browser with: ?plan={dst_id}")


def cmd_set_default(args):
    idx = load_index()
    ids = {p["id"] for p in idx.get("plans", [])}
    if args.plan_id not in ids:
        sys.exit(f"Snapshot '{args.plan_id}' not found in index.json. Available: {sorted(ids)}")
    idx["defaultPlan"] = args.plan_id
    save_index(idx)
    print(f"Default plan set to: {args.plan_id}")


def main():
    parser = argparse.ArgumentParser(description="Manage versioned house plan snapshots.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_list = sub.add_parser("list", help="List registered plan snapshots")
    p_list.set_defaults(func=cmd_list)

    p_clone = sub.add_parser("clone", help="Clone an existing snapshot into a new labeled snapshot")
    p_clone.add_argument("source", help="Source snapshot id (e.g. v1-base-floor1)")
    p_clone.add_argument("target", help="New snapshot id (e.g. v2-open-kitchen)")
    p_clone.add_argument("--label", help="Human-readable label for the HUD switcher")
    p_clone.add_argument("--description", help="Short description of changes in this snapshot")
    p_clone.add_argument("--date", help="ISO date YYYY-MM-DD (defaults to today)")
    p_clone.add_argument("--set-default", action="store_true", help="Make the new snapshot the default")
    p_clone.add_argument("--force", action="store_true", help="Overwrite target if it exists")
    p_clone.set_defaults(func=cmd_clone)

    p_def = sub.add_parser("set-default", help="Set the default plan snapshot")
    p_def.add_argument("plan_id", help="Snapshot id to make default")
    p_def.set_defaults(func=cmd_set_default)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
