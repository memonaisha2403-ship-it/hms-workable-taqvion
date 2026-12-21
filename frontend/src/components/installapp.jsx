import { useState } from "react";
import { Download, Share, PlusSquare, MoreVertical, MonitorDown, CheckCircle2, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useInstall, isIOS } from "@/lib/pwa";
import { Logo } from "./common";

const Step = ({ icon: I, children }) => (
  <li className="flex items-start gap-3 text-sm"><span className="p-2 rounded-lg bg-[#E8F8FC] text-[#007A99] shrink-0"><I size={16} /></span><span className="pt-1">{children}</span></li>
);

function Guide({ open, onClose }) {
  const ios = isIOS();
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-md" data-testid="install-guide-dialog">
        <DialogHeader><DialogTitle className="flex items-center gap-3"><Logo size={36} /> Install TAQVION HMS</DialogTitle></DialogHeader>
        <p className="text-sm text-[#475569]">Get a full-screen app with its own icon, faster launch and offline app shell. Patient records are never stored offline.</p>
        {ios ? (
          <ol className="space-y-3" data-testid="install-steps-ios">
            <Step icon={Share}>Open this page in <b>Safari</b> and tap the <b>Share</b> button.</Step>
            <Step icon={PlusSquare}>Scroll and choose <b>Add to Home Screen</b>.</Step>
            <Step icon={CheckCircle2}>Tap <b>Add</b>. TAQVION HMS appears on your home screen.</Step>
          </ol>
        ) : (
          <ol className="space-y-3" data-testid="install-steps-other">
            <Step icon={MoreVertical}><b>Android (Chrome/Edge):</b> open the browser menu ⋮ and tap <b>Install app</b> or <b>Add to Home screen</b>.</Step>
            <Step icon={MonitorDown}><b>Desktop (Chrome/Edge):</b> click the install icon at the right of the address bar, or menu ⋮ → <b>Install TAQVION HMS</b>.</Step>
            <Step icon={CheckCircle2}>Firefox and some browsers do not support installing; use Chrome, Edge or Safari.</Step>
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function InstallButton({ variant = "outline", compact = false, className = "" }) {
  const { canPrompt, installed, install } = useInstall();
  const [guide, setGuide] = useState(false);
  if (installed) return null;
  const click = async () => {
    if (canPrompt) {
      if (await install()) toast.success("TAQVION HMS installed");
    } else setGuide(true);
  };
  return (
    <>
      <Button type="button" variant={variant} size={compact ? "sm" : "default"} onClick={click} className={className} data-testid={compact ? "install-app-button-compact" : "install-app-button"}>
        <Download size={15} /> {compact ? <span className="hidden sm:inline">Install app</span> : "Install app"}
      </Button>
      <Guide open={guide} onClose={() => setGuide(false)} />
    </>
  );
}

export function InstallReminder({ userId }) {
  const { installed } = useInstall();
  const key = `tq-install-card-${userId}`;
  const [hidden, setHidden] = useState(() => !!localStorage.getItem(key));
  if (installed || hidden) return null;
  const dismiss = () => { localStorage.setItem(key, "1"); setHidden(true); };
  return (
    <div className="fixed bottom-20 md:bottom-6 right-4 left-4 md:left-auto md:w-96 z-40 tq-card p-5 shadow-xl tq-fade no-print" data-testid="install-reminder-card">
      <div className="flex gap-3">
        <Logo size={44} />
        <div className="flex-1">
          <p className="font-semibold">Install TAQVION HMS</p>
          <p className="text-sm text-[#475569] mt-1">Open the hospital workspace in one tap from your home screen or desktop, full-screen and faster.</p>
        </div>
      </div>
      <div className="flex justify-end gap-2 mt-4">
        <Button type="button" variant="ghost" size="sm" onClick={dismiss} data-testid="install-reminder-dismiss">Not now</Button>
        <InstallButton variant="default" />
      </div>
    </div>
  );
}

export function UpdateBanner() {
  const { update } = useInstall();
  if (!update) return null;
  return (
    <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-[#0B1B3A] text-white rounded-xl shadow-lg px-4 py-3 flex items-center gap-3 text-sm no-print" data-testid="app-update-banner">
      A new version of TAQVION HMS is available.
      <Button size="sm" variant="secondary" onClick={() => window.location.reload()} data-testid="app-update-reload"><RefreshCw size={13} /> Update</Button>
    </div>
  );
}
