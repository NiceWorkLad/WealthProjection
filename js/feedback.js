/*
 * Feedback form: a small dialog that posts Bug / Idea / Other + message (+ optional email)
 * to the feedback API (see feedback-api/). Only what's typed here is sent, never the plan.
 * The endpoint comes from <meta name="feedback-endpoint">.
 */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const dlg = $("#feedbackDlg");
  const form = $("#feedbackForm");
  const btn = $("#feedbackBtn");
  const endpointMeta = document.querySelector('meta[name="feedback-endpoint"]');
  const endpoint = endpointMeta && endpointMeta.content;
  if (!dlg || !btn || !endpoint || typeof dlg.showModal !== "function") { if (btn) btn.hidden = true; return; }

  const msgEl = $("#fbMessage"), emailEl = $("#fbEmail"), hpEl = $("#fbWebsite");
  const statusEl = $("#fbMsg"), sendBtn = $("#fbSend");
  const typeBtns = Array.from(document.querySelectorAll("#fbType [data-v]"));
  let type = "idea";
  let sending = false;

  function setType(v, focus) {
    type = v;
    typeBtns.forEach((b) => {
      const on = b.dataset.v === v;
      b.setAttribute("aria-checked", String(on));
      b.setAttribute("aria-pressed", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
  }
  typeBtns.forEach((b, i) => {
    b.addEventListener("click", () => setType(b.dataset.v));
    b.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      setType(typeBtns[(i + d + typeBtns.length) % typeBtns.length].dataset.v, true);
    });
  });
  setType(type);

  function say(text, err) {
    statusEl.textContent = text || "";
    statusEl.classList.toggle("err", !!err);
  }

  function open() {
    say("");
    form.hidden = false;
    dlg.showModal();
    msgEl.focus();
  }
  function close() { if (!sending) dlg.close(); }

  btn.addEventListener("click", open);
  $("#fbClose").addEventListener("click", close);
  $("#fbCancel").addEventListener("click", close);
  dlg.addEventListener("cancel", (e) => { if (sending) e.preventDefault(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); }); // click on the backdrop

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending) return;
    const message = msgEl.value.trim();
    const email = emailEl.value.trim();
    if (!message) { say("Write a message first.", true); msgEl.focus(); return; }
    if (email && !emailEl.checkValidity()) { say("That email doesn't look right.", true); emailEl.focus(); return; }

    sending = true;
    sendBtn.disabled = true;
    say("Sending…");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, message, email, page: location.hash || "#projection", website: hpEl.value }),
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't send it. Please try again later.");
      msgEl.value = "";
      say("Thanks, got it.");
      setTimeout(() => { if (dlg.open && statusEl.textContent === "Thanks, got it.") dlg.close(); }, 1400);
    } catch (err) {
      say(err instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : err.message, true);
    } finally {
      sending = false;
      sendBtn.disabled = false;
    }
  });
})();
