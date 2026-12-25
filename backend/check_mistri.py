"""Run `python check_mistri.py` in the backend folder to see exactly why Mistri is (not) answering."""
import os
import sys

from app import config  # loads backend/.env


def main():
    key = config.Config.ANTHROPIC_API_KEY
    print("Model         :", config.Config.ANTHROPIC_MODEL)
    print("API key found :", "yes (%d characters, starts with %s...)" % (len(key), key[:7]) if key else "NO - add ANTHROPIC_API_KEY to backend/.env")
    try:
        import anthropic
    except ImportError:
        print("anthropic package: NOT INSTALLED. Run: pip install -r requirements.txt")
        return 1
    print("anthropic SDK :", anthropic.__version__)
    if not key:
        return 1
    from app.assistant import explain

    client = anthropic.Anthropic(api_key=key, timeout=30.0, max_retries=0)
    for model in [config.Config.ANTHROPIC_MODEL, *config.Config.ANTHROPIC_FALLBACK_MODELS]:
        try:
            r = client.messages.create(model=model, max_tokens=20, messages=[{"role": "user", "content": "Say OK"}])
            print(f"[{model}] works ->", "".join(b.text for b in r.content if b.type == "text").strip())
            return 0
        except Exception as e:
            print(f"[{model}] FAILED: {type(e).__name__}: {e}")
            print("   meaning:", explain(e))
    return 1


if __name__ == "__main__":
    sys.exit(main())
