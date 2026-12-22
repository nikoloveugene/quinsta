(function () {
  var script =
    document.currentScript ||
    document.querySelector('script[src*="widget.js"]');
  var siteKey = (script && script.getAttribute("data-site-key")) || "";
  var origin =
    script && script.src ? new URL(script.src).origin : window.location.origin;
  var quoteUrl =
    origin +
    "/quote?embed=1&siteKey=" +
    encodeURIComponent(siteKey);

  var button = document.createElement("button");
  button.type = "button";
  button.textContent = "Get estimate";
  button.setAttribute(
    "style",
    [
      "position:fixed",
      "right:20px",
      "bottom:20px",
      "z-index:2147483000",
      "background:#F5C518",
      "color:#1a1404",
      "border:0",
      "border-radius:999px",
      "padding:14px 18px",
      "font:600 14px/1.2 system-ui,sans-serif",
      "cursor:pointer",
      "box-shadow:0 10px 30px rgba(28,36,29,0.25)",
    ].join(";"),
  );

  var overlay = null;

  function closeOverlay() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
  }

  function openOverlay() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.setAttribute(
      "style",
      [
        "position:fixed",
        "inset:0",
        "z-index:2147483001",
        "background:rgba(7,20,11,0.55)",
        "display:flex",
        "align-items:flex-end",
        "justify-content:center",
        "padding:12px",
      ].join(";"),
    );

    var panel = document.createElement("div");
    panel.setAttribute(
      "style",
      [
        "position:relative",
        "width:min(480px,100%)",
        "height:min(760px,100%)",
        "background:#121814",
        "border-radius:16px",
        "overflow:hidden",
        "box-shadow:0 20px 50px rgba(0,0,0,0.35)",
      ].join(";"),
    );

    var close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    close.setAttribute(
      "style",
      [
        "position:absolute",
        "top:10px",
        "right:10px",
        "z-index:2",
        "background:#1a221c",
        "color:#e6eee7",
        "border:0",
        "border-radius:999px",
        "padding:8px 12px",
        "font:600 12px/1 system-ui,sans-serif",
        "cursor:pointer",
      ].join(";"),
    );
    close.addEventListener("click", closeOverlay);

    var frame = document.createElement("iframe");
    frame.src = quoteUrl;
    frame.title = "Estimate";
    frame.setAttribute(
      "style",
      "width:100%;height:100%;border:0;background:#121814;",
    );

    panel.appendChild(close);
    panel.appendChild(frame);
    overlay.appendChild(panel);
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay) closeOverlay();
    });
    document.body.appendChild(overlay);
  }

  button.addEventListener("click", openOverlay);
  document.body.appendChild(button);
})();
