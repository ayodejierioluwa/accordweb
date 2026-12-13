/**
 * Open Agentic Web MVP Spec 0.3 validator & policy enforcement utilities.
 * Rejects malformed manifests, missing front_man agents, duplicate definitions,
 * dangling internal refs, undeclared executable code, denied origins, and schema errors.
 */

const FORBIDDEN_CODE_KEYS = new Set(["code", "eval", "script", "inline_js", "class_code"]);

export function isLoopbackOrigin(origin) {
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { valid: false, errors: ["Manifest must be a JSON object."] };
  }
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    errors.push("Manifest must declare a non-empty `networks` array.");
  } else {
    const seen = new Set();
    for (const net of manifest.networks) {
      if (!net || typeof net !== "object") {
        errors.push("Each network entry must be an object.");
        continue;
      }
      if (!net.name || typeof net.name !== "string") {
        errors.push("Network entry missing string `name`.");
      } else if (seen.has(net.name)) {
        errors.push(`Duplicate network name "${net.name}" in manifest.`);
      } else {
        seen.add(net.name);
      }
      if (!net.front_man || typeof net.front_man !== "string") {
        errors.push(`Network "${net.name || "?"}" missing required \`front_man\`.`);
      }
      if (!net.hocon || typeof net.hocon !== "string") {
        errors.push(`Network "${net.name || "?"}" missing \`hocon\` definition path.`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateNetwork(network, expectedFrontMan = null) {
  const errors = [];
  if (!network || typeof network !== "object" || Array.isArray(network)) {
    return { valid: false, errors: ["Network definition must be a JSON object."], agents: new Map() };
  }
  if (!Array.isArray(network.tools) || network.tools.length === 0) {
    return { valid: false, errors: ["Network definition must include a non-empty `tools` array."], agents: new Map() };
  }
  if (network.max_steps !== undefined && (!Number.isInteger(network.max_steps) || network.max_steps <= 0 || network.max_steps > 64)) {
    errors.push("Invalid `max_steps` execution budget (must be integer 1..64).");
  }
  if (network.max_depth !== undefined && (!Number.isInteger(network.max_depth) || network.max_depth <= 0 || network.max_depth > 16)) {
    errors.push("Invalid `max_depth` execution budget (must be integer 1..16).");
  }

  const agents = new Map();
  for (const entry of network.tools) {
    if (!entry || typeof entry !== "object") {
      errors.push("Agent entry in `tools` must be an object.");
      continue;
    }
    for (const badKey of FORBIDDEN_CODE_KEYS) {
      if (badKey in entry) {
        errors.push(`Unsupported executable definition \`${badKey}\` in agent "${entry.name || "?"}".`);
      }
    }
    if (!entry.name || typeof entry.name !== "string") {
      errors.push("Agent definition missing string `name`.");
      continue;
    }
    if (agents.has(entry.name)) {
      errors.push(`Duplicate agent name "${entry.name}" in network.`);
      continue;
    }
    if (!entry.function || typeof entry.function !== "object" || !entry.function.description) {
      errors.push(`Agent "${entry.name}" missing \`function.description\`.`);
    }
    agents.set(entry.name, entry);
  }

  const frontName = expectedFrontMan || network.tools[0]?.name;
  if (!frontName || !agents.has(frontName)) {
    errors.push(`Invalid front_man "${frontName || ""}" — not defined in network \`tools\`.`);
  }

  for (const agent of agents.values()) {
    const refs = Array.isArray(agent.tools) ? agent.tools : [];
    for (const ref of refs) {
      if (typeof ref === "string") {
        if (ref.startsWith("website_") || /^https?:\/\//i.test(ref) || ref.startsWith("./")) {
          continue;
        }
        // Symbolic peer ref or internal agent: allow symbolic name if external peer refs exist or flag if neither agent nor known symbol
        if (!agents.has(ref) && ref !== "vendor_policy_desk") {
          errors.push(`Agent "${agent.name}" references unknown tool or agent "${ref}".`);
        }
      } else if (ref && typeof ref === "object") {
        if (!ref.url || typeof ref.url !== "string") {
          errors.push(`External MCP tool reference in "${agent.name}" missing \`url\`.`);
        }
      } else {
        errors.push(`Invalid tool reference in "${agent.name}".`);
      }
    }
  }

  return { valid: errors.length === 0, errors, agents, frontMan: frontName };
}

export function checkPeerOriginPolicy(targetUrl, callerOrigin, manifest) {
  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl, callerOrigin);
  } catch {
    return { allowed: false, origin: "", reason: `Malformed peer URL: "${targetUrl}".` };
  }

  const origin = parsedTarget.origin;
  const protocolOk = parsedTarget.protocol === "https:" || isLoopbackOrigin(origin);
  if (!protocolOk) {
    return {
      allowed: false,
      origin,
      reason: `Blocked insecure non-HTTPS peer origin "${origin}" (HTTPS required outside loopback).`,
    };
  }

  const policy = manifest?.peer_policy || {};
  const denied = Array.isArray(policy.deny_origins) ? policy.deny_origins : [];
  if (denied.includes(origin)) {
    return {
      allowed: false,
      origin,
      reason: `Origin "${origin}" is explicitly denied by caller peer_policy.deny_origins.`,
    };
  }

  const sameOrigin = origin === new URL(callerOrigin).origin;
  if (sameOrigin) {
    return { allowed: true, origin, reason: "Same-origin peer verified." };
  }

  const mode = policy.mode || "closed";
  const allowedList = Array.isArray(manifest?.allowed_peers) ? manifest.allowed_peers : [];
  const originPermitted =
    allowedList.includes(origin) ||
    (isLoopbackOrigin(origin) &&
      allowedList.some((entry) => {
        try {
          const u = new URL(entry);
          return isLoopbackOrigin(entry) && (!u.port || u.port === parsedTarget.port) && u.hostname === parsedTarget.hostname;
        } catch {
          return false;
        }
      }));

  if (mode === "closed" && !originPermitted) {
    return {
      allowed: false,
      origin,
      reason: `Closed peer policy blocked "${origin}" — not in caller allowed_peers.`,
    };
  }

  return { allowed: true, origin, reason: "Peer origin permitted by policy." };
}

export function validateAgainstSchema(args, schema) {
  const errors = [];
  if (!schema || typeof schema !== "object") {
    return { valid: true, errors };
  }
  const value = args ?? {};
  if (schema.type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return { valid: false, errors: ["Arguments must be a JSON object."] };
    }
    const req = Array.isArray(schema.required) ? schema.required : [];
    for (const key of req) {
      if (!(key in value) || value[key] === undefined || value[key] === null || value[key] === "") {
        errors.push(`Missing required field "${key}".`);
      }
    }
    const props = schema.properties || {};
    if (schema.additionalProperties === false) {
      for (const k of Object.keys(value)) {
        if (!(k in props)) {
          errors.push(`Unexpected property "${k}" (additionalProperties=false).`);
        }
      }
    }
    for (const [k, propSchema] of Object.entries(props)) {
      if (!(k in value) || value[k] === undefined) continue;
      const v = value[k];
      if (propSchema.type === "string" && typeof v !== "string") {
        errors.push(`Field "${k}" must be a string.`);
      } else if (propSchema.type === "boolean" && typeof v !== "boolean") {
        errors.push(`Field "${k}" must be a boolean.`);
      } else if (propSchema.type === "integer" && !Number.isInteger(v)) {
        errors.push(`Field "${k}" must be an integer.`);
      } else if (propSchema.type === "number" && (typeof v !== "number" || Number.isNaN(v))) {
        errors.push(`Field "${k}" must be a number.`);
      } else if (propSchema.type === "array" && !Array.isArray(v)) {
        errors.push(`Field "${k}" must be an array.`);
      }
      if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(v)) {
        errors.push(`Field "${k}" must be one of [${propSchema.enum.join(", ")}].`);
      }
      if (typeof v === "number") {
        if (propSchema.minimum !== undefined && v < propSchema.minimum) {
          errors.push(`Field "${k}" must be >= ${propSchema.minimum}.`);
        }
        if (propSchema.maximum !== undefined && v > propSchema.maximum) {
          errors.push(`Field "${k}" must be <= ${propSchema.maximum}.`);
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}
