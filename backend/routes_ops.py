import re
import secrets
import urllib.parse
from datetime import date, timedelta
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field
from core import db, need, any_staff, patient_only, Ctx, TenantCollection, today, iso, now, next_seq, audit, new_id, clean
from pdfs import lab_pdf, invoice_pdf, prescription_pdf

router = APIRouter(prefix="/api")
METHODS = ("cash", "upi", "card", "netbanking", "insurance", "other")


# ---------------- Billing ----------------
async def make_invoice(ctx, patient_id, items, discount=0.0, apply_gst=False, source="manual"):
    p = await ctx.c("patients").get(patient_id, "Patient")
    lines = []
    for it in items:
        qty, rate = float(it.get("qty") or 1), float(it.get("rate") or 0)
        if qty <= 0 or rate < 0:
            raise HTTPException(400, "Invalid item quantity or rate")
        lines.append({"description": it.get("description") or "Service", "category": it.get("category") or "other", "qty": qty, "rate": rate, "amount": round(qty * rate, 2)})
    if not lines:
        raise HTTPException(400, "Add at least one item")
    sub = round(sum(x["amount"] for x in lines), 2)
    discount = min(max(float(discount or 0), 0), sub)
    gp = float(ctx.hospital.get("gst_percent") or 0) if apply_gst else 0
    gst = round((sub - discount) * gp / 100, 2)
    total = round(sub - discount + gst, 2)
    seq = await next_seq(ctx.tid, "invoice")
    return await ctx.c("invoices").insert({"number": f"INV-{seq:06d}", "patient_id": p["id"], "patient_name": p["name"], "uhid": p["uhid"], "mobile": p["mobile"],
                                           "items": lines, "subtotal": sub, "discount": discount, "gst_percent": gp, "gst_amount": gst, "total": total,
                                           "paid": 0, "balance": total, "status": "unpaid", "payments": [], "source": source, "created_by": ctx.user["name"]})


class InvoiceIn(BaseModel):
    patient_id: str
    items: List[dict]
    discount: float = 0
    apply_gst: bool = False


class PaymentIn(BaseModel):
    amount: float = Field(gt=0)
    method: str
    reference: str = ""


@router.get("/invoices")
async def invoices(status: str = "", q: str = "", page: int = 1, ctx: Ctx = Depends(need("billing"))):
    f = {}
    if status:
        f["status"] = status
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        f["$or"] = [{"patient_name": rx}, {"uhid": rx}, {"number": rx}, {"mobile": rx}]
    col = ctx.c("invoices")
    return {"items": await col.find(f, sort=[("created_at", -1)], skip=(page - 1) * 20, limit=20), "total": await col.count(f)}


@router.post("/invoices")
async def add_invoice(body: InvoiceIn, ctx: Ctx = Depends(need("billing"))):
    inv = await make_invoice(ctx, body.patient_id, body.items, body.discount, body.apply_gst)
    await audit(ctx, "create_invoice", "invoice", inv["id"], inv["number"])
    return inv


@router.get("/invoices/{iid}")
async def get_invoice(iid: str, ctx: Ctx = Depends(need("billing"))):
    return await ctx.c("invoices").get(iid, "Invoice")


@router.post("/invoices/{iid}/payments")
async def pay(iid: str, body: PaymentIn, ctx: Ctx = Depends(need("billing"))):
    if body.method not in METHODS:
        raise HTTPException(400, "Invalid payment method")
    inv = await ctx.c("invoices").get(iid, "Invoice")
    amt = round(body.amount, 2)
    if amt > inv["balance"] + 0.001:
        raise HTTPException(400, f"Amount exceeds balance due ({inv['balance']})")
    rec = {"amount": amt, "method": body.method, "reference": body.reference, "date": iso(), "by": ctx.user["name"]}
    paid = round(inv["paid"] + amt, 2)
    bal = round(inv["total"] - paid, 2)
    inv = await ctx.c("invoices").update({"id": iid}, {"paid": paid, "balance": bal, "status": "paid" if bal <= 0 else "partial"}, raw={"$push": {"payments": rec}})
    await ctx.c("payments").insert({"invoice_id": iid, "invoice_number": inv["number"], "patient_name": inv["patient_name"], "amount": amt,
                                    "method": body.method, "reference": body.reference, "date": today(), "by": ctx.user["name"]})
    await audit(ctx, "record_payment", "invoice", iid, f"{amt} {body.method}")
    return inv


