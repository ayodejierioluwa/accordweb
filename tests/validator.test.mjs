import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  checkPeerOriginPolicy,
  validateAgainstSchema,
  validateManifest,
  validateNetwork,
} from "../runtime/validator.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readJson(rel) {
  return JSON.parse(await fs.readFile(path.join(ROOT, rel), "utf8"));
}

test("validates caller and peer Spec 0.3 manifests, networks, and links.json", async () => {
  const callerManifest = await readJson("agent-manifest.json");
  const callerNet = await readJson("accord_guardian.network.json");
  const links = await readJson("links.json");
  const peerManifest = await readJson("peer/agent-manifest.json");
  const peerNet = await readJson("peer/vendor_policy_desk.network.json");

  assert.equal(validateManifest(callerManifest).valid, true);
  assert.equal(validateNetwork(callerNet, callerManifest.networks[0].front_man).valid, true);
  assert.equal(validateManifest(peerManifest).valid, true);
  assert.equal(validateNetwork(peerNet, peerManifest.networks[0].front_man).valid, true);
  assert.equal(links.networks.accord_guardian.vendor_policy_desk, "./peer/vendor_policy_desk");
});

test("rejects missing front_man, duplicate agents, unknown tool refs, and inline code keys", () => {
  const missingFront = validateNetwork(
    { tools: [{ name: "a", function: { description: "agent a" } }] },
    "nonexistent_front",
  );
  assert.equal(missingFront.valid, false);
  assert.match(missingFront.errors.join(" "), /Invalid front_man/);

  const duplicateAgent = validateNetwork(
    {
      tools: [
        { name: "dup", function: { description: "one" } },
        { name: "dup", function: { description: "two" } },
      ],
    },
    "dup",
  );
  assert.equal(duplicateAgent.valid, false);
  assert.match(duplicateAgent.errors.join(" "), /Duplicate agent/);

  const badRef = validateNetwork(
    { tools: [{ name: "front", function: { description: "d" }, tools: ["ghost_agent"] }] },
    "front",
  );
  assert.equal(badRef.valid, false);
  assert.match(badRef.errors.join(" "), /unknown tool or agent/);

  const inlineCode = validateNetwork(
    { tools: [{ name: "front", function: { description: "d" }, code: "alert(1)" }] },
    "front",
  );
  assert.equal(inlineCode.valid, false);
  assert.match(inlineCode.errors.join(" "), /Unsupported executable definition/);
});

test("enforces HTTPS outside loopback, closed allowlist, and deny_origins", async () => {
  const manifest = await readJson("agent-manifest.json");
  const caller = "https://ayodejierioluwa.github.io/accordweb/index.html";

  assert.equal(checkPeerOriginPolicy("http://public-site.example/peer", caller, manifest).allowed, false);
  assert.equal(checkPeerOriginPolicy("https://untrusted-broker.invalid/desk", caller, manifest).allowed, false);
  assert.equal(checkPeerOriginPolicy("https://unknown-third-party.example/desk", caller, manifest).allowed, false);
  assert.equal(checkPeerOriginPolicy("http://127.0.0.1:8080/desk", caller, manifest).allowed, true);
  assert.equal(checkPeerOriginPolicy("./peer/vendor_policy_desk", caller, manifest).allowed, true);
});

test("validates site action JSON Schema constraints", () => {
  const schema = {
    type: "object",
    properties: {
      clause_id: { type: "string" },
      status: { type: "string", enum: ["compliant", "conflict"] },
    },
    required: ["clause_id", "status"],
    additionalProperties: false,
  };
  assert.equal(validateAgainstSchema({ clause_id: "CL-01", status: "conflict" }, schema).valid, true);
  assert.equal(validateAgainstSchema({ clause_id: "CL-01" }, schema).valid, false);
  assert.equal(validateAgainstSchema({ clause_id: "CL-01", status: "bad" }, schema).valid, false);
  assert.equal(validateAgainstSchema({ clause_id: "CL-01", status: "conflict", extra: 1 }, schema).valid, false);
});
