import { useState } from "react";
import { FlaskConical, Plus, FileText, MessageCircle, Link2 } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { api, useQ, useAct, fmtDate, inr, openPdf } from "@/lib/api";
import { shareLink, copyText, sendWa } from "@/lib/share";
import { PageHeader, Card, Badge, Spinner, Empty, Field, Sel, Table } from "@/components/common";
import PatientPicker from "@/components/patientpicker";

const flagOf = (v, lo, hi) => { const x = parseFloat(v); if (isNaN(x)) return ""; if (lo != null && x < lo) return "LOW"; if (hi != null && x > hi) return "HIGH"; return ""; };

function ResultDialog({ o, onClose }) {
  const [tests, setTests] = useState(o.tests);
  const [remarks, setRemarks] = useState(o.remarks || "");
  const { run, busy } = useAct();
  const setVal = (ti, ri, v) => setTests(tests.map((t, i) => (i !== ti ? t : { ...t, results: t.results.map((r, j) => (j === ri ? { ...r, value: v } : r)) })));
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="results-dialog">
        <DialogHeader><DialogTitle>Results · {o.number} · {o.patient_name}</DialogTitle></DialogHeader>
        {tests.map((t, ti) => (
          <div key={t.test_id} className="mb-3">
            <p className="font-semibold mb-2">{t.name}</p>
            {t.results.map((r, ri) => {
              const fl = flagOf(r.value, r.low, r.high);
              return (
                <div key={r.param} className="grid grid-cols-[1.3fr_1fr_0.8fr_auto] gap-2 items-center py-1">
                  <span className="text-sm">{r.param}</span>
                  <input className={`tq-input ${fl ? "border-red-300 bg-red-50" : ""}`} value={r.value} onChange={(e) => setVal(ti, ri, e.target.value)} data-testid={`result-${t.name}-${r.param}`} />
                  <span className="text-xs text-[#94A3B8]">{r.unit} {r.range && `(${r.range})`}</span>
                  <span className="w-14">{fl && <Badge status={fl} testid={`flag-${r.param}`} />}</span>
                </div>
              );
            })}
          </div>
        ))}
        <Field label="Remarks"><textarea className="tq-input" value={remarks} onChange={(e) => setRemarks(e.target.value)} data-testid="results-remarks" /></Field>
        <Button disabled={busy} onClick={async () => { if (await run(() => api.put(`/lab/orders/${o.id}/results`, { tests, remarks }), "Results saved")) onClose(); }} data-testid="results-save">Save results</Button>
      </DialogContent>
    </Dialog>
  );
}