@router.get("/invoices/{iid}/pdf")
async def inv_pdf(iid: str, ctx: Ctx = Depends(need("billing"))):
    inv = await ctx.c("invoices").get(iid, "Invoice")
    p = await ctx.c("patients").get(inv["patient_id"], "Patient")
    h = await db.hospitals.find_one({"id": ctx.tid}, {"_id": 0})
    return Response(invoice_pdf(h, inv, p), media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{inv["number"]}.pdf"'})


@router.get("/billing/collections")
async def collections(day: str = "", ctx: Ctx = Depends(need("billing"))):
    items = await ctx.c("payments").find({"date": day or today()}, sort=[("created_at", -1)])
    by = {}
    for x in items:
        by[x["method"]] = round(by.get(x["method"], 0) + x["amount"], 2)
    return {"items": [clean(x) for x in items], "by_method": by, "total": round(sum(by.values()), 2)}


# ---------------- Laboratory ----------------
@router.get("/lab/tests")
async def lab_tests(ctx: Ctx = Depends(need("lab", "consultations", "billing"))):
    return await ctx.c("lab_tests").find({"active": True} if ctx.role != "lab" and ctx.role != "admin" else {}, sort=[("name", 1)])


@router.post("/lab/tests")
async def add_test(body: dict, ctx: Ctx = Depends(need("lab"))):
    if not body.get("name"):
        raise HTTPException(400, "Test name required")
    return await ctx.c("lab_tests").insert({"name": body["name"], "type": body.get("type", "lab"), "category": body.get("category", ""),
                                            "price": float(body.get("price") or 0), "parameters": body.get("parameters") or [], "active": True})


@router.patch("/lab/tests/{tid}")
async def edit_test(tid: str, body: dict, ctx: Ctx = Depends(need("lab"))):
    upd = {k: body[k] for k in ("name", "type", "category", "price", "parameters", "active") if k in body}
    t = await ctx.c("lab_tests").update({"id": tid}, upd)
    if not t:
        raise HTTPException(404, "Test not found")
    return t


@router.get("/lab/orders")
async def lab_orders(status: str = "", ctx: Ctx = Depends(need("lab"))):
    return await ctx.c("lab_orders").find({"status": status} if status else {}, sort=[("created_at", -1)], limit=200)


@router.post("/lab/orders")
async def add_lab_order(body: dict, ctx: Ctx = Depends(need("lab", "consultations"))):
    p = await ctx.c("patients").get(body.get("patient_id", ""), "Patient")
    tests = await ctx.c("lab_tests").find({"id": {"$in": body.get("test_ids") or []}})
    if not tests:
        raise HTTPException(400, "Select at least one test")
    seq = await next_seq(ctx.tid, "lab")
    o = await ctx.c("lab_orders").insert({
        "number": f"L-{seq:05d}", "patient_id": p["id"], "patient_name": p["name"], "uhid": p["uhid"], "doctor_id": "", "doctor_name": body.get("referred_by") or "Self",
        "status": "requested", "sample_id": "",
        "tests": [{"test_id": t["id"], "name": t["name"], "type": t["type"], "price": t.get("price", 0),
                   "results": [{"param": x["param"], "unit": x["unit"], "low": x.get("low"), "high": x.get("high"),
                                "range": f"{x['low']} - {x['high']}" if x.get("low") is not None else "", "value": "", "flag": ""} for x in t["parameters"]]} for t in tests]})
    return o


@router.patch("/lab/orders/{oid}/sample")
async def collect(oid: str, ctx: Ctx = Depends(need("lab"))):
    o = await ctx.c("lab_orders").get(oid, "Lab order")
    if o["status"] != "requested":
        raise HTTPException(400, "Sample already collected")
    seq = await next_seq(ctx.tid, "sample")
    return await ctx.c("lab_orders").update({"id": oid}, {"status": "collected", "sample_id": f"S-{seq:06d}", "collected_at": iso(), "collected_by": ctx.user["name"]})


def flag(v, lo, hi):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return ""
    if lo is not None and x < lo:
        return "LOW"
    if hi is not None and x > hi:
        return "HIGH"
    return ""


@router.put("/lab/orders/{oid}/results")
async def results(oid: str, body: dict, ctx: Ctx = Depends(need("lab"))):
    o = await ctx.c("lab_orders").get(oid, "Lab order")
    if o["status"] not in ("collected", "resulted"):
        raise HTTPException(400, "Collect the sample before entering results" if o["status"] == "requested" else "Report already approved")
    vals = {(t["test_id"], r["param"]): r.get("value", "") for t in body.get("tests", []) for r in t.get("results", [])}
    for t in o["tests"]:
        for r in t["results"]:
            r["value"] = str(vals.get((t["test_id"], r["param"]), r.get("value", "")))
            r["flag"] = flag(r["value"], r.get("low"), r.get("high"))
    return await ctx.c("lab_orders").update({"id": oid}, {"tests": o["tests"], "remarks": body.get("remarks", ""), "status": "resulted", "resulted_by": ctx.user["name"]})


@router.post("/lab/orders/{oid}/approve")
async def approve(oid: str, ctx: Ctx = Depends(need("lab"))):
    o = await ctx.c("lab_orders").get(oid, "Lab order")
    if o["status"] != "resulted":
        raise HTTPException(400, "Enter results before approval")
    o = await ctx.c("lab_orders").update({"id": oid}, {"status": "approved", "approved_at": iso(), "approved_by_name": ctx.user["name"]})
    items = [{"description": t["name"], "category": "laboratory", "qty": 1, "rate": t.get("price", 0)} for t in o["tests"] if t.get("price")]
    if items:
        await make_invoice(ctx, o["patient_id"], items, source=f"lab:{oid}")
    await audit(ctx, "approve_lab_report", "lab_order", oid, o["number"])
    return o


async def lab_pdf_resp(tid, o):
    p = await TenantCollection(db.patients, tid).get(o["patient_id"], "Patient")
    h = await db.hospitals.find_one({"id": tid}, {"_id": 0})
    return Response(lab_pdf(h, o, p), media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="lab-{o["number"]}.pdf"'})


@router.get("/lab/orders/{oid}/pdf")
async def lab_order_pdf(oid: str, ctx: Ctx = Depends(need("lab", "consultations"))):
    o = await ctx.c("lab_orders").get(oid, "Lab order")
    if o["status"] != "approved" and ctx.role != "lab":
        raise HTTPException(400, "Report not approved yet")
    return await lab_pdf_resp(ctx.tid, o)


# ---------------- Pharmacy ----------------
@router.get("/pharmacy/medicines")
async def meds(q: str = "", ctx: Ctx = Depends(need("pharmacy"))):
    f = {}
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        f["$or"] = [{"name": rx}, {"generic": rx}, {"category": rx}]
    return await ctx.c("medicines").find(f, sort=[("name", 1)])


@router.post("/pharmacy/medicines")
async def add_med(body: dict, ctx: Ctx = Depends(need("pharmacy"))):
    if not body.get("name"):
        raise HTTPException(400, "Medicine name required")
    return await ctx.c("medicines").insert({"name": body["name"], "generic": body.get("generic", ""), "category": body.get("category", ""), "form": body.get("form", ""),
                                            "mrp": float(body.get("mrp") or 0), "reorder_level": int(body.get("reorder_level") or 10), "batches": [], "stock": 0, "active": True})


@router.patch("/pharmacy/medicines/{mid}")
async def edit_med(mid: str, body: dict, ctx: Ctx = Depends(need("pharmacy"))):
    upd = {k: body[k] for k in ("name", "generic", "category", "form", "mrp", "reorder_level", "active") if k in body}
    m = await ctx.c("medicines").update({"id": mid}, upd)
    if not m:
        raise HTTPException(404, "Medicine not found")
    return m


@router.get("/pharmacy/suppliers")
async def suppliers(ctx: Ctx = Depends(need("pharmacy"))):
    return await ctx.c("suppliers").find(sort=[("name", 1)])


@router.post("/pharmacy/suppliers")
async def add_supplier(body: dict, ctx: Ctx = Depends(need("pharmacy"))):
    if not body.get("name"):
        raise HTTPException(400, "Supplier name required")
    return await ctx.c("suppliers").insert({k: body.get(k, "") for k in ("name", "contact", "phone", "gstin", "address")})


@router.get("/pharmacy/purchases")
async def purchases(ctx: Ctx = Depends(need("pharmacy"))):
    return await ctx.c("purchases").find(sort=[("created_at", -1)], limit=100)


@router.post("/pharmacy/purchases")
async def add_purchase(body: dict, ctx: Ctx = Depends(need("pharmacy"))):
    sup = await ctx.c("suppliers").get(body.get("supplier_id", ""), "Supplier")
    items = body.get("items") or []
    if not items:
        raise HTTPException(400, "Add at least one item")
    lines = []
    for it in items:
        m = await ctx.c("medicines").get(it.get("medicine_id", ""), "Medicine")
        qty = int(it.get("qty") or 0)
        if qty <= 0 or not it.get("batch") or not it.get("expiry"):
            raise HTTPException(400, "Batch, expiry and quantity are required")
        b = {"batch": it["batch"], "expiry": it["expiry"], "qty": qty, "cost": float(it.get("cost") or 0)}
        await ctx.c("medicines").update({"id": m["id"]}, raw={"$push": {"batches": b}, "$inc": {"stock": qty}})
        lines.append({**b, "medicine_id": m["id"], "name": m["name"]})
    pur = await ctx.c("purchases").insert({"supplier_id": sup["id"], "supplier_name": sup["name"], "invoice_no": body.get("invoice_no", ""), "items": lines,
                                           "total": round(sum(x["qty"] * x["cost"] for x in lines), 2), "by": ctx.user["name"]})
    await audit(ctx, "stock_purchase", "purchase", pur["id"], sup["name"])
    return pur


async def check_stock(ctx, lines):
    need_qty = {}
    for mid, qty in lines:
        need_qty[mid] = need_qty.get(mid, 0) + qty
    t = today()
    for mid, qty in need_qty.items():
        m = await ctx.c("medicines").get(mid, "Medicine")
        usable = sum(b["qty"] for b in m.get("batches", []) if b["expiry"] >= t)
        if usable < qty:
            raise HTTPException(400, f"Insufficient non-expired stock for {m['name']} (available {usable})")


async def deduct(ctx, mid, qty):
    m = await ctx.c("medicines").get(mid, "Medicine")
    t = today()
    remaining = qty
    batches = sorted(m.get("batches", []), key=lambda b: b["expiry"])
    usable = sum(b["qty"] for b in batches if b["expiry"] >= t)
    if usable < qty:
        raise HTTPException(400, f"Insufficient non-expired stock for {m['name']} (available {usable})")
    for b in batches:
        if b["expiry"] < t or remaining == 0:
            continue
        take = min(b["qty"], remaining)
        b["qty"] -= take
        remaining -= take
    await ctx.c("medicines").update({"id": mid}, {"batches": [b for b in batches if b["qty"] > 0], "stock": m["stock"] - qty})
    return m


@router.get("/pharmacy/dispense")
async def dispense_list(status: str = "pending", ctx: Ctx = Depends(need("pharmacy"))):
    return await ctx.c("dispense").find({"status": status} if status else {}, sort=[("created_at", -1)], limit=200)


@router.post("/pharmacy/dispense/{did}")
async def dispense(did: str, body: dict, ctx: Ctx = Depends(need("pharmacy"))):
    d = await ctx.c("dispense").get(did, "Dispense request")
    if d["status"] == "dispensed":
        raise HTTPException(400, "Already dispensed")
    lines = []
    wanted = [(it["medicine_id"], int(it.get("qty") or 0)) for it in body.get("items") or [] if it.get("medicine_id") and int(it.get("qty") or 0) > 0]
    if not wanted:
        raise HTTPException(400, "Enter quantity for at least one in-stock medicine")
    await check_stock(ctx, wanted)
    await ctx.c("patients").get(d["patient_id"], "Patient")
    for mid, qty in wanted:
        m = await deduct(ctx, mid, qty)
        lines.append({"description": m["name"], "category": "pharmacy", "qty": qty, "rate": m.get("mrp", 0)})
    inv = await make_invoice(ctx, d["patient_id"], lines, source=f"pharmacy:{did}")
    d = await ctx.c("dispense").update({"id": did}, {"status": "dispensed", "dispensed_at": iso(), "dispensed_by": ctx.user["name"], "invoice_id": inv["id"],
                                                     "dispensed_items": lines})
    await audit(ctx, "dispense", "dispense", did, d["number"])
    return d


@router.post("/pharmacy/sales")
async def counter_sale(body: dict, ctx: Ctx = Depends(need("pharmacy"))):
    lines = []
    wanted = [(it["medicine_id"], int(it.get("qty") or 0)) for it in body.get("items") or [] if it.get("medicine_id") and int(it.get("qty") or 0) > 0]
    if not wanted:
        raise HTTPException(400, "Add at least one item")
    method = body.get("method", "cash")
    if not body.get("patient_id") and method not in METHODS:
        raise HTTPException(400, "Invalid payment method")
    await check_stock(ctx, wanted)
    if body.get("patient_id"):
        await ctx.c("patients").get(body["patient_id"], "Patient")
    for mid, qty in wanted:
        m = await deduct(ctx, mid, qty)
        lines.append({"description": m["name"], "category": "pharmacy", "qty": qty, "rate": m.get("mrp", 0)})
    if body.get("patient_id"):
        return await make_invoice(ctx, body["patient_id"], lines, source="pharmacy:counter")
    total = round(sum(x["qty"] * x["rate"] for x in lines), 2)
    seq = await next_seq(ctx.tid, "psale")
    num = f"PS-{seq:06d}"
    await ctx.c("payments").insert({"invoice_id": "", "invoice_number": num, "patient_name": body.get("customer_name") or "Walk-in customer", "amount": total,
                                    "method": method, "date": today(), "by": ctx.user["name"]})
    return await ctx.c("pharmacy_sales").insert({"number": num, "customer_name": body.get("customer_name", ""), "items": lines, "total": total, "method": method})


@router.get("/pharmacy/alerts")
async def alerts(ctx: Ctx = Depends(need("pharmacy"))):
    t, soon = today(), (date.today() + timedelta(days=60)).isoformat()
    ms = await ctx.c("medicines").find({"active": True})
    low = [{"id": m["id"], "name": m["name"], "stock": m["stock"], "reorder_level": m["reorder_level"]} for m in ms if m["stock"] <= m["reorder_level"]]
    exp = [{"name": m["name"], "batch": b["batch"], "expiry": b["expiry"], "qty": b["qty"], "expired": b["expiry"] < t}
           for m in ms for b in m.get("batches", []) if b["expiry"] <= soon]
    return {"low_stock": low, "expiring": sorted(exp, key=lambda x: x["expiry"])}


# ---------------- Communications ----------------
@router.post("/communications/whatsapp")
async def whatsapp(body: dict, ctx: Ctx = Depends(need("patients", "consultations", "appointments", "lab", "billing", "communications"))):
    p = await ctx.c("patients").get(body.get("patient_id", ""), "Patient")
    if not p.get("consent_whatsapp"):
        raise HTTPException(403, "Patient has not given WhatsApp communication consent")
    text = (body.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "Message is empty")
    digits = re.sub(r"\D", "", p["mobile"])
    if len(digits) == 10:
        digits = "91" + digits
    await ctx.c("communications").insert({"patient_id": p["id"], "patient_name": p["name"], "channel": "whatsapp", "kind": body.get("kind", "custom"),
                                          "text": text, "status": "link_opened", "by": ctx.user["name"]})
    return {"url": f"https://wa.me/{digits}?text={urllib.parse.quote(text)}"}


@router.get("/communications")
async def comms(patient_id: str = "", ctx: Ctx = Depends(need("communications", "patients"))):
    return await ctx.c("communications").find({"patient_id": patient_id} if patient_id else {}, sort=[("created_at", -1)], limit=200)


@router.get("/announcements")
async def announcements(ctx: Ctx = Depends(any_staff)):
    return await ctx.c("announcements").find(sort=[("created_at", -1)], limit=50)


@router.post("/announcements")
async def add_announcement(body: dict, ctx: Ctx = Depends(need("communications"))):
    if not body.get("title") or not body.get("body"):
        raise HTTPException(400, "Title and message required")
    return await ctx.c("announcements").insert({"title": body["title"][:120], "body": body["body"][:2000], "by": ctx.user["name"]})


@router.get("/messages")
async def threads(ctx: Ctx = Depends(need("communications"))):
    return await ctx.c("messages").aggregate([{"$sort": {"created_at": -1}}, {"$group": {"_id": "$patient_id", "patient_name": {"$first": "$patient_name"},
                                              "last": {"$first": "$text"}, "at": {"$first": "$created_at"},
                                              "unread": {"$sum": {"$cond": [{"$and": [{"$eq": ["$from", "patient"]}, {"$eq": ["$read", False]}]}, 1, 0]}}}},
                                              {"$sort": {"at": -1}}, {"$project": {"_id": 0, "patient_id": "$_id", "patient_name": 1, "last": 1, "at": 1, "unread": 1}}])


@router.get("/messages/{pid}")
async def thread(pid: str, ctx: Ctx = Depends(need("communications"))):
    await db.messages.update_many({"tenant_id": ctx.tid, "patient_id": pid, "from": "patient"}, {"$set": {"read": True}})
    return await ctx.c("messages").find({"patient_id": pid}, sort=[("created_at", 1)])


@router.post("/messages/{pid}")
async def reply(pid: str, body: dict, ctx: Ctx = Depends(need("communications"))):
    p = await ctx.c("patients").get(pid, "Patient")
    if not (body.get("text") or "").strip():
        raise HTTPException(400, "Message is empty")
    return await ctx.c("messages").insert({"patient_id": pid, "patient_name": p["name"], "from": "hospital", "by": ctx.user["name"], "text": body["text"][:2000], "read": False})


@router.get("/appointment-requests")
async def appt_requests(ctx: Ctx = Depends(need("appointments"))):
    return await ctx.c("appointment_requests").find({"status": "pending"}, sort=[("created_at", 1)])


@router.patch("/appointment-requests/{rid}")
async def edit_request(rid: str, body: dict, ctx: Ctx = Depends(need("appointments"))):
    if body.get("status") not in ("scheduled", "declined"):
        raise HTTPException(400, "Invalid status")
    r = await ctx.c("appointment_requests").update({"id": rid}, {"status": body["status"], "handled_by": ctx.user["name"]})
    if not r:
        raise HTTPException(404, "Request not found")
    return r


# ---------------- Secure share links ----------------
SHARE_PERMS = {"prescription": "consultations", "lab": "lab", "invoice": "billing"}


@router.post("/share")
async def create_share(body: dict, ctx: Ctx = Depends(any_staff)):
    kind, ref, lang = body.get("kind"), body.get("ref_id", ""), body.get("lang", "en")
    if kind not in SHARE_PERMS:
        raise HTTPException(400, "Invalid share type")
    if SHARE_PERMS[kind] not in ctx.perms() and not (kind == "lab" and "consultations" in ctx.perms()):
        raise HTTPException(403, "Not permitted")
    coll = {"prescription": "consultations", "lab": "lab_orders", "invoice": "invoices"}[kind]
    doc = await ctx.c(coll).get(ref)
    if kind == "prescription":
        if doc["status"] != "completed":
            raise HTTPException(400, "Complete the consultation before sharing")
        if lang != "en" and not (doc.get("translations", {}).get(lang) or {}).get("reviewed"):
            raise HTTPException(400, "Doctor must review the translation before sharing")
    if kind == "lab" and doc["status"] != "approved":
        raise HTTPException(400, "Report must be approved before sharing")
    token = secrets.token_urlsafe(24)
    await db.share_links.insert_one({"token": token, "tenant_id": ctx.tid, "kind": kind, "ref_id": ref, "lang": lang, "patient_id": doc["patient_id"],
                                     "expires_at": (now() + timedelta(days=7)).isoformat(), "created_by": ctx.user["name"], "created_at": iso(), "views": 0})
    await audit(ctx, "create_share_link", kind, ref, lang)
    return {"token": token, "expires_at": (now() + timedelta(days=7)).isoformat()}


async def load_share(token):
    s = await db.share_links.find_one({"token": token}, {"_id": 0})
    if not s or s["expires_at"] < iso() or s.get("revoked"):
        raise HTTPException(404, "This link is invalid or has expired")
    T = lambda n: TenantCollection(db[n], s["tenant_id"])  # noqa: E731
    coll = {"prescription": "consultations", "lab": "lab_orders", "invoice": "invoices"}[s["kind"]]
    doc = await T(coll).get(s["ref_id"])
    p = await T("patients").get(doc["patient_id"])
    h = await db.hospitals.find_one({"id": s["tenant_id"]}, {"_id": 0})
    return s, doc, p, h, T


@router.get("/public/share/{token}")
async def public_share(token: str):
    s, doc, p, h, T = await load_share(token)
    tr = doc.get("translations", {}).get(s["lang"]) if s["kind"] == "prescription" and s["lang"] != "en" else None
    if s["kind"] == "prescription" and s["lang"] != "en" and not (tr or {}).get("reviewed"):
        raise HTTPException(403, "This translated prescription is being updated by the doctor. Please ask the hospital for a new link.")
    await db.share_links.update_one({"token": token}, {"$inc": {"views": 1}})
    doc = {k: v for k, v in doc.items() if k not in ("notes", "tenant_id", "translations")} | (
        {"translation": tr} if s["kind"] == "prescription" else {})
    doctor = None
    if s["kind"] == "prescription":
        doctor = await db.users.find_one({"tenant_id": s["tenant_id"], "id": doc["doctor_id"]}, {"_id": 0, "name": 1, "qualification": 1, "registration_no": 1, "department_name": 1, "signature_text": 1})
    return {"kind": s["kind"], "lang": s["lang"], "expires_at": s["expires_at"], "doc": doc, "doctor": doctor,
            "patient": {k: p.get(k) for k in ("name", "uhid", "age", "gender", "mobile")},
            "hospital": {k: h.get(k) for k in ("name", "address", "city", "phone", "email", "logo_b64")}}


@router.get("/public/share/{token}/pdf")
async def public_pdf(token: str):
    s, doc, p, h, T = await load_share(token)
    if s["kind"] == "prescription":
        d = await db.users.find_one({"tenant_id": s["tenant_id"], "id": doc["doctor_id"]}, {"_id": 0})
        data = prescription_pdf(h, doc, p, d or {})
    elif s["kind"] == "lab":
        data = lab_pdf(h, doc, p)
    else:
        data = invoice_pdf(h, doc, p)
    return Response(data, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{s["kind"]}-{doc.get("number")}.pdf"'})


# ---------------- Patient portal ----------------
@router.get("/portal/me")
async def portal_me(ctx: Ctx = Depends(patient_only)):
    pid = ctx.user["patient_id"]
    c = lambda n: ctx.c(n)  # noqa: E731
    p = await c("patients").get(pid, "Patient")
    rooms = await c("video_rooms").find({"patient_id": pid, "status": "active"}, projection={"key": 0})
    return {"patient": {k: v for k, v in p.items() if k != "vitals_history"},
            "hospital": {k: ctx.hospital.get(k) for k in ("name", "phone", "email", "address", "city", "code")},
            "appointments": await c("appointments").find({"patient_id": pid}, sort=[("date", -1)], limit=50, projection={"history": 0}),
            "prescriptions": await c("consultations").find({"patient_id": pid, "status": "completed"}, sort=[("completed_at", -1)], limit=50,
                                                           projection={"notes": 0, "translations": 0}),
            "lab_reports": await c("lab_orders").find({"patient_id": pid, "status": "approved"}, sort=[("approved_at", -1)], limit=50),
            "invoices": await c("invoices").find({"patient_id": pid}, sort=[("created_at", -1)], limit=50),
            "followups": await c("followups").find({"patient_id": pid, "status": "pending"}, sort=[("date", 1)]),
            "announcements": await c("announcements").find(sort=[("created_at", -1)], limit=10),
            "requests": await c("appointment_requests").find({"patient_id": pid}, sort=[("created_at", -1)], limit=20),
            "video_rooms": [clean(r) for r in rooms],
            "doctors": await db.users.find({"tenant_id": ctx.tid, "role": "doctor", "active": True}, {"_id": 0, "id": 1, "name": 1, "department_name": 1}).to_list(200)}


@router.post("/portal/appointment-request")
async def portal_request(body: dict, ctx: Ctx = Depends(patient_only)):
    if not body.get("date") or body["date"] < today():
        raise HTTPException(400, "Choose a future date")
    p = await ctx.c("patients").get(ctx.user["patient_id"], "Patient")
    doc = await db.users.find_one({"tenant_id": ctx.tid, "id": body.get("doctor_id", ""), "role": "doctor"}, {"_id": 0, "name": 1, "id": 1}) if body.get("doctor_id") else None
    return await ctx.c("appointment_requests").insert({"patient_id": p["id"], "patient_name": p["name"], "uhid": p["uhid"], "mobile": p["mobile"],
                                                       "doctor_id": doc["id"] if doc else "", "doctor_name": doc["name"] if doc else "Any",
                                                       "date": body["date"], "reason": (body.get("reason") or "")[:500], "status": "pending"})


@router.get("/portal/messages")
async def portal_msgs(ctx: Ctx = Depends(patient_only)):
    return await ctx.c("messages").find({"patient_id": ctx.user["patient_id"]}, sort=[("created_at", 1)])


@router.post("/portal/messages")
async def portal_send(body: dict, ctx: Ctx = Depends(patient_only)):
    if not (body.get("text") or "").strip():
        raise HTTPException(400, "Message is empty")
    return await ctx.c("messages").insert({"patient_id": ctx.user["patient_id"], "patient_name": ctx.user["name"], "from": "patient",
                                           "text": body["text"][:2000], "read": False})


@router.get("/portal/pdf/{kind}/{rid}")
async def portal_pdf(kind: str, rid: str, ctx: Ctx = Depends(patient_only)):
    coll = {"prescription": "consultations", "lab": "lab_orders", "invoice": "invoices"}.get(kind)
    if not coll:
        raise HTTPException(400, "Invalid document")
    doc = await ctx.c(coll).find_one({"id": rid, "patient_id": ctx.user["patient_id"]})
    if not doc or (kind == "prescription" and doc["status"] != "completed") or (kind == "lab" and doc["status"] != "approved"):
        raise HTTPException(404, "Document not found")
    p = await ctx.c("patients").get(ctx.user["patient_id"])
    h = await db.hospitals.find_one({"id": ctx.tid}, {"_id": 0})
    if kind == "prescription":
        d = await db.users.find_one({"tenant_id": ctx.tid, "id": doc["doctor_id"]}, {"_id": 0})
        data = prescription_pdf(h, doc, p, d or {})
    else:
        data = lab_pdf(h, doc, p) if kind == "lab" else invoice_pdf(h, doc, p)
    return Response(data, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{kind}-{doc.get("number")}.pdf"'})
