/* Advance Microstock — shared analytics tracker.
   Include on the homepage and each tool page:
     <script src="/analytics.js" data-tool="pro-metadata" defer></script>
   data-tool is optional on the homepage; on a tool page it records tool_open.
   Sends only: event type, tool slug, page path. Never prompts, file names,
   API keys, or any user content. Visitor ID is a random first-party cookie
   set by the server and used only for unique counting. Country is read
   server-side from Cloudflare; raw IP addresses are never stored or shown. */
(function () {
  "use strict";
  var script = document.currentScript;
  var tool = (script && script.getAttribute("data-tool")) || null;
  var endpoint = "/api/events";

  function send(type, extraTool) {
    try {
      var payload = JSON.stringify({
        type: type,
        tool: extraTool || tool,
        path: location.pathname,
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(endpoint, new Blob([payload], { type: "text/plain" }));
      } else {
        fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: payload,
          keepalive: true,
          credentials: "same-origin",
        }).catch(function () {});
      }
    } catch (e) { /* analytics must never break the page */ }
  }

  // Exposed for tool pages to record a meaningful action, e.g.
  //   window.amsTrack("tool_action") after metadata is generated.
  window.amsTrack = function (type) {
    if (["tool_action", "tool_open", "download_click"].indexOf(type) !== -1) send(type);
  };

  send("page_view");
  if (tool) send("tool_open");

  // Download clicks: explicit download attribute or .zip links.
  document.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || "";
    if (a.hasAttribute("download") || /\.(zip|exe)($|\?)/i.test(href)) {
      // Name the package so the dashboard shows which extension/app was
      // downloaded most (slug from the file name, no user content).
      var name = "";
      try {
        name = decodeURIComponent(href.split("/").pop().split("?")[0])
          .replace(/\.(zip|exe)$/i, "")
          .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
          .slice(0, 48);
      } catch (e) { name = ""; }
      send("download_click", a.getAttribute("data-tool") || name || tool);
    }
  }, true);

  // Heartbeat every 60s while the tab is visible -> active-time estimate.
  setInterval(function () {
    if (document.visibilityState === "visible") send("heartbeat");
  }, 60000);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") send("session_end");
  });
})();
