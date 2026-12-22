"""Independent dates and nicknames, with a lossless path for older writers."""

import uuid
from collections import defaultdict
from math import ceil

from memories import Problem


def new_plan(activity, *, key=None):
    # IDs are unique within each collection. Reusing the activity's ID here
    # reproduces the same plan across every retained snapshot and JS import.
    return dict(id=key or activity["id"], activityId=activity["id"], date=activity["plan"],
                companions=activity["companions"], notes="", logId="")


def convert(data):
    """Promote a validated memories document, preserving all other fields."""
    activities = data["activities"]
    profile = data["profile"]
    return {
        **data,
        "profile": {**profile, "nickA": "", "nickB": ""} if profile else {},
        "activities": [{k: v for k, v in row.items() if k != "plan"} for row in activities],
        "plans": [new_plan(row) for row in activities if row["plan"]],
    }


def preserve_scores(current, incoming):
    """Keep the exact score when an old writer echoes its rounded view."""
    scores = {row["id"]: row["score"] for row in current["activities"]}
    for row in incoming["activities"]:
        score = scores.get(row["id"])
        if score is not None and row["score"] == ceil(score):
            row["score"] = score


def project(data, *, with_plans=False):
    """Legacy readers see whole stars, and only some can display plans."""
    activities = [dict(row, score=ceil(row["score"])) for row in data["activities"]]
    if with_plans:
        return {**data, "activities": activities}
    earliest = {}
    for row in data["plans"]:
        key = row["activityId"]
        if not row["logId"] and (key not in earliest or row["date"] < earliest[key]):
            earliest[key] = row["date"]
    profile = data["profile"]
    if profile:
        profile = dict(nameA=profile["nickA"] or profile["nameA"],
                       nameB=profile["nickB"] or profile["nameB"], since=profile["since"])
    for row in activities:
        row["plan"] = earliest.get(row["id"], "")
    result = {**data, "profile": profile, "activities": activities}
    del result["plans"]
    return result


def upgrade_required():
    raise Problem(426, "upgrade_required")


def merge_legacy(current, incoming):
    """Apply a version-checked memories write without discarding invisible data."""
    visible = project(current)
    next_data = convert(incoming)
    prior_profile = current["profile"]
    if prior_profile:
        profile = incoming["profile"]
        if not profile:
            upgrade_required()
        # The old UI edits nicknames. Never replace a real name with the
        # display string that the server sent to that client.
        merged = {**prior_profile, "since": profile["since"]}
        for suffix in ("A", "B"):
            key = "name" + suffix
            if visible["profile"][key] != profile[key]:
                merged["nick" + suffix] = profile[key] if profile[key] != merged[key] else ""
        next_data["profile"] = merged

    dates = {row["id"]: row["plan"] for row in visible["activities"]}
    activities = {row["id"]: row for row in incoming["activities"]}
    before_logs = {row["id"] for row in current["logs"]}
    logs = {row["id"]: row["activityId"] for row in incoming["logs"]}
    new_logs = defaultdict(list)
    for key, activity in logs.items():
        if key not in before_logs:
            new_logs[activity].append(key)
    pending = defaultdict(list)
    plans = {row["id"]: row for row in current["plans"]}
    for row in plans.values():
        activity = row["activityId"]
        if activity not in activities:
            upgrade_required()
        if row["logId"]:
            if logs.get(row["logId"]) != activity:
                upgrade_required()
        else:
            pending[activity].append(row)

    for key, activity in activities.items():
        date = activity["plan"]
        if date == dates.get(key, ""):
            continue
        items = pending[key]
        if not items:
            # A previously completed plan may still own this activity's ID.
            new_id = key if key not in plans else str(uuid.uuid4())
            plans[new_id] = new_plan(activity, key=new_id)
            continue
        if len(items) != 1:
            upgrade_required()
        item = items[0]
        if date:
            plans[item["id"]] = {**item, "date": date}
        elif len(new_logs[key]) == 1:
            # The old "finish" checkbox clears the date and adds a diary.
            plans[item["id"]] = {**item, "logId": new_logs[key][0]}
        elif not new_logs[key] and not item["notes"] and item["companions"] == activity["companions"]:
            del plans[item["id"]]
        else:
            upgrade_required()
    next_data["plans"] = list(plans.values())
    # A change must mean exactly what the older client requested when viewed
    # through that same protocol (e.g. clearing a name with a nonempty fallback).
    if project(next_data) != incoming:
        upgrade_required()
    return next_data
