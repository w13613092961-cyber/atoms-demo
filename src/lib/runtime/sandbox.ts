export interface RuntimeBundle {
  reactJs: string;
  reactDomJs: string;
  babelJs: string;
  baseCss: string;
}

let cachedBundlePromise: Promise<RuntimeBundle> | null = null;

async function fetchTextAsset(url: string): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const res = await fetch(url, { cache: "force-cache", signal: controller.signal });
      if (!res.ok) {
        throw new Error(`无法加载本地运行时资产 ${url} (HTTP ${res.status})`);
      }
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 400));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error(`加载本地运行时资产超时：${url}`);
}

export function loadLocalRuntimeBundle(): Promise<RuntimeBundle> {
  if (!cachedBundlePromise) {
    cachedBundlePromise = Promise.all([
      fetchTextAsset("/runtime/react.production.min.js"),
      fetchTextAsset("/runtime/react-dom.production.min.js"),
      fetchTextAsset("/runtime/babel.min.js"),
      fetchTextAsset("/runtime/base-runtime.css"),
    ])
      .then(([reactJs, reactDomJs, babelJs, baseCss]) => ({
        reactJs,
        reactDomJs,
        babelJs,
        baseCss,
      }))
      .catch((err) => {
        cachedBundlePromise = null;
        throw err;
      });
  }
  return cachedBundlePromise;
}

function escapeInlineScript(script: string): string {
  return script.replace(/<\/script/gi, "<\\/script");
}

