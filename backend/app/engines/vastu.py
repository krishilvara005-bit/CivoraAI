"""Vastu check against a small traditional rule set. This is belief, not science."""
COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
NORTH_POS = {"top": 1, "right": 3, "bottom": 5, "left": 7}  # ring position of north
RING = [0, 1, 2, 7, None, 3, 6, 5, 4]  # 3x3 grid cells, row by row, as ring positions

ROOM_RULES = {
    "Main entrance": {"good": {"N", "NE", "E"}, "avoid": {"S", "SW"}},
    "Kitchen": {"good": {"SE"}, "avoid": {"NE", "SW"}},
    "Master bedroom": {"good": {"SW"}, "avoid": {"NE", "SE"}},
    "Toilet": {"good": {"NW", "W"}, "avoid": {"NE", "E", "SW"}},
    "Pooja room": {"good": {"NE"}, "avoid": {"S", "SW", "SE"}},
}
LABELS = {
    "matches": "Matches the rule",
    "acceptable": "Acceptable",
    "avoid": "Avoid this zone",
    "needs_north": "Confirm north first",
    "not_selected": "Not selected",
    "found_needs_north": "Found on drawing. Pick north to see its zone",
}


def analyze(inputs, has_plan, ctx=None):
    north = inputs.get("north")
    rooms = inputs.get("rooms") or {}
    found = set((ctx or {}).get("found") or [])
    rows, evaluated, matched = [], 0, 0
    for name, rule in ROOM_RULES.items():
        zone = rooms.get(name)
        if not zone:
            verdict = "found_needs_north" if (name in found and not north) else "not_selected"
        elif not north:
            verdict = "needs_north"
        else:
            evaluated += 1
            if zone in rule["good"]:
                verdict, matched = "matches", matched + 1
            elif zone in rule["avoid"]:
                verdict = "avoid"
            else:
                verdict = "acceptable"
        source = ((ctx or {}).get("src") or {}).get("rooms", {}).get(name) if zone else None
        rows.append({"room": name, "zone": zone, "verdict": verdict, "display": LABELS[verdict], "source": source})
    grid = []
    for ring in RING:
        if ring is None:
            grid.append({"label": "Centre", "rooms": []})
        elif not north:
            grid.append({"label": None, "rooms": []})
        else:
            label = COMPASS[(ring - NORTH_POS[north]) % 8]
            grid.append({"label": label, "rooms": [r for r in ROOM_RULES if rooms.get(r) == label]})
    return {
        "rows": rows, "grid": grid, "evaluated": evaluated, "matched": matched,
        "zones": COMPASS, "rooms": list(ROOM_RULES),
        "awaiting_north": bool(found) and not north,
        "notes": [*((ctx or {}).get("notes") or []),
                  "North is never assumed. Pick it from your drawing's north arrow.",
                  "Vastu is a traditional belief system, not science. No claims are made about luck or health."],
    }
