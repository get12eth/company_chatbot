(function () {
  var script = document.currentScript;
  if (!script) return;

  var slug = script.getAttribute("data-slug");
  if (!slug) {
    console.warn("[Chatbot Widget] Missing data-slug attribute.");
    return;
  }

  var color = script.getAttribute("data-color") || "#1f7a63";
  var title = script.getAttribute("data-title") || "Chat with us";
  var origin = new URL(script.src, window.location.href).origin;
  var chatUrl = origin + "/#/chat/" + encodeURIComponent(slug);

  var open = false;
  var iframeLoaded = false;

  // Floating container
  var container = document.createElement("div");
  container.id = "buss-chatbot-widget";
  container.style.cssText =
    "position:fixed;bottom:20px;right:20px;z-index:2147483000;font-family:system-ui,-apple-system,sans-serif;";

  // Chat panel (iframe)
  var panel = document.createElement("div");
  panel.style.cssText =
    "position:fixed;bottom:88px;right:20px;width:min(400px,calc(100vw - 32px));height:min(620px,calc(100vh - 116px));" +
    "border-radius:18px;overflow:hidden;background:#fff;box-shadow:0 16px 48px rgba(15,23,42,0.22);" +
    "border:1px solid rgba(15,23,42,0.1);display:none;z-index:2147483000;";

  var iframe = document.createElement("iframe");
  iframe.title = title;
  iframe.style.cssText = "width:100%;height:100%;border:0;display:block;";
  iframe.allow = "microphone; clipboard-write";
  panel.appendChild(iframe);

  // Floating bubble button
  var btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-label", title);
  btn.title = title;
  btn.style.cssText =
    "width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;display:grid;place-items:center;" +
    "background:" + color + ";color:#fff;box-shadow:0 8px 24px rgba(15,23,42,0.24);" +
    "transition:transform 150ms ease,box-shadow 150ms ease;";

  var chatSvg =
    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var closeSvg =
    '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">' +
    '<path d="M18 6 6 18M6 6l12 12"/></svg>';

  btn.innerHTML = chatSvg;
  btn.onmouseenter = function () { btn.style.transform = "scale(1.06)"; };
  btn.onmouseleave = function () { btn.style.transform = "scale(1)"; };

  function setOpen(next) {
    open = next;
    if (open && !iframeLoaded) {
      iframe.src = chatUrl;
      iframeLoaded = true;
    }
    panel.style.display = open ? "block" : "none";
    btn.innerHTML = open ? closeSvg : chatSvg;
    btn.setAttribute("aria-expanded", String(open));
  }

  btn.addEventListener("click", function () { setOpen(!open); });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && open) setOpen(false);
  });

  container.appendChild(panel);
  container.appendChild(btn);
  document.body.appendChild(container);
})();
