import { parseOffers, attachImages } from "./parse-offers.js";
import { findAdjustments } from "./match.js";

const SAVINGS_URL = "https://www.costco.com/o/-/warehouse-savings";
const ORDERS_URL = "https://www.costco.com/myaccount/#/app/4900eb1f-0c10-4bd9-99c3-c59e6c1ecebf/ordersandpurchases";
const ALARM = "costco-check";

function waitForLoad(tabId, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      chrome.tabs.onUpdated.removeListener(on);
      resolve();
    };
    const on = (id, info) => id === tabId && info.status === "complete" && done();
    const t = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(on);
  });
}

// The content script may not be listening yet right after a navigation.
async function sendWithRetry(tabId, msg, tries = 10) {
  for (let i = 0; ; i++) {
    try {
      return await chrome.tabs.sendMessage(tabId, msg);
    } catch (e) {
      if (i >= tries) return { error: "no_content_script", detail: String(e?.message || e) };
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}
const DAY_MIN = 24 * 60;

const HISTORY_MIN = 30;
const HISTORY_MAX = 1095; // 3 years
const HISTORY_DEFAULT = 365;
async function getHistoryDays() {
  const { historyDays } = await chrome.storage.local.get("historyDays");
  const n = Math.round(Number(historyDays));
  return Number.isFinite(n) && n > 0 ? Math.min(HISTORY_MAX, Math.max(HISTORY_MIN, n)) : HISTORY_DEFAULT;
}

// One request for the whole range; if Costco refuses a long range, fall back to 90-day pieces.
async function fetchReceiptsRange(tabId, days) {
  const one = await sendWithRetry(tabId, { type: "fetchReceipts", startDate: daysAgo(days), endDate: today() });
  if (!one?.error || one.error === "no_token" || one.error === "http_401" || days <= 90) return one;
  const all = [];
  const seenTx = new Set();
  for (let end = 0; end < days; end += 90) {
    const r = await sendWithRetry(tabId, {
      type: "fetchReceipts",
      startDate: daysAgo(Math.min(days, end + 90)),
      endDate: daysAgo(end),
    });
    if (r?.error) return r;
    for (const x of r.receipts || []) {
      const k = x.transactionBarcode || JSON.stringify([x.transactionDateTime, x.total]);
      if (!seenTx.has(k)) (seenTx.add(k), all.push(x));
    }
  }
  return { receipts: all };
}

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD local
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toLocaleDateString("en-CA");

// ---------- schedule ----------
// Next run = last run + period. Restarting Chrome or reloading the extension
// does NOT trigger an extra check (v0.1.x ran one a minute after every reload).
const STALE_MS = 4 * 60 * 1000; // a check never takes this long; "running" older than this is dead

async function schedule(force = false) {
  const { frequency = "weekly", lastRunAt } = await chrome.storage.local.get(["frequency", "lastRunAt"]);
  if (frequency === "off") return chrome.alarms.clear(ALARM);
  const period = frequency === "daily" ? DAY_MIN : 7 * DAY_MIN;
  const existing = await chrome.alarms.get(ALARM);
  if (existing && existing.periodInMinutes === period && !force) return;
  const last = lastRunAt ? Date.parse(lastRunAt) : 0;
  const when = Math.max(Date.now() + 60_000, last + period * 60_000);
  await chrome.alarms.create(ALARM, { when, periodInMinutes: period });
}

// A check that was cut off (service worker stopped, Chrome closed) must not stay "running".
async function clearStaleStatus() {
  const { status } = await chrome.storage.local.get("status");
  if (status?.state === "running" && Date.now() - Date.parse(status.at) > STALE_MS) {
    await chrome.storage.local.set({ status: { state: "error", message: "Last check was interrupted. Click Check now.", at: status.at } });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  clearStaleStatus();
  schedule();
});
chrome.runtime.onStartup.addListener(() => {
  clearStaleStatus();
  schedule();
});
chrome.alarms.onAlarm.addListener((a) => a.name === ALARM && runCheck({ silent: false }));

// ---------- offers arrive from the content script ----------
const offerWaiters = new Map(); // tabId -> resolve
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "offersText") {
    const parsed = attachImages(parseOffers(msg.text), msg.images);
    if (parsed.offers.length) {
      chrome.storage.local.set({ offers: { ...parsed, fetchedAt: new Date().toISOString() } });
    }
    const w = offerWaiters.get(sender.tab?.id);
    if (w) w(parsed);
    return;
  }
  if (msg?.type === "checkNow") {
    runCheck({ silent: true }).then(sendResponse);
    return true;
  }
  if (msg?.type === "setHistoryDays") {
    const n = Math.min(HISTORY_MAX, Math.max(HISTORY_MIN, Math.round(Number(msg.days) || HISTORY_DEFAULT)));
    chrome.storage.local.set({ historyDays: n }).then(() => sendResponse({ ok: true, days: n }));
    return true;
  }
  if (msg?.type === "setFrequency") {
    chrome.storage.local.set({ frequency: msg.frequency }).then(() => schedule(true)).then(() => sendResponse({ ok: true }));
    return true;
  }
});

