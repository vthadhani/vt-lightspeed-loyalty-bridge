const jsonHeaders = {
  "accept": "application/json",
  "content-type": "application/json"
};

export class LightspeedClient {
  constructor({ domainPrefix, token }) {
    if (!domainPrefix) throw new Error("Missing LS_DOMAIN_PREFIX");
    if (!token) throw new Error("Missing LS_TOKEN");
    this.base = `https://${domainPrefix}.retail.lightspeed.app/api/2.0`;
    this.token = token;
  }

  async _fetch(path, { method = "GET", body = undefined, query = undefined } = {}) {
    const url = new URL(this.base + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && String(v).length > 0) {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const res = await fetch(url, {
      method,
      headers: {
        ...jsonHeaders,
        "authorization": `Bearer ${this.token}`
      },
      body: body ? JSON.stringify(body) : undefined
    });

    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }

    if (!res.ok) {
      const msg = typeof data === "object" ? JSON.stringify(data) : String(data);
      throw new Error(`Lightspeed ${method} ${url.pathname} failed (${res.status}): ${msg}`);
    }
    return data;
  }

  // Search endpoint: /api/2.0/search?type=customers&phone=6160787
  // Search supports customer attributes phone/mobile/email/etc. :contentReference[oaicite:6]{index=6}
  async searchCustomersByPhone(phone7) {
    return this._fetch("/search", {
      query: { type: "customers", phone: phone7, page_size: 50, offset: 0 }
    });
  }

  async getCustomer(customerId) {
    return this._fetch(`/customers/${encodeURIComponent(customerId)}`);
  }

  // List sales is /api/2.0/sales. :contentReference[oaicite:7]{index=7}
  async listSales({ page = 1, pageSize = 100, since = undefined, until = undefined } = {}) {
    // NOTE: list endpoint pagination uses page/page_size (typical). If your account behaves differently,
    // we can switch to /search?type=sales&date_from/date_to.
    return this._fetch("/sales", {
      query: {
        page,
        page_size: pageSize,
        since,
        until
      }
    });
  }

  // Search sales (recommended) using /search: supports date_from/date_to/customer_id, etc. :contentReference[oaicite:8]{index=8}
  async searchSales({ dateFrom, dateTo, customerId, status = undefined, state = undefined, pageSize = 100, offset = 0 } = {}) {
    return this._fetch("/search", {
      query: {
        type: "sales",
        date_from: dateFrom,
        date_to: dateTo,
        customer_id: customerId,
        status,
        state,
        page_size: pageSize,
        offset
      }
    });
  }

  async getSale(saleId) {
    return this._fetch(`/sales/${encodeURIComponent(saleId)}`);
  }

  // Update sale: API supports updating sale resources via /api/2.0/sales/{id} (PUT) in many cases.
  // We'll keep this as a no-op placeholder in Phase 1 and only "verify/link" by reporting.
  // If you want, in Phase 1b we can write customer_id onto the sale if missing.
  async updateSale(saleId, patch) {
    return this._fetch(`/sales/${encodeURIComponent(saleId)}`, {
      method: "PUT",
      body: patch
    });
  }
}
