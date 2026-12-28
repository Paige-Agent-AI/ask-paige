# Ask PAIGE — Connection Lifecycle & Recovery Design (Alpha capability)

Owner direction 2026-12-28: *"Treat connection persistence, automatic reconnection and conversation
continuity as foundational Alpha capabilities, not isolated tunnel fixes."* Research first, reuse what
exists, no silent provider substitution, mainline protection intact.

## 1. What already exists (verified in this lineage, not assumed)

| Capability | Existing mechanism | Role in lifecycle |
|---|---|---|
| **Presence / identity of the connection** | `ask.rs` `mod founder_session` — binds `127.0.0.1:8000` to a *specific* process: PID, creation time from `GetProcessTimes`, and `QueryFullProcessImageNameW` must be the Amazon SessionManagerPlugin, and it must be the **sole** listener | The authority. Stronger than a port ping: a stranger cannot satisfy it. Never weakened. |
| **Readiness vocabulary** | `gateway.rs` `GatewayState`: `connected / needs_sign_in / no_models / configured_offline / online_unchecked→saved_unchecked / not_configured` | Separate *stored* from *verified* from *usable*. Added `SavedUnchecked` on 2026-12-28 so a stored credential stops rendering as a missing connection. |
| **Reconnect with backoff** | `mcp.rs` — `RECONNECT_BACKOFF_SECS = [2,5,10,30,60]`, per-connection `reconnect_attempt`, state-guarded re-check under lock, cancellation flag | The proven pattern to *generalize*, not reinvent. Already the house style for connectors. |
| **Supervisor (authorized infrastructure)** | Scheduled task `PAIGE-Founder-Ohio-V2`: logon trigger + daily 09:45, runs the hash-pinned helper; the helper parks on event `Local\AskPaigeFounderReconnect25` and self-verifies the SSM controller flag, instance state, boot receipt, command receipt and document hash before dialing | The app must **signal** this supervisor, never spawn processes or start cloud resources itself. |
| **Conversation / Work continuity** | `continuation.rs` `Checkpoint`, `InFlight`; `ChatsStore::checkpoint/save_checkpoint`; `validate_resume_transition`; `reconcile_checkpoint`; route-transition receipts | Continuity across restart, connection loss and model change already has an owner. Recovery must reuse it, not park beside it. |
| **Schedule authority** | `sovereign_window_at` — hard pilot window 10:00–21:45 Eastern, server mirror may **narrow but never expand** | Gates recovery attempts. Waking a tunnel at 23:00 is a policy violation, not a fix. |
| **Model Fabric** | `ask_sovereign_roster` / `ask_set_sovereign_roster`, `sovereign_roster()`, `sovereign_tool_models()` (falls back to roster[0]), `qualified_sovereign()` filtering the live catalog to the roster | The qualification surface. Registered commands with **no frontend caller** — that is the gap, not a missing engine. |

**Named non-reuse:** "PAIGE Presence" in `paige-desktop\docs\INCREMENT-1A-EVIDENCE.md:112` refers to
**IPC-origin presence** in the built executable — a security property, not a connection service. The
functional equivalent of presence for connections here is `founder_session`. Recording that explicitly
so the reuse map isn't built on a name collision.

## 2. Proven patterns adopted

1. **Liveness vs readiness separation** (Kubernetes): *is the verified listener there* (founder_session)
   vs *is it usable for this turn* (catalog, auth, roster, tools). Distinct states, distinct triggers,
   distinct messaging. Conflating them is what produced today's "Not checked" while the key was fine.
2. **Reconnect state machine with capped exponential backoff + jitter, single-flight** (gRPC retry
   design, existing `mcp.rs` ladder): one in-flight attempt per connection, attempt index advances only
   on failure, resets on success, ±20% jitter to avoid synchronized stampedes after a fleet-wide outage.
3. **Circuit breaker with half-open probe** (Nygard / Fowler): after N consecutive failures, stop
   dialing on every send and probe on a timer instead — a down controller must not be re-queried on
   each keystroke, and must recover without an app restart.
4. **Event-driven wake, bounded wait** (supervisor pattern): the client signals the supervisor and waits
   a short bounded window; the supervisor owns the process lifecycle. Idempotent — signalling a healthy
   connection is a no-op, so any trigger can call it safely.
5. **Fail closed with actionable truth** (security default-deny): unverified ⇒ no send, draft preserved,
   reason named, next step named. Never a silent substitution to another provider.
6. **Cache with TTL, invalidate on event** (stale-while-revalidate): status is read from cache on
   navigation; probes run on schedule, on demand, or on verified failure — **not** on chat open.

## 3. States and transitions

