# Price Adjust Helper for Costco

A Chrome extension that checks your **Costco warehouse receipts** against the current
**Warehouse Savings** coupons and tells you what you can get money back on.

Costco gives you the difference if an item's price drops within 30 days of purchase.
Most people never notice, because the drop happens in next month's coupon book.
This extension notices for you.

```
 every week (or day)
        │
        ▼
 Warehouse Savings page ──► coupons: item # → $ off, valid dates
        │
 your receipts (last 30 days, via your own logged-in costco.com session)
        │
        ▼
 match by item # ──► "Dyson V10, item 6264351: $150 back, 14 days left"
        │
        ▼
 badge + notification ──► you go to the membership counter
```

![popup](docs/popup.png)

## What it does

- Reads this month's [Warehouse Savings](https://www.costco.com/o/-/warehouse-savings).
- Reads your warehouse receipts from the last 30 days.
- Finds items you paid full price for that now have a coupon — including ones bought
  **during** the promotion where the coupon didn't ring up.
- Skips items that already got the instant savings, returns, and online-only offers.
- Shows how much, and the last day to ask (30 days from purchase, or the end of the
  promotion, whichever is first).
- Checks automatically (daily / weekly / off) and sends a notification when it finds something new.

It **does not** submit anything. You ask for the adjustment yourself.

## Install (developer mode)

1. Download or clone this repo.
2. Open `chrome://extensions`, turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.
4. Sign in at [costco.com](https://www.costco.com) in the same Chrome.
5. Click the extension icon → **Check now**.

## Privacy

- Runs only on `costco.com`, using your existing sign-in. It never sees your password.
- Receipts and results stay in `chrome.storage.local` on your computer.
- No servers, no analytics, no tracking.

Full policy: [PRIVACY.md](PRIVACY.md)

## How it works

| File | Job |
|---|---|
| `src/content.js` | On costco.com: sends the Warehouse Savings page text to the background; fetches receipts from Costco's receipts API with your session tokens. |
| `src/parse-offers.js` | Turns the savings page text into `{itemNumbers, discount, price, channel, validFrom, validTo}`. Pure function. |
| `src/match.js` | Receipts × offers → adjustments. Pure function. |
| `src/background.js` | Schedules checks, opens the savings page in a background tab, stores results, badge and notifications. |
| `popup.html/js` | The list, total, "Check now", "Copy list", schedule setting. |

When Costco changes their page, `parse-offers.js` is the file to fix. Add the new page
text to `test/fixtures/` and run:

```
npm test
```

## Limits (v0.1)

- US costco.com, warehouse purchases only. Online orders are not checked yet.
- Uses the national coupon list. Prices can differ in AK, HI, PR and Business Centers.
- Costco decides every adjustment. This tool only tells you what to ask about.

## Roadmap

- [ ] Online orders vs. current costco.com prices (+ pre-fill the online adjustment form)
- [ ] Firefox build
- [x] Chrome Web Store package (v1.0.0)

## Credits

Receipt API request based on
[harrykhh/Costco-Receipt-Downloader](https://github.com/harrykhh/Costco-Receipt-Downloader) (MIT).

## Disclaimer

Unofficial. "Costco" is a trademark of Costco Wholesale Corporation, used here only to name the site this works with. Not affiliated with, endorsed by, or connected to Costco Wholesale Corporation.
