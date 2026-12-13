/**
 * AccordWeb Reusable Open Agentic Web Community Widget (<script> drop-in).
 * Mounts an isolated Shadow DOM badge + policy summary drawer on any website.
 * Safe by design: uses createElement/textContent only (zero innerHTML).
 */
(() => {
  const scriptEl = document.currentScript;
  const manifestHref = scriptEl?.getAttribute("data-manifest") || "./agent-manifest.json";
  const rawAccordAttr = scriptEl?.getAttribute("data-accord-url");
  let accordUrl = new URL("./index.html", scriptEl?.src || window.location.href).href;
  if (rawAccordAttr) {
    try {
      const candidate = new URL(rawAccordAttr, window.location.href);
      if (candidate.protocol === "https:" || candidate.protocol === "http:") {
        accordUrl = candidate.href;
      }
    } catch {
      // Fall back to default same-origin AccordWeb URL
    }
  }

  const host = document.createElement("div");
  host.id = "accordweb-community-widget-host";
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    .aw-wrap {
      position: fixed;
      bottom: 16px;
      left: 16px;
      z-index: 9999;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .aw-pill {
      display: flex;
      align-items: center;
      gap: 8px;
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid rgba(56, 189, 248, 0.55);
      border-radius: 999px;
      padding: 8px 14px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    }
    .aw-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #34d399;
    }
    .aw-drawer {
      margin-bottom: 8px;
      width: 310px;
      background: #0f1626;
      color: #e2e8f0;
      border: 1px solid #374b76;
      border-radius: 12px;
      padding: 12px;
      font-size: 12px;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6);
      display: none;
    }
    .aw-drawer.open { display: block; }
    .aw-title { font-weight: 700; margin: 0 0 6px; color: #38bdf8; font-size: 13px; }
    .aw-line { margin: 4px 0; color: #94a3b8; word-break: break-word; }
    .aw-badge {
      display: inline-block;
      margin-top: 6px;
      padding: 3px 8px;
      border-radius: 6px;
      background: rgba(16, 185, 129, 0.14);
      border: 1px solid rgba(52, 211, 153, 0.4);
      color: #34d399;
      font-size: 11px;
    }
    .aw-link {
      display: block;
      margin-top: 10px;
      padding: 7px 10px;
      border-radius: 8px;
      background: #f8fafc;
      color: #0f172a;
      font-size: 12px;
      font-weight: 600;
      text-align: center;
      text-decoration: none;
    }
    .aw-link:hover { opacity: 0.92; }
  `;
  shadow.appendChild(style);

  const wrap = document.createElement("div");
  wrap.className = "aw-wrap";

  const drawer = document.createElement("div");
  drawer.className = "aw-drawer";

  const title = document.createElement("div");
  title.className = "aw-title";
  title.textContent = "Open Agentic Web • AccordWeb Widget";

  const lineNetwork = document.createElement("div");
  lineNetwork.className = "aw-line";
  lineNetwork.textContent = `Discovering ${manifestHref}...`;

  const lineTools = document.createElement("div");
  lineTools.className = "aw-line";

  const badge = document.createElement("div");
  badge.className = "aw-badge";
  badge.textContent = "BYOK + Consent Gated";

  const actionLink = document.createElement("a");
  actionLink.className = "aw-link";
  actionLink.href = accordUrl;
  actionLink.textContent = "Open AccordWeb Negotiation →";
  const sameOrigin = new URL(accordUrl).origin === window.location.origin;
  if (sameOrigin) {
    actionLink.target = "_self";
  } else {
    actionLink.target = "_blank";
    actionLink.rel = "noopener noreferrer";
  }

  drawer.append(title, lineNetwork, lineTools, badge, actionLink);

  const pill = document.createElement("button");
  pill.type = "button";
  pill.className = "aw-pill";

  const dot = document.createElement("span");
  dot.className = "aw-dot";
  const label = document.createElement("span");
  label.textContent = "Negotiate Terms (Agentic)";
  pill.append(dot, label);

  pill.addEventListener("click", () => {
    drawer.classList.toggle("open");
  });

  wrap.append(drawer, pill);
  shadow.appendChild(wrap);

  const mount = () => {
    if (!document.body.contains(host)) {
      document.body.appendChild(host);
    }
    fetch(manifestHref)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((manifest) => {
        const net = manifest?.networks?.[0];
        lineNetwork.textContent = `Network: ${net?.name || "?"} (front_man: ${net?.front_man || "?"})`;
        const tools = manifest?.actions?.agentTools || [];
        lineTools.textContent = `Exposed site tools (${tools.length}): ${tools.join(", ")}`;
      })
      .catch((err) => {
        lineNetwork.textContent = `Manifest unavailable: ${err.message}`;
      });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();

