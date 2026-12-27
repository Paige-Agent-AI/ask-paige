import io

path = r"C:\Users\tonig\paige\custody\ACCEPTANCE-REGISTER.md"
segment = """

## Game UI/UX refinement + final Unslop pass on GoogleConnect (Owner directive 2026-12-27)
- Game UI/UX (layout, density, focus, controls, window fit): replaced custom copy pill with shared Button; GoogleConnect actions are md 36px (44px coarse pointer) with base labels, one primary per state; split saving/connecting states so Cancel appears only during browser sign-in; explicit focus handoff on open/save/connect/error (input / Sign in / Cancel); input + code chip + buttons aligned to 36px; saved state is a 2-column grid that stacks at <=420px; capabilities sit on one hairline receipt surface; logical CSS properties and tokens replace magic values; placeholder contrast tokenized; clipboard failure gets a recoverable message; duplicate save confirmation removed; error uses alert + shared connection-error surface, info uses status.
- Typography: body/instructions/status/capabilities at --pd-text-base (0.95rem), weights 400/500; code URI in --pd-font-mono --pd-text-sm; placeholder shortened to ...apps.googleusercontent.com; no arbitrary em sizing.
- Final Unslop audit on the refined render: 4 signs found and fixed (UA placeholder contrast, ghost Change affordance, orphaned wrapped Change action, mid-word URI break); template check passed (Google Cloud Console / OAuth client id / redirect URI / gated Gmail drafts+sends / read-only Drive copy is product-specific). 0 remaining.
- Verification: real compiled stylesheet harness inspected at light desktop, dark desktop, compact 360px and setup/saved/connecting/error states; tsc 0; vite build clean; journey 13/13; security 45/45; cargo 209/209. Unverified honestly: live WebView2 render in installed app (install-candidate CDP pass pending); actual Google consent screen (Owner client creation pending).
- Record: custody/ANT168-UI-RECORD-googleconnect.md + repo recovery/ANT168-UI-RECORD-googleconnect.md.
"""
with io.open(path, "a", encoding="utf-8", newline="") as handle:
    handle.write(segment)
print("acceptance register updated")
