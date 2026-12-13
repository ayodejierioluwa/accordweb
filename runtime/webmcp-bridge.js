/**
 * Optional W3C WebMCP bridge (navigator.modelContext).
 * Registers AccordWeb's site actions as WebMCP tools when supported by the browser.
 */

export function registerWithWebMCP(actionDefinitions) {
  const nav = typeof globalThis.navigator !== "undefined" ? globalThis.navigator : null;
  const modelContext = nav && "modelContext" in nav ? nav.modelContext : null;

  if (!modelContext || typeof modelContext.registerTool !== "function") {
    return {
      supported: false,
      registeredCount: 0,
      tools: actionDefinitions.map((a) => `website_${a.name}`),
      note: "Browser WebMCP API (navigator.modelContext) not active; using Spec 0.3 site-actions registry.",
    };
  }

  let registeredCount = 0;
  for (const action of actionDefinitions) {
    try {
      modelContext.registerTool({
        name: `accordweb_${action.name}`,
        description: action.description,
        inputSchema: action.inputSchema,
        execute: async (args) => action.execute(args),
      });
      registeredCount += 1;
    } catch {
      // Ignore duplicate registration across hot reloads
    }
  }

  return {
    supported: true,
    registeredCount,
    tools: actionDefinitions.map((a) => `accordweb_${a.name}`),
    note: `Registered ${registeredCount} tools on navigator.modelContext (WebMCP).`,
  };
}
