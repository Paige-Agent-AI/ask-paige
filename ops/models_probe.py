import json, time, urllib.request, urllib.error

BASE = "http://127.0.0.1:8000/v1"


def call(path, payload=None, timeout=60):
    req = urllib.request.Request(BASE + path,
                                 data=None if payload is None else json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json"})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode()), time.time() - t0, None
    except urllib.error.HTTPError as e:
        return e.code, None, time.time() - t0, e.read().decode()[:160]
    except Exception as e:
        return None, None, time.time() - t0, str(e)[:160]


print("=== /v1/models ===")
st, body, dt, err = call("/models", timeout=25)
print("  HTTP", st, "in %.2fs" % dt, err or "")
ids = []
if body:
    data = body.get("data") or body.get("models") or []
    ids = [m.get("id") for m in data if isinstance(m, dict)]
    print("  model ids (%d):" % len(ids))
    for i in ids:
        print("    ", i)

want = {"4B": None, "9B": None, "27B": None}
for i in ids:
    low = (i or "").lower()
    if "4b" in low:
        want["4B"] = i
    if "9b" in low:
        want["9B"] = i
    if "27b" in low:
        want["27B"] = i

print()
print("=== live inference per model (first token may load weights) ===")
for label, mid in want.items():
    if not mid:
        print("  %-4s NOT ADVERTISED by the endpoint" % label)
        continue
    st, body, dt, err = call("/chat/completions", {
        "model": mid,
        "messages": [{"role": "user", "content": "Reply with exactly: SOVEREIGN-OK"}],
        "max_tokens": 24,
        "temperature": 0,
    }, timeout=180)
    ok = st == 200 and body
    txt = ""
    usage = {}
    if ok:
        try:
            txt = body["choices"][0]["message"]["content"]
        except Exception:
            txt = "<no content>"
        usage = body.get("usage") or {}
    print("  %-4s %-58s HTTP %s in %5.1fs | reply=%r | tok in/out=%s/%s"
          % (label, mid[:56], st, dt, (txt or "")[:24], usage.get("prompt_tokens"), usage.get("completion_tokens")))
    if err:
        print("        error:", err)

print()
print("=== tool-calling capability (this is what sovereign_tool_models needs) ===")
for label in ("9B", "27B"):
    mid = want.get(label)
    if not mid:
        continue
    st, body, dt, err = call("/chat/completions", {
        "model": mid,
        "messages": [{"role": "user", "content": "What is 27 times 4? Use the calculator tool."}],
        "tools": [{
            "type": "function",
            "function": {
                "name": "calculator",
                "description": "Multiply two integers",
                "parameters": {"type": "object", "properties": {
                    "a": {"type": "integer"}, "b": {"type": "integer"}}, "required": ["a", "b"]},
            },
        }],
        "max_tokens": 64,
        "temperature": 0,
    }, timeout=180)
    tc = None
    if st == 200 and body:
        try:
            m = body["choices"][0]["message"]
            tc = m.get("tool_calls")
            content = (m.get("content") or "")[:40]
        except Exception:
            content = "<no content>"
    else:
        content = "-"
    print("  %-4s HTTP %s in %5.1fs | tool_calls=%s | content=%r" % (label, st, dt, bool(tc), content))
    if err:
        print("        error:", err)

print()
print("=== reasoning content (drives sovereign_reasoning_verified) ===")
for label in ("9B", "27B"):
    mid = want.get(label)
    if not mid:
        continue
    st, body, dt, err = call("/chat/completions", {
        "model": mid,
        "messages": [{"role": "user", "content": "Think step by step: if I have 3 apples and eat one, how many remain?"}],
        "max_tokens": 120,
        "temperature": 0,
    }, timeout=180)
    rc = ""
    if st == 200 and body:
        try:
            m = body["choices"][0]["message"]
            rc = m.get("reasoning_content") or m.get("reasoning") or ""
        except Exception:
            rc = ""
    print("  %-4s HTTP %s in %5.1fs | reasoning_content chars=%d" % (label, st, dt, len(rc)))
