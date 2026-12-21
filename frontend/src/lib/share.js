import { api, errMsg } from "./api";
import { toast } from "sonner";

export async function sendWa(patient_id, kind, text) {
  try {
    const r = await api.post("/communications/whatsapp", { patient_id, kind, text });
    window.open(r.data.url, "_blank", "noopener");
    return true;
  } catch (e) {
    toast.error(errMsg(e));
    return false;
  }
}

export async function shareLink(kind, ref_id, lang = "en") {
  try {
    const r = await api.post("/share", { kind, ref_id, lang });
    return `${window.location.origin}/share/${r.data.token}`;
  } catch (e) {
    toast.error(errMsg(e));
    return null;
  }
}

export async function copyText(t) {
  await navigator.clipboard.writeText(t);
  toast.success("Secure link copied");
}
