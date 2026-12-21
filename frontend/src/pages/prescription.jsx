import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Download, Printer, Link2, MessageCircle, Languages, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { api, useQ, useAct, openPdf, errMsg } from "@/lib/api";
import { shareLink, copyText, sendWa } from "@/lib/share";
import { useAuth } from "@/context/authcontext";
import { PageHeader, Card, Spinner, Field } from "@/components/common";
import RxSheet from "@/components/rxsheet";

const LANGS = [["en", "English"], ["hi", "Hindi"], ["gu", "Gujarati"]];
const base = (c) => ({ diagnosis: (c.diagnosis || []).join(", "), advice: c.advice || "", follow_up: c.follow_up_date ? `Follow-up on ${c.follow_up_date}` : "",
  medicines: (c.medicines || []).map((m) => ({ name: m.name, dosage: m.dosage, frequency: m.frequency, duration: m.duration, instructions: m.instructions })) });

function TranslationEditor({ c, lang, content, setContent, reviewed, setReviewed, onSave, busy, canEdit }) {
  const [ai, setAi] = useState(false);
  const translate = async () => {
    setAi(true);
    try {
      const r = await api.post(`/consultations/${c.id}/translate`, { lang });
      setContent(r.data.content); setReviewed(false);
      toast.success("AI draft ready — please review every line");
    } catch (e) { toast.error(errMsg(e)); } finally { setAi(false); }
  };
  const setMed = (i, k, v) => setContent({ ...content, medicines: content.medicines.map((m, j) => (j === i ? { ...m, [k]: v } : m)) });
  return (
    <Card title="Translation review" className={`no-print lang-${lang}`} action={canEdit && <Button size="sm" variant="outline" onClick={translate} disabled={ai} data-testid="translate-ai-button">{ai ? <Loader2 size={13} className="animate-spin" /> : <Languages size={13} />} AI translate</Button>}>
      <p className="text-xs text-[#475569] mb-3">AI or manual translation. The doctor must review every line before it can be shared with the patient.</p>
      <div className="space-y-3">
        <Field label="Diagnosis"><input className="tq-input" disabled={!canEdit} value={content.diagnosis} onChange={(e) => setContent({ ...content, diagnosis: e.target.value })} data-testid="tr-diagnosis" /></Field>
        {content.medicines.map((m, i) => (
          <div key={i} className="grid grid-cols-3 gap-2"><p className="col-span-3 text-xs font-semibold">{m.name}</p>
            {["frequency", "duration", "instructions"].map((k) => <input key={k} className="tq-input" disabled={!canEdit} value={m[k] || ""} onChange={(e) => setMed(i, k, e.target.value)} data-testid={`tr-med-${i}-${k}`} />)}
          </div>
        ))}
        <Field label="Advice"><textarea className="tq-input" disabled={!canEdit} value={content.advice} onChange={(e) => setContent({ ...content, advice: e.target.value })} data-testid="tr-advice" /></Field>
        <Field label="Follow-up"><input className="tq-input" disabled={!canEdit} value={content.follow_up} onChange={(e) => setContent({ ...content, follow_up: e.target.value })} data-testid="tr-followup" /></Field>
        {canEdit && <label className="flex items-start gap-2 text-sm bg-[#F5F9FC] p-3 rounded-lg"><Checkbox checked={reviewed} onCheckedChange={(v) => setReviewed(!!v)} data-testid="tr-reviewed-checkbox" /> I have reviewed this translated medical content for accuracy.</label>}
        {canEdit && <Button className="w-full" onClick={onSave} disabled={busy} data-testid="tr-save">Save translation</Button>}
      </div>
    </Card>
  );
}

export default function Prescription() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data, isLoading } = useQ(`/consultations/${id}`);
  const { data: h } = useQ("/settings");
  const [lang, setLang] = useState("en");
  const [content, setContent] = useState(null);
  const [reviewed, setReviewed] = useState(false);
  const { run, busy } = useAct();
  const c = data?.consultation;
  useEffect(() => {
    if (!c || lang === "en") return;
    const tr = c.translations?.[lang];
    setContent(tr?.content || base(c));
    setReviewed(!!tr?.reviewed);
  }, [c, lang]);
  if (isLoading || !data || !h) return <Spinner />;
  if (c.status !== "completed") return <Card><p className="text-sm" data-testid="rx-draft-message">This consultation is still a draft. The prescription can be printed or shared only after the doctor approves and completes it.</p></Card>;
  const canEdit = user.id === c.doctor_id;
  const saved = c.translations?.[lang];
  const reviewedNow = lang === "en" || (!!saved?.reviewed && JSON.stringify(saved.content) === JSON.stringify(content));
  const share = async (wa) => {
    const url = await shareLink("prescription", id, lang);
    if (!url) return;
    if (wa) sendWa(c.patient_id, "prescription", `Dear ${c.patient_name}, your prescription from ${h.name} is available at this secure link (valid 7 days): ${url}`);
    else copyText(url);
  };
  const saveTr = () => run(() => api.put(`/consultations/${id}/translation/${lang}`, { content, reviewed, source: "doctor" }), reviewed ? "Translation reviewed & saved" : "Translation saved");

  return (
    <div>
      <PageHeader title="Prescription" sub={`${c.number} · ${c.patient_name}`}>
        <Button variant="outline" onClick={() => openPdf(`/consultations/${id}/pdf`)} data-testid="rx-download-pdf"><Download size={15} /> PDF</Button>
        <Button variant="outline" onClick={() => window.print()} disabled={!reviewedNow} title={reviewedNow ? "" : "Review and save the translation before printing"} data-testid="rx-print"><Printer size={15} /> Print</Button>
        <Button variant="outline" onClick={() => share(false)} disabled={!reviewedNow} data-testid="rx-copy-link"><Link2 size={15} /> Secure link</Button>
        <Button onClick={() => share(true)} disabled={!reviewedNow} data-testid="rx-whatsapp"><MessageCircle size={15} /> WhatsApp</Button>
      </PageHeader>
      <div className="flex gap-1 bg-white border rounded-lg p-1 w-fit mb-4 no-print" data-testid="rx-lang-tabs">
        {LANGS.map(([k, l]) => <button key={k} onClick={() => setLang(k)} data-testid={`rx-lang-${k}`} className={`px-3 py-1.5 rounded-md text-sm font-medium ${lang === k ? "bg-[#0B1B3A] text-white" : "text-[#475569]"}`}>{l}</button>)}
      </div>
      {lang !== "en" && <p className={`text-xs mb-3 no-print flex items-center gap-1.5 ${saved?.reviewed ? "text-emerald-700" : "text-amber-700"}`} data-testid="rx-translation-status"><ShieldCheck size={13} /> {saved?.reviewed ? `Reviewed by ${saved.reviewed_by}` : "Not reviewed yet — cannot be shared"}</p>}
      <div className={`grid gap-4 ${lang !== "en" ? "xl:grid-cols-[1fr_380px]" : ""}`}>
        <div className="overflow-x-auto"><RxSheet hospital={h} doctor={data.doctor} patient={data.patient} c={c} lang={lang} tr={lang !== "en" ? content : null} reviewed={reviewedNow} /></div>
        {lang !== "en" && content && <TranslationEditor c={c} lang={lang} content={content} setContent={setContent} reviewed={reviewed} setReviewed={setReviewed} onSave={saveTr} busy={busy} canEdit={canEdit} />}
      </div>
    </div>
  );
}
