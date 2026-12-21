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
      const tick = () => {
        // Scroll so lazy tiles render.
        window.scrollTo(0, document.body.scrollHeight);
        const n = (document.body.innerText.match(/\nItem\s+\d/g) || []).length;
        stable = n > 0 && n === last ? stable + 1 : 0;
        last = n;
        if (stable >= 3 || Date.now() - start > timeoutMs) {
          window.scrollTo(0, 0);
          resolve(document.body.innerText);
        } else setTimeout(tick, 1000);
      };
      tick();
    });
  }

  if (SAVINGS_PATH.test(location.pathname)) {
    waitForOffers().then((text) => {
      chrome.runtime.sendMessage({ type: "offersText", text, url: location.href }).catch(() => {});
    });
  }

  const RECEIPTS_QUERY = `query receipts($startDate: String!, $endDate: String!) {
    receipts(startDate: $startDate, endDate: $endDate) {
      warehouseName warehouseShortName warehouseNumber documentType transactionDateTime
      transactionDate transactionType transactionBarcode total totalItemCount instantSavings
      itemArray { itemNumber itemDescription01 itemDescription02 itemIdentifier unit amount }
    }
  }`.replace(/\s+/g, " ");

  async function fetchReceipts(startDate, endDate) {
    const token = localStorage.idToken;
    if (!token) return { error: "not_logged_in" };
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
    if (res.status === 401 || res.status === 403) return { error: "not_logged_in" };
    if (!res.ok) return { error: `http_${res.status}` };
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
