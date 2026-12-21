import { useState } from "react";
import { Users, UserPlus, CalendarCheck, Stethoscope, Hourglass, FlaskConical, Pill, IndianRupee, AlertCircle, Download } from "lucide-react";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, PieChart, Pie, Cell, Legend } from "recharts";
import { Button } from "@/components/ui/button";
import { useQ, inr, download } from "@/lib/api";
import { PageHeader, Card, Stat, Spinner, Empty } from "@/components/common";

const COLORS = ["#0B1B3A", "#12D9FF", "#0284C7", "#10B981", "#94A3B8", "#F59E0B"];

export default function Dashboard() {
  const [range, setRange] = useState("week");
  const { data: d, isLoading } = useQ("/dashboard", { range }, { live: true });
  if (isLoading || !d) return <Spinner />;
  return (
    <div>
      <PageHeader title="Hospital overview" sub="Live operational and financial snapshot.">
        <div className="flex bg-white border rounded-lg p-1" data-testid="range-filter">
          {["day", "week", "month"].map((r) => (
            <button key={r} onClick={() => setRange(r)} data-testid={`range-${r}`} className={`px-3 py-1.5 rounded-md text-sm font-medium capitalize ${range === r ? "bg-[#0B1B3A] text-white" : "text-[#475569]"}`}>{r === "day" ? "Today" : r === "week" ? "7 days" : "30 days"}</button>
          ))}
        </div>
        <Button variant="outline" onClick={() => download("/reports/export", "collections.csv", { type: "collections" })} data-testid="dashboard-export"><Download size={14} /> Export collections</Button>
      </PageHeader>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Stat label="Total patients" value={d.total_patients} icon={Users} testid="stat-total-patients" />
        <Stat label="Today's registrations" value={d.today_registrations} icon={UserPlus} testid="stat-today-registrations" />
        <Stat label="Today's appointments" value={d.today_appointments} icon={CalendarCheck} testid="stat-today-appointments" />
        <Stat label="Doctors available" value={`${d.doctors_available}/${d.doctors_total}`} icon={Stethoscope} hint="Checked in today" testid="stat-doctors" />
        <Stat label="Pending consultations" value={d.pending_consultations} icon={Hourglass} testid="stat-pending-consults" />
        <Stat label="Lab requests pending" value={d.lab_pending} icon={FlaskConical} testid="stat-lab-pending" />
        <Stat label="Pharmacy stock" value={inr(d.stock_value)} icon={Pill} hint={`${d.low_stock} item(s) low`} testid="stat-stock" />
        <Stat label="Revenue (period)" value={inr(d.revenue)} icon={IndianRupee} hint={`Outstanding ${inr(d.outstanding)} · ${d.outstanding_count} invoices`} testid="stat-revenue" />
      </div>
      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Patient visits & revenue" className="lg:col-span-2" data-testid="chart-visits">
          <div className="h-72">
            <ResponsiveContainer>
              <AreaChart data={d.series}>
                <defs><linearGradient id="gv" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#12D9FF" stopOpacity={0.35} /><stop offset="100%" stopColor="#12D9FF" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#EEF2F7" />
                <XAxis dataKey="date" fontSize={11} stroke="#94A3B8" />
                <YAxis yAxisId="l" fontSize={11} stroke="#94A3B8" allowDecimals={false} />
                <YAxis yAxisId="r" orientation="right" fontSize={11} stroke="#94A3B8" />
                <Tooltip />
                <Area yAxisId="l" type="monotone" dataKey="visits" stroke="#0B1B3A" fill="url(#gv)" strokeWidth={2} name="Visits" />
                <Area yAxisId="r" type="monotone" dataKey="revenue" stroke="#12D9FF" fill="transparent" strokeWidth={2} name="Revenue ₹" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Revenue by service" data-testid="chart-revenue-category">
          {d.revenue_by_category.length === 0 ? <Empty text="No invoices in this period" /> : (
            <div className="h-72"><ResponsiveContainer><PieChart>
              <Pie data={d.revenue_by_category} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={2}>
                {d.revenue_by_category.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie><Tooltip formatter={(v) => inr(v)} /><Legend />
            </PieChart></ResponsiveContainer></div>
          )}
        </Card>
        <Card title="Department performance" className="lg:col-span-3" data-testid="chart-departments">
          {d.departments.length === 0 ? <Empty text="No appointments in this period" /> : (
            <div className="h-64"><ResponsiveContainer><BarChart data={d.departments}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EEF2F7" /><XAxis dataKey="name" fontSize={11} stroke="#94A3B8" /><YAxis fontSize={11} allowDecimals={false} stroke="#94A3B8" />
              <Tooltip /><Legend /><Bar dataKey="total" fill="#0B1B3A" name="Appointments" radius={[4, 4, 0, 0]} /><Bar dataKey="completed" fill="#12D9FF" name="Completed" radius={[4, 4, 0, 0]} />
            </BarChart></ResponsiveContainer></div>
          )}
        </Card>
      </div>
      {d.outstanding > 0 && <p className="mt-4 text-sm text-amber-700 flex items-center gap-2"><AlertCircle size={14} /> {inr(d.outstanding)} outstanding across {d.outstanding_count} invoices.</p>}
    </div>
  );
}
