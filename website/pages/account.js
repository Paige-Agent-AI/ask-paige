const $ = (id) => document.getElementById(id);
const root = "/api/ask-owner/auth/";
let mode = "in", stage = "main";
const show = (id, on) => $(id).hidden = !on;
function setMode(m) {
  mode = m; stage = "main";
  $("tab-in").classList.toggle("on", m === "in"); $("tab-up").classList.toggle("on", m === "up");
  $("title").textContent = m === "in" ? "Welcome back" : "Create your account";
  $("sub").textContent = m === "in" ? "Sign in to your workspace." : "Start working with PAIGE in minutes.";
  $("submit").textContent = m === "in" ? "Sign in" : "Create account";
  $("password").autocomplete = m === "in" ? "current-password" : "new-password";
  show("code-row", false); show("forgot", m === "in"); show("resend", false); show("back", false); msg("");
}
function msg(t, ok) { $("err").hidden = !t || ok; $("ok").hidden = !t || !ok; (ok ? $("ok") : $("err")).textContent = t; }
async function call(ep, data) { const r = await fetch(root + ep, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; }
$("tab-in").onclick = () => setMode("in"); $("tab-up").onclick = () => setMode("up");
$("forgot").onclick = () => { stage = "forgot"; $("title").textContent = "Reset password"; $("sub").textContent = "We'll email you a code."; show("pass-row", false); show("code-row", false); show("forgot", false); show("back", true); $("submit").textContent = "Send code"; msg(""); };
$("back").onclick = () => setMode(mode);
$("resend").onclick = async () => { const { status } = await call("resend", { email: $("email").value.trim() }); msg(status === 202 ? "Code sent." : "Couldn't resend.", status === 202); };
$("form").onsubmit = async (e) => {
  e.preventDefault(); msg("");
  const email = $("email").value.trim(), password = $("password").value, code = $("code").value.trim();
  $("submit").disabled = true;
  try {
    if (stage === "forgot") { const { status } = await call("forgot", { email }); if (status === 202) { stage = "reset"; show("code-row", true); show("pass-row", true); $("password").value = ""; $("submit").textContent = "Set new password"; show("resend", true); msg("Code sent. Enter it with a new password.", true); } else msg("Couldn't send code."); return; }
    if (stage === "reset") { const { status } = await call("reset", { email, code, password }); if (status === 204) location.href = "/app"; else msg("Invalid code or password."); return; }
    if (mode === "up" && stage === "main") { const { status, j } = await call("sign-up", { email, password }); if (status === 202) { stage = "confirm"; show("code-row", true); show("resend", true); $("submit").textContent = "Verify & continue"; msg(j && j.status === "sign_in" ? "Account ready — sign in." : "Enter the code we emailed you.", true); } else if (status === 409) msg("That email already has an account. Sign in instead."); else if (status === 400) msg("Use a valid email and a stronger password (8+ chars)."); else msg("Couldn't create account."); return; }
    if (mode === "up" && stage === "confirm") { const { status } = await call("confirm", { email, code, password }); if (status === 204) location.href = "/app"; else msg("Invalid code."); return; }
    const { status } = await call("sign-in", { email, password });
    if (status === 204) location.href = "/app";
    else if (status === 202) { stage = "mfa"; show("code-row", true); $("submit").textContent = "Verify"; msg("Enter your verification code.", true); }
    else if (status === 401) msg("Incorrect email or password.");
    else if (status === 429) msg("Too many attempts. Try again shortly.");
    else msg("Sign-in unavailable. Try again.");
  } catch { msg("Network error. Try again."); } finally { $("submit").disabled = false; }
};