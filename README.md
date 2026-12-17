# Keeetjersey

Live store: https://keeetjersey.vercel.app (pre-orders)

An online jersey store: customers browse jerseys, pick a size, add their own name and number, and order with delivery anywhere in Nigeria or pickup. They pay online with Paystack, by bank transfer, or on delivery. You manage orders, stock and settings from a dashboard.

No dependencies: it only needs [Node.js](https://nodejs.org) 18 or newer.

## Run it on your computer

```
node server.js
```

- Store: http://localhost:3000
- Dashboard: http://localhost:3000/admin

On first run a temporary admin password is saved in `data/first-admin-password.txt`. Sign in with it and you'll be asked to choose your own (at least 12 characters). The file is deleted when you do.
You can instead set the password with the `ADMIN_PASSWORD` environment variable. It is applied once for each new value, so a later change under **My account** sticks. To reset a forgotten password, set `ADMIN_PASSWORD` to a new value and restart.

The store starts with 8 sample jerseys so you can see how it looks. Edit or delete them under **Products**.

## First things to set up (dashboard)

1. **Settings › Store details**: name, WhatsApp, phone, email, Instagram.
2. **Settings › Payments** (switch on any or all):
   - **Paystack**: paste your secret key (Paystack dashboard › Settings › API Keys & Webhooks). Start with the `sk_test_…` key and pay with Paystack's test cards, then switch to `sk_live_…`. In the same Paystack page, set the **Webhook URL** to `https://your-domain/api/paystack/webhook` so payments are confirmed even if the customer closes the page. Online payment only shows to customers once a key is saved.
   - **Bank transfer**: enter bank, account number and name. Customers see them after ordering and use their order number as the description. You mark the order **Paid** when the money arrives.
   - **Pay on delivery**: customers pay when it arrives or at pickup. Choose which states allow it under **Delivery**.
3. **Settings › Jerseys**: the name & number printing fee, the longest name allowed, the low-stock warning level, and the categories shown as filters.
4. **Settings › Order emails**: your email server details (Gmail needs an *app password*). Then customers get a confirmation and updates, and you get an email for every new order. Press **Send a test email** to check.
5. **Delivery**: pickup address, delivery time, a fee for each state, which states you deliver to and where pay on delivery is allowed.

## How orders work

| Status | Meaning | Customer sees |
|---|---|---|
| New | Just placed | Order received |
| Confirmed | Payment received or you've accepted it | Confirmed |
| Being prepared | Printing / packing | Being prepared |
| Sent / ready | Out for delivery, or ready for pickup | On its way / Ready for pickup |
| Delivered | Done | Delivered / Collected |
| Cancelled | Stock goes back on sale | Cancelled |

- **Stock** is taken when an order is placed, so two people can't buy the last shirt. Cancelling an order puts it back. Sizes with no stock can't be chosen.
- **Paystack orders** are confirmed automatically when payment succeeds. If a customer doesn't finish paying within 60 minutes, the order is cancelled and the stock released. If they pay after that, the order comes back if the stock is still there; otherwise it's flagged **Check** so you can refund them.
- **Bank transfer orders** wait as **Awaiting transfer**. Setting Payment to **Paid** confirms the order.
- Open any order to change its status, add delivery or rider details, send the customer a message, and keep private notes. Ticking "Email the customer" sends them the update. There's a WhatsApp link to message them directly.
- **Download as spreadsheet (CSV)** under Orders exports every order.
- Customers track orders at `/order.html` with their order number and their email or phone number, or from the link in their emails.
- Prices are always worked out on the server, so nobody can change a price in their browser.

## Put it online

The simplest is any host that keeps one Node server running (Render, Railway, a VPS): run `node server.js`, set `PORT` if needed. Data is kept in `data/db.json`, so make sure that folder is on a persistent disk and backed up.

For **Vercel** (or to keep data in a proper database), use **Supabase**:

1. Create a free Supabase project. In **SQL Editor** run:

   ```sql
   create table public.records (
     collection text not null,
     id         text not null,
     data       jsonb not null,
     updated_at timestamptz not null default now(),
     primary key (collection, id)
   );
   alter table public.records enable row level security;
   grant select, insert, update, delete on table public.records to service_role;
   ```

2. In your host's environment variables set:

   | Variable | Value |
   |---|---|
   | `SUPABASE_URL` | Project URL (Supabase › Project Settings › API) |
   | `SUPABASE_SERVICE_KEY` | The secret / service_role key (never put it in the website's files) |
   | `ADMIN_PASSWORD` | Your dashboard password (required on Vercel) |
   | `PAYSTACK_SECRET_KEY` | Optional: set it here instead of in the dashboard |
   | `SITE_URL` | Optional: e.g. `https://keeetjersey.com`, used in emails and Paystack return links |
   | `SESSION_SECRET` | Optional: any long random text |

3. Deploy. `vercel.json` sends `/api/...` to the server and serves the pages from `public/`.

## Good to know

- Product photos are shrunk in the browser to about 1000px before upload and saved with the product, up to 5 per jersey.
- One dashboard login (no separate staff accounts yet). Five wrong passwords lock sign-in for 15 minutes.
- Files: `server.js` (all the store logic), `lib/` (storage, email, starting settings), `public/` (store pages), `public/admin/` (dashboard).
