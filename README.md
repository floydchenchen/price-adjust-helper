# Price Adjust Helper for Costco

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/pioinopkeiepfcghcmjiemheknjghmpf)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

A Chrome extension that checks your **Costco warehouse receipts** against the current
**Warehouse Savings** coupons and tells you what you can get money back on.

Costco gives you the difference if an item's price drops within 30 days of purchase.
Most people never notice, because the drop shows up in next month's coupon book.
This extension notices for you.

**👉 [Install from the Chrome Web Store](https://chromewebstore.google.com/detail/pioinopkeiepfcghcmjiemheknjghmpf)** — free, no account, nothing leaves your browser.

![The extension found a $10 drop; Costco refunded $10.63](docs/real-result.png)

*First real run: a $10 drop on something bought 3 weeks earlier. The membership counter refunded $10.63 — the tax on the $10 comes back too.*

## How to use

### 1. Install

1. Open the [Chrome Web Store page](https://chromewebstore.google.com/detail/pioinopkeiepfcghcmjiemheknjghmpf) and click **Add to Chrome**.
2. Pin it: click the puzzle icon 🧩 in the toolbar → pin **Price Adjust Helper for Costco**.

### 2. Sign in to costco.com

Sign in at [costco.com](https://www.costco.com) in the same Chrome. The extension uses that
sign-in to read your receipts. It never sees your password.

### 3. Run the first check

Click the extension icon → **Check now**. It takes about 20–60 seconds:

```
 Warehouse Savings page ──► coupons: item # → $ off, valid dates
        │
 your receipts (last year, or the length you set)
        │
        ▼
 match by item # ──► "Qunol Turmeric, item 1812167: $10 back, 10 days left"
```

A tab opens in the background while it reads the pages, then closes by itself.

### 4. Read the results

![popup](docs/popup-v1.1.png)

For each item you can claim, you see:

| | |
|---|---|
| Product name + photo | from the Warehouse Savings page |
| "On receipt as …" | the short name printed on your receipt |
| Item number | what you tell the membership counter |
| Amount | how much you can get back (discount × quantity) |
| Days left / deadline | 30 days from purchase, or the end of the promotion — whichever is first |
| `coupon missed` tag | you bought it **during** the sale but the instant savings didn't ring up |

Results come in two groups:

| Group | When you bought it | What you can do |
|---|---|---|
| **Price adjustment** | last 30 days | Ask the membership counter for the difference. This is Costco's price adjustment policy. |
| **Older purchases on sale now** | more than 30 days ago, up to your history setting | No price adjustment. Some members buy a new one at the sale price and return the old one with the original purchase. That is Costco's return policy and Costco's call — electronics and major appliances have a 90-day limit, some items can't be returned, and frequent returns can be flagged. |

Items you already returned are left out.

Nothing to claim? You'll see *"Nothing to adjust right now."*

### 5. Get your money back

1. Go to the **membership counter** (not the registers) at any US Costco before the deadline.
2. Say *"I'd like a price adjustment"* and show your membership card. No receipt needed —
   they look up the purchase. **Copy list** in the popup gives you the item numbers and dates.
3. The difference (plus the tax on it) goes back to your original payment method.

### 6. Choose how far back to look

At the bottom of the popup, **Look back [365] days of receipts** sets how much history is
checked: 1 year by default, anything from 30 days to 3 years. The change applies on the next check.

### 7. Let it run

The extension checks again on its own — **Weekly** by default. Change it in the dropdown at
the bottom of the popup (**Daily / Weekly / Off**). When it finds something new you get a
notification, and the icon shows a badge with the number of items.

## FAQ

**Is it safe? Does it see my password?**
No. It runs only on `costco.com` and uses the session you're already signed into. Results are
stored in your browser (`chrome.storage.local`). There is no server, no analytics, and the code
is all here. See [PRIVACY.md](PRIVACY.md).

**It says "sign in to costco.com".**
Open costco.com → **Orders & Purchases** once, then click **Check now** again.

**Does it check online orders?**
Not yet — warehouse purchases only. For online orders Costco has a price adjustment form on
costco.com. Online support is on the roadmap.

**Canada / other countries?**
US costco.com only for now.

**Will Costco always give me the adjustment?**
Costco decides. The extension only tells you what to ask about. Prices can differ in AK, HI, PR
and Business Centers.

## Privacy

- Runs only on `costco.com` and Costco's receipts API, using your existing sign-in.
- Receipts and results stay in `chrome.storage.local` on your computer.
- No servers, no analytics, no tracking.
- Permissions: `storage`, `alarms`, `notifications` — nothing else.

Full policy: [PRIVACY.md](PRIVACY.md)

## For developers

### Run from source

1. Clone this repo.
2. Open `chrome://extensions`, turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.

### How it works

| File | Job |
|---|---|
| `src/content.js` | On costco.com: sends the Warehouse Savings page text and photos to the background; on the Orders page, waits for a fresh sign-in token and fetches receipts from Costco's receipts API. |
| `src/parse-offers.js` | Turns the savings page text into `{itemNumbers, name, title, discount, price, channel, validFrom, validTo}` and attaches photos. Pure function. |
| `src/match.js` | Receipts × offers → results, typed `adjust` (≤ 30 days) or `rebuy` (older); skips coupons already applied and items returned later. Pure function. |
| `src/background.js` | Schedules checks, drives the background tab (Savings page → Orders page), stores results, badge and notifications. |
| `popup.html/js` | The list, total, "Check now", "Copy list", schedule setting. |

When Costco changes their page, `parse-offers.js` is the file to fix. Add the new page
text to `test/fixtures/` and run:

```
npm test
```

## Roadmap

- [x] Chrome Web Store release (v1.0.0)
- [x] Older purchases (past 30 days) and a history-length setting (v1.1.0)
- [ ] Online orders vs. current costco.com prices (+ pre-fill the online adjustment form)
- [ ] Firefox build

Issues and PRs welcome.

## Credits

Receipt API request based on
[harrykhh/Costco-Receipt-Downloader](https://github.com/harrykhh/Costco-Receipt-Downloader) (MIT).

## Disclaimer

Unofficial. "Costco" is a trademark of Costco Wholesale Corporation, used here only to name the site this works with. Not affiliated with, endorsed by, or connected to Costco Wholesale Corporation.
