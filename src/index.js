import express from "express";
import helmet from "helmet";
import morgan from "morgan";

import { LightspeedClient } from "./lightspeed.js";
import { normalizeTo7Digits, isValid7Digits } from "./normalize.js";

const app = express();
app.use(helmet());
app.use(express.json({ limit: "1mb" }));
app.use(morgan("combined"));

const PORT = parseInt(process.env.PORT || "3000", 10);
const BRIDGE_SECRET = process.env.BRIDGE_SECRET || "";
const LS_DOMAIN_PREFIX = process.env.LS_DOMAIN_PREFIX || "";
const LS_TOKEN = process.env.LS_TOKEN || "";

function requireSecret(req, res, next) {
  // Simple shared-secret auth from Woo -> Bridge
  const got = req.header("x-bridge-secret") || "";
  if (!BRIDGE_SECRET || got !== BRIDGE_SECRET) {
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }
  next();
}

function mustHaveLightspeed() {
  return new LightspeedClient({ domainPrefix: LS_DOMAIN_PREFIX, token: LS_TOKEN });
}

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "vt-lightspeed-loyalty-bridge" });
});

/**
 * GET /balance?phone=6160787
 * Returns loyalty dollars from Lightspeed customer.
 */
app.get("/balance", requireSecret, async (req, res) => {
  try {
    const phone7 = normalizeTo7Digits(req.query.phone || "");
    if (!isValid7Digits(phone7)) {
      return res.status(400).json({ ok: false, error: "invalid_phone", phone7 });
    }

    const ls = mustHaveLightspeed();

    const search = await ls.searchCustomersByPhone(phone7);
    const items = search?.data?.items || search?.data || search?.items || [];
    const customer = Array.isArray(items) ? items[0] : null;

    if (!customer?.id) {
      return res.status(404).json({ ok: false, error: "customer_not_found", phone7 });
    }

    const full = await ls.getCustomer(customer.id);

    // loyalty_balance is referenced in loyalty docs for X-Series. :contentReference[oaicite:9]{index=9}
    const loyaltyBalance =
      full?.data?.loyalty_balance ??
      full?.loyalty_balance ??
      customer?.loyalty_balance ??
      0;

    res.json({
      ok: true,
      phone7,
      customer_id: customer.id,
      loyalty_balance: Number(loyaltyBalance) || 0
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.message || e) });
  }
});

/**
 * POST /order-completed
 * Body: { wc_order_id, phone, completed_at_iso, total }
 *
 * Phase 1 (earn-only): find customer by phone, then find the Lightspeed sale created by the Woo app
 * by scanning sales for that customer in a time window and looking for note "Order {wc_order_id}".
 *
 * We DO NOT mutate the sale yet; we report the matching sale_id and whether it already has customer_id.
 */
app.post("/order-completed", requireSecret, async (req, res) => {
  try {
    const { wc_order_id, phone, completed_at_iso, total } = req.body || {};

    const phone7 = normalizeTo7Digits(phone || "");
    if (!isValid7Digits(phone7)) {
      return res.status(400).json({ ok: false, error: "invalid_phone", phone7 });
    }
    const orderId = String(wc_order_id || "").trim();
    if (!orderId) {
      return res.status(400).json({ ok: false, error: "missing_wc_order_id" });
    }

    const ls = mustHaveLightspeed();

    // 1) Find customer by phone
    const search = await ls.searchCustomersByPhone(phone7);
    const items = search?.data?.items || search?.data || search?.items || [];
    const customer = Array.isArray(items) ? items[0] : null;

    if (!customer?.id) {
      return res.status(404).json({ ok: false, error: "customer_not_found", phone7 });
    }

    const customerId = customer.id;

    // 2) Search sales by time window (completed_at +/- 2 days) for this customer,
    // then inspect each sale's note for "Order {wc_order_id}".
    const completedAt = completed_at_iso ? new Date(completed_at_iso) : new Date();
    const from = new Date(completedAt.getTime() - 2 * 24 * 60 * 60 * 1000);
    const to = new Date(completedAt.getTime() + 2 * 24 * 60 * 60 * 1000);

    const dateFrom = from.toISOString();
    const dateTo = to.toISOString();

    // Search sales via /search supports date_from/date_to/customer_id. :contentReference[oaicite:10]{index=10}
    const salesSearch = await ls.searchSales({
      dateFrom,
      dateTo,
      customerId,
      pageSize: 200,
      offset: 0
    });

    const saleItems = salesSearch?.data?.items || salesSearch?.data || salesSearch?.items || [];
    const saleIds = Array.isArray(saleItems)
      ? saleItems.map(s => s.id).filter(Boolean)
      : [];

    const wantNeedle = `Order ${orderId}`;

    let matched = null;

    for (const saleId of saleIds) {
      const sale = await ls.getSale(saleId);
      const note = sale?.data?.note ?? sale?.note ?? "";
      if (typeof note === "string" && note.includes(wantNeedle)) {
        matched = sale;
        break;
      }
    }

    if (!matched) {
      return res.status(404).json({
        ok: false,
        error: "sale_not_found_yet",
        hint: "Woo→Lightspeed sync may be delayed; retry later",
        phone7,
        customer_id: customerId,
        looked_for_note: wantNeedle,
        date_from: dateFrom,
        date_to: dateTo,
        sales_checked: saleIds.length
      });
    }

    const saleId = matched?.data?.id ?? matched?.id;
    const saleCustomerId = matched?.data?.customer_id ?? matched?.customer_id ?? null;
    const saleTotal = matched?.data?.total_price ?? matched?.total_price ?? null;

    res.json({
      ok: true,
      phone7,
      customer_id: customerId,
      wc_order_id: orderId,
      lightspeed_sale_id: saleId,
      sale_customer_id: saleCustomerId,
      sale_total: saleTotal,
      note_contains: wantNeedle,
      message:
        "Phase 1: sale matched. Next step is to ensure sale has customer_id if needed (we can enable that once you confirm fields)."
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.message || e) });
  }
});

app.listen(PORT, () => {
  console.log(`VT Lightspeed Loyalty Bridge listening on :${PORT}`);
});
