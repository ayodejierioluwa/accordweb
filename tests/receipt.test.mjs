import test from "node:test";
import assert from "node:assert/strict";

import {
  generateSigningKeyPair,
  signAccordReceipt,
  verifyAccordReceipt,
} from "../runtime/crypto-receipt.js";

test("mints Web Crypto ECDSA P-256 + SHA-256 receipt and detects tampering", async () => {
  const keyPair = await generateSigningKeyPair();
  const payload = {
    spec_profile: "worldwide-agentic-web/mvp-0.3",
    site_name: "NovaCloud AI",
    agreed_amendments: [
      { id: "CL-01", title: "AI Training", amendment: "Zero training on inputs." },
      { id: "CL-02", title: "Retention", amendment: "30-day purge." },
    ],
  };

  const receipt = await signAccordReceipt(payload, keyPair);
  assert.match(receipt.receipt_id, /^acc_[a-f0-9]{12}$/);
  assert.equal(receipt.algorithm, "ECDSA-P256-SHA256");

  const validRes = await verifyAccordReceipt(receipt);
  assert.equal(validRes.valid, true);
  assert.equal(validRes.digestMatch, true);
  assert.equal(validRes.signatureMatch, true);

  // Tamper with a single character in an amendment
  const tampered = JSON.parse(JSON.stringify(receipt));
  tampered.payload.agreed_amendments[1].amendment = "300-day purge.";
  const tamperedRes = await verifyAccordReceipt(tampered);
  assert.equal(tamperedRes.valid, false);
  assert.equal(tamperedRes.digestMatch, false);
  assert.equal(tamperedRes.signatureMatch, false);
});
