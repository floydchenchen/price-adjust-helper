// Runs on www.costco.com pages, in the member's own logged-in session.
// 1. On the Warehouse Savings page: send the rendered page text to the background.
// 2. On request: fetch the member's warehouse receipts with Costco's own API,
//    using the tokens the Costco site keeps in localStorage.
//    (Endpoint and query follow harrykhh/Costco-Receipt-Downloader, MIT.)

(() => {
  const SAVINGS_PATH = /warehouse-savings/i;

  function waitForOffers(timeoutMs = 45000) {
    return new Promise((resolve) => {
      const start = Date.now();
      let last = -1;
      let stable = 0;
      let y = 0;
      const tick = () => {
        // Scroll down one screen at a time so lazy tiles and photos load.
        y += Math.round(window.innerHeight * 0.9);
        window.scrollTo(0, y);
        const atBottom = y >= document.body.scrollHeight - window.innerHeight;
        const n = (document.body.innerText.match(/\nItem\s+\d/g) || []).length;
        stable = atBottom && n > 0 && n === last ? stable + 1 : 0;
        last = n;
        if (stable >= 2 || Date.now() - start > timeoutMs) {
          window.scrollTo(0, 0);
          resolve(document.body.innerText);
        } else setTimeout(tick, 400);
      };
      tick();
    });
  }

  if (SAVINGS_PATH.test(location.pathname)) {
    waitForOffers().then((text) => {
      // Product photos: each tile's <img alt> is the product title.
      const firstUrl = (srcset) => (srcset || "").split(",")[0].trim().split(/\s+/)[0];
      const images = [...document.images]
        .map((img) => {
          const cands = [
            img.currentSrc,
            img.src,
            img.getAttribute("data-src"),
            firstUrl(img.getAttribute("srcset")),
            firstUrl(img.getAttribute("data-srcset")),
            firstUrl(img.closest("picture")?.querySelector("source")?.getAttribute("srcset")),
          ];
          return { alt: (img.alt || "").trim(), src: cands.find((s) => s && /^https:/.test(s)) || "" };
        })
        .filter((i) => i.alt && i.src);
      chrome.runtime.sendMessage({ type: "offersText", text, images, url: location.href }).catch(() => {});
    });
  }

  const RECEIPTS_QUERY = `query receipts($startDate: String!, $endDate: String!) {
    receipts(startDate: $startDate, endDate: $endDate) {
      warehouseName warehouseShortName warehouseNumber documentType transactionDateTime
      transactionDate transactionType transactionBarcode total totalItemCount instantSavings
      itemArray { itemNumber itemDescription01 itemDescription02 itemIdentifier unit amount }
    }
  }`.replace(/\s+/g, " ");

  // Seconds until the JWT expires (negative = expired), or null if unreadable.
  function tokenTTL(token) {
    try {
      const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(atob(b64)).exp - Date.now() / 1000;
    } catch {
      return null;
    }
  }

  // The Costco site refreshes idToken on account pages. Wait for a fresh one.
  async function freshToken(waitMs = 25000) {
    const until = Date.now() + waitMs;
    for (;;) {
      const t = localStorage.idToken;
      const ttl = t ? tokenTTL(t) : null;
      if (t && (ttl == null || ttl > 60)) return { token: t };
      if (Date.now() > until) return { error: t ? "token_expired" : "no_token" };
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  async function fetchReceipts(startDate, endDate) {
    const tk = await freshToken();
    if (tk.error) return { error: tk.error, page: location.href };
    const token = tk.token;
    const res = await fetch("https://ecom-api.costco.com/ebusiness/order/v1/orders/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json-patch+json",
        "Costco.Env": "ecom",
        "Costco.Service": "restOrders",
        "Costco-X-Wcs-Clientid": localStorage.clientID || "",
        "Client-Identifier": "481b1aec-aa3b-454b-b81b-48187e28f205",
        "Costco-X-Authorization": "Bearer " + token,
      },
      body: JSON.stringify({ query: RECEIPTS_QUERY, variables: { startDate, endDate } }),
    });
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 160);
      return { error: `http_${res.status}`, detail: body };
    }
    const json = await res.json();
    if (json.errors?.length) return { error: json.errors[0].message || "graphql_error" };
    return { receipts: json.data?.receipts || [] };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "fetchReceipts") {
      fetchReceipts(msg.startDate, msg.endDate)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: String(e?.message || e) }));
      return true; // async
    }
  });
})();
