export interface RuntimeBundle {
  reactJs: string;
  reactDomJs: string;
  babelJs: string;
  baseCss: string;
}

export interface RuntimeAuditCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export interface RuntimeAuditReport {
  score: number;
  bootMs: number;
  viewportWidth: number;
  interactiveCount: number;
  dbCallCount: number;
  dbReady: boolean;
  hasHorizontalOverflow: boolean;
  overflowPx: number;
  runtimeErrors: number;
  checks: RuntimeAuditCheck[];
  issues: string[];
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
  var auditTimer = null;
  var resizeAuditTimer = null;
  var rootInstance = null;
  var renderStartMs = 0;
  var dbCallsCount = 0;
  var usesAtomsDbInCode = false;
  var consoleErrorCount = 0;

  var origConsoleError = console.error;
  console.error = function() {
    consoleErrorCount += 1;
    if (origConsoleError) {
      try { origConsoleError.apply(console, arguments); } catch (_) {}
    }
  };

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

  // Safety net: allow React #root onSubmit handlers to run first, then always prevent native iframe form navigation.
  document.addEventListener("submit", function(ev) {
    ev.preventDefault();
  }, false);

  window.addEventListener("error", function(ev) {
    if (!activeCandidate) return;
    reportRuntimeError(bootPhase === "ready" ? "runtime" : "init", ev.error || ev.message || "Script error");
  });

  window.addEventListener("unhandledrejection", function(ev) {
    if (!activeCandidate) return;
    reportRuntimeError(bootPhase === "ready" ? "runtime" : "init", ev.reason || "Unhandled promise rejection");
  });