function NewOrder({ onClose }) {
  const [p, setP] = useState(null);
  const [ids, setIds] = useState([]);
  const [ref, setRef] = useState("");
  const { data: tests = [] } = useQ("/lab/tests");
  const { run, busy } = useAct();
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="new-lab-order-dialog">
        <DialogHeader><DialogTitle>New lab order</DialogTitle></DialogHeader>
        <PatientPicker value={p} onChange={setP} testid="lab-patient" />
        <div className="flex flex-wrap gap-2">{tests.map((t) => <button key={t.id} onClick={() => setIds(ids.includes(t.id) ? ids.filter((x) => x !== t.id) : [...ids, t.id])} className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${ids.includes(t.id) ? "bg-[#0B1B3A] text-white" : "bg-white"}`} data-testid={`lab-new-test-${t.name}`}>{t.name}</button>)}</div>
        <Field label="Referred by"><input className="tq-input" value={ref} onChange={(e) => setRef(e.target.value)} data-testid="lab-referred-by" /></Field>
        <Button disabled={!p || !ids.length || busy} onClick={async () => { if (await run(() => api.post("/lab/orders", { patient_id: p.id, test_ids: ids, referred_by: ref }), "Lab order created")) onClose(); }} data-testid="lab-new-submit">Create order</Button>
      </DialogContent>
    </Dialog>
  );
}

function Orders() {
  const [status, setStatus] = useState("");
  const [res, setRes] = useState(null);
  const { data = [], isLoading } = useQ("/lab/orders", { status }, { live: true });
  const { run } = useAct();
  const share = async (o, wa) => {
    const url = await shareLink("lab", o.id);
    if (!url) return;
    if (wa) sendWa(o.patient_id, "lab_report", `Dear ${o.patient_name}, your lab report ${o.number} is ready. View securely (valid 7 days): ${url}`); else copyText(url);
  };
  return (
    <Card>
      <Sel className="w-auto mb-4" value={status} onChange={setStatus} placeholder="All statuses" options={["requested", "collected", "resulted", "approved"]} testid="lab-status-filter" />
      {isLoading ? <Spinner /> : !data.length ? <Empty text="No lab orders" /> : (
        <Table head={["Order", "Patient", "Tests", "Doctor", "Status", "Actions"]} testid="lab-orders-table">
          {data.map((o) => (
            <tr key={o.id} data-testid={`lab-order-${o.number}`}>
              <td className="font-mono text-xs">{o.number}<p className="text-[#94A3B8]">{fmtDate(o.created_at)}</p>{o.sample_id && <p>{o.sample_id}</p>}</td>
              <td><b>{o.patient_name}</b><p className="text-xs text-[#94A3B8]">{o.uhid}</p></td>
              <td className="text-xs max-w-[220px]">{o.tests.map((t) => t.name).join(", ")}</td><td className="text-xs">{o.doctor_name}</td>
              <td><Badge status={o.status} testid={`lab-status-${o.number}`} />{o.tests.some((t) => t.results.some((r) => r.flag)) && <p className="mt-1"><Badge status="HIGH">Abnormal</Badge></p>}</td>
              <td><div className="flex flex-wrap gap-1">
                {o.status === "requested" && <Button size="sm" onClick={() => run(() => api.patch(`/lab/orders/${o.id}/sample`), "Sample collected")} data-testid={`lab-collect-${o.number}`}>Collect sample</Button>}
                {["collected", "resulted"].includes(o.status) && <Button size="sm" variant="outline" onClick={() => setRes(o)} data-testid={`lab-results-${o.number}`}>Enter results</Button>}
                {o.status === "resulted" && <Button size="sm" onClick={() => run(() => api.post(`/lab/orders/${o.id}/approve`), "Report approved")} data-testid={`lab-approve-${o.number}`}>Approve</Button>}
                {["resulted", "approved"].includes(o.status) && <Button size="sm" variant="outline" onClick={() => openPdf(`/lab/orders/${o.id}/pdf`)} data-testid={`lab-pdf-${o.number}`}><FileText size={13} /></Button>}
                {o.status === "approved" && <><Button size="sm" variant="outline" onClick={() => share(o, false)} data-testid={`lab-link-${o.number}`}><Link2 size={13} /></Button><Button size="sm" variant="outline" onClick={() => share(o, true)} data-testid={`lab-wa-${o.number}`}><MessageCircle size={13} /></Button></>}
              </div></td>
            </tr>
          ))}
        </Table>
      )}
      {res && <ResultDialog o={res} onClose={() => setRes(null)} />}
    </Card>
  );
}

function TestDialog({ t, onClose }) {
  const [f, setF] = useState(t || { name: "", type: "lab", category: "", price: 0, parameters: [{ param: "", unit: "", low: null, high: null }] });
  const { run, busy } = useAct();
  const setP = (i, k, v) => setF({ ...f, parameters: f.parameters.map((p, j) => (j === i ? { ...p, [k]: ["low", "high"].includes(k) ? (v === "" ? null : Number(v)) : v } : p)) });
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-2xl" data-testid="test-dialog">
        <DialogHeader><DialogTitle>{t ? "Edit test" : "Add test"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" req><input className="tq-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="test-name" /></Field>
          <Field label="Price (₹)"><input type="number" className="tq-input" value={f.price} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} data-testid="test-price" /></Field>
          <Field label="Type"><Sel value={f.type} onChange={(v) => setF({ ...f, type: v })} options={["lab", "radiology"]} /></Field>
          <Field label="Category"><input className="tq-input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
        </div>
        <p className="text-xs font-semibold text-[#475569]">Parameters (unit, reference low/high)</p>
        {f.parameters.map((p, i) => <div key={i} className="grid grid-cols-4 gap-2">{["param", "unit", "low", "high"].map((k) => <input key={k} placeholder={k} className="tq-input" value={p[k] ?? ""} onChange={(e) => setP(i, k, e.target.value)} />)}</div>)}
        <Button variant="outline" onClick={() => setF({ ...f, parameters: [...f.parameters, { param: "", unit: "", low: null, high: null }] })}><Plus size={13} /> Parameter</Button>
        <Button disabled={busy || !f.name} onClick={async () => { if (await run(() => (t ? api.patch(`/lab/tests/${t.id}`, f) : api.post("/lab/tests", f)), "Test saved")) onClose(); }} data-testid="test-save">Save</Button>
      </DialogContent>
    </Dialog>
  );
}

function Catalog() {
  const { data = [] } = useQ("/lab/tests");
  const [edit, setEdit] = useState(null);
  return (
    <Card title="Test catalog" action={<Button size="sm" onClick={() => setEdit({})} data-testid="add-test-button"><Plus size={13} /> Add test</Button>}>
      <Table head={["Test", "Type", "Parameters", "Price", ""]}>
        {data.map((t) => <tr key={t.id}><td className="font-semibold">{t.name}</td><td className="capitalize">{t.type}</td><td className="text-xs">{t.parameters.map((p) => `${p.param}${p.unit ? ` (${p.unit})` : ""}`).join(", ")}</td><td>{inr(t.price)}</td><td><Button size="sm" variant="outline" onClick={() => setEdit(t)} data-testid={`test-edit-${t.name}`}>Edit</Button></td></tr>)}
      </Table>
      {edit && <TestDialog t={edit.id ? edit : null} onClose={() => setEdit(null)} />}
    </Card>
  );
}

export default function Lab() {
  const [nw, setNw] = useState(false);
  return (
    <div>
      <PageHeader title="Laboratory" sub="Requests, samples, results, approvals and reports."><Button onClick={() => setNw(true)} data-testid="new-lab-order-button"><FlaskConical size={15} /> New order</Button></PageHeader>
      <Tabs defaultValue="orders">
        <TabsList className="mb-4"><TabsTrigger value="orders" data-testid="tab-lab-orders">Worklist</TabsTrigger><TabsTrigger value="catalog" data-testid="tab-lab-catalog">Test catalog</TabsTrigger></TabsList>
        <TabsContent value="orders"><Orders /></TabsContent>
        <TabsContent value="catalog"><Catalog /></TabsContent>
      </Tabs>
      {nw && <NewOrder onClose={() => setNw(false)} />}
    </div>
  );
}
