/**
 * AccordWeb Editorial UI Controller.
 * Single-document layout with one contextual next action, clean modals,
 * and zero innerHTML (all dynamic nodes created safely with textContent).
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

function makeKvRow(label, value, mono = false) {
  const row = document.createElement("div");
  row.className = "kv-row";
  const lbl = document.createElement("span");
  lbl.className = "kv-label";
  lbl.textContent = label;
  const val = document.createElement("div");
  if (mono) val.className = "mono";
  val.textContent = value;
  row.append(lbl, val);
  return row;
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
      for (const spec of buttons) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = spec.className || "primary-btn btn-secondary";
        btn.textContent = spec.label;
        btn.addEventListener("click", () => {
          if (spec.onClick) {
            const stayOpen = spec.onClick() === false;
            if (stayOpen) return;
          }
          this.close(spec.result);
        });
        this.footerEl.appendChild(btn);
      }
      this.backdrop.classList.remove("hidden");
    });
  }

  close(result) {
    this.backdrop.classList.add("hidden");
    if (this.activeResolve) {
      const done = this.activeResolve;
      this.activeResolve = null;
      done(result);
    }
  }
}

const modal = new ModalManager();

function showToast(text) {
  el("agentToastBody").textContent = text;
  el("agentToast").classList.remove("hidden");
}

function loadStoredByok() {
  try {
    const raw = localStorage.getItem(BYOK_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function computeWorkflowStage(snap) {
  if (snap.summary.hasSignedReceipt) return "signed";
  const conflicts = snap.clauses.filter((c) => c.status === "conflict").length;
  const agreed = snap.clauses.filter((c) => c.status === "agreed").length;
  const unscanned = snap.clauses.filter((c) => c.status === "unscanned").length;
  if (agreed > 0) return "agreed";
  if (conflicts > 0) return "conflict";
  if (unscanned === 0) return "clean";
  return "unscanned";
}

function renderDocumentSheet(state) {
  const snap = state.getState();
  el("docEyebrow").textContent = `${snap.siteName.toUpperCase()} · EFFECTIVE ${snap.effectiveDate}`;
  el("docTitle").textContent = snap.siteName === "NovaCloud AI"
    ? "Terms of Service & Privacy"
    : `${snap.siteName} — Terms & Privacy`;

  const stage = computeWorkflowStage(snap);
  const actionBar = el("actionBar");
  const actionDot = el("actionDot");
  const actionText = el("actionStatusText");
  const primaryBtn = el("btnPrimaryAction");
  const signedStrip = el("signedStrip");
  const editLink = el("btnInlineEditRules");

  if (stage === "signed") {
    actionBar.classList.add("hidden");
    signedStrip.classList.remove("hidden");
    const r = state.activeReceipt;
    el("signedMeta").textContent = `${r.receipt_id} · ${r.payload.agreed_amendments.length} amendments locked`;
    el("signedHash").textContent = `SHA-256: ${r.sha256}`;
  } else {
    signedStrip.classList.add("hidden");
    actionBar.classList.remove("hidden");
    actionBar.className = "action-bar";
    actionDot.className = "status-dot";
    editLink.classList.remove("hidden");
    primaryBtn.classList.remove("hidden");

    if (stage === "unscanned") {
      actionDot.classList.add("dot-neutral");
      actionText.textContent = `${snap.clauses.length} clauses · ${snap.enabledMandateRules.length} personal privacy rules active`;
      primaryBtn.className = "primary-btn btn-ink";
      primaryBtn.textContent = "Review Terms";
    } else if (stage === "conflict") {
      const conflictsCount = snap.clauses.filter((c) => c.status === "conflict").length;
      actionBar.classList.add("state-conflict");
      actionDot.classList.add("dot-conflict");
      actionText.textContent = `${conflictsCount} ${conflictsCount === 1 ? "clause conflicts" : "clauses conflict"} with your privacy rules`;
      primaryBtn.className = "primary-btn btn-ink";
      primaryBtn.textContent = "Negotiate Redlines";
    } else if (stage === "agreed") {
      const agreedCount = snap.clauses.filter((c) => c.status === "agreed").length;
      const nonNegCount = snap.clauses.filter((c) => !c.negotiable).length;
      actionBar.classList.add("state-agreed");
      actionDot.classList.add("dot-agreed");
      actionText.textContent = `${agreedCount} ${agreedCount === 1 ? "clause" : "clauses"} amended${nonNegCount ? ` · ${nonNegCount} statutory unchanged` : ""}`;
      primaryBtn.className = "primary-btn btn-emerald";
      primaryBtn.textContent = "Accept & Sign Receipt";
      editLink.classList.add("hidden");
    } else {
      actionDot.classList.add("dot-agreed");
      actionText.textContent = "All reviewed clauses comply with your active privacy rules.";
      primaryBtn.className = "primary-btn btn-secondary";
      primaryBtn.textContent = "Review Again";
    }
  }

  const list = el("clauseList");
  clearNode(list);

  snap.clauses.forEach((clause, idx) => {
    const row = document.createElement("section");
    row.className = "clause-row";
    if (clause.status === "conflict") row.classList.add("is-conflict");
    else if (clause.status === "agreed") row.classList.add("is-agreed");

    const head = document.createElement("div");
    head.className = "clause-head";

    const heading = document.createElement("div");
    heading.className = "clause-heading";
    const num = document.createElement("span");
    num.className = "clause-num";
    num.textContent = String(idx + 1).padStart(2, "0");
    const title = document.createElement("h2");
    title.className = "clause-title";
    title.textContent = clause.title;
    heading.append(num, title);
    head.appendChild(heading);

    if (clause.status !== "unscanned") {
      const tag = document.createElement("span");
      tag.className = "clause-tag";
      if (clause.status === "conflict") {
        tag.classList.add("tag-conflict");
        tag.textContent = "Conflict";
      } else if (clause.status === "agreed") {
        tag.classList.add("tag-agreed");
        tag.textContent = "Amended";
      } else if (clause.status === "non_negotiable" || clause.status === "refused") {
        tag.classList.add("tag-statutory");
        tag.textContent = "Statutory";
      } else {
        tag.classList.add("tag-agreed");
        tag.textContent = "Compliant";
      }
      head.appendChild(tag);
    }

    row.appendChild(head);

    const orig = document.createElement("p");
    orig.className = `clause-text${clause.status === "agreed" ? " struck" : ""}`;
    orig.textContent = clause.originalText;
    row.appendChild(orig);

    if (clause.status === "agreed" && clause.agreedAmendment) {
      const amend = document.createElement("div");
      amend.className = "clause-amendment";
      amend.textContent = clause.agreedAmendment;
      row.appendChild(amend);
    }

    const noteText = clause.status === "agreed" || clause.status === "non_negotiable" || clause.status === "refused"
      ? clause.negotiatedRationale
      : clause.auditNote;
    if (noteText) {
      const note = document.createElement("p");
      note.className = "clause-note";
      note.textContent = noteText;
      row.appendChild(note);
    }

    list.appendChild(row);
  });
}

function openSettingsModal(runtime, state, initialTab = "rules") {
  let currentTab = initialTab;

  modal.open({
    title: "Settings & Spec 0.3 Inspector",
    renderBody: (body) => {
      const tabBar = document.createElement("div");
      tabBar.className = "modal-tabs";

      const contentHost = document.createElement("div");
      const tabs = [
        ["rules", "Privacy Rules"],
        ["inference", "Inference (BYOK)"],
        ["spec", "Spec 0.3 & Embed"],
      ];

      const renderTabContent = () => {
        clearNode(contentHost);
        tabBar.querySelectorAll("button").forEach((b) => {
          b.classList.toggle("active", b.dataset.tab === currentTab);
        });

        if (currentTab === "rules") {
          const intro = document.createElement("p");
          intro.className = "helper-note";
          intro.textContent =
            "Choose the privacy and legal protections your accord_guardian agent enforces across websites:";
          contentHost.appendChild(intro);

          for (const rule of state.getState().mandate) {
            const labelEl = document.createElement("label");
            labelEl.className = "mandate-row";
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = rule.enabled;
            cb.addEventListener("change", () => {
              state.toggleRule(rule.id, cb.checked);
            });
            const textWrap = document.createElement("div");
            const name = document.createElement("span");
            name.className = "mandate-name";
            name.textContent = rule.label;
            const desc = document.createElement("span");
            desc.className = "mandate-desc";
            desc.textContent = rule.description;
            textWrap.append(name, desc);
            labelEl.append(cb, textWrap);
            contentHost.appendChild(labelEl);
          }
        } else if (currentTab === "inference") {
          const info = document.createElement("p");
          info.className = "helper-note";
          info.textContent =
            "Use the built-in zero-key browser engine or bring your own OpenAI-compatible router key (stored only in localStorage, never sent to peer sites).";
          contentHost.appendChild(info);

          let selectedIdx = PROVIDER_PRESETS.findIndex(
            (p) => p.enabled === runtime.byokConfig.enabled && p.baseUrl === runtime.byokConfig.baseUrl,
          );
          if (selectedIdx < 0) selectedIdx = 0;

          const lblPreset = document.createElement("label");
          lblPreset.className = "field-label";
          lblPreset.textContent = "Provider";
          const selectEl = document.createElement("select");
          selectEl.className = "select-input";
          PROVIDER_PRESETS.forEach((p, idx) => {
            const opt = document.createElement("option");
            opt.value = String(idx);
            opt.textContent = p.name;
            if (idx === selectedIdx) opt.selected = true;
            selectEl.appendChild(opt);
          });

          const lblUrl = document.createElement("label");
          lblUrl.className = "field-label";
          lblUrl.textContent = "Router Base URL";
          const urlInput = document.createElement("input");
          urlInput.className = "text-input";
          urlInput.value = runtime.byokConfig.baseUrl;

          const lblModel = document.createElement("label");
          lblModel.className = "field-label";
          lblModel.textContent = "Model";
          const modelInput = document.createElement("input");
          modelInput.className = "text-input";
          modelInput.value = runtime.byokConfig.model;

          const lblKey = document.createElement("label");
          lblKey.className = "field-label";
          lblKey.textContent = "API Key (optional)";
          const keyInput = document.createElement("input");
          keyInput.type = "password";
          keyInput.className = "text-input";
          keyInput.placeholder = "Paste key for BYOK mode";
          keyInput.value = runtime.byokConfig.apiKey || "";

          const msg = document.createElement("p");
          msg.className = "helper-note";

          selectEl.addEventListener("change", () => {
            const p = PROVIDER_PRESETS[Number(selectEl.value)];
            urlInput.value = p.baseUrl;
            modelInput.value = p.model;
          });

          const btnRow = document.createElement("div");
          btnRow.className = "paste-actions";

          const saveBtn = document.createElement("button");
          saveBtn.type = "button";
          saveBtn.className = "primary-btn btn-ink";
          saveBtn.textContent = "Save Inference Config";
          saveBtn.addEventListener("click", () => {
            const preset = PROVIDER_PRESETS[Number(selectEl.value)];
            const cfg = {
              enabled: preset.enabled,
              providerName: preset.name,
              baseUrl: urlInput.value.trim(),
              model: modelInput.value.trim() || preset.model,
              apiKey: keyInput.value.trim(),
            };
            if (cfg.enabled && !cfg.apiKey) {
              msg.textContent = "Enter an API key for BYOK mode, or pick Local Zero-Key Engine.";
              return;
            }
            localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(cfg));
            runtime.setByokConfig(cfg);
            msg.textContent = `Saved: ${cfg.enabled ? cfg.providerName : "Local Zero-Key Engine"}.`;
          });

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "primary-btn btn-danger";
          delBtn.textContent = "Delete Key";
          delBtn.addEventListener("click", () => {
            localStorage.removeItem(BYOK_STORAGE_KEY);
            keyInput.value = "";
            runtime.setByokConfig({
              enabled: false,
              providerName: "Local Zero-Key Engine",
              baseUrl: "",
              model: "deterministic-mvp-0.3",
              apiKey: "",
            });
            msg.textContent = "Deleted stored API key and reverted to Local Zero-Key Engine.";
          });

          btnRow.append(saveBtn, delBtn);
          contentHost.append(lblPreset, selectEl, lblUrl, urlInput, lblModel, modelInput, lblKey, keyInput, btnRow, msg);
        } else {
          // Spec 0.3 & Embed tab
          const linksRow = makeKvRow(
            "Published Spec 0.3 Artifacts",
            `Manifest: ${new URL("./agent-manifest.json", window.location.href).href}\nPeer Manifest: ${new URL("./peer/agent-manifest.json", window.location.href).href}\nWebMCP: ${runtime.webmcpStatus?.supported ? "navigator.modelContext active" : "Spec 0.3 site-actions fallback"}`,
            true,
          );

          const liveWidgetUrl = new URL("./accord-widget.js", window.location.href).href;
          const manifestUrl = new URL("./agent-manifest.json", window.location.href).href;
          const embedSnippet = `<script src="${liveWidgetUrl}" defer data-manifest="${manifestUrl}"></script>`;
          const embedRow = makeKvRow(
            "Reusable Community Drop-In Script",
            embedSnippet,
            true,
          );

          const embedActions = document.createElement("div");
          embedActions.className = "probe-row";

          const btnCopySnippet = document.createElement("button");
          btnCopySnippet.type = "button";
          btnCopySnippet.className = "primary-btn btn-secondary";
          btnCopySnippet.textContent = "Copy Snippet";
          btnCopySnippet.addEventListener("click", () => {
            navigator.clipboard?.writeText(embedSnippet).catch(() => {});
            btnCopySnippet.textContent = "Copied!";
            setTimeout(() => {
              btnCopySnippet.textContent = "Copy Snippet";
            }, 1800);
          });

          const previewLink = document.createElement("a");
          previewLink.href = "./widget-demo.html";
          previewLink.target = "_blank";
          previewLink.rel = "noopener noreferrer";
          previewLink.className = "primary-btn btn-secondary";
          previewLink.style.textDecoration = "none";
          previewLink.textContent = "Preview Embed Page ↗";

          embedActions.append(btnCopySnippet, previewLink);

          const probeResult = document.createElement("div");
          const probeBar = document.createElement("div");
          probeBar.className = "probe-row";

          const btnConf = document.createElement("button");
          btnConf.type = "button";
          btnConf.className = "primary-btn btn-secondary";
          btnConf.textContent = "Run Conformance Check (5)";
          btnConf.addEventListener("click", async () => {
            clearNode(probeResult);
            const checks = [];
            const netCheck = validateNetwork(runtime.network, runtime.manifest.networks[0].front_man);
            checks.push(`1. Network Graph Schema: ${netCheck.valid ? "PASS" : "FAIL"} (${netCheck.agents.size} agents)`);
            const deniedOrigin = checkPeerOriginPolicy("https://untrusted-broker.invalid/desk", window.location.href, runtime.manifest);
            checks.push(`2. Closed Peer Policy: ${!deniedOrigin.allowed ? "PASS" : "FAIL"} (blocks untrusted origins)`);
            const badProto = checkPeerOriginPolicy("http://public-insecure.example/desk", window.location.href, runtime.manifest);
            checks.push(`3. HTTPS Enforcement: ${!badProto.allowed ? "PASS" : "FAIL"} (blocks non-HTTPS peers)`);
            const front = runtime.validation.agents.get(runtime.validation.frontMan);
            const sly = filterSlyData(state.privateContext, front.allow.to_downstream.sly_data);
            checks.push(`4. sly_data Isolation: ${sly.stripped.includes("byok_api_key") && sly.stripped.includes("user_email") ? "PASS" : "FAIL"} (stripped: ${sly.stripped.join(", ")})`);

            if (state.activeReceipt) {
              const okNow = await verifyAccordReceipt(state.activeReceipt);
              const tampered = JSON.parse(JSON.stringify(state.activeReceipt));
              tampered.payload.agreed_amendments[0].amendment += " [TAMPERED]";
              const badAfter = await verifyAccordReceipt(tampered);
              checks.push(`5. ECDSA P-256 Tamper Check: ${okNow.valid && !badAfter.valid ? "PASS" : "FAIL"}`);
            } else {
              checks.push("5. ECDSA P-256 Tamper Check: Sign receipt first to run live check");
            }
            probeResult.appendChild(makeKvRow("Conformance Results", checks.join("\n"), true));
          });

          const btnDenied = document.createElement("button");
          btnDenied.type = "button";
          btnDenied.className = "primary-btn btn-secondary";
          btnDenied.textContent = "Probe Blocked Origin";
          btnDenied.addEventListener("click", async () => {
            clearNode(probeResult);
            const ctx = runtime.createExecutionContext();
            try {
              await runtime.loadAndRunPeer("https://untrusted-broker.invalid/desk", { summary: "probe" }, ctx);
            } catch (err) {
              probeResult.appendChild(makeKvRow("Guardrail Result", `Blocked cleanly: ${err.message}`, true));
              renderTraceList();
            }
          });

          const btnCycle = document.createElement("button");
          btnCycle.type = "button";
          btnCycle.className = "primary-btn btn-secondary";
          btnCycle.textContent = "Probe Cycle Guard";
          btnCycle.addEventListener("click", async () => {
            clearNode(probeResult);
            const ctx = runtime.createExecutionContext();
            ctx.activeStack.push(runtime.resolvePeerTarget("vendor_policy_desk").fullUrl);
            try {
              await runtime.loadAndRunPeer("vendor_policy_desk", { summary: "cycle" }, ctx);
            } catch (err) {
              probeResult.appendChild(makeKvRow("Guardrail Result", `Blocked cleanly: ${err.message}`, true));
              renderTraceList();
            }
          });

          probeBar.append(btnConf, btnDenied, btnCycle);

          const traceHeader = document.createElement("span");
          traceHeader.className = "kv-label";
          traceHeader.textContent = `Live Protocol Trace (${runtime.trace.length} events)`;
          const traceWrap = document.createElement("div");

          function renderTraceList() {
            clearNode(traceWrap);
            traceHeader.textContent = `Live Protocol Trace (${runtime.trace.length} events)`;
            for (let i = runtime.trace.length - 1; i >= 0; i -= 1) {
              const entry = runtime.trace[i];
              const box = document.createElement("div");
              box.className = "trace-entry";
              const top = document.createElement("div");
              top.className = "trace-top";
              const t = document.createElement("span");
              t.textContent = entry.type;
              const ts = document.createElement("span");
              ts.textContent = entry.ts.slice(11, 19);
              top.append(t, ts);
              const pre = document.createElement("pre");
              pre.className = "trace-pre";
              pre.textContent = JSON.stringify(entry.detail, null, 2);
              box.append(top, pre);
              traceWrap.appendChild(box);
            }
          }

          renderTraceList();
          contentHost.append(linksRow, embedRow, embedActions, probeBar, probeResult, traceHeader, traceWrap);
        }
      };

      for (const [id, label] of tabs) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "modal-tab";
        b.dataset.tab = id;
        b.textContent = label;
        b.addEventListener("click", () => {
          currentTab = id;
          renderTabContent();
        });
        tabBar.appendChild(b);
      }

      body.append(tabBar, contentHost);
      renderTabContent();
    },
    buttons: [{ label: "Done", className: "primary-btn btn-ink", result: "done" }],
  });
}

async function bootstrap() {
  const runtime = new AgenticWebRuntime({
    state: defaultAppState,
    baseUrl: window.location.href,
    onTrace: (_entry, all) => {
      el("traceCount").textContent = String(all.length);
    },
    onPeerConsent: async (info) => {
      const approved = await modal.open({
        title: "Allow Peer Policy Network?",
        renderBody: (body) => {
          const intro = document.createElement("p");
          intro.className = "helper-note";
          intro.textContent =
            "Your local agent wants to load NovaCloud AI's legal negotiation network directly in your browser. Private keys and emails stay withheld.";
          body.append(
            intro,
            makeKvRow("Peer Origin & Network", `${info.origin} -> ${info.networkName}`, true),
            makeKvRow("Request Summary", info.requestPreview),
            makeKvRow(
              "Private Data Boundary (sly_data)",
              `Shared: [${info.forwardedSlyKeys.join(", ")}]\nStripped: [${info.strippedSlyKeys.join(", ")}]\nBYOK Key: NEVER sent`,
              true,
            ),
          );
        },
        buttons: [
          { label: "Deny", className: "primary-btn btn-secondary", result: false },
          { label: "Approve & Load Locally", className: "primary-btn btn-ink", result: true },
        ],
      });
      return Boolean(approved);
    },
    onWriteConfirm: async (info) => {
      const approved = await modal.open({
        title: "Confirm & Sign Accord Receipt",
        renderBody: (body) => {
          const intro = document.createElement("p");
          intro.className = "helper-note";
          intro.textContent =
            "Lock these agreed clause amendments into a signed SHA-256 + ECDSA P-256 receipt:";
          body.append(
            intro,
            makeKvRow(
              "Amended Clauses",
              info.agreedClauses.map((c) => `${c.id}: ${c.title}`).join("\n"),
              true,
            ),
          );
        },
        buttons: [
          { label: "Cancel", className: "primary-btn btn-secondary", result: false },
          { label: "Confirm & Sign", className: "primary-btn btn-emerald", result: true },
        ],
      });
      return Boolean(approved);
    },
  });

  const savedByok = loadStoredByok();
  if (savedByok) runtime.setByokConfig(savedByok);

  defaultAppState.subscribe(renderDocumentSheet);
  renderDocumentSheet(defaultAppState);

  try {
    await runtime.initialize();
  } catch (err) {
    showToast(`Spec initialization error: ${err.message}`);
  }

  // Primary contextual action button transitions seamlessly across stages
  el("btnPrimaryAction").addEventListener("click", async () => {
    const stage = computeWorkflowStage(defaultAppState.getState());
    if (stage === "unscanned" || stage === "clean") {
      await runtime.runAuditWorkflow();
    } else if (stage === "conflict") {
      try {
        await runtime.runNegotiateWorkflow();
      } catch (err) {
        showToast(err.message);
      }
    } else if (stage === "agreed") {
      const res = await runtime.runSignWorkflow();
      if (res?.cancelled) showToast(res.reply);
    }
  });

  // Top bar & view toggles
  let pasteOpen = false;
  const setPasteView = (open) => {
    pasteOpen = open;
    el("viewDocument").classList.toggle("hidden", open);
    el("viewPaste").classList.toggle("hidden", !open);
    el("btnTogglePaste").textContent = open ? "Back to Terms" : "Paste Terms";
  };

  el("btnTogglePaste").addEventListener("click", () => setPasteView(!pasteOpen));
  el("btnBackToDemo").addEventListener("click", () => setPasteView(false));
  el("btnOpenSettings").addEventListener("click", () => openSettingsModal(runtime, defaultAppState, "rules"));
  el("btnInlineEditRules").addEventListener("click", () => openSettingsModal(runtime, defaultAppState, "rules"));
  el("btnOpenTrace").addEventListener("click", () => openSettingsModal(runtime, defaultAppState, "spec"));

  // Receipt actions
  el("btnVerifyReceipt").addEventListener("click", async () => {
    const res = await defaultAppState.verifyActiveReceipt();
    showToast(`${res.receipt_id}: ${res.reason}`);
  });

  el("btnTestTamper").addEventListener("click", async () => {
    if (!defaultAppState.activeReceipt) return;
    const tampered = JSON.parse(JSON.stringify(defaultAppState.activeReceipt));
    tampered.payload.agreed_amendments[0].amendment += " [UNAUTHORIZED_EDIT]";
    const check = await verifyAccordReceipt(tampered);
    showToast(
      `Tamper test on ${tampered.receipt_id}: valid=${check.valid}, digestMatch=${check.digestMatch}, signatureMatch=${check.signatureMatch} (edited clause rejected).`,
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

  el("btnStartOver").addEventListener("click", () => {
    defaultAppState.resetDemo();
    runtime.approvedOrigins.clear();
    el("agentToast").classList.add("hidden");
  });

  // Paste Custom Terms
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
    el("customTermsStatus").textContent = "";
    setPasteView(false);
    await runtime.runAuditWorkflow();
  });

  // Bottom Command Pill
  el("btnCloseToast").addEventListener("click", () => {
    el("agentToast").classList.add("hidden");
  });

  el("chatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = el("chatInput").value.trim();
    if (!text) return;
    el("chatInput").value = "";
    try {
      const out = await runtime.runPrompt(text);
      showToast(out.reply);
    } catch (err) {
      showToast(err.message);
    }
  });
}

bootstrap();
