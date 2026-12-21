import { useState } from "react";
import { Plus, FileText, MessageCircle, Wallet, X } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { api, useQ, useAct, fmtDate, inr, openPdf, today } from "@/lib/api";
import { sendWa, shareLink } from "@/lib/share";
import { useAuth } from "@/context/authcontext";
import { PageHeader, Card, Badge, Spinner, Empty, Field, Sel, Pager, Table, Stat } from "@/components/common";
import PatientPicker from "@/components/patientpicker";

const CATS = ["consultation", "laboratory", "pharmacy", "admission", "procedure", "other"];
const METHODS = ["cash", "upi", "card", "netbanking", "insurance", "other"];

function PayDialog({ inv, onClose }) {
  const [f, setF] = useState({ amount: inv.balance, method: "cash", reference: "" });
  const { run, busy } = useAct();
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="pay-dialog">
        <DialogHeader><DialogTitle>Record payment · {inv.number}</DialogTitle></DialogHeader>
        <p className="text-sm">Balance due <b>{inr(inv.balance)}</b></p>
        <Field label="Amount"><input type="number" className="tq-input" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-testid="pay-amount" /></Field>
        <Field label="Method"><Sel value={f.method} onChange={(v) => setF({ ...f, method: v })} options={METHODS} testid="pay-method" /></Field>
        <Field label="Reference (UPI/txn id)"><input className="tq-input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} data-testid="pay-reference" /></Field>
        <Button disabled={busy} onClick={async () => { if (await run(() => api.post(`/invoices/${inv.id}/payments`, { ...f, amount: Number(f.amount) }), "Payment recorded")) onClose(); }} data-testid="pay-submit"><Wallet size={14} /> Record payment</Button>
      </DialogContent>
    </Dialog>
  );
}

function Invoices() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pay, setPay] = useState(null);
  const { hospital } = useAuth();
  const { data, isLoading } = useQ("/invoices", { q, status, page }, { live: true });
  const remind = async (i) => {
    const url = await shareLink("invoice", i.id);
    if (url) sendWa(i.patient_id, "payment_reminder", `Dear ${i.patient_name}, a balance of ${inr(i.balance)} is pending on invoice ${i.number} at ${hospital.name}. View invoice: ${url}`);
  };
  return (
    <Card>
      <div className="flex flex-wrap gap-3 mb-4">
        <input className="tq-input max-w-xs" placeholder="Search patient, UHID or invoice" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} data-testid="invoice-search" />
        <Sel className="w-auto" value={status} onChange={(v) => { setStatus(v); setPage(1); }} placeholder="All statuses" options={["unpaid", "partial", "paid"]} testid="invoice-status-filter" />
      </div>
      {isLoading ? <Spinner /> : !data?.items.length ? <Empty text="No invoices" /> : (
        <>
          <Table head={["Invoice", "Patient", "Items", "Total", "Paid", "Balance", "Status", ""]} testid="invoices-table">
            {data.items.map((i) => (
              <tr key={i.id} data-testid={`invoice-row-${i.number}`}>
                <td className="font-mono text-xs">{i.number}<p className="text-[#94A3B8]">{fmtDate(i.created_at)}</p></td><td><b>{i.patient_name}</b><p className="text-xs text-[#94A3B8]">{i.uhid}</p></td>
                <td className="text-xs max-w-[200px]">{i.items.map((x) => x.description).join(", ")}</td><td>{inr(i.total)}</td><td>{inr(i.paid)}</td><td className="font-semibold">{inr(i.balance)}</td><td><Badge status={i.status} testid={`invoice-status-${i.number}`} /></td>
                <td><div className="flex gap-1">
                  {i.balance > 0 && <Button size="sm" onClick={() => setPay(i)} data-testid={`invoice-pay-${i.number}`}>Pay</Button>}
                  <Button size="sm" variant="outline" onClick={() => openPdf(`/invoices/${i.id}/pdf`)} data-testid={`invoice-pdf-${i.number}`}><FileText size={13} /></Button>
                  {i.balance > 0 && <Button size="sm" variant="outline" onClick={() => remind(i)} data-testid={`invoice-remind-${i.number}`}><MessageCircle size={13} /></Button>}
                </div></td>
              </tr>
            ))}
          </Table>
          <Pager page={page} total={data.total} onPage={setPage} />
        </>
      )}
      {pay && <PayDialog inv={pay} onClose={() => setPay(null)} />}
    </Card>
  );
}

