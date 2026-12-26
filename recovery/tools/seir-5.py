import io, re

# 1) refine DPAPI boundary: thread-allowance instead of hard block
p = r"src\secrets.rs"
raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
old = ("    // SEIR (Vault boundary): DPAPI UNPROTECTION is unreachable from" + nl +
       "    // test builds - live owner secrets can never be decrypted by an" + nl +
       "    // ordinary unit test. Credential round-trip qualification runs" + nl +
       "    // out-of-process in the acceptance harness instead." + nl +
       "    #[cfg(test)]" + nl +
       "    { return Err(\"SEIR: credential unprotection is not available in test builds\".to_string()); }")
new = ("    // SEIR (Vault boundary, Owner directive 2026-12-25): DPAPI unprotection" + nl +
       "    // is closed to test builds UNLESS this same thread explicitly allowed" + nl +
       "    // it via allow_test_unprotect() - which only makes sense for blobs the" + nl +
       "    // test itself protected. Live-blob decryption from ordinary tests fails" + nl +
       "    // closed; credential round-trip QUALIFICATION runs out-of-process in the" + nl +
       "    // acceptance harness." + nl +
       "    #[cfg(test)]" + nl +
       "    {" + nl +
       "        if !TEST_UNPROTECT_ALLOWED.with(|c| c.get()) {" + nl +
       "            return Err(\"SEIR: credential unprotection is not available in test builds\".to_string());" + nl +
       "        }" + nl +
       "    }")
assert raw.count(old) == 1, "boundary anchor"
raw = raw.replace(old, new, 1)

# add thread-local + setter next to TESTS_SCOPED declaration
anchor = "    thread_local! {" + nl + "        static TESTS_SCOPED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };" + nl + "    }" + nl
assert raw.count(anchor) == 1, "scoped decl anchor"
add = ("    #[cfg(test)]" + nl +
       "    thread_local! {" + nl +
       "        static TEST_UNPROTECT_ALLOWED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };" + nl +
       "    }" + nl +
       nl +
       "    /// Explicit, per-thread, test-only allowance for DPAPI unprotect (for" + nl +
       "    /// round-trip tests on blobs the test itself created). Never call this" + nl +
       "    /// against live owner secrets - qualification of those is out-of-process." + nl +
       "    #[cfg(test)]" + nl +
       "    pub fn allow_test_unprotect() {" + nl +
       "        TEST_UNPROTECT_ALLOWED.with(|c| c.set(true));" + nl +
       "    }" + nl)
raw = raw.replace(anchor, anchor + add, 1)
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("DPAPI boundary refined")

# 2) dpapi_round_trip test opts in explicitly (immediately after its scoping line)
i = raw.find("fn dpapi_round_trip()")
if i > 0:
    j = raw.find(nl, i)  # fn line
    marker = "allow_test_unprotect"
    if marker not in raw[j:j + 400]:
        raw = raw[:j + len(nl)] + ("        crate::secrets::allow_test_unprotect();" + nl if "use super::*" not in raw[i:i+200] else "        allow_test_unprotect();" + nl) + raw[j + len(nl):]
        io.open(p, "w", encoding="utf-8", newline="").write(raw)
        print("round-trip test opts in")
else:
    print("WARN dpapi_round_trip not found in secrets.rs - check module")
