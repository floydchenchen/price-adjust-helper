const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const money = (n) => "$" + Number(n).toFixed(2);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const typeOf = (m) => m.type || "adjust"; // results saved by v1.0 have no type

function itemHTML(m) {
  const rebuy = typeOf(m) === "rebuy";
  const left = `<span class="${m.daysLeft <= 5 ? "soon" : ""}">${plural(m.daysLeft, "day")} left (by ${esc(m.deadline)})</span>`;
  const when = rebuy
    ? `bought ${esc(m.purchaseDate)} (${m.ageDays} days ago) for ${money(m.paid)} · sale ends: ${left}`
    : `bought ${esc(m.purchaseDate)} for ${money(m.paid)} · ${left}`;
  return `<li>
      ${m.image ? `<img class="thumb" src="${esc(m.image)}" alt="">` : '<div class="thumb"></div>'}
      <div class="name">${esc(m.offerTitle || m.description)}${m.missedAtRegister ? '<span class="tag">coupon missed</span>' : ""}</div>
      <div class="amt${rebuy ? " rebuy" : ""}">${money(m.refund)}</div>
      <div class="meta">On receipt as “${esc(m.description)}”</div>
      <div class="meta">Item ${esc(m.itemNumber)} · ${when}</div>
    </li>`;
}

async function render() {
  const s = await chrome.storage.local.get(["matches", "status", "offers", "receiptCount", "frequency", "historyDays"]);
  const matches = s.matches || [];
  const adjust = matches.filter((m) => typeOf(m) === "adjust");
  const rebuy = matches.filter((m) => typeOf(m) === "rebuy");
  $("freq").value = s.frequency || "weekly";
  if (document.activeElement !== $("history")) $("history").value = s.historyDays || 365;

  const parts = [];
  const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (s.status?.at) parts.push("Checked " + when(s.status.at));
  if (s.offers?.offers) parts.push(`${s.offers.offers.length} offers`);
  if (s.receiptCount != null) parts.push(plural(s.receiptCount, "receipt"));
  const alarm = await chrome.alarms.get("costco-check");
  const next = alarm ? "Next auto check " + when(alarm.scheduledTime) : "Auto check off";
  $("sub").textContent = parts.length ? parts.join(" · ") + " · " + next : next;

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

  // Headline: money you can ask for as a price adjustment. Older purchases are a second line.
  const sum = (arr) => arr.reduce((a, m) => a + m.refund, 0);
  $("total").hidden = !matches.length;
  const also = rebuy.length
    ? `<span class="also">+ ${plural(rebuy.length, "older purchase")} now ${money(sum(rebuy))} cheaper</span>`
    : "";
  $("total").innerHTML = adjust.length
    ? `${money(sum(adjust))}<small>price adjustment on ${plural(adjust.length, "item")}</small>${also}`
    : `<small>No price adjustments right now.</small>${also}`;

  const sections = [];
  if (adjust.length) {
    sections.push('<li class="section">Price adjustment<small>Bought in the last 30 days</small></li>', ...adjust.map(itemHTML));
  }
  if (rebuy.length) {
    sections.push(
      '<li class="section">Older purchases on sale now<small>More than 30 days ago — no price adjustment, see below</small></li>',
      ...rebuy.map(itemHTML)
    );
  }
  $("list").innerHTML = sections.length
    ? sections.join("")
    : st === "ok"
    ? '<li class="empty">Nothing to adjust right now. 🎉</li>'
    : "";

  const how = [];
  if (adjust.length) {
    how.push("<b>Price adjustment:</b> take your membership card to the membership counter before the deadline and ask for a price adjustment.");
  }
  if (rebuy.length) {
    how.push(
      "<b>Older purchases:</b> past 30 days Costco does not do price adjustments. Some members buy a new one at the sale price and return the old one with their original purchase. Returns are up to Costco: electronics and major appliances have a 90-day limit, some items can't be returned, and frequent returns can be flagged on a membership."
    );
  }
  $("how").innerHTML = how.join("<br><br>");
  $("how").hidden = $("copy").hidden = !matches.length;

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
$("history").onchange = async (e) => {
  const res = await chrome.runtime.sendMessage({ type: "setHistoryDays", days: e.target.value });
  e.target.value = res?.days ?? e.target.value;
  $("saved").hidden = false;
  setTimeout(() => ($("saved").hidden = true), 2500);
};
$("copy").onclick = async () => {
  const { matches = [] } = await chrome.storage.local.get("matches");
  const text = matches
    .map(
      (m) =>
        `${typeOf(m) === "rebuy" ? "[older, return & rebuy] " : "[price adjustment] "}Item ${m.itemNumber}  ${m.description}  bought ${m.purchaseDate}  paid ${money(m.paid)}  now ${money(m.refund)} off`
    )
    .join("\n");
  await navigator.clipboard.writeText(text);
  $("copy").textContent = "Copied";
  setTimeout(() => ($("copy").textContent = "Copy list"), 1500);
};
chrome.storage.onChanged.addListener(render);
render();
