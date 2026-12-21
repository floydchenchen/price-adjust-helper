const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const money = (n) => "$" + Number(n).toFixed(2);

async function render() {
  const s = await chrome.storage.local.get(["matches", "status", "offers", "receiptCount", "frequency"]);
  const matches = s.matches || [];
  $("freq").value = s.frequency || "weekly";

  const parts = [];
  if (s.status?.at) parts.push("Checked " + new Date(s.status.at).toLocaleString());
  if (s.offers?.offers) parts.push(`${s.offers.offers.length} offers (${s.offers.validFrom} → ${s.offers.validTo})`);
  if (s.receiptCount != null) parts.push(`${s.receiptCount} receipts`);

  const alarm = await chrome.alarms.get("costco-check");
  parts.push(alarm ? "Next auto check " + new Date(alarm.scheduledTime).toLocaleString([], { weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Auto check off");
  $("sub").textContent = parts.join(" · ");

  let st = s.status?.state;
  // A "running" status older than 4 minutes is a check that was cut off.
  if (st === "running" && Date.now() - Date.parse(s.status.at) > 4 * 60 * 1000) {
    st = "error";
    s.status.message = "Last check was interrupted. Click Check now.";
  }
  $("check").disabled = st === "running";
  $("check").textContent = st === "running" ? "Checking…" : "Check now";
  $("msg").className = "msg" + (st === "error" || st === "login" ? " err" : "");
  $("msg").textContent = st === "running" ? "Reading Warehouse Savings and your receipts…" : s.status?.message || "";
  $("msg").hidden = !$("msg").textContent;

  const total = matches.reduce((a, m) => a + m.refund, 0);
  $("total").hidden = !matches.length;
  $("total").innerHTML = `${money(total)}<small>possible back on ${matches.length} item${matches.length === 1 ? "" : "s"}</small>`;
  $("how").hidden = $("copy").hidden = !matches.length;

  $("list").innerHTML = matches.length
    ? matches
        .map(
          (m) => `<li>
      ${m.image ? `<img class="thumb" src="${esc(m.image)}" alt="">` : '<div class="thumb"></div>'}
      <div class="name">${esc(m.offerTitle || m.description)}${m.missedAtRegister ? '<span class="tag">coupon missed</span>' : ""}</div>
      <div class="amt">${money(m.refund)}</div>
      <div class="meta">On receipt as “${esc(m.description)}”</div>
      <div class="meta">Item ${esc(m.itemNumber)} · bought ${esc(m.purchaseDate)} for ${money(m.paid)} ·
        <span class="${m.daysLeft <= 5 ? "soon" : ""}">${m.daysLeft} day${m.daysLeft === 1 ? "" : "s"} left (by ${esc(m.deadline)})</span></div>
    </li>`
        )
        .join("")
    : st === "ok"
    ? '<li class="empty">Nothing to adjust right now. 🎉</li>'
    : "";
  // If a photo fails to load, show the empty frame instead of a broken image.
  for (const img of document.querySelectorAll("img.thumb")) {
    img.addEventListener("error", () => img.replaceWith(Object.assign(document.createElement("div"), { className: "thumb" })), { once: true });
  }
}

$("check").onclick = async () => {
  $("check").disabled = true;
  await chrome.runtime.sendMessage({ type: "checkNow" });
  render();
};
$("freq").onchange = (e) => chrome.runtime.sendMessage({ type: "setFrequency", frequency: e.target.value });
$("copy").onclick = async () => {
  const { matches = [] } = await chrome.storage.local.get("matches");
  const text = matches
    .map((m) => `Item ${m.itemNumber}  ${m.description}  bought ${m.purchaseDate}  paid ${money(m.paid)}  adjust ${money(m.refund)}`)
    .join("\n");
  await navigator.clipboard.writeText(text);
  $("copy").textContent = "Copied";
  setTimeout(() => ($("copy").textContent = "Copy list"), 1500);
};
chrome.storage.onChanged.addListener(render);
render();
