import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { PhoneOff, Mic, MicOff, VideoOff, Video as VideoIcon, Copy, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/api";
import { Logo, Spinner } from "@/components/common";

const ICE = { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] };

function useRoom(rid, k) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.get(`/video-room/${rid}`, { params: { k } }).then((r) => setInfo(r.data)).catch((e) => setErr(errMsg(e)));
  }, [rid, k]);
  return { info, err };
}

export default function VideoRoom() {
  const { rid } = useParams();
  const [sp] = useSearchParams();
  const k = sp.get("k") || "";
  const nav = useNavigate();
  const { info, err } = useRoom(rid, k);
  const local = useRef();
  const remote = useRef();
  const pcRef = useRef();
  const streamRef = useRef();
  const [state, setState] = useState("Connecting camera…");
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);

  useEffect(() => {
    if (!info) return undefined;
    let since = 0, stop = false, timer;
    const send = (kind, data) => api.post(`/video-room/${rid}/signal`, { kind, data }, { params: { k } });
    const pc = new RTCPeerConnection(ICE);
    pcRef.current = pc;
    pc.onicecandidate = (e) => e.candidate && send("ice", e.candidate.toJSON());
    pc.ontrack = (e) => { remote.current.srcObject = e.streams[0]; setState("Connected"); };
    pc.onconnectionstatechange = () => { if (["disconnected", "failed"].includes(pc.connectionState)) setState("Connection lost — waiting to reconnect"); };
    const offer = async () => { const o = await pc.createOffer(); await pc.setLocalDescription(o); await send("offer", o); };
    const poll = async () => {
      if (stop) return;
      try {
        const msgs = (await api.get(`/video-room/${rid}/signal`, { params: { since, k } })).data;
        for (const m of msgs) {
          since = Math.max(since, m.seq);
          if (m.kind === "hello" && info.me === "doctor") await offer();
          if (m.kind === "offer") { await pc.setRemoteDescription(m.data); const a = await pc.createAnswer(); await pc.setLocalDescription(a); await send("answer", a); }
          if (m.kind === "answer" && pc.signalingState === "have-local-offer") await pc.setRemoteDescription(m.data);
          if (m.kind === "ice") { try { await pc.addIceCandidate(m.data); } catch { /* stale candidate */ } }
          if (m.kind === "bye") setState("The other participant left");
        }
      } catch { /* retry next tick */ }
      timer = setTimeout(poll, 1500);
    };
    navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(async (s) => {
      streamRef.current = s;
      local.current.srcObject = s;
      s.getTracks().forEach((t) => pc.addTrack(t, s));
      setState(`Waiting for ${info.me === "doctor" ? info.patient_name : info.doctor_name} to join…`);
      since = Date.now() / 1000 - 5;
      await send("hello");
      if (info.me === "doctor") await offer();
      poll();
    }).catch(() => setState("Camera/microphone permission denied"));
    return () => { stop = true; clearTimeout(timer); send("bye").catch(() => {}); pc.close(); streamRef.current?.getTracks().forEach((t) => t.stop()); };
  }, [info, rid, k]);

  const toggle = (kind) => {
    const tracks = kind === "audio" ? streamRef.current?.getAudioTracks() : streamRef.current?.getVideoTracks();
    tracks?.forEach((t) => { t.enabled = !t.enabled; });
    kind === "audio" ? setMic(!mic) : setCam(!cam);
  };
  const end = async () => {
    if (info?.me === "doctor") { try { await api.post(`/video/rooms/${rid}/end`); } catch { /* already ended */ } }
    nav(info?.me === "doctor" ? "/doctor" : "/portal");
  };

  if (err) return <div className="min-h-screen flex items-center justify-center p-6 text-center"><div><Logo size={48} className="mx-auto mb-4" /><p className="font-semibold" data-testid="video-error">{err}</p></div></div>;
  if (!info) return <Spinner label="Joining secure room" />;
  return (
    <div className="min-h-screen bg-[#0B1B3A] text-white flex flex-col" data-testid="video-room">
      <header className="flex items-center justify-between p-4"><div className="flex items-center gap-3"><Logo size={32} /><div><p className="font-semibold">Video consultation</p><p className="text-xs text-white/60">{info.doctor_name} · {info.patient_name}</p></div></div><span className="text-xs bg-white/10 rounded-full px-3 py-1" data-testid="video-state">{state}</span></header>
      <div className="flex-1 relative p-4">
        <video ref={remote} autoPlay playsInline className="w-full h-full max-h-[75vh] object-cover rounded-2xl bg-black/40" data-testid="video-remote" />
        <video ref={local} autoPlay playsInline muted className="absolute bottom-8 right-8 w-32 sm:w-48 aspect-video object-cover rounded-xl border-2 border-[#12D9FF] bg-black" data-testid="video-local" />
      </div>
      <div className="flex justify-center gap-3 p-5">
        <Button variant="secondary" onClick={() => toggle("audio")} data-testid="video-toggle-mic">{mic ? <Mic size={16} /> : <MicOff size={16} />}</Button>
        <Button variant="secondary" onClick={() => toggle("video")} data-testid="video-toggle-cam">{cam ? <VideoIcon size={16} /> : <VideoOff size={16} />}</Button>
        {info.me === "doctor" && sessionStorage.getItem(`tq-join-${rid}`) && <Button variant="secondary" onClick={() => { navigator.clipboard.writeText(sessionStorage.getItem(`tq-join-${rid}`)); toast.success("Patient join link copied"); }} data-testid="video-copy-link"><Copy size={16} /> Patient link</Button>}
        <Button className="bg-red-600 hover:bg-red-700" onClick={end} data-testid="video-end"><PhoneOff size={16} /> {info.me === "doctor" ? "End consultation" : "Leave"}</Button>
      </div>
      {info.me === "doctor" && <p className="text-center text-xs text-white/50 pb-4 flex items-center justify-center gap-1"><MessageCircle size={12} /> The private join link is sent only to this patient (WhatsApp with consent, or their portal).</p>}
    </div>
  );
}
