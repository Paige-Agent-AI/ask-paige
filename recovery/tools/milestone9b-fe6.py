import io

p = r"src\screens\AskPaige.tsx"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
imp_line = "import { ModelPicker, modelLabel } from \"./ModelPicker\";"
add = ("import { gatewayStateLabels, gatewayStateTones, type GatewayState } from \"../types/ask\";" + nl
       + "import { ReasoningPill } from \"./ReasoningPill\";")
if "gatewayStateLabels" not in raw.split(imp_line)[0]:
    assert raw.count(imp_line) == 1
    raw = raw.replace(imp_line, imp_line + nl + add, 1)
    io.open(p, "w", encoding="utf-8", newline="").write(raw)
    print("imports added")
else:
    print("imports already present")

q = r"src\screens\ReasoningPill.tsx"
raw = io.open(q, encoding="utf-8", newline="").read()
raw = raw.replace("model.reasoning_levels.includes(level)", "(model.reasoning_levels ?? []).includes(level)", 1)
io.open(q, "w", encoding="utf-8", newline="").write(raw)
print("pill optional-chain fixed")
