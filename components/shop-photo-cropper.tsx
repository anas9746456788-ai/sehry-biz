"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/app-shell";

export function ShopPhotoCropper({ file, onCrop, onError }: {
  file: File; onCrop: (file: File | null) => void; onError: (code: string) => void;
}) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [horizontal, setHorizontal] = useState(50);
  const [vertical, setVertical] = useState(50);

  useEffect(() => {
    let cancelled = false;
    const url = URL.createObjectURL(file);
    const image = new window.Image();
    image.onload = () => {
      if (cancelled || !canvas.current) return;
      if (image.naturalWidth * image.naturalHeight > 16000000) { onError("INVALID_IMAGE"); return; }
      const context = canvas.current.getContext("2d");
      if (!context) { onError("INVALID_IMAGE"); return; }
      const width = Math.min(image.naturalWidth, image.naturalHeight * 4 / 3) / zoom;
      const height = width * 3 / 4;
      const x = (image.naturalWidth - width) * horizontal / 100;
      const y = (image.naturalHeight - height) * vertical / 100;
      context.drawImage(image, x, y, width, height, 0, 0, 800, 600);
      canvas.current.toBlob((blob) => {
        if (cancelled) return;
        if (!blob) { onError("INVALID_IMAGE"); return; }
        onCrop(new File([blob], "shop-crop.webp", { type: blob.type }));
      }, "image/webp", 0.9);
    };
    image.onerror = () => { if (!cancelled) onError("INVALID_IMAGE"); };
    image.src = url;
    return () => { cancelled = true; URL.revokeObjectURL(url); };
  }, [file, zoom, horizontal, vertical, onCrop, onError]);

  const slider = (label: string, value: number, min: number, max: number, step: number, set: (value: number) => void) =>
    <label className="block text-sm">{label}
      <input className="mt-1 block w-full accent-brand-gold" type="range" min={min} max={max} step={step} value={value}
        onChange={(event) => { onCrop(null); set(Number(event.target.value)); }} />
    </label>;

  return <div className="space-y-3 rounded-lg border border-border p-3">
    <p className="text-sm font-medium">{ar ? "قص صورة الفرع (4:3)" : "Crop shop photo (4:3)"}</p>
    <canvas ref={canvas} width={800} height={600} className="aspect-4/3 w-full max-w-md rounded border border-border" aria-label={ar ? "معاينة القص" : "Crop preview"} />
    {slider(ar ? "التكبير" : "Zoom", zoom, 1, 3, 0.1, setZoom)}
    {slider(ar ? "أفقي" : "Horizontal", horizontal, 0, 100, 1, setHorizontal)}
    {slider(ar ? "عمودي" : "Vertical", vertical, 0, 100, 1, setVertical)}
  </div>;
}
