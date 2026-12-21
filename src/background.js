import { parseOffers } from "./parse-offers.js";
import { findAdjustments } from "./match.js";

const SAVINGS_URL = "https://www.costco.com/o/-/warehouse-savings";
const ALARM = "costco-check";
const DAY_MIN = 24 * 60;

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD local
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toLocaleDateString("en-CA");

// ---------- schedule ----------
async function schedule() {
  const { frequency = "weekly" } = await chrome.storage.local.get("frequency");
  await chrome.alarms.clear(ALARM);
  if (frequency === "off") return;
  const period = frequency === "daily" ? DAY_MIN : 7 * DAY_MIN;
  chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: period });
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener((a) => a.name === ALARM && runCheck({ silent: false }));

// ---------- offers arrive from the content script ----------
const offerWaiters = new Map(); // tabId -> resolve
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "offersText") {
    const parsed = parseOffers(msg.text);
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
  if (msg?.type === "setFrequency") {
    chrome.storage.local.set({ frequency: msg.frequency }).then(schedule).then(() => sendResponse({ ok: true }));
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
  running = doCheck(silent).finally(() => (running = null));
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

    const res = await chrome.tabs.sendMessage(tab.id, {
      type: "fetchReceipts",
      startDate: daysAgo(35),
      endDate: today(),
    });
    if (res?.error === "not_logged_in") {
      await status({ state: "login", message: "Sign in to costco.com in this browser, then check again." });
      notify("login", "Costco Price Adjuster", "Sign in to costco.com so I can read your receipts.");
      return res;
    }
    if (res?.error) {
      await status({ state: "error", message: `Receipt API error: ${res.error}` });
      return res;
    }

    const matches = findAdjustments(res.receipts, offerSet, today());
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
      const total = fresh.reduce((a, m) => a + m.refund, 0);
      notify(
        "matches",
        `$${total.toFixed(2)} in Costco price adjustments`,
        fresh.slice(0, 3).map((m) => `${m.description}: $${m.refund.toFixed(2)} (${m.daysLeft}d left)`).join("\n")
      );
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
