"""Cost estimate = built-up area x a rate the user supplies. No rate is ever assumed."""
from .common import floor_count, in_words, indian, item, rupees, src_of


def analyze(inputs, has_plan, ctx=None):
    fl = floor_count(inputs.get("floors"))
    area, rate, spread = inputs.get("area"), inputs.get("rate"), inputs.get("range")
    built = fl * area if fl and area else None
    total = built * rate if built and rate else None
    items = [
        item("plan", "Plan file", "Uploaded" if has_plan else None),
        item("floors", "Floors", inputs.get("floors"), source=src_of(ctx, "floors")),
        item("area", "Plan area per floor", f"{area:g} sq ft" if area else None, source=src_of(ctx, "area")),
        item("built", "Total built-up area", f"{indian(built)} sq ft" if built else None,
             source="drawing" if built and src_of(ctx, "floors") == "drawing" and src_of(ctx, "area") == "drawing" else None),
        item("rate", "Rate per sq ft", f"{rupees(rate)} (your input)" if rate else None, source="you" if rate else None),
    ]
    result = {"built_up_area": built, "total": None, "low": None, "high": None}
    if total:
        words = in_words(total)
        items.append(item("total", "Estimated cost", rupees(total) + (f" ({words})" if words else "")))
        result["total"] = round(total)
        if spread:
            low, high = total * (1 - spread / 100), total * (1 + spread / 100)
            result["low"], result["high"] = round(low), round(high)
            items.append(item("range", "Likely range", f"{rupees(low)} to {rupees(high)}"))
    else:
        items.append(item("total", "Estimated cost", "Needs floors, area and a rate", "not_provided"))
    return {"items": items, "notes": [], **result}