function waitForOffers(tabId, timeoutMs = 90000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      offerWaiters.delete(tabId);
      resolve(null);
    }, timeoutMs);
    offerWaiters.set(tabId, (parsed) => {
      clearTimeout(t);
      offerWaiters.delete(tabId);
      resolve(parsed);
    });
  });
}

// ---------- the check ----------
let running = null;
async function runCheck({ silent }) {
  if (running) return running;
  // Chrome stops an idle extension service worker after ~30s. Calling an extension
  // API every 20s keeps it alive while we wait for Costco pages to load.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  const timeout = new Promise((r) => setTimeout(() => r({ error: "timeout" }), STALE_MS - 30_000));
  running = Promise.race([doCheck(silent), timeout])
    .then(async (res) => {
      if (res?.error === "timeout") {
        await chrome.storage.local.set({ status: { state: "error", message: "Check took too long. Try again.", at: new Date().toISOString() } });
      }
      await chrome.storage.local.set({ lastRunAt: new Date().toISOString() });
      return res;
    })
    .finally(() => {
      clearInterval(keepAlive);
      running = null;
    });
  return running;
}

async function doCheck(silent) {
  const status = (s) => chrome.storage.local.set({ status: { ...s, at: new Date().toISOString() } });
  await status({ state: "running" });
  let tab;
  try {
    tab = await chrome.tabs.create({ url: SAVINGS_URL, active: false });
    const offerSet = await waitForOffers(tab.id);
    if (!offerSet || !offerSet.offers.length) {
      await status({ state: "error", message: "Couldn't read the Warehouse Savings page. Costco may have changed it." });
      return { error: "no_offers" };
    }

    // Costco refreshes the sign-in token on account pages, so read receipts from there.
    await chrome.tabs.update(tab.id, { url: ORDERS_URL });
    await waitForLoad(tab.id);
    const historyDays = await getHistoryDays();
    const res = await fetchReceiptsRange(tab.id, historyDays + 5);
    if (res?.error === "no_token" || res?.error === "http_401") {
      await status({ state: "login", message: `Costco didn't accept the sign-in (${res.error}). Open costco.com → Orders & Purchases once, then Check now. ${res.detail || ""}` });
      if (!silent) notify("login", "Price Adjust Helper", "Open costco.com → Orders & Purchases so I can read your receipts.");
      return res;
    }
    if (res?.error) {
      await status({ state: "error", message: `Receipt API error: ${res.error} ${res.detail || ""} (page: ${res.page || "?"})` });
      return res;
    }

    const matches = findAdjustments(res.receipts, offerSet, today(), { historyDays });
    const { notified = [] } = await chrome.storage.local.get("notified");
    const fresh = matches.filter((m) => !notified.includes(m.key));
    await chrome.storage.local.set({
      matches,
      receiptCount: res.receipts.length,
      notified: [...new Set([...notified, ...matches.map((m) => m.key)])].slice(-500),
    });
    await status({ state: "ok" });
    setBadge(matches);

    if (fresh.length && !silent) {
      const sum = (arr) => arr.reduce((a, m) => a + m.refund, 0);
      const adj = fresh.filter((m) => m.type === "adjust");
      const reb = fresh.filter((m) => m.type === "rebuy");
      const title = adj.length
        ? `$${sum(adj).toFixed(2)} in Costco price adjustments`
        : `${reb.length} older purchase${reb.length === 1 ? "" : "s"} on sale now`;
      const lines = fresh
        .slice(0, 3)
        .map((m) => `${m.type === "rebuy" ? "[older] " : ""}${m.offerTitle || m.description}: $${m.refund.toFixed(2)} (${m.daysLeft}d left)`);
      notify("matches", title, lines.join("\n"));
    }
    return { matches };
  } catch (e) {
    await status({ state: "error", message: String(e?.message || e) });
    return { error: String(e?.message || e) };
  } finally {
    if (tab?.id) chrome.tabs.remove(tab.id).catch(() => {});
  }
}

function setBadge(matches) {
  chrome.action.setBadgeBackgroundColor({ color: "#0a7d32" });
  chrome.action.setBadgeText({ text: matches.length ? String(matches.length) : "" });
}

function notify(id, title, message) {
  chrome.notifications.create(id + Date.now(), {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title,
    message,
  });
}
chrome.notifications.onClicked.addListener(() => chrome.action.openPopup?.().catch(() => {}));