  function dbRequest(type, key, value) {
    dbCallsCount += 1;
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

  function runRuntimeAudit() {
    if (!activeCandidate || reportedFatal) return;
    var rootEl = document.getElementById("root");
    var textLen = rootEl ? (rootEl.innerText || "").trim().length : 0;
    var interactiveCount = rootEl
      ? rootEl.querySelectorAll("button, input, select, textarea, a[href], [role='button']").length
      : 0;
    var vw = Math.round(window.innerWidth || document.documentElement.clientWidth || 0);
    var sw = Math.round(document.documentElement.scrollWidth || 0);
    var overflowPx = Math.max(0, sw - vw);
    var hasOverflow = overflowPx > 4;
    var dbReady = dbCallsCount > 0 || usesAtomsDbInCode;
    var bootMs = renderStartMs > 0 ? Math.max(1, Math.round(performance.now() - renderStartMs)) : 0;

    var score = 100;
    var checks = [];
    var issues = [];

    if (textLen < 10) {
      score -= 40;
      checks.push({ id: "render", label: "页面内容渲染", status: "fail", detail: "检测到近乎白屏（有效文本不足 10 字）" });
      issues.push("应用挂载后疑似白屏或主体内容未渲染，请检查初始状态与 JSX 返回结构。");
    } else {
      checks.push({ id: "render", label: "页面内容渲染", status: "pass", detail: "首屏渲染正常（耗时 " + bootMs + "ms）" });
    }

    if (interactiveCount < 2) {
      score -= 20;
      checks.push({ id: "interactive", label: "交互控件密度", status: "warn", detail: "仅检测到 " + interactiveCount + " 个交互控件" });
      issues.push("页面可交互控件偏少（仅 " + interactiveCount + " 个），请补充表单、筛选或状态切换等真实交互。");
    } else {
      checks.push({ id: "interactive", label: "交互控件密度", status: "pass", detail: "检测到 " + interactiveCount + " 个可交互控件" });
    }

    if (!dbReady) {
      score -= 20;
      checks.push({ id: "persistence", label: "atomsDB 持久化", status: "warn", detail: "未检测到 window.atomsDB 读写调用" });
      issues.push("应用尚未接入 window.atomsDB.get/set 持久化，刷新页面会丢失业务数据，请接入持久化。");
    } else {
      checks.push({
        id: "persistence",
        label: "atomsDB 持久化",
        status: "pass",
        detail: dbCallsCount > 0 ? ("已产生 " + dbCallsCount + " 次真实读写") : "代码已接入 atomsDB 持久化"
      });
    }

    if (hasOverflow) {
      score -= 15;
      checks.push({ id: "overflow", label: "视口布局适配 (" + vw + "px)", status: "warn", detail: "存在 " + overflowPx + "px 横向溢出" });
      issues.push("在 " + vw + "px 视口宽度下存在 " + overflowPx + "px 横向溢出，请优化响应式布局（如 flex-wrap / overflow-x-auto / min-w-0）。");
    } else {
      checks.push({ id: "overflow", label: "视口布局适配 (" + vw + "px)", status: "pass", detail: "无横向溢出，排版贴合视口" });
    }

    if (consoleErrorCount > 0) {
      score -= 15;
      checks.push({ id: "console", label: "运行时错误监控", status: "warn", detail: "捕获到 " + consoleErrorCount + " 条 console.error" });
      issues.push("运行时捕获到 " + consoleErrorCount + " 条 console.error（如缺失列表 key 或非法 DOM 属性），请清理控制台报错。");
    } else {
      checks.push({ id: "console", label: "运行时错误监控", status: "pass", detail: "0 条运行时报错" });
    }

    if (score < 0) score = 0;

    sendPort({
      type: "RUNTIME_AUDIT",
      instanceId: INSTANCE_ID,
      audit: {
        score: score,
        bootMs: bootMs,
        viewportWidth: vw,
        interactiveCount: interactiveCount,
        dbCallCount: dbCallsCount,
        dbReady: dbReady,
        hasHorizontalOverflow: hasOverflow,
        overflowPx: overflowPx,
        runtimeErrors: consoleErrorCount,
        checks: checks,
        issues: issues
      }
    });
  }

  window.addEventListener("resize", function() {
    if (bootPhase !== "ready") return;
    if (resizeAuditTimer) clearTimeout(resizeAuditTimer);
    resizeAuditTimer = setTimeout(runRuntimeAudit, 250);
  });

  function loadCandidate(payload) {
    activeCandidate = {
      candidateRevision: payload.candidateRevision || 0,
      candidateHash: payload.candidateHash || ""
    };
    bootPhase = "compile";
    reportedFatal = false;
    renderStartMs = performance.now();
    dbCallsCount = 0;
    consoleErrorCount = 0;
    usesAtomsDbInCode = /\\batomsDB\\b/.test(String(payload.code || ""));
    if (readyTimer) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }
    if (auditTimer) {
      clearTimeout(auditTimer);
      auditTimer = null;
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
          runRuntimeAudit();
          auditTimer = setTimeout(runRuntimeAudit, 650);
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

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates a 100% self-contained single-file HTML artifact that runs offline via double-click,
 * bundling React 18, ReactDOM 18, Babel Standalone, styles, and a localStorage-backed atomsDB shim.
 */
export function buildStandaloneOfflineHtml(params: {
  title: string;
  sourceCode: string;
  sourceCss: string;
  bundle: RuntimeBundle;
}): string {
  const safeTitle = escapeHtmlText(params.title || "Atoms App");
  const storagePrefix = `atoms_offline_${(params.title || "app")
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "_")
    .slice(0, 32)}:`;
  const serializedCode = JSON.stringify(params.sourceCode).replace(/<\/script/gi, "<\\/script");
  const serializedPrefix = JSON.stringify(storagePrefix);

  const runnerScript = `
(function() {
  var PREFIX = ${serializedPrefix};
  var memStore = new Map();
  function canUseLocalStorage() {
    try {
      var k = PREFIX + "__probe__";
      window.localStorage.setItem(k, "1");
      window.localStorage.removeItem(k);
      return true;
    } catch (_) {
      return false;
    }
  }
  var useLS = canUseLocalStorage();

  var atomsDB = Object.freeze({
    get: function(key) {
      var full = PREFIX + String(key);
      if (useLS) {
        try {
          var raw = window.localStorage.getItem(full);
          return Promise.resolve(raw === null ? null : JSON.parse(raw));
        } catch (_) {
          return Promise.resolve(null);
        }
      }
      return Promise.resolve(memStore.has(full) ? memStore.get(full) : null);
    },
    set: function(key, value) {
      var full = PREFIX + String(key);
      if (useLS) {
        try {
          window.localStorage.setItem(full, JSON.stringify(value));
        } catch (_) {
          memStore.set(full, value);
        }
      } else {
        memStore.set(full, value);
      }
      return Promise.resolve(true);
    },
    remove: function(key) {
      var full = PREFIX + String(key);
      if (useLS) {
        try { window.localStorage.removeItem(full); } catch (_) {}
      }
      memStore.delete(full);
      return Promise.resolve(true);
    }
  });
  Object.defineProperty(window, "atomsDB", { value: atomsDB, writable: false, configurable: false });

  try {
    var rawCode = ${serializedCode};
    var transformed = window.Babel.transform(rawCode, {
      filename: "App.jsx",
      sourceType: "script",
      presets: [["react", { runtime: "classic" }]]
    }).code;
    var React = window.React;
    var ReactDOM = window.ReactDOM;
    var factory = new Function(
      "React", "ReactDOM", "useState", "useEffect", "useMemo", "useCallback", "useRef", "useReducer", "Fragment", "atomsDB",
      transformed + "\\n;return (typeof App === 'function' ? App : null);"
    );
    var AppComponent = factory(
      React, ReactDOM, React.useState, React.useEffect, React.useMemo, React.useCallback, React.useRef, React.useReducer, React.Fragment, atomsDB
    );
    if (typeof AppComponent !== "function") {
      throw new Error("未找到顶层入口组件 App");
    }
    var ErrorBoundary = class extends React.Component {
      constructor(p) { super(p); this.state = { error: null }; }
      static getDerivedStateFromError(error) { return { error: error }; }
      render() {
        if (this.state.error) {
          return React.createElement("div", { style: { padding: "24px", color: "#991b1b", background: "#fef2f2" } },
            React.createElement("h3", null, "应用运行异常"),
            React.createElement("pre", { style: { whiteSpace: "pre-wrap" } }, String(this.state.error.message || this.state.error))
          );
        }
        return this.props.children;
      }
    };
    var root = ReactDOM.createRoot(document.getElementById("root"));
    root.render(React.createElement(ErrorBoundary, null, React.createElement(AppComponent, null)));
  } catch (err) {
    var el = document.getElementById("root");
    if (el) {
      el.innerHTML = "<div style='padding:24px;font-family:sans-serif;color:#991b1b;background:#fef2f2'><h3>应用启动失败</h3><pre>" +
        String(err && err.message ? err.message : err).replace(/</g, "&lt;") + "</pre></div>";
    }
  }
})();
`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — Atoms Offline App</title>
  <style>${escapeInlineStyle(params.bundle.baseCss)}</style>
  <style>${escapeInlineStyle(params.sourceCss || "")}</style>
</head>
<body>
  <div id="root"></div>
  <script>${escapeInlineScript(params.bundle.reactJs)}</script>
  <script>${escapeInlineScript(params.bundle.reactDomJs)}</script>
  <script>${escapeInlineScript(params.bundle.babelJs)}</script>
  <script>${escapeInlineScript(runnerScript)}</script>
</body>
</html>`;
}
