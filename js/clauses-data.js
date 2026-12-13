/**
 * Default NovaCloud AI Terms & Privacy clauses + custom ToS paste parser.
 */

export const DEFAULT_MANDATE = [
  {
    id: "block_ai_training",
    label: "Block AI Model Training",
    description: "Do not train foundation or commercial AI models on my prompts, files, or metadata.",
    enabled: true,
  },
  {
    id: "max_30d_retention",
    label: "30-Day Max Data Retention",
    description: "Delete deleted workspaces, uploads, and session payloads within 30 days.",
    enabled: true,
  },
  {
    id: "no_third_party_resale",
    label: "No Third-Party Data Sharing / Resale",
    description: "Never share behavioral telemetry or content with ad networks or data brokers.",
    enabled: true,
  },
  {
    id: "arbitration_opt_out",
    label: "Opt Out of Forced Arbitration",
    description: "Preserve the right to individual claims court or opt-out within 30 days.",
    enabled: true,
  },
  {
    id: "export_24h",
    label: "24-Hour Machine-Readable Export",
    description: "Guarantee self-serve JSON/CSV export of all workspace records within 24 hours.",
    enabled: true,
  },
];

export const NOVACLOUD_SITE = {
  siteName: "NovaCloud AI",
  siteOriginLabel: "peer/vendor_policy_desk",
  effectiveDate: "2026-12-01",
  clauses: [
    {
      id: "CL-01",
      title: "AI Model Training License",
      category: "ai_training",
      mandateRuleId: "block_ai_training",
      negotiable: true,
      originalText:
        "By uploading prompts, documents, or telemetry, Customer grants NovaCloud AI a perpetual, worldwide license to retain and use such inputs to train, fine-tune, and improve proprietary models.",
      agreedAmendment:
        "AMENDMENT CL-01: Customer inputs, prompts, and uploaded files are strictly excluded from model training, fine-tuning, and shared benchmark datasets unless Customer signs a separate written opt-in.",
      negotiatedRationale: "NovaCloud Enterprise Privacy Rider §2.1 authorizes zero-training mode.",
      status: "unscanned",
      auditNote: "",
    },
    {
      id: "CL-02",
      title: "Post-Deletion Data Retention",
      category: "retention",
      mandateRuleId: "max_30d_retention",
      negotiable: true,
      originalText:
        "Upon workspace closure or file deletion, NovaCloud AI may retain active replicas and archival backups for up to 365 days before scheduled purge.",
      agreedAmendment:
        "AMENDMENT CL-02: Deleted workspace payloads and active storage backups are cryptographically purged within 30 calendar days of deletion request.",
      negotiatedRationale: "Concession Desk Tier-B allows 30-day purge SLA.",
      status: "unscanned",
      auditNote: "",
    },
    {
      id: "CL-03",
      title: "Partner Telemetry & Data Enrichment",
      category: "third_party_sharing",
      mandateRuleId: "no_third_party_resale",
      negotiable: true,
      originalText:
        "NovaCloud AI may share pseudonymized usage events, referral graphs, and account metadata with commercial analytics affiliates and ad-measurement partners.",
      agreedAmendment:
        "AMENDMENT CL-03: Zero third-party sharing or monetization. Subprocessors are limited solely to essential infrastructure providers under strict confidentiality.",
      negotiatedRationale: "GDPR/CPRA No-Sell Addendum §4 applied automatically.",
      status: "unscanned",
      auditNote: "",
    },
    {
      id: "CL-04",
      title: "Dispute Resolution & Arbitration",
      category: "disputes",
      mandateRuleId: "arbitration_opt_out",
      negotiable: true,
      originalText:
        "All disputes arising out of this Agreement shall be settled exclusively through confidential binding arbitration, and Customer waives any right to small-claims or public court proceedings.",
      agreedAmendment:
        "AMENDMENT CL-04: Mandatory arbitration waiver lifted. Customer retains small-claims court access and a 30-day unilateral arbitration opt-out right.",
      negotiatedRationale: "Standard consumer court-preservation rider accepted.",
      status: "unscanned",
      auditNote: "",
    },
    {
      id: "CL-05",
      title: "Workspace Portability & Export SLA",
      category: "portability",
      mandateRuleId: "export_24h",
      negotiable: true,
      originalText:
        "Account data exports may be requested via manual support ticket and will be fulfilled at NovaCloud AI's reasonable operational cadence within 45 business days.",
      agreedAmendment:
        "AMENDMENT CL-05: NovaCloud AI guarantees instant self-serve JSON/Markdown archive generation within 24 hours of request at zero surcharge.",
      negotiatedRationale: "EU Data Act portability SLA confirmed.",
      status: "unscanned",
      auditNote: "",
    },
    {
      id: "CL-06",
      title: "Statutory Fraud & Security Audit Logs",
      category: "security_compliance",
      mandateRuleId: null,
      negotiable: false,
      originalText:
        "NovaCloud AI retains immutable billing and fraud-prevention access logs for 7 years solely where required by financial regulation and security incident response.",
      agreedAmendment: "",
      negotiatedRationale:
        "Non-negotiable statutory compliance (PCI/AML). Excluded from behavioral profiling and AI training.",
      status: "unscanned",
      auditNote: "",
    },
  ],
};

/**
 * Parse arbitrary pasted Terms of Service / Privacy Policy text into Clause objects
 * so visitors can test AccordWeb's ClauseAuditor on any real-world service.
 */
export function parseCustomTermsText(rawText, siteLabel = "Custom Pasted Terms") {
  const paragraphs = String(rawText || "")
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 24)
    .slice(0, 8);

  const detectors = [
    { re: /\b(train|machine learning|model|fine-tun|improve our ai|generative)\b/i, rule: "block_ai_training", title: "AI Training & Model Reuse", amend: "Customer data is excluded from model training and fine-tuning." },
    { re: /\b(retain|retention|years?|months?|days?|backups?|archive)\b/i, rule: "max_30d_retention", title: "Data Retention Period", amend: "Deleted records and backups purged within 30 calendar days." },
    { re: /\b(third[- ]part|affiliates?|advertis|partners?|sell|broker|marketing)\b/i, rule: "no_third_party_resale", title: "Third-Party & Affiliate Sharing", amend: "No affiliate advertising sharing or data brokerage permitted." },
    { re: /\b(arbitrat|class action|waive|jury|exclusive jurisdiction)\b/i, rule: "arbitration_opt_out", title: "Arbitration & Dispute Waiver", amend: "Visitor preserves individual small-claims and court opt-out rights." },
    { re: /\b(export|portab|download|support ticket|business days)\b/i, rule: "export_24h", title: "Data Portability & Export", amend: "Machine-readable export guaranteed within 24 hours." },
  ];

  const clauses = paragraphs.map((text, idx) => {
    const match = detectors.find((d) => d.re.test(text));
    return {
      id: `CUST-${String(idx + 1).padStart(2, "0")}`,
      title: match ? match.title : `Clause ${idx + 1}`,
      category: match ? match.rule : "general",
      mandateRuleId: match ? match.rule : null,
      negotiable: Boolean(match),
      originalText: text,
      agreedAmendment: match ? `PROPOSED REDLINE: ${match.amend}` : "",
      negotiatedRationale: match
        ? "Matched against visitor mandate rulebook; flagged for redline."
        : "No direct conflict pattern triggered under active mandate.",
      status: "unscanned",
      auditNote: "",
    };
  });

  return {
    siteName: siteLabel,
    siteOriginLabel: "custom-document",
    effectiveDate: new Date().toISOString().slice(0, 10),
    clauses,
  };
}
