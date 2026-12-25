import re

from flask import current_app, jsonify, request

from .routes import api, fail, get_db, model_json

SYSTEM = (
    "You are Mistri (Hindi for a skilled builder), the assistant inside CIVORA AI, a civil plan analyzer for Indian homes. "
    "Flow: create a project, upload a plan, then use the Structure Plan Analyzer (floors and plan area read from the drawing; code checks stay Not Evaluated), the Cost Estimation Analyzer (floors and area times a user-entered "
    "rate per sq ft, shown as a total with a range; no rate is assumed) or the Vastu Plan Analyzer (eight directional zones, "
    "user-confirmed north, traditional rules). Missing data is shown as Not provided, never guessed. Outputs are preliminary and "
    "not certified. You may explain civil terms and Indian codes (IS 456, 875, 1893, 13920, NBC 2016) simply. Never invent prices "
    "or say a building is safe or approved; send real decisions to a licensed engineer. Politely decline unrelated topics. "
    "Reply in the language the user writes in. Plain text only, under 120 words."
)


def clean_messages(raw):
    if not isinstance(raw, list):
        return []
    msgs = []
    for m in raw[-10:]:
        if isinstance(m, dict) and m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str):
            text = m["content"].strip()[:1000]
            if text:
                msgs.append({"role": m["role"], "content": text})
    while msgs and msgs[0]["role"] != "user":
        msgs.pop(0)
    return msgs if msgs and msgs[-1]["role"] == "user" else []


class AssistantError(Exception):
    """A failure with a message that is safe and useful to show in the chat."""

    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


def explain(exc):
    """Map an Anthropic SDK error to what the person should do about it."""
    import anthropic

    text = str(exc).lower()
    if isinstance(exc, anthropic.AuthenticationError):
        return "Mistri's API key was rejected. Check ANTHROPIC_API_KEY in backend/.env and restart the backend."
    if isinstance(exc, anthropic.PermissionDeniedError):
        return "This API key is not allowed to use the selected model. Check ANTHROPIC_MODEL or the key's permissions."
    if isinstance(exc, anthropic.NotFoundError):
        return "The selected model was not found for this API key. Check ANTHROPIC_MODEL in backend/.env."
    if isinstance(exc, anthropic.RateLimitError):
        return "Mistri is getting too many requests right now. Try again in a minute."
    if isinstance(exc, anthropic.APIConnectionError):
        return "The server cannot reach api.anthropic.com. Check the internet connection, proxy or firewall."
    if "credit balance" in text or "billing" in text:
        return "The Anthropic account behind this key has no credit left. Add credit in the Anthropic console."
    return "Anthropic returned an error. See the backend log for details."


def call_model(messages, system=None):
    try:
        import anthropic
    except ImportError as e:
        raise AssistantError("The 'anthropic' Python package is not installed. Run: pip install -r backend/requirements.txt") from e

    client = anthropic.Anthropic(api_key=current_app.config["ANTHROPIC_API_KEY"], timeout=40.0, max_retries=1)
    models = [current_app.config["ANTHROPIC_MODEL"], *current_app.config.get("ANTHROPIC_FALLBACK_MODELS", [])]
    last = None
    for model in models:
        try:
            resp = client.messages.create(model=model, max_tokens=500, system=system or SYSTEM, messages=messages)
        except anthropic.NotFoundError as e:  # model not available to this key: try the next one
            current_app.logger.warning("Assistant model %s not found: %s", model, e)
            last = e
            continue
        except Exception as e:
            current_app.logger.exception("Assistant call failed (model %s)", model)
            raise AssistantError(explain(e)) from e
        text = "".join(b.text for b in resp.content if b.type == "text").strip()
        if not text:
            raise AssistantError("Mistri sent an empty answer. Please ask again.")
        return text
    raise AssistantError(explain(last)) from last


_PAGES = {"structure": "Structure Plan Analyzer", "cost": "Cost Estimation Analyzer", "vastu": "Vastu Plan Analyzer",
          "home": "Project home"}


def context_for(project_id, page):
    """A short, factual description of the open project so Mistri can answer 'this analyzer' questions."""
    if not project_id or not re.fullmatch(r"[0-9a-f]{12}", str(project_id)):
        return ""
    if get_db().execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone() is None:
        return ""
    m = model_json(project_id)
    eff, rd = m["effective"], m["reading"]
    bits = []
    for key, label in (("floors", "floors"), ("area", "plan area per floor (sq ft)"), ("zone", "seismic zone"),
                       ("soil", "soil"), ("grade", "concrete grade"), ("rate", "rate per sq ft"), ("north", "north points")):
        if eff.get(key) not in (None, ""):
            origin = m["sources"]["fields"].get(key)
            bits.append(f"{label}: {eff[key]}" + (" (read from the drawing)" if origin == "drawing" else ""))
    if eff.get("rooms"):
        bits.append("vastu rooms: " + ", ".join(f"{r} in {z}" for r, z in eff["rooms"].items()))
    page = _PAGES.get(page, "")
    out = "\n\nThe user is looking at: " + (page or "a project") + "."
    out += f" Drawing reading: {rd['state']}" + (f" ({rd['status']})" if rd.get("status") else "") + "."
    if bits:
        out += " Current project values: " + "; ".join(bits) + "."
    if rd.get("warnings"):
        out += " Reader warnings: " + " ".join(rd["warnings"][:3])
    return out


@api.post("/assistant")
def assistant():
    if not current_app.config["ANTHROPIC_API_KEY"]:
        return fail("Mistri is not configured. Add ANTHROPIC_API_KEY to backend/.env and restart the backend.", 503)
    body = request.get_json(silent=True) or {}
    msgs = clean_messages(body.get("messages"))
    if not msgs:
        return fail("Send a question to ask.")
    system = SYSTEM
    try:
        system += context_for(body.get("project_id"), body.get("page"))
    except Exception:  # context is a nicety; never let it block an answer
        current_app.logger.exception("Could not build assistant context")
    try:
        reply = call_model(msgs, system)
    except AssistantError as e:
        return fail(str(e), e.status)
    except Exception:
        current_app.logger.exception("Assistant failed")
        return fail("Mistri could not answer right now. See the backend log for details.", 502)
    return jsonify({"reply": reply})
