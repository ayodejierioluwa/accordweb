/**
 * AccordWeb Editorial UI Controller.
 * Zero innerHTML: all dynamic text renders safely via createElement + textContent.
 */

import { defaultAppState } from "./app-state.js";
import { AgenticWebRuntime, filterSlyData } from "../runtime/engine.js";
import { checkPeerOriginPolicy, validateNetwork } from "../runtime/validator.js";
import { verifyAccordReceipt } from "../runtime/crypto-receipt.js";

const BYOK_STORAGE_KEY = "accordweb_byok_profile";

const PROVIDER_PRESETS = [
  { name: "Local Zero-Key Engine", enabled: false, baseUrl: "", model: "deterministic-mvp-0.3" },
  { name: "Mozilla Otari (BYOK)", enabled: true, baseUrl: "https://api.otari.ai/api/v1", model: "otari-chat" },
  { name: "OpenRouter (BYOK)", enabled: true, baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
  { name: "OpenAI (BYOK)", enabled: true, baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { name: "Groq (BYOK)", enabled: true, baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  { name: "Local Ollama (Loopback)", enabled: true, baseUrl: "http://127.0.0.1:11434/v1", model: "llama3.2" },
];

const SAMPLE_SAAS_TERMS = `Acme Cloud App reserves a perpetual license to train and fine-tune machine learning models on all user uploads and prompts.

Deleted workspaces and uploaded documents may remain in backup archives for up to 36 months.

We may share pseudonymized usage behavior and referral identifiers with third-party advertising affiliates and analytics brokers.

All disputes must be resolved by binding individual arbitration, and users waive court and small-claims remedies.

Account exports require submitting a manual support ticket and take up to 60 business days.`;

const el = (id) => document.getElementById(id);

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeKvBox(label, value, mono = false) {
  const box = document.createElement("div");
  box.className = "kv-box";
  const lbl = document.createElement("span");
  lbl.className = "kv-label";
  lbl.textContent = label;
  const val = document.createElement("div");
  if (mono) val.className = "mono";
  val.textContent = value;
  box.append(lbl, val);
  return box;
}

class ModalManager {
  constructor() {
    this.backdrop = el("modalBackdrop");
    this.titleEl = el("modalTitle");
    this.bodyEl = el("modalBody");
    this.footerEl = el("modalFooter");
    this.activeResolve = null;

    el("modalCloseBtn").addEventListener("click", () => this.close(false));
  }

  open({ title, renderBody, buttons }) {
    return new Promise((resolve) => {
      this.activeResolve = resolve;
      this.titleEl.textContent = title;
      clearNode(this.bodyEl);
      clearNode(this.footerEl);
      renderBody(this.bodyEl);
      for (const btnSpec of buttons) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = btnSpec.className || "btn btn-subtle";
        b.textContent = btnSpec.label;
        b.addEventListener("click", () => {
          if (btnSpec.onClick) {
            const stayOpen = btnSpec.onClick() === false;
            if (stayOpen) return;
          }
          this.close(btnSpec.result);
        });
        this.footerEl.appendChild(b);
      }
      this.backdrop.classList.remove("hidden");
    });
  }

  close(result) {
    this.backdrop.classList.add("hidden");
    if (this.activeResolve) {
      const fn = this.activeResolve;
      this.activeResolve = null;
      fn(result);
    }
  }
}

const modal = new ModalManager();

function appendChatMessage(role, text) {
  const feed = el("chatFeed");
  const msg = document.createElement("div");
  msg.className = `chat-msg ${role === "user" ? "user" : "agent"}`;
  const roleEl = document.createElement("span");
  roleEl.className = "chat-role";
  roleEl.textContent = role === "user" ? "Visitor" : "accord_guardian";
  const bodyEl = document.createElement("div");
  bodyEl.textContent = text;
  msg.append(roleEl, bodyEl);
  feed.appendChild(msg);
  feed.scrollTop = feed.scrollHeight;
}

function renderClauses(state) {
  const list = el("clauseList");
  clearNode(list);
  const snap = state.getState();
  el("docMetaLabel").textContent = `${snap.clauses.length} clauses • Effective ${snap.effectiveDate}`;

  for (const clause of snap.clauses) {
    const card = document.createElement("article");
    card.className = `clause-card status-${clause.status}`;

    const head = document.createElement("div");
    head.className = "clause-head";

    const titleWrap = document.createElement("div");
    const cid = document.createElement("span");
    cid.className = "clause-id";
    cid.textContent = clause.id;
    const ctitle = document.createElement("span");
    ctitle.className = "clause-title";
    ctitle.textContent = clause.title;
    titleWrap.append(cid, ctitle);

    const chip = document.createElement("span");
    chip.className = "status-chip";
    if (clause.status === "conflict") {
      chip.classList.add("chip-conflict");
      chip.textContent = "Conflict";
    } else if (clause.status === "agreed") {
      chip.classList.add("chip-agreed");
      chip.textContent = "Redline Agreed";
    } else if (clause.status === "non_negotiable" || clause.status === "refused") {
      chip.classList.add("chip-amber");
      chip.textContent = clause.status === "refused" ? "Refused (Statutory)" : "Non-Negotiable";
    } else if (clause.status === "compliant") {
      chip.classList.add("chip-agreed");
      chip.textContent = "Compliant";
    } else {
      chip.classList.add("chip-muted");
      chip.textContent = "Unscanned";
    }

    head.append(titleWrap, chip);
    card.appendChild(head);

    const orig = document.createElement("p");
    orig.className = `clause-original${clause.status === "agreed" ? " struck" : ""}`;
    orig.textContent = clause.originalText;
    card.appendChild(orig);

    if (clause.status === "agreed" && clause.agreedAmendment) {
      const amend = document.createElement("div");
      amend.className = "clause-amendment";
      amend.textContent = clause.agreedAmendment;
      card.appendChild(amend);
    }

    const noteText = clause.status === "agreed" || clause.status === "non_negotiable" || clause.status === "refused"
      ? clause.negotiatedRationale
      : clause.auditNote;
    if (noteText) {
      const note = document.createElement("p");
      note.className = "clause-note";
      note.textContent = noteText;
      card.appendChild(note);
    }

    list.appendChild(card);
  }
}

function renderMandate(state) {
  const list = el("mandateList");
  clearNode(list);
  const snap = state.getState();
  el("mandateCountBadge").textContent = `${snap.enabledMandateRules.length} rules active`;

  for (const rule of snap.mandate) {
    const labelEl = document.createElement("label");
    labelEl.className = "mandate-item";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = rule.enabled;
    cb.addEventListener("change", () => {
      state.toggleRule(rule.id, cb.checked);
    });

    const textWrap = document.createElement("div");
    const title = document.createElement("span");
    title.className = "mandate-label";
    title.textContent = rule.label;
    const desc = document.createElement("span");
    desc.className = "mandate-desc";
    desc.textContent = rule.description;
    textWrap.append(title, desc);

    labelEl.append(cb, textWrap);
    list.appendChild(labelEl);
  }
}

function renderReceipt(state) {
  const chip = el("receiptStatusChip");
  const summary = el("receiptSummaryText");
  const hashRow = el("receiptHashRow");
  const actionRow = el("receiptActionRow");
  const receipt = state.activeReceipt;

  if (!receipt) {
    chip.className = "status-chip chip-muted";
    chip.textContent = "Not Signed";
    summary.textContent =
      "Complete Audit + Peer Negotiation, then sign behind browser confirmation to mint a SHA-256 + ECDSA P-256 receipt.";
    hashRow.classList.add("hidden");
    actionRow.classList.add("hidden");
  } else {
    chip.className = "status-chip chip-agreed";
    chip.textContent = `Signed • ${receipt.receipt_id}`;
    summary.textContent = `${receipt.payload.agreed_amendments.length} agreed redlines cryptographically signed at ${receipt.issued_at} (${receipt.algorithm}).`;
    hashRow.textContent = `SHA-256: ${receipt.sha256}`;
    hashRow.classList.remove("hidden");
    actionRow.classList.remove("hidden");
  }

  const vaultList = el("vaultList");
  clearNode(vaultList);
  if (!state.receipts.length) {
    const empty = document.createElement("p");
    empty.className = "panel-intro";
    empty.textContent = "No signed Accord receipts yet in this session.";
    vaultList.appendChild(empty);
    return;
  }
  for (const item of state.receipts) {
    const card = document.createElement("div");
    card.className = "vault-item";
    const head = document.createElement("div");
    head.className = "clause-head";
    const idEl = document.createElement("span");
    idEl.className = "clause-title mono";
    idEl.textContent = `${item.receipt_id} • ${item.payload.site_name}`;
    const algEl = document.createElement("span");
    algEl.className = "status-chip chip-agreed";
    algEl.textContent = item.algorithm;
    head.append(idEl, algEl);

    const pre = document.createElement("pre");
    pre.className = "trace-json";
    pre.textContent = `SHA-256: ${item.sha256}\nAgreed Clauses: ${item.payload.agreed_amendments.map((a) => a.id).join(", ")}`;
    card.append(head, pre);
    vaultList.appendChild(card);
  }
}

function renderTrace(entries) {
  el("traceCount").textContent = String(entries.length);
  const list = el("traceList");
  clearNode(list);

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const item = entries[i];
    const row = document.createElement("div");
    row.className = "trace-item";

    const top = document.createElement("div");
    top.className = "trace-top";
    const typeEl = document.createElement("span");
    typeEl.className = "trace-type";
    if (item.type === "guardrail_blocked") typeEl.classList.add("blocked");
    else if (item.type === "peer_consent" || item.type === "write_confirm") typeEl.classList.add("consent");
    else if (item.type === "receipt_signed") typeEl.classList.add("signed");
    typeEl.textContent = item.type;

    const tsEl = document.createElement("span");
    tsEl.className = "doc-meta mono";
    tsEl.textContent = item.ts.slice(11, 19);
    top.append(typeEl, tsEl);

    const jsonPre = document.createElement("pre");
    jsonPre.className = "trace-json";
    jsonPre.textContent = JSON.stringify(item.detail, null, 2);

    row.append(top, jsonPre);
    list.appendChild(row);
  }
}

function switchDocTab(target) {
  const tabs = [
    ["tabDemoDoc", "viewDemoDoc"],
    ["tabCustomDoc", "viewCustomDoc"],
    ["tabVault", "viewVault"],
  ];
  for (const [tId, vId] of tabs) {
    const active = tId === target;
    el(tId).classList.toggle("active", active);
    el(tId).setAttribute("aria-selected", String(active));
    el(vId).classList.toggle("hidden", !active);
  }
}

function switchRightTab(target) {
  const tabs = [
    ["tabConsole", "viewConsole"],
    ["tabTrace", "viewTrace"],
  ];
  for (const [tId, vId] of tabs) {
    const active = tId === target;
    el(tId).classList.toggle("active", active);
    el(tId).setAttribute("aria-selected", String(active));
    el(vId).classList.toggle("hidden", !active);
  }
}

function loadStoredByok() {
  try {
    const raw = localStorage.getItem(BYOK_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function updateInferenceButton(runtime) {
  const label = el("inferenceModeLabel");
  if (runtime.byokConfig.enabled) {
    label.textContent = `${runtime.byokConfig.providerName} (${runtime.byokConfig.model})`;
  } else {
    label.textContent = "Local Zero-Key";
  }
}

function openByokModal(runtime) {
  let selectedPresetIdx = PROVIDER_PRESETS.findIndex(
    (p) => p.enabled === runtime.byokConfig.enabled && p.baseUrl === runtime.byokConfig.baseUrl,
  );
  if (selectedPresetIdx < 0) selectedPresetIdx = 0;

  let selectEl;
  let urlInput;
  let modelInput;
  let keyInput;
  let statusLine;

  modal.open({
    title: "Pluggable Inference & BYOK Settings (Tenet 3)",
    renderBody: (body) => {
      const intro = document.createElement("p");
      intro.className = "panel-intro";
      intro.textContent =
        "Your credential stays in browser localStorage and is attached ONLY to requests to your selected router. Peer agent sites never receive your API key.";
      body.appendChild(intro);

      const lblPreset = document.createElement("label");
      lblPreset.className = "field-label";
      lblPreset.textContent = "Inference Provider";
      selectEl = document.createElement("select");
      selectEl.className = "select-input";
      PROVIDER_PRESETS.forEach((p, idx) => {
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = p.name;
        if (idx === selectedPresetIdx) opt.selected = true;
        selectEl.appendChild(opt);
      });

      const lblUrl = document.createElement("label");
      lblUrl.className = "field-label";
      lblUrl.textContent = "Router Base URL (OpenAI-compatible)";
      urlInput = document.createElement("input");
      urlInput.className = "text-input";
      urlInput.value = runtime.byokConfig.baseUrl;

      const lblModel = document.createElement("label");
      lblModel.className = "field-label";
      lblModel.textContent = "Model ID";
      modelInput = document.createElement("input");
      modelInput.className = "text-input";
      modelInput.value = runtime.byokConfig.model;

      const lblKey = document.createElement("label");
      lblKey.className = "field-label";
      lblKey.textContent = "Visitor API Key (Stored only in localStorage)";
      keyInput = document.createElement("input");
      keyInput.type = "password";
      keyInput.className = "text-input";
      keyInput.placeholder = "Paste key for BYOK mode (blank for Local Zero-Key)";
      keyInput.value = runtime.byokConfig.apiKey || "";

      statusLine = document.createElement("p");
      statusLine.className = "helper-note";
      statusLine.textContent = runtime.byokConfig.apiKey
        ? "Key present in browser storage (never logged or forwarded to peers)."
        : "Currently running zero-key local deterministic agent engine.";

      selectEl.addEventListener("change", () => {
        const preset = PROVIDER_PRESETS[Number(selectEl.value)];
        urlInput.value = preset.baseUrl;
        modelInput.value = preset.model;
      });

      body.append(lblPreset, selectEl, lblUrl, urlInput, lblModel, modelInput, lblKey, keyInput, statusLine);
    },
    buttons: [
      {
        label: "Delete Stored Key",
        className: "btn btn-danger",
        result: "deleted",
        onClick: () => {
          localStorage.removeItem(BYOK_STORAGE_KEY);
          keyInput.value = "";
          runtime.setByokConfig({
            enabled: false,
            providerName: "Local Zero-Key Engine",
            baseUrl: "",
            model: "deterministic-mvp-0.3",
            apiKey: "",
          });
          updateInferenceButton(runtime);
          statusLine.textContent = "Deleted stored BYOK key and reverted to Local Zero-Key Engine.";
          return false;
        },
      },
      { label: "Cancel", className: "btn btn-ghost", result: "cancel" },
      {
        label: "Save Configuration",
        className: "btn btn-primary",
        result: "save",
        onClick: () => {
          const preset = PROVIDER_PRESETS[Number(selectEl.value)];
          const nextCfg = {
            enabled: preset.enabled,
            providerName: preset.name,
            baseUrl: urlInput.value.trim(),
            model: modelInput.value.trim() || preset.model,
            apiKey: keyInput.value.trim(),
          };
          if (nextCfg.enabled && !nextCfg.apiKey) {
            statusLine.textContent = "Please enter an API key for BYOK mode, or pick Local Zero-Key Engine.";
            return false;
          }
          localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(nextCfg));
          runtime.setByokConfig(nextCfg);
          updateInferenceButton(runtime);
          return true;
        },
      },
    ],
  });
}

function openEmbedModal() {
  const liveWidgetUrl = new URL("./accord-widget.js", window.location.href).href;
  const manifestUrl = new URL("./agent-manifest.json", window.location.href).href;
  const snippet = `<script src="${liveWidgetUrl}" defer data-manifest="${manifestUrl}"></script>`;

  modal.open({
    title: "Reusable Open Agentic Web Community Widget",
    renderBody: (body) => {
      const p = document.createElement("p");
      p.className = "panel-intro";
      p.textContent =
        "Any website publisher can drop this self-contained Shadow DOM script tag into their site to advertise their agent-manifest.json and negotiation capabilities:";
      const codeBox = makeKvBox("Drop-in HTML Snippet", snippet, true);
      const note = document.createElement("p");
      note.className = "helper-note";
      note.textContent =
        "Note: Check the bottom-left corner of this page right now to see the live widget running with isolated Shadow DOM styling.";
      body.append(p, codeBox, note);
    },
    buttons: [
      {
        label: "Copy Snippet",
        className: "btn btn-primary",
        result: "copied",
        onClick: () => {
          navigator.clipboard?.writeText(snippet).catch(() => {});
          return true;
        },
      },
      { label: "Close", className: "btn btn-subtle", result: "close" },
    ],
  });
}

async function runUiSelfTest(runtime, state) {
  const results = [];
  const netCheck = validateNetwork(runtime.network, runtime.manifest.networks[0].front_man);
  results.push(`1. Network Schema Validation: ${netCheck.valid ? "PASS" : "FAIL"} (${netCheck.agents.size} agents)`);

  const deniedOrigin = checkPeerOriginPolicy("https://untrusted-broker.invalid/desk", window.location.href, runtime.manifest);
  results.push(`2. Closed Peer Policy Blocks Evil Origin: ${!deniedOrigin.allowed ? "PASS" : "FAIL"}`);

  const badProto = checkPeerOriginPolicy("http://public-insecure.example/desk", window.location.href, runtime.manifest);
  results.push(`3. Non-HTTPS Peer Rejected: ${!badProto.allowed ? "PASS" : "FAIL"}`);

  const front = runtime.validation.agents.get(runtime.validation.frontMan);
  const slyRes = filterSlyData(state.privateContext, front.allow.to_downstream.sly_data);
  const secretsStripped = slyRes.stripped.includes("byok_api_key") && slyRes.stripped.includes("user_email");
  results.push(`4. sly_data Deny-by-Default Filter: ${secretsStripped ? "PASS" : "FAIL"} (stripped: ${slyRes.stripped.join(", ")})`);

  let receiptLine = "5. Signed Receipt Tamper Check: SKIPPED (Sign an Accord first to test live tamper detection)";
  if (state.activeReceipt) {
    const validNow = await verifyAccordReceipt(state.activeReceipt);
    const tampered = JSON.parse(JSON.stringify(state.activeReceipt));
    tampered.payload.agreed_amendments[0].amendment += " [TAMPERED]";
    const invalidAfter = await verifyAccordReceipt(tampered);
    receiptLine = `5. ECDSA P-256 Integrity & Tamper Check: ${validNow.valid && !invalidAfter.valid ? "PASS" : "FAIL"}`;
  }
  results.push(receiptLine);

  modal.open({
    title: "Open Agentic Web MVP 0.3 — In-Browser Conformance Check",
    renderBody: (body) => {
      for (const line of results) {
        body.appendChild(makeKvBox("Check", line, true));
      }
    },
    buttons: [{ label: "Done", className: "btn btn-primary", result: "ok" }],
  });
}

async function bootstrap() {
  const runtime = new AgenticWebRuntime({
    state: defaultAppState,
    baseUrl: window.location.href,
    onTrace: (_entry, all) => renderTrace(all),
    onPeerConsent: async (info) => {
      const approved = await modal.open({
        title: "Consent Before Loading Peer Agent Site (Spec §3.2)",
        renderBody: (body) => {
          const intro = document.createElement("p");
          intro.className = "panel-intro";
          intro.textContent =
            "Your local agent wants to fetch and execute a peer site's agent network inside your browser. Review exact origin & privacy boundaries before approving:";
          body.append(
            intro,
            makeKvBox("Destination Origin", info.origin, true),
            makeKvBox("Exact Network Requested", info.networkName, true),
            makeKvBox("Manifest URL", info.manifestUrl, true),
            makeKvBox("Request Preview (<=140 chars)", info.requestPreview),
            makeKvBox(
              "Private Context (sly_data) Boundary",
              `Forwarded: [${info.forwardedSlyKeys.join(", ")}]\nStripped & Withheld: [${info.strippedSlyKeys.join(", ")}]\nYour LLM Router Key: NEVER sent to peer`,
              true,
            ),
          );
        },
        buttons: [
          { label: "Deny Contact", className: "btn btn-danger", result: false },
          { label: "Approve & Load Peer Locally", className: "btn btn-emerald", result: true },
        ],
      });
      return Boolean(approved);
    },
    onWriteConfirm: async (info) => {
      const approved = await modal.open({
        title: "Confirm Irreversible Action (Spec §5)",
        renderBody: (body) => {
          const intro = document.createElement("p");
          intro.className = "panel-intro";
          intro.textContent =
            "The runtime requires explicit confirmation before executing irreversible action `website_sign_accord` and locking your Verifiable Accord Receipt:";
          body.append(
            intro,
            makeKvBox("Site & Clauses Locked", `${info.agreedClauses.length} agreed redlines: ${info.agreedClauses.map((c) => c.id).join(", ")}`),
            makeKvBox("Cryptographic Method", "Web Crypto ECDSA P-256 + canonical SHA-256 digest", true),
          );
        },
        buttons: [
          { label: "Cancel", className: "btn btn-danger", result: false },
          { label: "Confirm & Sign Receipt", className: "btn btn-emerald", result: true },
        ],
      });
      return Boolean(approved);
    },
  });

  const savedByok = loadStoredByok();
  if (savedByok) {
    runtime.setByokConfig(savedByok);
  }
  updateInferenceButton(runtime);

  defaultAppState.subscribe((s) => {
    renderClauses(s);
    renderMandate(s);
    renderReceipt(s);
  });
  renderClauses(defaultAppState);
  renderMandate(defaultAppState);
  renderReceipt(defaultAppState);

  try {
    const init = await runtime.initialize();
    el("specStatusPill").textContent = "MVP Profile 0.3 • 2 Networks Ready";
    el("webmcpStatusLabel").textContent = init.webmcpStatus.supported
      ? "WebMCP: active"
      : "WebMCP: fallback site-actions";

    const queryWrap = el("sampleQueries");
    clearNode(queryWrap);
    for (const q of init.manifest.networks[0].sample_queries || []) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "query-chip";
      chip.textContent = q;
      chip.addEventListener("click", async () => {
        appendChatMessage("user", q);
        try {
          const out = await runtime.runPrompt(q);
          appendChatMessage("agent", out.reply);
        } catch (err) {
          appendChatMessage("agent", `Stopped safely: ${err.message}`);
        }
      });
      queryWrap.appendChild(chip);
    }

    appendChatMessage(
      "agent",
      "Ready. Loaded ./agent-manifest.json and validated the 3-agent accord_guardian network. Click '1. Audit Clauses' or ask a question above.",
    );
  } catch (err) {
    el("specStatusPill").textContent = "Spec Load Error";
    appendChatMessage("agent", `Initialization error: ${err.message}`);
  }

  // Tab bindings
  el("tabDemoDoc").addEventListener("click", () => switchDocTab("tabDemoDoc"));
  el("tabCustomDoc").addEventListener("click", () => switchDocTab("tabCustomDoc"));
  el("tabVault").addEventListener("click", () => switchDocTab("tabVault"));
  el("tabConsole").addEventListener("click", () => switchRightTab("tabConsole"));
  el("tabTrace").addEventListener("click", () => switchRightTab("tabTrace"));

  // Topbar actions
  el("btnInferenceMode").addEventListener("click", () => openByokModal(runtime));
  el("btnSelfTest").addEventListener("click", () => runUiSelfTest(runtime, defaultAppState));
  el("btnEmbedWidget").addEventListener("click", openEmbedModal);
  el("btnResetDemo").addEventListener("click", () => {
    defaultAppState.resetDemo();
    runtime.approvedOrigins.clear();
    el("guardrailProbeResult").textContent = "";
    switchDocTab("tabDemoDoc");
    appendChatMessage("agent", "Session reset to fresh NovaCloud AI Terms (6 unscanned clauses).");
  });

  // 3-Step Workflow Buttons
  el("btnStepAudit").addEventListener("click", async () => {
    appendChatMessage("user", "1. Audit Clauses (Read-Only)");
    const out = await runtime.runAuditWorkflow();
    appendChatMessage("agent", out.reply);
  });

  el("btnStepNegotiate").addEventListener("click", async () => {
    appendChatMessage("user", "2. Negotiate Redlines with Peer Policy Desk");
    try {
      const out = await runtime.runNegotiateWorkflow();
      appendChatMessage("agent", out.reply);
    } catch (err) {
      appendChatMessage("agent", `Negotiation halted (Fail Closed): ${err.message}`);
    }
  });

  el("btnStepSign").addEventListener("click", async () => {
    appendChatMessage("user", "3. Sign Verifiable Accord Receipt");
    const out = await runtime.runSignWorkflow();
    appendChatMessage("agent", out.reply);
  });

  // Chat form
  el("chatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = el("chatInput").value.trim();
    if (!text) return;
    el("chatInput").value = "";
    appendChatMessage("user", text);
    try {
      const out = await runtime.runPrompt(text);
      appendChatMessage("agent", out.reply);
    } catch (err) {
      appendChatMessage("agent", `Stopped cleanly: ${err.message}`);
    }
  });

  // Receipt actions
  el("btnVerifyReceipt").addEventListener("click", async () => {
    const res = await defaultAppState.verifyActiveReceipt();
    appendChatMessage("agent", `Receipt Verify (${res.receipt_id}): ${res.reason}`);
  });

  el("btnTestTamper").addEventListener("click", async () => {
    if (!defaultAppState.activeReceipt) return;
    const tampered = JSON.parse(JSON.stringify(defaultAppState.activeReceipt));
    tampered.payload.agreed_amendments[0].amendment += " [UNAUTHORIZED_EDIT]";
    const check = await verifyAccordReceipt(tampered);
    appendChatMessage(
      "agent",
      `Tamper Test on ${tampered.receipt_id}: valid=${check.valid}, digestMatch=${check.digestMatch}, signatureMatch=${check.signatureMatch} (tampered clause rejected!).`,
    );
  });

  el("btnDownloadReceipt").addEventListener("click", () => {
    if (!defaultAppState.activeReceipt) return;
    const blob = new Blob([JSON.stringify(defaultAppState.activeReceipt, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${defaultAppState.activeReceipt.receipt_id}.accord.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // Custom terms paste controls
  el("btnSampleCustomTerms").addEventListener("click", () => {
    el("customTermsInput").value = SAMPLE_SAAS_TERMS;
  });

  el("btnLoadCustomTerms").addEventListener("click", async () => {
    const siteName = el("customSiteInput").value.trim() || "Custom Site Terms";
    const res = defaultAppState.loadCustomTerms(el("customTermsInput").value, siteName);
    if (!res.ok) {
      el("customTermsStatus").textContent = res.reason;
      return;
    }
    el("customTermsStatus").textContent = `Parsed ${res.count} clauses for ${res.siteName}. Running audit...`;
    switchDocTab("tabDemoDoc");
    const out = await runtime.runAuditWorkflow();
    appendChatMessage("agent", out.reply);
  });

  // Spec 0.3 Guardrail Probe Buttons
  el("btnTestDeniedOrigin").addEventListener("click", async () => {
    const ctx = runtime.createExecutionContext();
    try {
      await runtime.loadAndRunPeer("https://untrusted-broker.invalid/policy_desk", { summary: "probe" }, ctx);
    } catch (err) {
      el("guardrailProbeResult").textContent = `Blocked as required: ${err.message}`;
      switchRightTab("tabTrace");
    }
  });

  el("btnTestCycleGuard").addEventListener("click", async () => {
    const ctx = runtime.createExecutionContext();
    const target = runtime.resolvePeerTarget("vendor_policy_desk").fullUrl;
    ctx.activeStack.push(target);
    try {
      await runtime.loadAndRunPeer("vendor_policy_desk", { summary: "cycle probe" }, ctx);
    } catch (err) {
      el("guardrailProbeResult").textContent = `Blocked as required: ${err.message}`;
      switchRightTab("tabTrace");
    }
  });

  el("btnTestSlyData").addEventListener("click", async () => {
    const out = await runtime.runPrompt("Inspect sly_data privacy isolation");
    el("guardrailProbeResult").textContent = out.reply;
    switchRightTab("tabTrace");
  });
}

bootstrap();
