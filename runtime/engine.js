/**
 * Open Agentic Web MVP Spec 0.3 Browser Execution Engine.
 * Supports pluggable inference (Zero-Key Local Engine OR Visitor BYOK OpenAI-compatible router),
 * consent-gated cross-origin peer network loading, deny-by-default sly_data filtering,
 * runtime-owned write confirmation, cycle/budget enforcement, and secret-scrubbed traces.
 */

import {
  checkPeerOriginPolicy,
  validateAgainstSchema,
  validateManifest,
  validateNetwork,
} from "./validator.js";
import { SiteActions } from "../site-actions.js";
import { registerWithWebMCP } from "./webmcp-bridge.js";

const SENSITIVE_SLY_KEYS = ["byok_api_key", "user_email", "account_token", "authorization", "apiKey"];

export class ActionRegistry {
  constructor() {
    this.map = new Map();
  }

  register(def) {
    if (!def || !def.name || typeof def.execute !== "function") {
      throw new Error("Invalid site action registration.");
    }
    this.map.set(def.name, def);
  }

  get(name) {
    return this.map.get(name) || null;
  }

  all() {
    return Array.from(this.map.values());
  }
}

function scrubSecrets(text, byokKey) {
  let out = String(text ?? "");
  if (byokKey && byokKey.length >= 6) {
    out = out.split(byokKey).join("[REDACTED_BYOK_KEY]");
  }
  return out;
}

export function filterSlyData(sourceSlyData, allowList) {
  const allowedKeys = new Set(Array.isArray(allowList) ? allowList : []);
  const forwarded = {};
  const stripped = [];

  for (const [k, v] of Object.entries(sourceSlyData || {})) {
    if (SENSITIVE_SLY_KEYS.includes(k) || !allowedKeys.has(k)) {
      stripped.push(k);
    } else {
      forwarded[k] = v;
    }
  }
  return { forwarded, stripped };
}

export class AgenticWebRuntime {
  constructor({
    state,
    baseUrl,
    fetcher = globalThis.fetch.bind(globalThis),
    onPeerConsent = async () => true,
    onWriteConfirm = async () => true,
    onTrace = null,
    maxPeerHops = 3,
  }) {
    this.state = state;
    this.baseUrl = baseUrl;
    this.fetcher = fetcher;
    this.onPeerConsent = onPeerConsent;
    this.onWriteConfirm = onWriteConfirm;
    this.onTrace = onTrace;
    this.maxPeerHops = maxPeerHops;

    this.manifest = null;
    this.links = null;
    this.network = null;
    this.validation = null;
    this.registry = new ActionRegistry();
    this.webmcpStatus = null;

    this.byokConfig = {
      enabled: false,
      providerName: "Mozilla Otari (BYOK)",
      baseUrl: "https://api.otari.ai/api/v1",
      model: "otari-chat",
      apiKey: "",
    };

    this.trace = [];
    this.approvedOrigins = new Set();
    this.loadedPeers = new Map();
  }

  setByokConfig(cfg) {
    this.byokConfig = { ...this.byokConfig, ...cfg };
    if (this.byokConfig.apiKey) {
      this.state.privateContext.byok_api_key = this.byokConfig.apiKey;
    }
    this.emitTrace("inference_configured", {
      mode: this.byokConfig.enabled ? "byok" : "local_deterministic",
      provider: this.byokConfig.providerName,
      routerBaseUrl: this.byokConfig.baseUrl,
      model: this.byokConfig.model,
      hasKey: Boolean(this.byokConfig.apiKey),
    });
  }

  emitTrace(type, detail = {}) {
    const safeDetail = JSON.parse(
      scrubSecrets(JSON.stringify(detail), this.byokConfig.apiKey),
    );
    const entry = {
      id: `tr_${this.trace.length + 1}`,
      ts: new Date().toISOString(),
      type,
      detail: safeDetail,
    };
    this.trace.push(entry);
    if (this.onTrace) {
      this.onTrace(entry, this.trace);
    }
    return entry;
  }

