import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Download, Printer, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API, api, errMsg, fmtDate, inr } from "@/lib/api";
import { Logo, Spinner, Badge, Table } from "@/components/common";
import RxSheet from "@/components/rxsheet";

function Simple({ d }) {
  const doc = d.doc;
  return (
    <div className="print-area tq-card p-6 sm:p-10 max-w-[794px] mx-auto bg-white">
      <div className="flex items-center gap-3 border-b-2 border-[#0B1B3A] pb-4 mb-4">{d.hospital.logo_b64 ? <img src={d.hospital.logo_b64} alt="logo" className="w-12 h-12 object-contain" /> : <Logo size={48} />}<div><p className="text-lg font-bold">{d.hospital.name}</p><p className="text-xs text-[#475569]">{[d.hospital.address, d.hospital.city, d.hospital.phone].filter(Boolean).join(" · ")}</p></div></div>
      <p className="text-sm mb-4"><b>{d.patient.name}</b> · {d.patient.uhid} · {d.patient.age ?? "-"} / {d.patient.gender} · #{doc.number} · {fmtDate(doc.approved_at || doc.created_at)}</p>
      {d.kind === "lab" ? doc.tests.map((t) => (
        <div key={t.test_id} className="mb-4"><p className="font-semibold mb-1">{t.name}</p>
          <Table head={["Parameter", "Result", "Unit", "Reference", ""]}>{t.results.map((r) => <tr key={r.param}><td>{r.param}</td><td className="font-semibold">{r.value}</td><td>{r.unit}</td><td>{r.range}</td><td>{r.flag && <Badge status={r.flag} />}</td></tr>)}</Table></div>
      )) : (
        <>
          <Table head={["Description", "Qty", "Rate", "Amount"]}>{doc.items.map((x, i) => <tr key={i}><td>{x.description}</td><td>{x.qty}</td><td>{inr(x.rate)}</td><td>{inr(x.amount)}</td></tr>)}</Table>
          <div className="text-right text-sm mt-4 space-y-1"><p>Subtotal {inr(doc.subtotal)}</p>{doc.discount > 0 && <p>Discount −{inr(doc.discount)}</p>}{doc.gst_amount > 0 && <p>GST {inr(doc.gst_amount)}</p>}<p className="font-bold text-base">Total {inr(doc.total)}</p><p>Paid {inr(doc.paid)} · Balance <b>{inr(doc.balance)}</b></p></div>
        </>
      )}
    </div>
  );
}

export default function Share() {
  const { token } = useParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.get(`/public/share/${token}`).then((r) => setD(r.data)).catch((e) => setErr(errMsg(e))); }, [token]);
  if (err) return <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center"><Logo size={48} /><p className="font-semibold" data-testid="share-error">{err}</p></div>;
  if (!d) return <Spinner label="Opening secure document" />;
  return (
    <div className="min-h-screen bg-[#F5F9FC] p-4 sm:p-8">
      <div className="max-w-[794px] mx-auto flex flex-wrap items-center justify-between gap-3 mb-4 no-print">
        <p className="text-xs text-[#475569] flex items-center gap-1.5"><ShieldCheck size={14} className="text-[#007A99]" /> Secure link · expires {fmtDate(d.expires_at)}</p>
        <div className="flex gap-2">
          {d.lang === "en" && <Button variant="outline" size="sm" onClick={() => window.open(`${API}/public/share/${token}/pdf`, "_blank")} data-testid="share-download-pdf"><Download size={14} /> PDF</Button>}
          <Button size="sm" onClick={() => window.print()} data-testid="share-print"><Printer size={14} /> Print / Save</Button>
        </div>
      </div>
      <div className="overflow-x-auto" data-testid="share-document">
        {d.kind === "prescription" ? <RxSheet hospital={d.hospital} doctor={d.doctor} patient={d.patient} c={d.doc} lang={d.lang} tr={d.doc.translation?.content} reviewed={!!d.doc.translation?.reviewed} /> : <Simple d={d} />}
      </div>
    </div>
  );
}
