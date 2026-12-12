"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/app-shell";
import { buttonClass, inputClass } from "@/components/company-shared";
import { decodeZatcaQr, type ZatcaInvoice } from "@/lib/zatca-qr";

type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorWindow = Window & { BarcodeDetector?: new (options: { formats: string[] }) => Detector };

export function BillQrScanner({ onScan }: { onScan: (invoice: ZatcaInvoice, payload: string) => void }) {
  const { language } = useLanguage(), ar = language === "ar", t = (en: string, arabic: string) => ar ? arabic : en;
  const [open, setOpen] = useState(false), [camera, setCamera] = useState(false), [payload, setPayload] = useState(""), [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null), callback = useRef(onScan);
  useEffect(() => { callback.current = onScan; }, [onScan]);
  function apply(value: string) {
    try { const invoice = decodeZatcaQr(value); onScan(invoice, value.trim()); setError(""); setCamera(false); setOpen(false); }
    catch { setError(ar ? "تعذرت قراءة رمز الفاتورة." : "Could not read the invoice code."); }
  }
  useEffect(() => {
    if (!camera) return;
    let active = true, stream: MediaStream | undefined, timer = 0;
    async function start() {
      try {
        const DetectorClass = (window as DetectorWindow).BarcodeDetector;
        if (!DetectorClass || !navigator.mediaDevices?.getUserMedia) throw new Error("CAMERA_UNAVAILABLE");
        const detector = new DetectorClass({ formats: ["qr_code"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (!active) { stream.getTracks().forEach((track) => track.stop()); return; }
        const element = video.current;
        if (!element) throw new Error("CAMERA_UNAVAILABLE");
        element.srcObject = stream; await element.play();
        const scan = async () => {
          if (!active) return;
          try {
            const found = await detector.detect(element);
            if (found[0]?.rawValue) {
              const raw = found[0].rawValue;
              try { const invoice = decodeZatcaQr(raw); callback.current(invoice, raw); setCamera(false); setOpen(false); return; }
              catch { setError(ar ? "تعذرت قراءة رمز الفاتورة." : "Could not read the invoice code."); }
            }
          } catch (cause) { console.error("Could not scan invoice:", cause); setError(ar ? "تعذر مسح الفاتورة." : "Could not scan the invoice."); setCamera(false); return; }
          timer = window.setTimeout(() => void scan(), 350);
        };
        void scan();
      } catch (cause) {
        console.error("Could not start camera:", cause);
        if (active) { setError(ar ? "الكاميرا غير متاحة. أدخل الرمز بدلًا من ذلك." : "Camera unavailable. Enter the code instead."); setCamera(false); }
      }
    }
    void start();
    return () => { active = false; window.clearTimeout(timer); stream?.getTracks().forEach((track) => track.stop()); };
  }, [camera, ar]);
  return <div><button type="button" className={buttonClass} onClick={() => setOpen(!open)}>{t("Scan Bill QR", "مسح رمز الفاتورة")}</button>
    {open && <div className="mt-2 space-y-2 rounded border border-border p-3">
      {error && <p role="alert" className="text-status-danger">{error}</p>}
      {camera && <video ref={video} muted playsInline className="max-h-64 w-full rounded bg-black object-contain" />}
      <button type="button" className={buttonClass} onClick={() => { setError(""); setCamera(!camera); }}>{camera ? t("Stop camera", "إيقاف الكاميرا") : t("Open camera", "فتح الكاميرا")}</button>
      <label className="block">{t("Invoice code", "رمز الفاتورة")}<input className={inputClass} value={payload} onChange={(e) => setPayload(e.target.value)} /></label>
      <button type="button" className={buttonClass} onClick={() => apply(payload)}>{t("Apply", "تطبيق")}</button>
    </div>}
  </div>;
}
