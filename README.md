# AccordWeb

A self-negotiating Terms of Service and Privacy Consent agent site built to the **Cognizant AI Lab Open Agentic Web MVP Profile 0.3** specification (`cognizant-ai-labs/agentic-web`).

- **Live Website:** https://ayodejierioluwa.github.io/accordweb/
- **Public Manifest:** https://ayodejierioluwa.github.io/accordweb/agent-manifest.json
- **Source Repository:** https://github.com/ayodejierioluwa/accordweb

## What It Does

Instead of clicking "Accept All" on dense privacy policies, a visitor opens AccordWeb and runs their local privacy advocate network (`accord_guardian`) directly in the browser:

1. **Audit Clauses (`clause_auditor`):** Reads site Terms clauses (built-in **NovaCloud AI** demo or any pasted privacy policy text) against the visitor's mandate toggles (`Block AI Training`, `30-Day Retention`, `No Data Resale`, `Opt Out of Arbitration`, `24h Export`).
2. **Consent-Gated Peer Negotiation (`vendor_policy_desk`):** Resolves the vendor's published peer agent network via `links.json`, asks the visitor for explicit cross-origin consent before loading `./peer/agent-manifest.json` and `./peer/vendor_policy_desk.network.json`, and runs the vendor's agent graph locally inside the visitor's browser.
3. **Private Context (`sly_data`) & BYOK Isolation:** Only allow-listed keys (`negotiation_session_id`) pass downstream to the peer network; `user_email`, `account_token`, and any visitor BYOK LLM API key stay strictly in the visitor's browser.
4. **Verifiable Accord Signing (`accord_signer`):** Locks agreed clause amendments behind a runtime confirmation dialog (`effect: "irreversible"`) and signs a canonical **SHA-256 + ECDSA P-256** Web Crypto receipt that fails verification if a single character is modified.
5. **Reusable Community Widget (`accord-widget.js`):** A dependency-free Shadow DOM `<script>` embed that any website can drop in to expose its `agent-manifest.json` and active tools.

## Open Agentic Web MVP 0.3 Artifacts

- `./agent-manifest.json` — Site manifest declaring `accord_guardian`, `llm_router`, `peer_policy`, `linking`, and `actions`
- `./accord_guardian.network.json` & `./accord_guardian.hocon` — Resolved 3-agent Neuro SAN data graph (`accord_guardian`, `clause_auditor`, `accord_signer`)
- `./links.json` — Peer-network link bindings (`accord_guardian.vendor_policy_desk -> ./peer/vendor_policy_desk`)
- `./peer/agent-manifest.json` & `./peer/vendor_policy_desk.network.json` — Publisher peer agent network loaded locally behind visitor consent
- `./site-actions.js` — Runtime-validated site actions (`get_policy_state`, `record_audit`, `apply_redline`, `sign_accord`, `verify_receipt`)
- `./runtime/` — Browser ES module engine (`engine.js`, `validator.js`, `crypto-receipt.js`, `webmcp-bridge.js`)
- `./accord-widget.js` — Standalone Shadow DOM `<script>` embed for other open agentic websites
- `./.well-known/agent-card.json` — Optional A2A discovery card

## Run Locally & Test

Requires Node >= 20 (tested on Node 25.8.1) or any static HTTP server:

```bash
git clone https://github.com/ayodejierioluwa/accordweb.git
cd accordweb

# Run automated Open Agentic Web Spec 0.3 conformance tests
node --test tests/*.test.mjs

# Serve locally in a browser
python3 -m http.server 8090
```

Then open `http://127.0.0.1:8090/`.
