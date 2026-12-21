import { useState } from "react";
import { Send, Megaphone } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { api, useQ, useAct, fmtDate, fmtTime } from "@/lib/api";
import { PageHeader, Card, Empty, Field, Table } from "@/components/common";

function Messages() {
  const { data: threads = [] } = useQ("/messages", null, { live: true });
  const [pid, setPid] = useState(null);
  const { data: msgs = [] } = useQ(pid ? `/messages/${pid}` : null, null, { live: true });
  const [text, setText] = useState("");
  const { run } = useAct();
  return (
    <div className="grid md:grid-cols-[280px_1fr] gap-4">
      <Card title="Patient threads">
        {!threads.length ? <Empty text="No messages yet" /> : threads.map((t) => (
          <button key={t.patient_id} onClick={() => setPid(t.patient_id)} className={`w-full text-left p-2.5 rounded-lg mb-1 ${pid === t.patient_id ? "bg-[#E8F8FC]" : "hover:bg-[#F5F9FC]"}`} data-testid={`thread-${t.patient_id}`}>
            <p className="font-semibold text-sm flex justify-between">{t.patient_name}{t.unread > 0 && <span className="text-[10px] bg-[#12D9FF] rounded-full px-1.5">{t.unread}</span>}</p>
            <p className="text-xs text-[#94A3B8] truncate">{t.last}</p>
          </button>
        ))}
      </Card>
      <Card title="Conversation">
        {!pid ? <Empty text="Select a thread" /> : (
          <>
            <div className="space-y-2 max-h-[50vh] overflow-y-auto mb-3" data-testid="message-list">
              {msgs.map((m) => <div key={m.id} className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${m.from === "hospital" ? "ml-auto bg-[#0B1B3A] text-white" : "bg-[#F5F9FC]"}`}>{m.text}<p className="text-[10px] opacity-60 mt-1">{m.by || m.patient_name} · {fmtDate(m.created_at)} {fmtTime(m.created_at)}</p></div>)}
            </div>
            <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/messages/${pid}`, { text }))) setText(""); }}>
              <input className="tq-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply securely" data-testid="message-reply-input" />
              <Button disabled={!text.trim()} data-testid="message-reply-send"><Send size={14} /></Button>
            </form>
          </>
        )}
      </Card>
    </div>
  );
}

function Announcements() {
  const { data = [] } = useQ("/announcements");
  const [f, setF] = useState({ title: "", body: "" });
  const { run, busy } = useAct();
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <Card title="New announcement / circular">
        <p className="text-xs text-[#475569] mb-3">Published on the patient portal for all patients of this hospital.</p>
        <Field label="Title" className="mb-3"><input className="tq-input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="announcement-title" /></Field>
        <Field label="Message" className="mb-3"><textarea className="tq-input" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} data-testid="announcement-body" /></Field>
        <Button disabled={busy || !f.title || !f.body} onClick={async () => { if (await run(() => api.post("/announcements", f), "Published")) setF({ title: "", body: "" }); }} data-testid="announcement-publish"><Megaphone size={14} /> Publish</Button>
      </Card>
      <Card title="Published">{!data.length ? <Empty /> : data.map((a) => <div key={a.id} className="border-b py-2"><p className="font-semibold text-sm">{a.title}</p><p className="text-sm text-[#475569]">{a.body}</p><p className="text-xs text-[#94A3B8]">{fmtDate(a.created_at)} · {a.by}</p></div>)}</Card>
    </div>
  );
}

function Log() {
  const { data = [] } = useQ("/communications", null, { live: true });
  return (
    <Card title="Communication history">
      {!data.length ? <Empty text="No messages sent yet" /> : <Table head={["When", "Patient", "Channel", "Type", "Message", "By"]} testid="comm-log-table">{data.map((c) => <tr key={c.id}><td className="whitespace-nowrap text-xs">{fmtDate(c.created_at)} {fmtTime(c.created_at)}</td><td>{c.patient_name}</td><td className="capitalize">{c.channel}</td><td className="text-xs">{c.kind.replace(/_/g, " ")}</td><td className="text-xs max-w-sm">{c.text}</td><td className="text-xs">{c.by}</td></tr>)}</Table>}
    </Card>
  );
}

export default function Communications() {
  return (
    <div>
      <PageHeader title="Communications" sub="Secure patient messages, announcements and WhatsApp history. Messages are only sent to patients who gave consent." />
      <Tabs defaultValue="messages">
        <TabsList className="mb-4"><TabsTrigger value="messages" data-testid="tab-messages">Messages</TabsTrigger><TabsTrigger value="announcements" data-testid="tab-announcements">Announcements</TabsTrigger><TabsTrigger value="log" data-testid="tab-comm-log">History</TabsTrigger></TabsList>
        <TabsContent value="messages"><Messages /></TabsContent>
        <TabsContent value="announcements"><Announcements /></TabsContent>
        <TabsContent value="log"><Log /></TabsContent>
      </Tabs>
    </div>
  );
}
