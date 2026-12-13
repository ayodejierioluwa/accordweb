/**
 * Shared application state for AccordWeb (works in both browser and Node tests).
 */

import { DEFAULT_MANDATE, NOVACLOUD_SITE, parseCustomTermsText } from "./clauses-data.js";
import {
  generateSigningKeyPair,
  signAccordReceipt,
  verifyAccordReceipt,
} from "../runtime/crypto-receipt.js";

function cloneData(val) {
  return JSON.parse(JSON.stringify(val));
}

export class AccordState {
  constructor() {
    this.listeners = new Set();
    this.signingKeyPair = null;
    this.resetDemo();
  }

  resetDemo() {
    this.site = cloneData(NOVACLOUD_SITE);
    this.mandate = cloneData(DEFAULT_MANDATE);
    this.receipts = [];
    this.activeReceipt = null;
    this.privateContext = {
      negotiation_session_id: `sess_${Math.random().toString(16).slice(2, 10)}`,
      user_email: "visitor@private-client.local",
      byok_api_key: "sk-visitor-local-secret-do-not-forward",
      account_token: "tok_sensitive_session_991",
    };
    this.notify();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) {
      fn(this);
    }
  }

  toggleRule(ruleId, enabled) {
    const rule = this.mandate.find((r) => r.id === ruleId);
    if (!rule) return { ok: false, reason: `Unknown rule "${ruleId}".` };
    rule.enabled = Boolean(enabled);
    this.notify();
    return { ok: true, ruleId: rule.id, enabled: rule.enabled };
  }

  loadCustomTerms(rawText, siteLabel = "Custom Pasted Terms") {
    const parsed = parseCustomTermsText(rawText, siteLabel);
    if (!parsed.clauses.length) {
      return { ok: false, reason: "Paste at least one paragraph (24+ characters) separated by a blank line." };
    }
    this.site = parsed;
    this.activeReceipt = null;
    this.notify();
    return { ok: true, count: parsed.clauses.length, siteName: parsed.siteName };
  }

  getState() {
    const enabledRules = this.mandate.filter((r) => r.enabled).map((r) => r.id);
    const conflicts = this.site.clauses.filter((c) => c.status === "conflict");
    const agreed = this.site.clauses.filter((c) => c.status === "agreed");
    return {
      siteName: this.site.siteName,
      siteOriginLabel: this.site.siteOriginLabel,
      effectiveDate: this.site.effectiveDate,
      enabledMandateRules: enabledRules,
      mandate: cloneData(this.mandate),
      clauses: cloneData(this.site.clauses),
      summary: {
        totalClauses: this.site.clauses.length,
        conflictsCount: conflicts.length,
        agreedCount: agreed.length,
        hasSignedReceipt: Boolean(this.activeReceipt),
        activeReceiptId: this.activeReceipt?.receipt_id || null,
      },
    };
  }

  recordAudit(clauseId, status, note = "") {
    const clause = this.site.clauses.find((c) => c.id === clauseId);
    if (!clause) {
      return { ok: false, reason: `Clause "${clauseId}" not found.`, field: "clause_id" };
    }
    clause.status = status;
    clause.auditNote = note;
    this.notify();
    return {
      ok: true,
      clause_id: clause.id,
      status: clause.status,
      auditNote: clause.auditNote,
    };
  }

  applyRedline(clauseId, decision, amendedText = "", rationale = "") {
    const clause = this.site.clauses.find((c) => c.id === clauseId);
    if (!clause) {
      return { ok: false, reason: `Clause "${clauseId}" not found.`, field: "clause_id" };
    }
    if (decision === "agreed") {
      clause.status = "agreed";
      if (amendedText) clause.agreedAmendment = amendedText;
      if (rationale) clause.negotiatedRationale = rationale;
    } else if (decision === "refused") {
      clause.status = "refused";
      if (rationale) clause.negotiatedRationale = rationale;
    } else {
      return { ok: false, reason: `Invalid decision "${decision}".`, field: "decision" };
    }
    this.notify();
    return {
      ok: true,
      clause_id: clause.id,
      status: clause.status,
      agreedAmendment: clause.agreedAmendment,
      rationatedBy: clause.negotiatedRationale,
    };
  }

  async signAccord(signerLabel = "Browser Visitor") {
    if (!this.signingKeyPair) {
      this.signingKeyPair = await generateSigningKeyPair();
    }
    const agreedClauses = this.site.clauses
      .filter((c) => c.status === "agreed")
      .map((c) => ({
        id: c.id,
        title: c.title,
        amendment: c.agreedAmendment,
        rationale: c.negotiatedRationale,
      }));

    if (agreedClauses.length === 0) {
      return {
        ok: false,
        reason: "No agreed clause redlines to lock yet. Run Audit and Peer Negotiation first.",
      };
    }

    const nonNegotiableClauses = this.site.clauses
      .filter((c) => !c.negotiable)
      .map((c) => ({ id: c.id, title: c.title, note: c.negotiatedRationale }));

    const payload = {
      spec_profile: "worldwide-agentic-web/mvp-0.3",
      site_name: this.site.siteName,
      peer_network: this.site.siteOriginLabel,
      signer: signerLabel,
      session_id: this.privateContext.negotiation_session_id,
      enabled_mandates: this.mandate.filter((r) => r.enabled).map((r) => r.id),
      agreed_amendments: agreedClauses,
      acknowledged_non_negotiable: nonNegotiableClauses,
    };

    const receipt = await signAccordReceipt(payload, this.signingKeyPair);
    this.activeReceipt = receipt;
    this.receipts.unshift(receipt);
    this.notify();
    return {
      ok: true,
      receipt_id: receipt.receipt_id,
      sha256: receipt.sha256,
      algorithm: receipt.algorithm,
      agreed_count: agreedClauses.length,
      receipt,
    };
  }

  async verifyActiveReceipt(receiptOverride = null) {
    const target = receiptOverride || this.activeReceipt;
    if (!target) {
      return { ok: false, valid: false, reason: "No signed Accord receipt exists yet." };
    }
    const result = await verifyAccordReceipt(target);
    return {
      ok: true,
      receipt_id: target.receipt_id,
      ...result,
    };
  }
}

export const defaultAppState = new AccordState();
