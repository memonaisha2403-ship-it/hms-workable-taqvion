import { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export const HOME = { admin: "/dashboard", doctor: "/doctor", reception: "/appointments", nurse: "/appointments", lab: "/lab", pharmacy: "/pharmacy",
  billing: "/billing", staff: "/my-work", founder: "/founder", patient: "/portal" };

export function AuthProvider({ children }) {
  const [me, setMe] = useState(undefined);
  const qc = useQueryClient();
  const lastUser = useRef(null);
  const load = useCallback(async () => {
    try {
      const data = (await api.get("/auth/me")).data;
      if (lastUser.current && lastUser.current !== data.user.id) qc.clear();
      lastUser.current = data.user.id;
      setMe(data);
    } catch {
      qc.clear();
      setMe(null);
    }
  }, [qc]);
  const logout = useCallback(async () => {
    try { await api.post("/auth/logout"); } catch { /* already logged out */ }
    qc.clear();
    lastUser.current = null;
    setMe(null);
  }, [qc]);
  useEffect(() => {
    load();
    const h = () => { qc.clear(); lastUser.current = null; setMe(null); };
    window.addEventListener("tq-logout", h);
    return () => window.removeEventListener("tq-logout", h);
  }, [load, qc]);
  const can = (m) => !!me?.perms?.includes(m);
  return <AuthCtx.Provider value={{ me, user: me?.user, hospital: me?.hospital, load, logout, can }}>{children}</AuthCtx.Provider>;
}