function escapeInlineStyle(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

/**
 * Builds the trusted srcdoc Bootstrap HTML.
 * Candidate AI `code` and `css` are NEVER interpolated into HTML; they are transferred exclusively
 * over the authenticated MessageChannel after the single-use INIT_PORT handshake.
 */
export function buildTrustedBootstrapSrcdoc(bundle: RuntimeBundle, instanceId: string): string {
  const safeInstanceId = JSON.stringify(instanceId);

  const bootstrapScript = `
(function() {
  var INSTANCE_ID = ${safeInstanceId};
  var port = null;
  var initialized = false;
  var pendingDb = new Map();
  var reqSeq = 0;
  var activeCandidate = null;
  var bootPhase = "boot";
  var reportedFatal = false;
  var readyTimer = null;
  var rootInstance = null;

  // Visual Select & Edit state
  var selectMode = false;
  var highlightBox = null;
  var highlightLabel = null;

  function ensureHighlightEl() {
    if (!highlightBox) {
      highlightBox = document.createElement("div");
      highlightBox.setAttribute("data-atoms-internal", "1");
      highlightBox.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #4f46e5;background:rgba(79,70,229,0.10);border-radius:6px;display:none;transition:all 0.06s ease;";
      highlightLabel = document.createElement("div");
      highlightLabel.style.cssText = "position:absolute;top:-22px;left:0;background:#4f46e5;color:#fff;font-size:11px;font-family:monospace;padding:1px 6px;border-radius:4px;white-space:nowrap;";
      highlightBox.appendChild(highlightLabel);
      document.body.appendChild(highlightBox);
    }
  }

  function hideHighlight() {
    if (highlightBox) highlightBox.style.display = "none";
  }

  function setSelectMode(enabled) {
    selectMode = Boolean(enabled);
    document.documentElement.style.cursor = selectMode ? "crosshair" : "";
    if (!selectMode) hideHighlight();
  }

  document.addEventListener("mousemove", function(ev) {
    if (!selectMode) return;
    var el = ev.target;
    if (!el || !el.getBoundingClientRect || el === document.body || el === document.documentElement) {
      hideHighlight();
      return;
    }
    if (el.getAttribute && el.getAttribute("data-atoms-internal") === "1") return;
    ensureHighlightEl();
    var rect = el.getBoundingClientRect();
    highlightBox.style.display = "block";
    highlightBox.style.left = rect.left + "px";
    highlightBox.style.top = rect.top + "px";
    highlightBox.style.width = rect.width + "px";
    highlightBox.style.height = rect.height + "px";
    var tag = (el.tagName || "div").toLowerCase();
    var txt = (el.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 24);
    highlightLabel.textContent = txt ? (tag + " · " + txt) : tag;
  }, true);

  document.addEventListener("click", function(ev) {
    if (!selectMode) return;
    var el = ev.target;
    if (!el || el === document.body || el === document.documentElement) return;
    ev.preventDefault();
    ev.stopPropagation();
    setSelectMode(false);

    var tagName = (el.tagName || "div").toLowerCase();
    var text = (el.innerText || el.getAttribute("placeholder") || el.getAttribute("aria-label") || "")
      .trim()
      .replace(/\\s+/g, " ")
      .slice(0, 80);
    var className = typeof el.className === "string" ? el.className.trim().slice(0, 140) : "";
    var id = typeof el.id === "string" ? el.id.slice(0, 60) : "";

    sendPort({
      type: "ELEMENT_SELECTED",
      instanceId: INSTANCE_ID,
      element: { tagName: tagName, text: text, className: className, id: id }
    });
  }, true);

  function sendPort(msg) {
    if (port) {
      try { port.postMessage(msg); } catch (_) {}
    }
  }

  function reportRuntimeError(phase, err) {
    var message = (err && err.message) ? String(err.message) : String(err || "Unknown error");
    var stack = (err && err.stack) ? String(err.stack).slice(0, 800) : "";
    if (readyTimer) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }
    if (bootPhase !== "ready") {
      reportedFatal = true;
    }
    sendPort({
      type: "RUNTIME_ERROR",
      instanceId: INSTANCE_ID,
      phase: phase,
      message: message.slice(0, 1200),
      stack: stack,
      candidateRevision: activeCandidate ? activeCandidate.candidateRevision : 0,
      candidateHash: activeCandidate ? activeCandidate.candidateHash : ""
    });
  }

  window.addEventListener("error", function(ev) {
    if (!activeCandidate) return;
    reportRuntimeError(bootPhase === "ready" ? "runtime" : "init", ev.error || ev.message || "Script error");
  });

  window.addEventListener("unhandledrejection", function(ev) {
    if (!activeCandidate) return;
    reportRuntimeError(bootPhase === "ready" ? "runtime" : "init", ev.reason || "Unhandled promise rejection");
  });

  function dbRequest(type, key, value) {
    return new Promise(function(resolve, reject) {
      if (!port) {
        reject(new Error("atomsDB channel is not ready"));
        return;
      }
      var requestId = "req_" + (++reqSeq);
      var timer = setTimeout(function() {
        pendingDb.delete(requestId);
        reject(new Error("atomsDB request timeout"));
      }, 10000);
      pendingDb.set(requestId, { resolve: resolve, reject: reject, timer: timer });
      sendPort({
        type: type,
        requestId: requestId,
        key: String(key),
        value: value
      });
    });
  }

  var atomsDB = Object.freeze({
    get: function(key) { return dbRequest("DB_GET", key); },
    set: function(key, value) { return dbRequest("DB_SET", key, value); },
    remove: function(key) { return dbRequest("DB_REMOVE", key); }
  });

  Object.defineProperty(window, "atomsDB", {
    value: atomsDB,
    writable: false,
    configurable: false
  });

  function createErrorBoundary(React) {
    return class RuntimeErrorBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { error: null };
      }
      static getDerivedStateFromError(error) {
        return { error: error };
      }
      componentDidCatch(error) {
        reportRuntimeError(bootPhase === "ready" ? "runtime" : "init", error);
      }
      render() {
        if (this.state.error) {
          return React.createElement(
            "div",
            { style: { padding: "24px", fontFamily: "sans-serif", color: "#991b1b", background: "#fef2f2", minHeight: "100vh" } },
            React.createElement("h3", { style: { margin: "0 0 8px" } }, "应用运行发生异常"),
            React.createElement("pre", { style: { whiteSpace: "pre-wrap", fontSize: "13px", margin: 0 } }, String(this.state.error.message || this.state.error))
          );
        }
        return this.props.children;
      }
    };
  }

  function createCommitProbe(React, onCommitted) {
    return function CommitProbe(props) {
      React.useEffect(function() {
        onCommitted();
      }, []);
      return props.children;
    };
  }

  function loadCandidate(payload) {
    activeCandidate = {
      candidateRevision: payload.candidateRevision || 0,
      candidateHash: payload.candidateHash || ""
    };
    bootPhase = "compile";
    reportedFatal = false;
    if (readyTimer) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }

    var styleEl = document.getElementById("atoms-app-style");
    if (styleEl) {
      styleEl.textContent = typeof payload.css === "string" ? payload.css : "";
    }

    var transformed;
    try {
      transformed = window.Babel.transform(payload.code, {
        filename: "App.jsx",
        sourceType: "script",
        presets: [["react", { runtime: "classic" }]]
      }).code;
    } catch (err) {
      reportRuntimeError("compile", err);
      return;
    }

    sendPort({
      type: "COMPILE_OK",
      instanceId: INSTANCE_ID,
      candidateRevision: activeCandidate.candidateRevision,
      candidateHash: activeCandidate.candidateHash
    });

    bootPhase = "eval";
    var AppComponent = null;
    try {
      var React = window.React;
      var ReactDOM = window.ReactDOM;
      var factory = new Function(
        "React",
        "ReactDOM",
        "useState",
        "useEffect",
        "useMemo",
        "useCallback",
        "useRef",
        "useReducer",
        "Fragment",
        "atomsDB",
        transformed + "\\n;return (typeof App === 'function' ? App : null);"
      );
      AppComponent = factory(
        React,
        ReactDOM,
        React.useState,
        React.useEffect,
        React.useMemo,
        React.useCallback,
        React.useRef,
        React.useReducer,
        React.Fragment,
        atomsDB
      );
      if (typeof AppComponent !== "function") {
        throw new Error("未找到顶层入口组件 App (function App() 或 const App = ...)");
      }
    } catch (err) {
      reportRuntimeError("eval", err);
      return;
    }

    bootPhase = "mount";
    try {
      var rootEl = document.getElementById("root");
      if (!rootInstance) {
        rootInstance = window.ReactDOM.createRoot(rootEl);
      }
      var ErrorBoundary = createErrorBoundary(window.React);
      var CommitProbe = createCommitProbe(window.React, function() {
        if (reportedFatal) return;
        readyTimer = setTimeout(function() {
          if (reportedFatal) return;
          bootPhase = "ready";
          sendPort({
            type: "RUNTIME_READY",
            instanceId: INSTANCE_ID,
            candidateRevision: activeCandidate.candidateRevision,
            candidateHash: activeCandidate.candidateHash
          });
        }, 150);
      });

      rootInstance.render(
        window.React.createElement(
          ErrorBoundary,
          null,
          window.React.createElement(
            CommitProbe,
            null,
            window.React.createElement(AppComponent, null)
          )
        )
      );
    } catch (err) {
      reportRuntimeError("init", err);
    }
  }

  function handlePortMessage(ev) {
    var msg = ev.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "DB_RES") {
      var entry = pendingDb.get(msg.requestId);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingDb.delete(msg.requestId);
      if (msg.ok) {
        entry.resolve(msg.value);
      } else {
        entry.reject(new Error(msg.error || "atomsDB operation failed"));
      }
      return;
    }

    if (msg.type === "SET_SELECT_MODE") {
      setSelectMode(Boolean(msg.enabled));
      return;
    }

    if (msg.type === "LOAD_CANDIDATE") {
      loadCandidate(msg);
    }
  }

  function onInitMessage(ev) {
    if (initialized) return;
    if (ev.source !== window.parent) return;
    var msg = ev.data;
    if (!msg || msg.type !== "INIT_PORT" || msg.instanceId !== INSTANCE_ID) return;
    if (!ev.ports || !ev.ports[0]) return;

    initialized = true;
    window.removeEventListener("message", onInitMessage);
    port = ev.ports[0];
    port.onmessage = handlePortMessage;
    port.start();
    sendPort({ type: "PORT_READY", instanceId: INSTANCE_ID });
  }

  window.addEventListener("message", onInitMessage);
  window.parent.postMessage({ type: "BOOTSTRAP_READY", instanceId: INSTANCE_ID }, "*");
})();
`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none';" />
  <style>${escapeInlineStyle(bundle.baseCss)}</style>
  <style id="atoms-app-style"></style>
</head>
<body>
  <div id="root"></div>
  <script>${escapeInlineScript(bundle.reactJs)}</script>
  <script>${escapeInlineScript(bundle.reactDomJs)}</script>
  <script>${escapeInlineScript(bundle.babelJs)}</script>
  <script>${escapeInlineScript(bootstrapScript)}</script>
</body>
</html>`;
}
