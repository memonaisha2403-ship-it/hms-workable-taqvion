import "@/app.css";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider, useAuth, HOME } from "@/context/authcontext";
import AppShell from "@/components/appshell";
import { Spinner } from "@/components/common";
import Login from "@/pages/login";
import Founder from "@/pages/founder";
import Dashboard from "@/pages/dashboard";
import Patients from "@/pages/patients";
import PatientDetail from "@/pages/patientdetails";
import Appointments from "@/pages/appoinment";
import Doctor from "@/pages/doctor";
import Consultation from "@/pages/consultation";
import Prescription from "@/pages/prescription";
import Lab from "@/pages/lab";
import Pharmacy from "@/pages/pharmacy";
import Billing from "@/pages/billing";
import Staff from "@/pages/staff";
import Communications from "@/pages/communication";
import SettingsPage from "@/pages/settings";
import MyWork from "@/pages/mywork";
import VideoRoom from "@/pages/videoroom";
import Portal from "@/pages/portal";
import Share from "@/pages/share";

const qc = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: true, staleTime: 2000 } } });

function Guard({ children, mod, roles }) {
  const { me, can, user } = useAuth();
  if (me === undefined) return <Spinner label="Securing session" />;
  if (!me) return <Navigate to="/login" replace />;
  if ((mod && !can(mod)) || (roles && !roles.includes(user.role))) return <Navigate to={HOME[user.role] || "/login"} replace />;
  return children;
}

function Home() {
  const { me, user } = useAuth();
  if (me === undefined) return <Spinner label="Securing session" />;
  return <Navigate to={me ? HOME[user.role] : "/login"} replace />;
}

function App() {
  return (
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login />} />
            <Route path="/share/:token" element={<Share />} />
            <Route path="/video/:rid" element={<VideoRoom />} />
            <Route path="/portal" element={<Guard roles={["patient"]}><Portal /></Guard>} />
            <Route element={<Guard><AppShell /></Guard>}>
              <Route path="/founder" element={<Guard roles={["founder"]}><Founder /></Guard>} />
              <Route path="/dashboard" element={<Guard mod="dashboard"><Dashboard /></Guard>} />
              <Route path="/patients" element={<Guard mod="patients"><Patients /></Guard>} />
              <Route path="/patients/:id" element={<Guard mod="patients"><PatientDetail /></Guard>} />
              <Route path="/appointments" element={<Guard mod="appointments"><Appointments /></Guard>} />
              <Route path="/doctor" element={<Guard roles={["doctor"]}><Doctor /></Guard>} />
              <Route path="/consultation/:id" element={<Guard mod="consultations"><Consultation /></Guard>} />
              <Route path="/prescription/:id" element={<Guard mod="consultations"><Prescription /></Guard>} />
              <Route path="/lab" element={<Guard mod="lab"><Lab /></Guard>} />
              <Route path="/pharmacy" element={<Guard mod="pharmacy"><Pharmacy /></Guard>} />
              <Route path="/billing" element={<Guard mod="billing"><Billing /></Guard>} />
              <Route path="/communications" element={<Guard mod="communications"><Communications /></Guard>} />
              <Route path="/staff" element={<Guard mod="staff"><Staff /></Guard>} />
              <Route path="/settings" element={<Guard mod="settings"><SettingsPage /></Guard>} />
              <Route path="/my-work" element={<MyWork />} />
            </Route>
            <Route path="*" element={<Home />} />
          </Routes>
        </BrowserRouter>
        <Toaster position="top-right" richColors />
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
