# Privacy Policy — Price Adjust Helper for Costco

Last updated: December 25, 2026

Price Adjust Helper for Costco ("the extension") is an open-source Chrome extension
made by Floyd Chen. It is not affiliated with Costco Wholesale Corporation.

## What the extension reads

When it runs a check, the extension reads two things on costco.com, in your own
browser, using the costco.com session you are already signed in to:

1. **The Warehouse Savings page** — public coupon information: product names,
   item numbers, discount amounts, photos and valid dates.
2. **Your Costco warehouse receipts for the period you choose** (1 year by default;
   you can set anywhere from 30 days to 3 years in the popup) — date, warehouse,
   item numbers, item descriptions, quantities and amounts paid. It requests these
   from Costco's own receipts service, the same way the costco.com Orders &
   Purchases page does.

The extension never sees, asks for or stores your Costco password.

## What it stores

It stores, only in your browser's local extension storage (`chrome.storage.local`):

- the current coupon list,
- the list of items it found for a price adjustment (name, item number, purchase
  date, amount paid, possible refund, deadline),
- the number of receipts checked, the time of the last check, and your schedule and history-length settings.

It does **not** keep a copy of your full receipts.

## What it shares

**Nothing.** The extension has no server. It does not send your data to the
developer or to any third party. It has no analytics, ads or tracking. The only
network requests it makes go to costco.com and Costco's receipts service
(ecom-api.costco.com), and to Costco's image server to show product photos.

## Deleting your data

Remove the extension from Chrome (chrome://extensions → Remove). This deletes
everything it stored.

## Contact

Questions: open an issue on the project's GitHub page.
