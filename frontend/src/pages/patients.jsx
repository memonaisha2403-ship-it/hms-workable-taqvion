import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { UserPlus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useQ, fmtDate } from "@/lib/api";
import { PageHeader, Card, Spinner, Empty, Pager, Table } from "@/components/common";
import PatientForm from "@/components/patientform";

export default function Patients() {
  const [sp] = useSearchParams();
  const [q, setQ] = useState(sp.get("q") || "");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const { data, isLoading } = useQ("/patients", { q, page }, { live: true });
  return (
    <div>
      <PageHeader title="Patients" sub="Search, register and open patient records.">
        <Button onClick={() => setOpen(true)} data-testid="register-patient-button"><UserPlus size={16} /> Register patient</Button>
      </PageHeader>
      <Card>
        <div className="relative mb-4 max-w-md">
          <Search size={15} className="absolute left-3 top-3 text-[#94A3B8]" />
          <input className="tq-input pl-9" placeholder="Search name, mobile or UHID" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} data-testid="patients-search-input" />
        </div>
        {isLoading ? <Spinner /> : !data?.items.length ? <Empty text={q ? "No matching patients" : "No patients registered yet"} /> : (
          <>
            <Table head={["UHID", "Name", "Mobile", "Age / Gender", "Blood", "Registered"]} testid="patients-table">
              {data.items.map((p) => (
                <tr key={p.id} className="cursor-pointer" onClick={() => nav(`/patients/${p.id}`)} data-testid={`patient-row-${p.uhid}`}>
                  <td className="font-mono text-xs">{p.uhid}</td><td className="font-semibold">{p.name}</td><td>{p.mobile}</td>
                  <td>{p.age ?? "-"} / {p.gender}</td><td>{p.blood_group || "-"}</td><td>{fmtDate(p.created_at)}</td>
                </tr>
              ))}
            </Table>
            <Pager page={page} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
      <PatientForm open={open} onOpenChange={setOpen} onCreated={(p) => nav(`/patients/${p.id}`)} />
    </div>
  );
}