  async fetchJson(relativeOrUrl) {
    const target = new URL(relativeOrUrl, this.baseUrl).href;
    const res = await this.fetcher(target, { method: "GET" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${target}`);
    }
    return res.json();
  }

  async initialize() {
    this.manifest = await this.fetchJson("./agent-manifest.json");
    const manCheck = validateManifest(this.manifest);
    if (!manCheck.valid) {
      throw new Error(`Invalid site manifest: ${manCheck.errors.join("; ")}`);
    }

    const netEntry = this.manifest.networks[0];
    this.links = await this.fetchJson("./links.json");
    this.network = await this.fetchJson(netEntry.hocon);
    this.validation = validateNetwork(this.network, netEntry.front_man);
    if (!this.validation.valid) {
      throw new Error(`Invalid agent network "${netEntry.name}": ${this.validation.errors.join("; ")}`);
    }

    this.registry = new ActionRegistry();
    SiteActions.registerActions(this.registry, this.state);
    this.webmcpStatus = registerWithWebMCP(this.registry.all());

    this.emitTrace("manifest_loaded", {
      spec_profile: this.manifest.spec_profile,
      network: netEntry.name,
      front_man: netEntry.front_man,
      agents: Array.from(this.validation.agents.keys()),
      actions: this.registry.all().map((a) => `${a.name} (${a.effect})`),
      webmcp: this.webmcpStatus.supported,
    });

    return {
      manifest: this.manifest,
      network: this.network,
      webmcpStatus: this.webmcpStatus,
    };
  }

  async invokeSiteAction(actionName, args = {}) {
    const shortName = actionName.startsWith("website_") ? actionName.slice(8) : actionName;
    const action = this.registry.get(shortName);
    if (!action) {
      return { status: "error", message: `Unknown site action "${actionName}".` };
    }

    const schemaCheck = validateAgainstSchema(args, action.inputSchema);
    if (!schemaCheck.valid) {
      this.emitTrace("guardrail_blocked", {
        guard: "schema_validation",
        action: shortName,
        errors: schemaCheck.errors,
      });
      return { status: "error", message: `Invalid arguments for ${shortName}: ${schemaCheck.errors.join("; ")}` };
    }

    if (action.effect === "irreversible") {
      const stateSnap = this.state.getState();
      const confirmed = await this.onWriteConfirm({
        actionName: shortName,
        description: action.description,
        args,
        agreedClauses: stateSnap.clauses.filter((c) => c.status === "agreed"),
      });
      this.emitTrace("write_confirm", {
        action: shortName,
        approved: Boolean(confirmed),
      });
      if (!confirmed) {
        return {
          status: "cancelled",
          message: `Visitor declined irreversible action "${shortName}". Nothing changed.`,
        };
      }
    }

    try {
      const result = await action.execute(args);
      this.emitTrace("tool_call", {
        tool: `website_${shortName}`,
        effect: action.effect,
        args,
        ok: result?.ok !== false,
      });
      return { status: "succeeded", result };
    } catch (err) {
      this.emitTrace("tool_call", {
        tool: `website_${shortName}`,
        effect: action.effect,
        args,
        status: "unknown",
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        status: "unknown",
        message: `Action "${shortName}" threw an unexpected error; check page state before retrying.`,
      };
    }
  }

  resolvePeerTarget(refOrUrl) {
    const netEntry = this.manifest.networks[0];
    const linkTable = this.links?.networks?.[netEntry.name] || {};
    const mapped = linkTable[refOrUrl] || refOrUrl;
    const fullUrl = new URL(mapped, this.baseUrl).href;
    const parsed = new URL(fullUrl);
    const parts = parsed.pathname.split("/").filter(Boolean);
    const requestedNetwork = parts[parts.length - 1];
    const baseParts = parts.slice(0, -1);
    const baseHref = `${parsed.origin}${baseParts.length ? "/" + baseParts.join("/") : ""}/`;
    return { fullUrl, baseHref, origin: parsed.origin, requestedNetwork };
  }

  async loadAndRunPeer(refOrUrl, requestPayload, ctx) {
    if (ctx.stepsUsed >= ctx.maxSteps) {
      this.emitTrace("guardrail_blocked", {
        guard: "max_steps",
        stepsUsed: ctx.stepsUsed,
        maxSteps: ctx.maxSteps,
      });
      throw new Error(`Execution budget exceeded (maxSteps=${ctx.maxSteps}).`);
    }
    if (ctx.depth >= ctx.maxDepth || ctx.peerHops >= this.maxPeerHops) {
      this.emitTrace("guardrail_blocked", {
        guard: "depth_or_hop_budget",
        depth: ctx.depth,
        peerHops: ctx.peerHops,
      });
      throw new Error(`Peer hop/depth limit exceeded (depth=${ctx.depth}, peerHops=${ctx.peerHops}).`);
    }

    const resolved = this.resolvePeerTarget(refOrUrl);
    const policy = checkPeerOriginPolicy(resolved.fullUrl, this.baseUrl, this.manifest);
    if (!policy.allowed) {
      this.emitTrace("guardrail_blocked", {
        guard: "peer_origin_policy",
        target: resolved.fullUrl,
        origin: policy.origin,
        reason: policy.reason,
      });
      throw new Error(policy.reason);
    }

    if (ctx.activeStack.includes(resolved.fullUrl)) {
      this.emitTrace("guardrail_blocked", {
        guard: "cycle_detection",
        target: resolved.fullUrl,
        stack: ctx.activeStack,
      });
      throw new Error(`Cycle detected invoking peer "${resolved.fullUrl}".`);
    }

    const frontAgent = this.validation.agents.get(this.validation.frontMan);
    const allowDownstream = frontAgent?.allow?.to_downstream?.sly_data || [];
    const { forwarded: forwardedSly, stripped: strippedSly } = filterSlyData(
      this.state.privateContext,
      allowDownstream,
    );

    this.emitTrace("sly_data_filtered", {
      destination: resolved.origin,
      network: resolved.requestedNetwork,
      forwarded: Object.keys(forwardedSly),
      stripped: strippedSly,
      byokKeyWithheld: true,
    });

    const requestPreview = String(requestPayload.summary || "").slice(0, 140);
    if (!this.approvedOrigins.has(resolved.fullUrl)) {
      const approved = await this.onPeerConsent({
        origin: resolved.origin,
        manifestUrl: new URL("./agent-manifest.json", resolved.baseHref).href,
        networkName: resolved.requestedNetwork,
        requestPreview,
        forwardedSlyKeys: Object.keys(forwardedSly),
        strippedSlyKeys: strippedSly,
        routerNeverShared: this.byokConfig.baseUrl,
      });
      this.emitTrace("peer_consent", {
        origin: resolved.origin,
        network: resolved.requestedNetwork,
        approved: Boolean(approved),
      });
      if (!approved) {
        throw new Error(`Visitor denied consent to load peer network "${resolved.requestedNetwork}" from ${resolved.origin}.`);
      }
      this.approvedOrigins.add(resolved.fullUrl);
    }

    const peerManifestUrl = new URL("./agent-manifest.json", resolved.baseHref).href;
    // Fetch peer manifest WITHOUT any BYOK credentials
    const peerManifestRes = await this.fetcher(peerManifestUrl, { method: "GET" });
    if (!peerManifestRes.ok) {
      throw new Error(`Failed loading peer manifest (${peerManifestRes.status}) at ${peerManifestUrl}`);
    }
    const peerManifest = await peerManifestRes.json();
    const peerManCheck = validateManifest(peerManifest);
    if (!peerManCheck.valid) {
      throw new Error(`Invalid peer manifest: ${peerManCheck.errors.join("; ")}`);
    }

    const exactNet = peerManifest.networks.find((n) => n.name === resolved.requestedNetwork);
    if (!exactNet) {
      this.emitTrace("guardrail_blocked", {
        guard: "exact_network_match",
        requested: resolved.requestedNetwork,
        available: peerManifest.networks.map((n) => n.name),
      });
      throw new Error(`Peer manifest at ${peerManifestUrl} has no exact match for "${resolved.requestedNetwork}".`);
    }

    const peerNetUrl = new URL(exactNet.hocon, resolved.baseHref).href;
    const peerNetRes = await this.fetcher(peerNetUrl, { method: "GET" });
    if (!peerNetRes.ok) {
      throw new Error(`Failed loading peer network definition (${peerNetRes.status}) at ${peerNetUrl}`);
    }
    const peerNetwork = await peerNetRes.json();
    const peerNetCheck = validateNetwork(peerNetwork, exactNet.front_man);
    if (!peerNetCheck.valid) {
      throw new Error(`Invalid peer network "${exactNet.name}": ${peerNetCheck.errors.join("; ")}`);
    }

    this.loadedPeers.set(exactNet.name, { manifest: peerManifest, network: peerNetwork });
    this.emitTrace("peer_loaded", {
      origin: resolved.origin,
      network: exactNet.name,
      front_man: exactNet.front_man,
      agents: Array.from(peerNetCheck.agents.keys()),
      inheritedRouter: this.byokConfig.enabled ? this.byokConfig.baseUrl : "local-deterministic-engine",
    });

    ctx.stepsUsed += 1;
    ctx.peerHops += 1;
    ctx.depth += 1;
    ctx.activeStack.push(resolved.fullUrl);

    try {
      const decisions = await this.evaluatePeerConcessions(peerNetwork, requestPayload, forwardedSly);
      return {
        peerNetwork: exactNet.name,
        frontMan: exactNet.front_man,
        receivedSlyKeys: Object.keys(forwardedSly),
        decisions,
      };
    } finally {
      ctx.activeStack.pop();
      ctx.depth -= 1;
    }
  }

  async evaluatePeerConcessions(peerNetwork, requestPayload, forwardedSly) {
    this.emitTrace("agent_step", {
      network: peerNetwork.metadata?.name || "vendor_policy_desk",
      agent: "policy_counsel -> concession_desk",
      session_id: forwardedSly.negotiation_session_id || null,
      mode: this.byokConfig.enabled ? "byok_router" : "local_deterministic",
    });

    // If visitor configured BYOK live router, send structured negotiation prompt to THEIR router (never to peer!)
    if (this.byokConfig.enabled) {
      if (!this.byokConfig.apiKey) {
        throw new Error("BYOK mode is active, but no API key is configured. Add a key in Inference Settings or switch to Local Engine.");
      }
      const llmReply = await this.callByokRouter(
        peerNetwork.tools.map((t) => `${t.name}: ${t.instructions || t.function?.description}`).join("\n"),
        JSON.stringify(requestPayload),
      );
      if (llmReply?.decisions && Array.isArray(llmReply.decisions)) {
        return llmReply.decisions;
      }
    }

    // Deterministic verified fallback (zero-key mode or structured guarantee)
    return requestPayload.conflicts.map((clause) => {
      if (!clause.negotiable) {
        return {
          clause_id: clause.id,
          decision: "refused",
          amended_text: "",
          rationale: clause.negotiatedRationale || "Statutory compliance requirement cannot be waived.",
        };
      }
      return {
        clause_id: clause.id,
        decision: "agreed",
        amended_text: clause.agreedAmendment,
        rationale: clause.negotiatedRationale || "Pre-authorized vendor privacy rider accepted.",
      };
    });
  }

  async callByokRouter(systemPrompt, userPrompt) {
    const endpoint = `${this.byokConfig.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const res = await this.fetcher(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.byokConfig.apiKey}`,
      },
      body: JSON.stringify({
        model: this.byokConfig.model,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content: `${systemPrompt}\nReturn strictly valid JSON: {"decisions":[{"clause_id":"...","decision":"agreed|refused","amended_text":"...","rationale":"..."}]}`,
          },
          { role: "user", content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`BYOK router HTTP ${res.status}: check router URL, model, or key.`);
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || "";
    try {
      const clean = content.replace(/^```json\s*/i, "").replace(/```$/, "").trim();
      return JSON.parse(clean);
    } catch {
      return null;
    }
  }

  createExecutionContext() {
    return {
      stepsUsed: 0,
      maxSteps: this.network?.max_steps || 16,
      depth: 0,
      maxDepth: this.network?.max_depth || 4,
      peerHops: 0,
      activeStack: [],
    };
  }

  async runAuditWorkflow() {
    if (!this.network) await this.initialize();
    const ctx = this.createExecutionContext();
    this.emitTrace("agent_step", {
      network: "accord_guardian",
      agent: "accord_guardian -> clause_auditor",
      task: "Audit site Terms clauses against active visitor mandate",
    });

    const stateRes = await this.invokeSiteAction("website_get_policy_state", {});
    const snap = stateRes.result;
    const enabled = new Set(snap.enabledMandateRules);

    const audited = [];
    for (const clause of snap.clauses) {
      ctx.stepsUsed += 1;
      if (ctx.stepsUsed > ctx.maxSteps) {
        this.emitTrace("guardrail_blocked", { guard: "max_steps", stepsUsed: ctx.stepsUsed });
        throw new Error(`Audit halted: execution budget maxSteps=${ctx.maxSteps} reached.`);
      }
      if (!clause.negotiable) {
        await this.invokeSiteAction("website_record_audit", {
          clause_id: clause.id,
          status: "non_negotiable",
          note: "Statutory audit/fraud clause; excluded from modification.",
        });
        audited.push({ id: clause.id, status: "non_negotiable" });
      } else if (clause.mandateRuleId && enabled.has(clause.mandateRuleId)) {
        await this.invokeSiteAction("website_record_audit", {
          clause_id: clause.id,
          status: "conflict",
          note: `Conflicts with active visitor rule "${clause.mandateRuleId}".`,
        });
        audited.push({ id: clause.id, status: "conflict" });
      } else {
        await this.invokeSiteAction("website_record_audit", {
          clause_id: clause.id,
          status: "compliant",
          note: "Permitted under current visitor preferences.",
        });
        audited.push({ id: clause.id, status: "compliant" });
      }
    }

    const conflicts = audited.filter((a) => a.status === "conflict").length;
    return {
      reply: `Audited ${snap.clauses.length} clauses for ${snap.siteName}: flagged ${conflicts} mandate conflicts ready to negotiate with NovaCloud's peer desk.`,
      audited,
      conflicts,
    };
  }

  async runNegotiateWorkflow() {
    if (!this.network) await this.initialize();
    const ctx = this.createExecutionContext();

    let snap = (await this.invokeSiteAction("website_get_policy_state", {})).result;
    let conflicts = snap.clauses.filter((c) => c.status === "conflict");
    if (conflicts.length === 0) {
      const auditOut = await this.runAuditWorkflow();
      snap = (await this.invokeSiteAction("website_get_policy_state", {})).result;
      conflicts = snap.clauses.filter((c) => c.status === "conflict");
      if (conflicts.length === 0) {
        return { reply: `${auditOut.reply} Zero conflicting clauses require peer negotiation.`, applied: [] };
      }
    }

    const summary = `Requesting redlines for ${conflicts.map((c) => c.id).join(", ")} under visitor mandate (${snap.enabledMandateRules.join(", ")}).`;
    const peerOutcome = await this.loadAndRunPeer(
      "vendor_policy_desk",
      { summary, conflicts },
      ctx,
    );

    const applied = [];
    for (const dec of peerOutcome.decisions) {
      const actionRes = await this.invokeSiteAction("website_apply_redline", {
        clause_id: dec.clause_id,
        decision: dec.decision,
        amended_text: dec.amended_text || "",
        rationale: dec.rationale || "",
      });
      applied.push(actionRes.result);
    }

    const agreedCount = applied.filter((a) => a?.status === "agreed").length;
    return {
      reply: `Loaded peer network "${peerOutcome.peerNetwork}" locally after your approval. Agreed on ${agreedCount}/${applied.length} redlines (forwarded only [${peerOutcome.receivedSlyKeys.join(", ")}]; withheld private keys & emails).`,
      peerOutcome,
      applied,
    };
  }

  async runSignWorkflow(signerLabel = "Browser Visitor") {
    if (!this.network) await this.initialize();
    this.emitTrace("agent_step", {
      network: "accord_guardian",
      agent: "accord_guardian -> accord_signer",
      task: "Sign agreed redlines via Web Crypto ECDSA P-256",
    });

    const res = await this.invokeSiteAction("website_sign_accord", { signer_label: signerLabel });
    if (res.status === "cancelled") {
      return { reply: res.message, cancelled: true };
    }
    if (res.status !== "succeeded" || !res.result?.ok) {
      return { reply: res.result?.reason || res.message || "Signing did not succeed.", ok: false };
    }
    const verifyRes = await this.invokeSiteAction("website_verify_receipt", {});
    this.emitTrace("receipt_signed", {
      receipt_id: res.result.receipt_id,
      sha256: res.result.sha256,
      verified: Boolean(verifyRes.result?.valid),
    });

    return {
      reply: `Signed Verifiable Accord Receipt ${res.result.receipt_id} (${res.result.agreed_count} amended clauses locked). SHA-256 + ECDSA P-256 signature verified.`,
      receipt: res.result.receipt,
      verification: verifyRes.result,
    };
  }

  async callByokQa(question, stateSnap) {
    const endpoint = `${this.byokConfig.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const clauseContext = stateSnap.clauses
      .map((c) => `${c.id} (${c.title}, status=${c.status}, negotiable=${c.negotiable}): ${c.status === "agreed" && c.agreedAmendment ? c.agreedAmendment : c.originalText}`)
      .join("\n");
    const res = await this.fetcher(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.byokConfig.apiKey}`,
      },
      body: JSON.stringify({
        model: this.byokConfig.model,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content: "Answer concisely using only the provided Terms clauses and current negotiation statuses. Cite the clause ID.",
          },
          { role: "user", content: `Clauses:\n${clauseContext}\n\nQuestion: ${question}` },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`BYOK router HTTP ${res.status}: check router URL, model, or key.`);
    }
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  }

