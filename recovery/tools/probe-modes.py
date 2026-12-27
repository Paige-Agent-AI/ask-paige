import io, os

base = r"src-tauri\src"
for f in sorted(os.listdir(base)):
    if not f.endswith(".rs"):
        continue
    raw = io.open(os.path.join(base, f), encoding="utf-8", errors="replace").read()
    build = raw.count('"build"')
    plan = raw.count("workbench_plan") + raw.count("GUIDANCE")
    cont = raw.count("checkpoint") + raw.count("durable")
    if build or plan or cont:
        print(f, "| build:", build, "| plan:", plan, "| checkpoint/durable:", cont)
