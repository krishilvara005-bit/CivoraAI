"""Preliminary structure review. It reports what was provided and never guesses the rest."""
from .common import floor_count, item, src_of


def analyze(inputs, has_plan, ctx=None):
    items = [item("plan", "Plan file", "Uploaded" if has_plan else None)]
    notes = []
    floors = inputs.get("floors")
    facts = (ctx or {}).get("facts") or {}
    items.append(item("floors", "Floors", floors, source=src_of(ctx, "floors")))
    area = inputs.get("area")
    items.append(item("area", "Plan area per floor", f"{area:g} sq ft" if area else None, source=src_of(ctx, "area")))
    if facts.get("size"):
        items.append(item("size", "Overall plan size", facts["size"], source="drawing"))
    if facts.get("rooms"):
        items.append(item("rooms", "Rooms read", facts["rooms"], source="drawing"))
    if floor_count(floors) and floor_count(floors) >= 4:
        notes.append("Four or more floors: have an engineer review the structure before construction.")
    return {"items": items, "notes": notes}
