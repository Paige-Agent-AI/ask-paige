import io

def load(p):
    raw = io.open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in raw[:4000] else "\n"
    return [l.rstrip("\r") for l in raw.split("\n")], nl

def save(p, lines, nl):
    io.open(p, "w", encoding="utf-8", newline="").write(nl.join(lines))

def find(lines, text, start=0):
    for i in range(start, len(lines)):
        if text in lines[i]:
            return i
    raise AssertionError("not found: " + text[:70])

p = r"src\provider_oauth.rs"
lines, nl = load(p)
t = find(lines, "mod tests {")
tests = '''    #[test]
    fn google_profiles_are_static_client_offline_and_resource_free() {
        for provider in [Provider::Gmail, Provider::Drive] {
            let profile = provider.profile();
            assert!(profile.static_client, "Google has no dynamic registration");
            assert!(!profile.send_resource, "Google must not receive RFC 8707 resource");
            assert_eq!(profile.token_auth, "none", "native app clients are public (no secret)");
            assert_eq!(profile.issuer, "https://accounts.google.com");
            assert!(profile.extra_authorize.iter().any(|(k, v)| k == "access_type" && v == "offline"),
                "offline is required for a refresh token");
            assert!(profile.extra_authorize.iter().any(|(k, v)| k == "prompt" && v == "consent"));
        }
        assert_eq!(Provider::Gmail.profile().resource, GMAIL_RESOURCE);
        assert_eq!(Provider::Drive.profile().resource, DRIVE_RESOURCE);
        assert!(GMAIL_RESOURCE.starts_with("https://") && DRIVE_RESOURCE.starts_with("https://"));
    }

    #[test]
    fn preset_profiles_keep_resource_and_no_static_client() {
        for provider in [Provider::Linear, Provider::Supabase, Provider::Notion, Provider::Paige] {
            let profile = provider.profile();
            assert!(profile.send_resource);
            assert!(!profile.static_client);
            assert!(profile.extra_authorize.is_empty());
        }
    }

    #[test]
    fn google_authorize_url_carries_offline_params_and_no_resource() {
        let profile = Provider::Gmail.profile();
        let url = authorization_url(&profile, "cid", "http://127.0.0.1:8717/oauth/paige", "st", "ch");
        let q = url.query().unwrap_or("");
        assert!(q.contains("access_type=offline"));
        assert!(q.contains("prompt=consent"));
        assert!(q.contains("include_granted_scopes=true"));
        assert!(!q.contains("resource="), "Google gets no resource indicator");
        assert!(q.contains("code_challenge_method=S256"));
        assert!(q.as_str().contains("scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgmail.modify")
            || url.as_str().contains("gmail.modify"));
    }

    #[test]
    fn exchange_params_omit_resource_for_google() {
        let g = Provider::Gmail.profile();
        let params = exchange_params(&g, "c", "code", "v", "r");
        assert!(params.iter().all(|(k, _)| *k != "resource"));
        let l = Provider::Linear.profile();
        let params = exchange_params(&l, "c", "code", "v", "r");
        assert!(params.iter().any(|(k, _)| *k == "resource"));
    }'''.split("\n")
lines[t + 1:t + 1] = tests
save(p, lines, nl)
print("provider_oauth tests added")

p = r"src\connected_tools.rs"
lines, nl = load(p)
import re
has_tests = any("mod tests" in l for l in lines)
t = find(lines, "mod tests {") if has_tests else None
test = '''    #[test]
    fn google_policy_tiers_are_conservative() {
        // Gmail reads are automatic; drafts/sends are gated writes.
        for tool in Service::Gmail.tools() {
            if tool.name.contains("search") || tool.name.contains("get_") || tool.name.contains("list_") {
                assert!(!tool.writes, "read tool must not be gated: {}", tool.name);
            } else {
                assert!(tool.writes, "draft/send must be a gated write: {}", tool.name);
            }
        }
        // Drive v1 scope is read-only: NO write tools at all (server-side scope agrees).
        assert!(Service::Drive.tools().iter().all(|t| !t.writes), "Drive v1 is read-only policy");
        // required_tools names exist in the respective policy lists.
        for service in [Service::Gmail, Service::Drive] {
            let (read, write) = service.required_tools();
            assert!(service.tools().iter().any(|t| t.name == read), "required read {} listed", read);
            if let Some(w) = write {
                assert!(service.tools().iter().any(|t| t.name == w), "required write {} listed", w);
            }
        }
    }'''.split("\n")
if t is not None:
    lines[t + 1:t + 1] = test
    save(p, lines, nl)
    print("connected_tools test added")
else:
    print("no tests module in connected_tools")
