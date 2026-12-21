import { useState } from "react";
import { Plus, AlertTriangle, PackagePlus } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { api, useQ, useAct, fmtDate, inr } from "@/lib/api";
import { PageHeader, Card, Badge, Spinner, Empty, Field, Sel, Table } from "@/components/common";
import PatientPicker from "@/components/patientpicker";

function DispenseRow({ d, meds }) {
  const [qty, setQty] = useState(Object.fromEntries(d.items.map((i, k) => [k, i.qty || 1])));
  const [pick, setPick] = useState(Object.fromEntries(d.items.map((i, k) => [k, i.medicine_id || ""])));
  const { run, busy } = useAct();
  return (
    <div className="border rounded-xl p-4" data-testid={`dispense-${d.number}`}>
      <div className="flex flex-wrap justify-between gap-2 mb-3"><div><b>{d.patient_name}</b> <span className="text-xs font-mono text-[#94A3B8]">{d.uhid}</span><p className="text-xs text-[#94A3B8]">{d.number} · {d.doctor_name} · {fmtDate(d.created_at)}</p></div><Badge status={d.status} /></div>
      {d.items.map((it, k) => {
        const m = meds.find((x) => x.id === pick[k]);
        return (
          <div key={k} className="grid sm:grid-cols-[1.3fr_1.3fr_0.6fr_0.8fr] gap-2 items-center py-1.5 text-sm">
            <span><b>{it.name}</b> <span className="text-xs text-[#94A3B8]">{it.frequency} × {it.duration}</span></span>
            <Sel value={pick[k]} onChange={(v) => setPick({ ...pick, [k]: v })} placeholder="Choose stock item" options={meds.map((x) => ({ value: x.id, label: `${x.name} (${x.stock})` }))} testid={`dispense-pick-${d.number}-${k}`} />
            <input type="number" min="0" className="tq-input" value={qty[k]} onChange={(e) => setQty({ ...qty, [k]: e.target.value })} data-testid={`dispense-qty-${d.number}-${k}`} />
            <span className={`text-xs ${m && m.stock >= qty[k] ? "text-emerald-600" : "text-red-500"}`}>{m ? (m.stock >= qty[k] ? `Available · ${inr(m.mrp)}` : `Only ${m.stock} left`) : "Not in stock list"}</span>
          </div>
        );
      })}
      {d.status === "pending" && <Button className="mt-3" disabled={busy} onClick={() => run(() => api.post(`/pharmacy/dispense/${d.id}`, { items: d.items.map((_, k) => ({ medicine_id: pick[k], qty: Number(qty[k]) })).filter((x) => x.medicine_id) }), "Dispensed & billed")} data-testid={`dispense-submit-${d.number}`}>Dispense & bill</Button>}
    </div>
  );
}

function MedDialog({ m, onClose }) {
  const [f, setF] = useState(m || { name: "", generic: "", category: "", form: "Tablet", mrp: 0, reorder_level: 10 });
  const { run, busy } = useAct();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="medicine-dialog">
        <DialogHeader><DialogTitle>{m ? "Edit medicine" : "Add medicine"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" req className="col-span-2"><input className="tq-input" value={f.name} onChange={set("name")} data-testid="med-name" /></Field>
          <Field label="Generic"><input className="tq-input" value={f.generic} onChange={set("generic")} /></Field>
          <Field label="Category"><input className="tq-input" value={f.category} onChange={set("category")} data-testid="med-category" /></Field>
          <Field label="Form"><input className="tq-input" value={f.form} onChange={set("form")} /></Field>
          <Field label="MRP per unit (₹)"><input type="number" className="tq-input" value={f.mrp} onChange={set("mrp")} data-testid="med-mrp" /></Field>
          <Field label="Reorder level"><input type="number" className="tq-input" value={f.reorder_level} onChange={set("reorder_level")} data-testid="med-reorder" /></Field>
        </div>
        <Button disabled={busy || !f.name} onClick={async () => { const body = { ...f, mrp: Number(f.mrp), reorder_level: Number(f.reorder_level) }; if (await run(() => (m ? api.patch(`/pharmacy/medicines/${m.id}`, body) : api.post("/pharmacy/medicines", body)), "Saved")) onClose(); }} data-testid="med-save">Save</Button>
      </DialogContent>
    </Dialog>
  );
}

