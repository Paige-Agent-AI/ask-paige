import io
p = r"src\ask.rs"
raw = io.open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in raw[:2000] else "\n"
lines = [l.rstrip("\r") for l in raw.split("\n")]

# find the sovereign validation test fn, insert the guard test after its closing brace
i = next(k for k, l in enumerate(lines) if "fn sovereign_endpoint_validation_is_strict_and_provider_independent" in l)
# closing brace at indent 4 after start
j = i
while True:
    j += 1
    if lines[j] == "    }":
        break
test = '''
    /// Context-fit guard (re-applied 42fcbcf behavior): an oversized request to a
    /// known small window fails with an honest, actionable message BEFORE any
    /// network attempt, and a request within the window passes the guard.
    #[test]
    fn context_overflow_is_reported_before_sending() {
        let cancel = AtomicBool::new(false);
        let big = vec![serde_json::json!({"role": "user", "content": "x".repeat(70_000)})];
        let mut evidence = crate::route_evidence::RoundEvidence::default();
        let outcome = stream_chat(
            &GatewayId::TestHarness, None, "harness-test", &big, &[], None, &cancel,
            &mut |_| {}, std::time::Instant::now(), &mut evidence, 32_768,
        );
        let error = match outcome {
            Err(error) => error,
            Ok(_) => panic!("oversized request must trip the fit guard"),
        };
        assert!(error.starts_with("context-overflow"), "honest error expected, got: {error}");
        assert!(error.contains("wider-window"), "must name the remedy: {error}");
        // Small request + same window passes the guard (fails later at connect,
        // never with context-overflow).
        let small = vec![serde_json::json!({"role": "user", "content": "hi"})];
        let mut evidence2 = crate::route_evidence::RoundEvidence::default();
        let outcome2 = stream_chat(
            &GatewayId::TestHarness, None, "harness-test", &small, &[], None, &cancel,
            &mut |_| {}, std::time::Instant::now(), &mut evidence2, 32_768,
        );
        match outcome2 {
            Err(error2) => assert!(!error2.starts_with("context-overflow"), "fit request passed the guard: {error2}"),
            Ok(_) => {}
        }
    }'''
lines[j + 1:j + 1] = test.split("\n")
io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))
print("guard test inserted after line", j + 1)