```
not_configured ──owner adds credential──► saved_unchecked ──verify──► connected
      ▲                                        │              └── no/failed auth ──► needs_sign_in
      │                                        ▼
      └── owner disconnects ◄──── offline_reconnecting(n) ── budget spent ──► fault(reason)
                                        │  ▲
                       verified listener└──┘  bounded wake + backoff probe
```

| Transition | Trigger | Action | Guard |
|---|---|---|---|
| → saved_unchecked | launch, credential stored | read config only | zero network |
| saved_unchecked → connected | first send needs it, picker opened, or owner clicks Check | verify + probe | within operating window |
| connected → offline_reconnecting | verified listener gone, or send fails with transport error | signal supervisor, backoff probe | single-flight, capped ladder |
| offline_reconnecting → connected | founder_session verifies | reset attempt, resume Work via checkpoint | no provider substitution |
| offline_reconnecting → fault(reason) | budget spent | **stop dialing**, half-open probe on timer; state named honestly (helper stopped / outside window / controller disabled / node stopped) | never starts cloud resources |
| any → any | chat open or switch | **read cache only** | must not restart healthy services or drop context |

## 4. Triggers — and the one that must be removed

| Event | Today | Target |
|---|---|---|
| App startup | `refresh()` once; launch-time verify of stored routes (RC10) | verify stored, wake on demand, no cloud dialing until needed |
| Open / switch chat | re-probes (`refresh(true)` paths exist around chat changes) | **cache read only**; catalog and checkpoint stay warm; no reconnect, no context discard |
| Send requiring Sovereign | hard fail with generic offline text | bounded wake (≈2s), then either send or a reason-specific message |
| Connection loss mid-turn | pause + checkpoint + receipts (exists) | keep; add automatic half-open probe so resume needs no user action |
| Model switch mid-conversation | MS-9 fixed; `validate_resume_transition` governs checkpoint moves | unchanged, plus identity parity receipts |
| Helper not running | invisible to the app | distinct message + self-heal at next logon (supervisor owns restart) |
| Outside schedule / controller disabled / node stopped | indistinguishable "offline" | named reasons, honest next step, no dialing attempts |

## 5. Boundaries that must not move

- `founder_session` stays the only proof of a private connection. A port that answers is not the tunnel.
- Auto selects her own qualified intelligence only. Recovery never widens routing: **no silent
  substitution**, external only by explicit owner pin, with the disclosure already in place.
- The pilot window and server-mirrored narrowing stay authoritative; recovery is scheduled work.
- The app never starts, stops or provisions cloud instances, and never touches the owner's mainline —
  `scope::is_protected_path` and the promote-with-go-live flow stay as adopted.
- Credentials stay DPAPI-sealed. Recovery must not require re-entry (RC10 rule), and nothing may log a
  key, a URL with a token, or conversation text.
- Every recovery attempt is receipted with the existing evidence classes: `attempted`, `recovered`,
  `refused`, `fault(reason)` — so continuity is provable, not assumed.

## 6. Delivery slices (each qualified on the installed build, not at source level)

- **S-1 Supervisor core (Rust):** connection state machine, single-flight, `mcp.rs`-style capped
  backoff + jitter, circuit breaker with half-open probe, `wake()` via the existing event, window
  gating. Unit tests for attempt math, breaker transitions, wake-only-inside-window, and fail-closed.
- **S-2 Non-interference + status cache:** chat open/switch reads cache; TTL and event invalidation;
  catalog and checkpoints survive; frontend stops re-probing on navigation.
- **S-3 Truthful recovery UX:** reason-specific states (`helper not running`, `outside window`,
  `controller disabled`, `node stopped`, `reconnecting (n)`), a *Continue on another model* action that
  is explicit rather than automatic, and build/route stamp on the receipt so the owner can see which
  artifact spoke.
- **S-4 Model Fabric surface:** wire `ask_sovereign_roster` / `ask_set_sovereign_roster` into the
  Sovereign card — configured roster vs live-advertised, tool qualification per model, native
  confirmation preserved. This unblocks sovereign Build without new architecture.
- **S-5 Continuity qualification:** scenario suite against the installed app — cold start, restart,
  kill the tunnel mid-turn, model switch mid-conversation, chat switch, interrupted Work resuming —
  each with captured receipts plus mainline hash and branch tip as the anchor.

## 7. What this cannot fix from the client

Today's outage was **server-side**: the SSM controller flag flipped to `false` at 17:52:49 ET (version 3)
with the day receipt `phase=fault`, `error_type=ValueError`, and the instance then `stopped`. No amount
of client reconnection recovers a disabled controller, and CloudTrail returned no `PutParameter` or
`StopInstances` events for the window, so the actor is **unattributed** — stated as unknown rather than
guessed. The lifecycle's job there is S-3: name the reason and stop dialing, which is exactly what the
correctly-behaving helper did.