function Inventory({ meds }) {
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState(null);
  const list = meds.filter((m) => `${m.name} ${m.generic} ${m.category}`.toLowerCase().includes(q.toLowerCase()));
  const t = new Date().toLocaleDateString("en-CA");
  return (
    <Card title="Medicine inventory" action={<Button size="sm" onClick={() => setEdit({})} data-testid="add-medicine-button"><Plus size={13} /> Add medicine</Button>}>
      <input className="tq-input max-w-sm mb-4" placeholder="Search medicines" value={q} onChange={(e) => setQ(e.target.value)} data-testid="inventory-search" />
      <Table head={["Medicine", "Category", "Stock", "Batches (expiry)", "MRP", ""]} testid="inventory-table">
        {list.map((m) => (
          <tr key={m.id}><td><b>{m.name}</b><p className="text-xs text-[#94A3B8]">{m.generic} · {m.form}</p></td><td>{m.category}</td>
            <td>{m.stock} {m.stock <= m.reorder_level && <Badge status="unpaid">Low</Badge>}</td>
            <td className="text-xs">{m.batches.map((b) => <span key={b.batch} className={`block ${b.expiry < t ? "text-red-600" : ""}`}>{b.batch} · {b.qty} · {fmtDate(b.expiry)}</span>)}</td>
            <td>{inr(m.mrp)}</td><td><Button size="sm" variant="outline" onClick={() => setEdit(m)} data-testid={`med-edit-${m.name}`}>Edit</Button></td></tr>
        ))}
      </Table>
      {edit && <MedDialog m={edit.id ? edit : null} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function Purchases({ meds }) {
  const { data: sups = [] } = useQ("/pharmacy/suppliers");
  const { data: list = [] } = useQ("/pharmacy/purchases");
  const [f, setF] = useState({ supplier_id: "", invoice_no: "", items: [{ medicine_id: "", batch: "", expiry: "", qty: "", cost: "" }] });
  const [sup, setSup] = useState({ name: "", phone: "", gstin: "" });
  const { run, busy } = useAct();
  const setI = (i, k, v) => setF({ ...f, items: f.items.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  return (
    <div className="grid lg:grid-cols-[1.4fr_1fr] gap-4">
      <Card title="Stock purchase (adds batches)">
        <div className="grid sm:grid-cols-2 gap-3 mb-3">
          <Field label="Supplier" req><Sel value={f.supplier_id} onChange={(v) => setF({ ...f, supplier_id: v })} placeholder="Select supplier" options={sups.map((s) => ({ value: s.id, label: s.name }))} testid="purchase-supplier" /></Field>
          <Field label="Supplier invoice no."><input className="tq-input" value={f.invoice_no} onChange={(e) => setF({ ...f, invoice_no: e.target.value })} data-testid="purchase-invoice" /></Field>
        </div>
        {f.items.map((it, i) => (
          <div key={i} className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-2">
            <Sel className="col-span-2 sm:col-span-1" value={it.medicine_id} onChange={(v) => setI(i, "medicine_id", v)} placeholder="Medicine" options={meds.map((m) => ({ value: m.id, label: m.name }))} testid={`purchase-med-${i}`} />
            <input className="tq-input" placeholder="Batch" value={it.batch} onChange={(e) => setI(i, "batch", e.target.value)} data-testid={`purchase-batch-${i}`} />
            <input type="date" className="tq-input" value={it.expiry} onChange={(e) => setI(i, "expiry", e.target.value)} data-testid={`purchase-expiry-${i}`} />
            <input type="number" className="tq-input" placeholder="Qty" value={it.qty} onChange={(e) => setI(i, "qty", e.target.value)} data-testid={`purchase-qty-${i}`} />
            <input type="number" className="tq-input" placeholder="Cost/unit" value={it.cost} onChange={(e) => setI(i, "cost", e.target.value)} data-testid={`purchase-cost-${i}`} />
          </div>
        ))}
        <div className="flex gap-2 mt-2">
          <Button variant="outline" onClick={() => setF({ ...f, items: [...f.items, { medicine_id: "", batch: "", expiry: "", qty: "", cost: "" }] })}><Plus size={13} /> Line</Button>
          <Button disabled={busy} onClick={async () => { if (await run(() => api.post("/pharmacy/purchases", f), "Stock added")) setF({ supplier_id: "", invoice_no: "", items: [{ medicine_id: "", batch: "", expiry: "", qty: "", cost: "" }] }); }} data-testid="purchase-submit"><PackagePlus size={14} /> Save purchase</Button>
        </div>
        <div className="mt-5">{list.slice(0, 10).map((p) => <p key={p.id} className="text-xs border-b py-1.5">{fmtDate(p.created_at)} · {p.supplier_name} · {p.items.length} items · {inr(p.total)}</p>)}</div>
      </Card>
      <Card title="Suppliers">
        <div className="space-y-2 mb-4">
          {["name", "phone", "gstin"].map((k) => <input key={k} className="tq-input" placeholder={k === "gstin" ? "GSTIN" : k[0].toUpperCase() + k.slice(1)} value={sup[k]} onChange={(e) => setSup({ ...sup, [k]: e.target.value })} data-testid={`supplier-${k}`} />)}
          <Button disabled={!sup.name} onClick={async () => { if (await run(() => api.post("/pharmacy/suppliers", sup), "Supplier added")) setSup({ name: "", phone: "", gstin: "" }); }} data-testid="supplier-add">Add supplier</Button>
        </div>
        {sups.map((s) => <p key={s.id} className="text-sm border-b py-1.5"><b>{s.name}</b> <span className="text-xs text-[#94A3B8]">{s.phone} {s.gstin}</span></p>)}
      </Card>
    </div>
  );
}

function CounterSale({ meds }) {
  const [p, setP] = useState(null);
  const [name, setName] = useState("");
  const [method, setMethod] = useState("cash");
  const [items, setItems] = useState([{ medicine_id: "", qty: 1 }]);
  const { run, busy } = useAct();
  const total = items.reduce((s, it) => s + (meds.find((m) => m.id === it.medicine_id)?.mrp || 0) * Number(it.qty || 0), 0);
  return (
    <Card title="Counter sale">
      <div className="grid sm:grid-cols-2 gap-3 mb-3">
        <Field label="Registered patient (bills to their account)"><PatientPicker value={p} onChange={setP} testid="sale-patient" /></Field>
        {!p && <Field label="Or walk-in customer name"><input className="tq-input" value={name} onChange={(e) => setName(e.target.value)} data-testid="sale-customer" /></Field>}
        {!p && <Field label="Payment method"><Sel value={method} onChange={setMethod} options={["cash", "upi", "card", "other"]} testid="sale-method" /></Field>}
      </div>
      {items.map((it, i) => (
        <div key={i} className="grid grid-cols-[1fr_100px] gap-2 mb-2">
          <Sel value={it.medicine_id} onChange={(v) => setItems(items.map((x, j) => (j === i ? { ...x, medicine_id: v } : x)))} placeholder="Medicine" options={meds.filter((m) => m.stock > 0).map((m) => ({ value: m.id, label: `${m.name} · ${m.stock} · ${inr(m.mrp)}` }))} testid={`sale-med-${i}`} />
          <input type="number" min="1" className="tq-input" value={it.qty} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} data-testid={`sale-qty-${i}`} />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => setItems([...items, { medicine_id: "", qty: 1 }])}><Plus size={13} /> Item</Button>
        <span className="font-semibold ml-auto" data-testid="sale-total">{inr(total)}</span>
        <Button disabled={busy} onClick={async () => { if (await run(() => api.post("/pharmacy/sales", { patient_id: p?.id, customer_name: name, method, items: items.map((x) => ({ ...x, qty: Number(x.qty) })) }), p ? "Sale billed to patient invoice" : "Sale recorded")) { setItems([{ medicine_id: "", qty: 1 }]); setP(null); setName(""); } }} data-testid="sale-submit">Complete sale</Button>
      </div>
    </Card>
  );
}

function Alerts() {
  const { data } = useQ("/pharmacy/alerts", null, { live: true });
  if (!data) return <Spinner />;
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <Card title="Low stock">{!data.low_stock.length ? <Empty text="All stock above reorder level" /> : data.low_stock.map((m) => <p key={m.id} className="text-sm border-b py-1.5 flex items-center gap-2" data-testid={`alert-low-${m.name}`}><AlertTriangle size={14} className="text-amber-500" /> {m.name} · {m.stock} left (reorder at {m.reorder_level})</p>)}</Card>
      <Card title="Expiring within 60 days">{!data.expiring.length ? <Empty text="No batches expiring soon" /> : data.expiring.map((b, i) => <p key={i} className={`text-sm border-b py-1.5 ${b.expired ? "text-red-600" : ""}`}>{b.name} · {b.batch} · {b.qty} units · {fmtDate(b.expiry)} {b.expired && "(expired)"}</p>)}</Card>
    </div>
  );
}

export default function Pharmacy() {
  const { data: meds = [] } = useQ("/pharmacy/medicines", null, { live: true });
  const { data: queue = [], isLoading } = useQ("/pharmacy/dispense", { status: "pending" }, { live: true });
  const { data: done = [] } = useQ("/pharmacy/dispense", { status: "dispensed" });
  return (
    <div>
      <PageHeader title="Pharmacy" sub="Dispense prescriptions, manage stock, batches, suppliers and sales." />
      <Tabs defaultValue="dispense">
        <TabsList className="mb-4 flex-wrap h-auto">
          <TabsTrigger value="dispense" data-testid="tab-dispense">Dispense ({queue.length})</TabsTrigger>
          <TabsTrigger value="inventory" data-testid="tab-inventory">Inventory</TabsTrigger>
          <TabsTrigger value="purchases" data-testid="tab-purchases">Purchases & suppliers</TabsTrigger>
          <TabsTrigger value="sale" data-testid="tab-sale">Counter sale</TabsTrigger>
          <TabsTrigger value="alerts" data-testid="tab-alerts">Alerts</TabsTrigger>
        </TabsList>
        <TabsContent value="dispense">
          <div className="space-y-3">{isLoading ? <Spinner /> : !queue.length ? <Card><Empty text="No prescriptions waiting" /></Card> : queue.map((d) => <DispenseRow key={d.id} d={d} meds={meds} />)}</div>
          {done.length > 0 && <Card title="Recently dispensed" className="mt-4">{done.slice(0, 10).map((d) => <p key={d.id} className="text-sm border-b py-1.5">{fmtDate(d.dispensed_at)} · {d.patient_name} · {d.number} <Badge status="dispensed" /></p>)}</Card>}
        </TabsContent>
        <TabsContent value="inventory"><Inventory meds={meds} /></TabsContent>
        <TabsContent value="purchases"><Purchases meds={meds} /></TabsContent>
        <TabsContent value="sale"><CounterSale meds={meds} /></TabsContent>
        <TabsContent value="alerts"><Alerts /></TabsContent>
      </Tabs>
    </div>
  );
}