function NewInvoice() {
  const { hospital } = useAuth();
  const [p, setP] = useState(null);
  const [items, setItems] = useState([{ description: "", category: "consultation", qty: 1, rate: "" }]);
  const [discount, setDiscount] = useState(0);
  const [gst, setGst] = useState(false);
  const { run, busy } = useAct();
  const sub = items.reduce((s, x) => s + Number(x.qty || 0) * Number(x.rate || 0), 0);
  const gp = gst ? hospital.gst_percent || 0 : 0;
  const total = (sub - Number(discount || 0)) * (1 + gp / 100);
  const setI = (i, k, v) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <Card title="Create invoice">
      <Field label="Patient" req className="mb-4"><PatientPicker value={p} onChange={setP} testid="invoice-patient" /></Field>
      {items.map((it, i) => (
        <div key={i} className="grid grid-cols-2 sm:grid-cols-[2fr_1fr_0.6fr_0.8fr_auto] gap-2 mb-2">
          <input className="tq-input col-span-2 sm:col-span-1" placeholder="Description" value={it.description} onChange={(e) => setI(i, "description", e.target.value)} data-testid={`invoice-item-desc-${i}`} />
          <Sel value={it.category} onChange={(v) => setI(i, "category", v)} options={CATS} testid={`invoice-item-cat-${i}`} />
          <input type="number" min="1" className="tq-input" value={it.qty} onChange={(e) => setI(i, "qty", e.target.value)} data-testid={`invoice-item-qty-${i}`} />
          <input type="number" min="0" className="tq-input" placeholder="Rate" value={it.rate} onChange={(e) => setI(i, "rate", e.target.value)} data-testid={`invoice-item-rate-${i}`} />
          <Button variant="ghost" onClick={() => setItems(items.filter((_, j) => j !== i))} disabled={items.length === 1}><X size={14} /></Button>
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => setItems([...items, { description: "", category: "other", qty: 1, rate: "" }])} data-testid="invoice-add-item"><Plus size={13} /> Item</Button>
      <div className="grid sm:grid-cols-3 gap-3 mt-4 items-end">
        <Field label="Discount (₹)"><input type="number" min="0" className="tq-input" value={discount} onChange={(e) => setDiscount(e.target.value)} data-testid="invoice-discount" /></Field>
        <label className="flex items-center gap-2 text-sm h-10"><Checkbox checked={gst} onCheckedChange={(v) => setGst(!!v)} disabled={!hospital.gst_percent} data-testid="invoice-gst" /> Apply GST ({hospital.gst_percent || 0}%){!hospital.gst_percent && " — set in Settings"}</label>
        <p className="text-right text-lg font-bold" data-testid="invoice-total">{inr(total)}</p>
      </div>
      <Button className="mt-4" disabled={!p || busy} onClick={async () => { if (await run(() => api.post("/invoices", { patient_id: p.id, items: items.map((x) => ({ ...x, qty: Number(x.qty), rate: Number(x.rate) })), discount: Number(discount), apply_gst: gst }), "Invoice created")) { setItems([{ description: "", category: "consultation", qty: 1, rate: "" }]); setP(null); setDiscount(0); } }} data-testid="invoice-submit">Generate invoice</Button>
    </Card>
  );
}

function Collections() {
  const [day, setDay] = useState(today());
  const { data } = useQ("/billing/collections", { day }, { live: true });
  return (
    <div className="space-y-4">
      <input type="date" className="tq-input w-auto" value={day} onChange={(e) => setDay(e.target.value)} data-testid="collections-date" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Total collected" value={inr(data?.total)} testid="collections-total" />
        {Object.entries(data?.by_method || {}).map(([m, v]) => <Stat key={m} label={m} value={inr(v)} />)}
      </div>
      <Card title="Payments">{!data?.items.length ? <Empty text="No payments on this day" /> : <Table head={["Time", "Ref", "Patient", "Method", "Amount", "By"]}>{data.items.map((x) => <tr key={x.id}><td>{new Date(x.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</td><td className="font-mono text-xs">{x.invoice_number}</td><td>{x.patient_name}</td><td className="uppercase text-xs">{x.method}</td><td>{inr(x.amount)}</td><td className="text-xs">{x.by}</td></tr>)}</Table>}</Card>
    </div>
  );
}

export default function Billing() {
  return (
    <div>
      <PageHeader title="Billing" sub="Invoices, payments, dues and daily collections." />
      <Tabs defaultValue="invoices">
        <TabsList className="mb-4"><TabsTrigger value="invoices" data-testid="tab-invoices">Invoices</TabsTrigger><TabsTrigger value="new" data-testid="tab-new-invoice">New invoice</TabsTrigger><TabsTrigger value="collections" data-testid="tab-collections">Daily collection</TabsTrigger></TabsList>
        <TabsContent value="invoices"><Invoices /></TabsContent>
        <TabsContent value="new"><NewInvoice /></TabsContent>
        <TabsContent value="collections"><Collections /></TabsContent>
      </Tabs>
    </div>
  );
}
