// Live demo: runs the real app/ package in the browser with Pyodide.
//
// Flow: start Pyodide, install Flask, download app/*.py from the repo,
// load bridge.py (which wraps Flask's test client), then send every
// request from this page through it. The SQLite file lives in the
// browser's IndexedDB, so links survive a reload on this device.
//
// All API data is shown with textContent/createElement only.
"use strict";

(function () {
  var REPO = "fidel-stack/url-shortener";
  var APP_SOURCE = "https://raw.githubusercontent.com/" + REPO + "/main/app/";
  var APP_FILES = ["__init__.py", "db.py", "routes.py", "shortener.py"];
  var FLASK = "flask==3.1.3"; // same version as requirements.txt
  var WORK_DIR = "/home/pyodide/demo";
  var DATA_DIR = "/data";
  var DB_PATH = DATA_DIR + "/shortener.db";
  var CODE_HASH = /^#([A-Za-z0-9]{1,16})$/;

  var pyodide = null;
  var bridge = null;
  var persistent = false;

  var statusBox = document.getElementById("status");
  var statusText = document.getElementById("status-text");
  var shortenForm = document.getElementById("shorten-form");
  var shortenMessage = document.getElementById("shorten-message");
  var longUrl = document.getElementById("long-url");
  var statsForm = document.getElementById("stats-form");
  var statsMessage = document.getElementById("stats-message");
  var shortCode = document.getElementById("short-code");
  var linksBox = document.getElementById("links");
  var clearButton = document.getElementById("clear-links");

  // ---------------------------------------------------------------- helpers

  function setStatus(text, state) {
    statusText.textContent = text;
    statusBox.className = state || "";
    var spinner = statusBox.querySelector(".spinner");
    if (spinner && state) {
      spinner.remove();
    }
  }

  function clear(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function el(tag, text, className) {
    var node = document.createElement(tag);
    if (text !== undefined && text !== null) {
      node.textContent = text;
    }
    if (className) {
      node.className = className;
    }
    return node;
  }

  function shortUrlFor(code) {
    return window.location.origin + window.location.pathname + "#" + code;
  }

  function parseBody(text) {
    try {
      return JSON.parse(text);
    } catch (err) {
      return null;
    }
  }

  // Show the raw response like an HTTP client would: status line + body.
  function responseBlock(res) {
    var data = parseBody(res.body);
    var shown = data === null ? res.body : JSON.stringify(data, null, 2);
    var head = "HTTP " + res.status;
    if (res.location) {
      head += "\nLocation: " + res.location;
    }
    return el("pre", head + (shown ? "\n\n" + shown : ""));
  }

  function errorMessage(res, fallback) {
    var data = parseBody(res.body);
    if (data && typeof data.error === "string" && data.error) {
      return data.error;
    }
    return fallback;
  }

  // ------------------------------------------------------------ Python side

  // One request through Flask's test client (see bridge.py).
  function api(method, path, body) {
    var text = body === undefined ? bridge.call(method, path) : bridge.call(method, path, body);
    return JSON.parse(text);
  }

  // Copy the in-memory files under /data to IndexedDB.
  function save() {
    if (!persistent) {
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      pyodide.FS.syncfs(false, function () { resolve(); });
    });
  }

  // Read /data back from IndexedDB. Another tab (for example one that just
  // opened a short link and counted a click) may have saved newer data, and
  // without this a later save() from here would write over it.
  function reload() {
    if (!persistent) {
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      pyodide.FS.syncfs(true, function () { resolve(); });
    });
  }

  function mountStorage() {
    var FS = pyodide.FS;
    FS.mkdirTree(DATA_DIR);
    if (!FS.filesystems || !FS.filesystems.IDBFS || !window.indexedDB) {
      return Promise.resolve(false);
    }
    try {
      FS.mount(FS.filesystems.IDBFS, {}, DATA_DIR);
    } catch (err) {
      return Promise.resolve(false);
    }
    return new Promise(function (resolve) {
      FS.syncfs(true, function (err) { resolve(!err); });
    });
  }

  async function fetchText(url) {
    var response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) {
      throw new Error("could not download " + url + " (HTTP " + response.status + ")");
    }
    return response.text();
  }

  async function start() {
    if (typeof loadPyodide !== "function") {
      throw new Error("Pyodide did not load. Check your connection and reload.");
    }
    setStatus("Starting Python… The first visit downloads about 8 MB, so this can take a moment.");
    pyodide = await loadPyodide();

    setStatus("Installing Flask…");
    await pyodide.loadPackage("micropip");
    var micropip = pyodide.pyimport("micropip");
    await micropip.install(FLASK);

    setStatus("Downloading the app code from GitHub…");
    var sources = await Promise.all(
      APP_FILES.map(function (name) { return fetchText(APP_SOURCE + name); })
        .concat([fetchText("bridge.py")])
    );
    var FS = pyodide.FS;
    FS.mkdirTree(WORK_DIR + "/app");
    APP_FILES.forEach(function (name, i) {
      FS.writeFile(WORK_DIR + "/app/" + name, sources[i]);
    });
    FS.writeFile(WORK_DIR + "/bridge.py", sources[sources.length - 1]);

    persistent = await mountStorage();

    pyodide.runPython("import sys\nsys.path.insert(0, '" + WORK_DIR + "')");
    bridge = pyodide.pyimport("bridge");
    bridge.start(DB_PATH);
    await save();
  }

  // ------------------------------------------------------------- page parts

  async function refreshLinks() {
    var links = JSON.parse(bridge.list_links());
    clear(linksBox);
    clearButton.disabled = links.length === 0;
    if (links.length === 0) {
      linksBox.appendChild(el("p", "Links you make will show up here.", "muted"));
      return;
    }
    var table = el("table");
    var head = el("tr");
    head.appendChild(el("th", "Short link"));
    head.appendChild(el("th", "Goes to"));
    head.appendChild(el("th", "Clicks", "num"));
    table.appendChild(head);
    links.forEach(function (link) {
      var tr = el("tr");
      var codeCell = el("td");
      var a = el("a", link.code);
      a.href = shortUrlFor(link.code);
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      codeCell.appendChild(a);
      tr.appendChild(codeCell);
      tr.appendChild(el("td", link.url, "url"));
      tr.appendChild(el("td", String(link.clicks), "num"));
      table.appendChild(tr);
    });
    linksBox.appendChild(table);
  }

  function copyButton(text) {
    var button = el("button", "Copy", "plain");
    button.type = "button";
    button.addEventListener("click", function () {
      if (!navigator.clipboard) {
        button.textContent = "Copy not available";
        return;
      }
      navigator.clipboard.writeText(text).then(
        function () { button.textContent = "Copied"; },
        function () { button.textContent = "Copy failed"; }
      );
    });
    return button;
  }

  async function onShorten(event) {
    event.preventDefault();
    clear(shortenMessage);
    var url = longUrl.value.trim();
    var res = api("POST", "/shorten", JSON.stringify({ url: url }));

    if (res.status === 201 || res.status === 200) {
      await save();
      var data = parseBody(res.body);
      var link = shortUrlFor(data.code);
      shortenMessage.appendChild(el(
        "p",
        res.status === 201 ? "New short link made (201)." : "Already shortened before (200), same code as last time.",
        res.status === 201 ? "ok" : "muted"
      ));
      var p = el("p", null, "short-link");
      var a = el("a", link);
      a.href = link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      p.appendChild(a);
      p.appendChild(document.createTextNode(" "));
      p.appendChild(copyButton(link));
      shortenMessage.appendChild(p);
      shortCode.value = data.code;
    } else {
      shortenMessage.appendChild(el("p", "Rejected (" + res.status + "): " + errorMessage(res, "invalid URL"), "error"));
    }
    shortenMessage.appendChild(responseBlock(res));
    await refreshLinks();
  }

  function onStats(event) {
    event.preventDefault();
    clear(statsMessage);
    var code = shortCode.value.trim();
    var res = api("GET", "/stats/" + encodeURIComponent(code));

    if (res.status === 200) {
      var data = parseBody(res.body) || {};
      var dl = el("dl");
      dl.appendChild(el("dt", "URL"));
      dl.appendChild(el("dd", typeof data.url === "string" ? data.url : "(missing)"));
      dl.appendChild(el("dt", "Clicks"));
      dl.appendChild(el("dd", typeof data.clicks === "number" ? String(data.clicks) : "(missing)"));
      statsMessage.appendChild(dl);
    } else {
      statsMessage.appendChild(el("p", "Not found (" + res.status + "): " + errorMessage(res, "unknown code"), "error"));
    }
    statsMessage.appendChild(responseBlock(res));
  }

  async function onClear() {
    if (!window.confirm("Delete all the links saved in this browser?")) {
      return;
    }
    bridge.clear_links();
    await save();
    clear(shortenMessage);
    clear(statsMessage);
    await refreshLinks();
  }

  // A short link is this page with #code. Ask the app to resolve it: a 302
  // counts the click and gives the address to go to.
  async function openFromHash() {
    var match = CODE_HASH.exec(window.location.hash);
    if (!match) {
      return;
    }
    var code = match[1];
    var res = api("GET", "/" + code);
    if (res.status === 302 && /^https?:\/\//i.test(res.location || "")) {
      setStatus("Opening " + res.location + " …", "ready");
      await save();
      window.location.replace(res.location);
      return;
    }
    setStatus(
      "The short link \"" + code + "\" isn't saved in this browser. Demo links open only in the browser that made them.",
      "failed"
    );
  }

  function enable() {
    Array.prototype.forEach.call(document.querySelectorAll("form button"), function (b) {
      b.disabled = false;
    });
  }

  // ------------------------------------------------------------------ wiring

  document.querySelectorAll("[data-example]").forEach(function (button) {
    button.addEventListener("click", function () {
      longUrl.value = button.getAttribute("data-example");
      longUrl.focus();
    });
  });

  start().then(async function () {
    shortenForm.addEventListener("submit", onShorten);
    statsForm.addEventListener("submit", onStats);
    clearButton.addEventListener("click", onClear);
    window.addEventListener("hashchange", openFromHash);
    window.addEventListener("focus", function () {
      reload().then(refreshLinks);
    });
    enable();
    setStatus(
      persistent
        ? "Ready. The real Flask app is running in this page."
        : "Ready. The real Flask app is running in this page. This browser can't keep data, so links are lost when you leave.",
      "ready"
    );
    await refreshLinks();
    await openFromHash();
  }).catch(function (err) {
    setStatus("The demo couldn't start: " + (err && err.message ? err.message : err), "failed");
  });
})();