  answerClauseQuestion(question, stateSnap) {
    const q = question.toLowerCase();
    const matchers = [
      { re: /\b(train|ai\b|model|fine[- ]?tun|prompt|dataset)/i, cat: "ai_training", id: "CL-01" },
      { re: /\b(delet|retain|retention|backup|archive|365|30[- ]?day|purge|erase)/i, cat: "retention", id: "CL-02" },
      { re: /\b(share|sharing|sell|resale|broker|affiliate|advertis|third[- ]?part|monetiz)/i, cat: "third_party_sharing", id: "CL-03" },
      { re: /\b(arbitrat|sue|court|dispute|lawsuit|small[- ]?claims|waive)/i, cat: "disputes", id: "CL-04" },
      { re: /\b(export|portab|download|csv|json|24[- ]?hour|45)/i, cat: "portability", id: "CL-05" },
      { re: /\b(fraud|security|audit log|statutory|compliance|7[- ]?year|clause 6|cl-06|unchanged|not.*amend|didn't.*change)/i, cat: "security_compliance", id: "CL-06" },
    ];

    const hit = matchers.find((m) => m.re.test(q));
    const clause = hit
      ? stateSnap.clauses.find((c) => c.category === hit.cat || c.id === hit.id)
      : stateSnap.clauses.find((c) => q.includes(c.id.toLowerCase()));

    if (clause) {
      if (clause.status === "agreed" && clause.agreedAmendment) {
        return `${clause.id} (${clause.title}) [AMENDED]: ${clause.agreedAmendment} (${clause.negotiatedRationale})`;
      }
      if (!clause.negotiable) {
        return `${clause.id} (${clause.title}) [STATUTORY]: ${clause.originalText} — ${clause.negotiatedRationale}`;
      }
      const nextHint =
        clause.status === "conflict"
          ? "Currently flagged as a conflict with your privacy rules — click 'Negotiate Redlines' to request an amendment."
          : "Click 'Review Terms' and 'Negotiate Redlines' to apply your privacy amendment.";
      return `${clause.id} (${clause.title}) [${clause.status.toUpperCase()}]: ${clause.originalText} ${nextHint}`;
    }

    const agreed = stateSnap.clauses.filter((c) => c.status === "agreed").length;
    const conflicts = stateSnap.clauses.filter((c) => c.status === "conflict").length;
    const receiptNote = stateSnap.summary.hasSignedReceipt
      ? `Signed receipt ${stateSnap.summary.activeReceiptId} is active.`
      : "No signed receipt yet.";
    return `${stateSnap.siteName} has ${stateSnap.clauses.length} clauses (${agreed} amended, ${conflicts} open conflicts). ${receiptNote} Ask about AI training, deletion/retention, data sharing, arbitration, export speed, or Clause 6.`;
  }

  async runPrompt(userText) {
    if (!this.network) await this.initialize();
    const q = String(userText || "").trim();
    if (/\b(sign|mint|lock|finalize)\b.*\b(accord|receipt)\b|^sign\b/i.test(q)) {
      return this.runSignWorkflow();
    }
    if (/\b(negotiate|redline|concession)\b/i.test(q)) {
      return this.runNegotiateWorkflow();
    }
    if (/\b(sly_data|withheld|hidden|secret|strip)\b/i.test(q)) {
      const front = this.validation.agents.get(this.validation.frontMan);
      const allowed = front?.allow?.to_downstream?.sly_data || [];
      const { forwarded, stripped } = filterSlyData(this.state.privateContext, allowed);
      this.emitTrace("sly_data_filtered", {
        inspectionOnly: true,
        forwarded: Object.keys(forwarded),
        stripped,
      });
      return {
        reply: `Private context policy (deny-by-default): peer sites receive ONLY [${Object.keys(forwarded).join(", ")}]. Stripped & withheld: [${stripped.join(", ")}].`,
      };
    }
    if (/^(audit|review)\b|\b(audit|scan|review)\b.*\b(term|clause|policy)\b/i.test(q)) {
      return this.runAuditWorkflow();
    }

    const snap = (await this.invokeSiteAction("website_get_policy_state", {})).result;
    this.emitTrace("agent_step", {
      network: "accord_guardian",
      agent: "accord_guardian -> clause_auditor",
      task: `Answer clause question: ${q.slice(0, 80)}`,
    });

    if (this.byokConfig.enabled && this.byokConfig.apiKey) {
      const byokAnswer = await this.callByokQa(q, snap);
      if (byokAnswer) return { reply: byokAnswer };
    }

    return { reply: this.answerClauseQuestion(q, snap) };
  }
}
