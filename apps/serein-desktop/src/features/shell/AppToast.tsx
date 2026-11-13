import { useEffect, useState } from "react";
import { X } from "lucide-react";

export type AppNotice = { id: number; message: string; error: boolean };

export function AppToast({ notice, english, onDismiss }: { notice: AppNotice; english: boolean; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (notice.error || paused) return;
    const timer = window.setTimeout(() => onDismiss(notice.id), 5000);
    return () => window.clearTimeout(timer);
  }, [notice.id, notice.error, paused, onDismiss]);
  return <div className="app-toast" data-error={notice.error} role={notice.error ? "alert" : "status"}
    onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
    onFocus={() => setPaused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setPaused(false); }}>
    <span>{notice.message}</span>
    <button type="button" aria-label={english ? "Dismiss notification" : "关闭提示"} title={english ? "Dismiss" : "关闭"}
      onClick={() => onDismiss(notice.id)}><X size={14} aria-hidden="true" /></button>
  </div>;
}
