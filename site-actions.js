/**
 * Open Agentic Web MVP Spec 0.3 Site Actions Module.
 * Registers AccordWeb's site-owned operations with strict JSON Schemas and effect levels.
 */

import { defaultAppState } from "./js/app-state.js";

export class SiteActions {
  static registerActions(actions, state = defaultAppState) {
    actions.register({
      name: "get_policy_state",
      description:
        "Read all website Terms of Service clauses, active visitor privacy mandate rules, clause statuses, and current signed receipt metadata.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => state.getState(),
    });

    actions.register({
      name: "record_audit",
      description:
        "Record an audit classification (compliant, conflict, or non_negotiable) and rationale on a specific Terms clause.",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: {
          clause_id: { type: "string" },
          status: { type: "string", enum: ["compliant", "conflict", "non_negotiable"] },
          note: { type: "string" },
        },
        required: ["clause_id", "status"],
        additionalProperties: false,
      },
      execute: (args) => state.recordAudit(args.clause_id, args.status, args.note || ""),
    });

    actions.register({
      name: "apply_redline",
      description:
        "Apply a peer-negotiated amendment or refusal outcome to a specific Terms clause.",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: {
          clause_id: { type: "string" },
          decision: { type: "string", enum: ["agreed", "refused"] },
          amended_text: { type: "string" },
          rationale: { type: "string" },
        },
        required: ["clause_id", "decision"],
        additionalProperties: false,
      },
      execute: (args) =>
        state.applyRedline(args.clause_id, args.decision, args.amended_text || "", args.rationale || ""),
    });

    actions.register({
      name: "sign_accord",
      description:
        "Irreversible action: cryptographically signs all agreed redlines into a SHA-256 + ECDSA P-256 Verifiable Accord Receipt after explicit visitor confirmation.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        properties: {
          signer_label: { type: "string" },
        },
        additionalProperties: false,
      },
      execute: (args = {}) => state.signAccord(args.signer_label || "Browser Visitor"),
    });

    actions.register({
      name: "verify_receipt",
      description:
        "Cryptographically verify the SHA-256 digest and ECDSA P-256 signature of the active Verifiable Accord Receipt.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => state.verifyActiveReceipt(),
    });
  }
}
