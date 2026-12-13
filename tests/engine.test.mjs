import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AccordState } from "../js/app-state.js";
import { AgenticWebRuntime } from "../runtime/engine.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CALLER_BASE = "https://ayodejierioluwa.github.io/accordweb/index.html";

function createLocalFetcher(recorder = null) {
  return async (url, init = {}) => {
    if (recorder) {
      recorder.push({ url: String(url), init });
    }
    const parsed = new URL(url);
    let rel = parsed.pathname.replace(/^\/accordweb\//, "");
    if (rel === "" || rel === "/") rel = "index.html";
    const filePath = path.join(ROOT, rel);
    try {
      const text = await fs.readFile(filePath, "utf8");
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(text),
      };
    } catch {
      return { ok: false, status: 404, json: async () => ({}) };
    }
  };
}

test("runs E2E audit -> peer consent -> redlines -> confirmed signing with sly_data & BYOK isolation", async () => {
  const state = new AccordState();
  const networkCalls = [];
  let consentPromptCount = 0;
  let writeConfirmCount = 0;
  let capturedConsent = null;

  const runtime = new AgenticWebRuntime({
    state,
    baseUrl: CALLER_BASE,
    fetcher: createLocalFetcher(networkCalls),
    onPeerConsent: async (info) => {
      consentPromptCount += 1;
      capturedConsent = info;
      return true;
    },
    onWriteConfirm: async (info) => {
      writeConfirmCount += 1;
      assert.equal(info.actionName, "sign_accord");
      assert.equal(info.agreedClauses.length, 5);
      return true;
    },
  });

  // Put a sensitive BYOK key in config (local mode active for offline test, key still populated to verify never leaked)
  runtime.setByokConfig({
    enabled: false,
    apiKey: "sk-super-secret-byok-token-999",
  });

  await runtime.initialize();

  const auditRes = await runtime.runAuditWorkflow();
  assert.equal(auditRes.conflicts, 5);

  const negRes = await runtime.runNegotiateWorkflow();
  assert.equal(consentPromptCount, 1);
  assert.equal(capturedConsent.networkName, "vendor_policy_desk");
  assert.deepEqual(capturedConsent.forwardedSlyKeys, ["negotiation_session_id"]);
  assert.ok(capturedConsent.strippedSlyKeys.includes("user_email"));
  assert.ok(capturedConsent.strippedSlyKeys.includes("byok_api_key"));
  assert.ok(capturedConsent.strippedSlyKeys.includes("account_token"));
  assert.equal(negRes.applied.filter((a) => a.status === "agreed").length, 5);

  const signRes = await runtime.runSignWorkflow("E2E Test Visitor");
  assert.equal(writeConfirmCount, 1);
  assert.equal(signRes.verification.valid, true);

  // Confirm zero BYOK secret ever appeared in network calls or trace logs
  const serializedCalls = JSON.stringify(networkCalls);
  const serializedTrace = JSON.stringify(runtime.trace);
  assert.equal(serializedCalls.includes("sk-super-secret-byok-token-999"), false);
  assert.equal(serializedTrace.includes("sk-super-secret-byok-token-999"), false);
});

test("fails closed when visitor denies peer consent or declines irreversible write", async () => {
  const state = new AccordState();
  const runtime = new AgenticWebRuntime({
    state,
    baseUrl: CALLER_BASE,
    fetcher: createLocalFetcher(),
    onPeerConsent: async () => false,
    onWriteConfirm: async () => false,
  });

  await runtime.initialize();
  await runtime.runAuditWorkflow();

  await assert.rejects(
    () => runtime.runNegotiateWorkflow(),
    /Visitor denied consent to load peer network/,
  );

  // Manually mark one clause agreed to test irreversible write cancellation
  state.applyRedline("CL-01", "agreed", "Zero training.", "Test");
  const signOut = await runtime.runSignWorkflow();
  assert.equal(signOut.cancelled, true);
  assert.equal(state.activeReceipt, null);
});

test("enforces exact peer network match, cycle detection, and execution budgets", async () => {
  const state = new AccordState();
  const runtime = new AgenticWebRuntime({
    state,
    baseUrl: CALLER_BASE,
    fetcher: createLocalFetcher(),
    onPeerConsent: async () => true,
  });

  await runtime.initialize();

  // Cycle detection: activeStack already contains target
  const ctxCycle = runtime.createExecutionContext();
  ctxCycle.activeStack.push(runtime.resolvePeerTarget("vendor_policy_desk").fullUrl);
  await assert.rejects(
    () => runtime.loadAndRunPeer("vendor_policy_desk", { summary: "cycle", conflicts: [] }, ctxCycle),
    /Cycle detected/,
  );

  // Step budget exhausted
  const ctxBudget = runtime.createExecutionContext();
  ctxBudget.stepsUsed = ctxBudget.maxSteps;
  await assert.rejects(
    () => runtime.loadAndRunPeer("vendor_policy_desk", { summary: "budget", conflicts: [] }, ctxBudget),
    /Execution budget exceeded/,
  );

  // Mismatched exact peer network name
  const ctxMismatch = runtime.createExecutionContext();
  await assert.rejects(
    () => runtime.loadAndRunPeer("./peer/nonexistent_network", { summary: "missing", conflicts: [] }, ctxMismatch),
    /no exact match/,
  );
});

test("answers specific clause questions grounded in pre- and post-negotiation state", async () => {
  const state = new AccordState();
  const runtime = new AgenticWebRuntime({
    state,
    baseUrl: CALLER_BASE,
    fetcher: createLocalFetcher(),
    onPeerConsent: async () => true,
  });

  await runtime.initialize();

  const before = await runtime.runPrompt("What happens when I delete my account?");
  assert.match(before.reply, /CL-02/);
  assert.match(before.reply, /365 days/);

  const cl6 = await runtime.runPrompt("Why wasn't clause 6 changed?");
  assert.match(cl6.reply, /CL-06/);
  assert.match(cl6.reply, /STATUTORY/);

  await runtime.runAuditWorkflow();
  await runtime.runNegotiateWorkflow();

  const after = await runtime.runPrompt("What happens when I delete my account?");
  assert.match(after.reply, /CL-02/);
  assert.match(after.reply, /AMENDED/);
  assert.match(after.reply, /30 calendar days/);
});

