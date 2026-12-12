"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/app-shell";

export function DocumentCropper({ file, width, height, onCrop, onError }: {
  file: File; width: number; height: number; onCrop: (file: File | null) => void; onError: (message: string) => void;
}) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(50);
  const [y, setY] = useState(50);
  useEffect(() => {
    let cancelled = false;
    const url = URL.createObjectURL(file);
    const image = new window.Image();
    image.onload = () => {
      if (cancelled || !canvas.current) return;
      if (image.naturalWidth * image.naturalHeight > 16000000) { onError("INVALID_IMAGE"); return; }
      const context = canvas.current.getContext("2d");
      if (!context) { onError("INVALID_IMAGE"); return; }
      const cropWidth = Math.min(image.naturalWidth, image.naturalHeight * width / height) / zoom;
      const cropHeight = cropWidth * height / width;
      context.drawImage(image, (image.naturalWidth - cropWidth) * x / 100, (image.naturalHeight - cropHeight) * y / 100,
        cropWidth, cropHeight, 0, 0, width, height);
      canvas.current.toBlob((blob) => {
        if (cancelled) return;
        if (!blob) { onError("INVALID_IMAGE"); return; }
        onCrop(new File([blob], "document.webp", { type: blob.type }));
      }, "image/webp", 0.9);
    };
    image.onerror = () => { if (!cancelled) onError("INVALID_IMAGE"); };
    image.src = url;
    return () => { cancelled = true; URL.revokeObjectURL(url); };
  }, [file, width, height, zoom, x, y, onCrop, onError]);
  function slider(label: string, value: number, min: number, max: number, step: number, set: (value: number) => void) {
    return <label className="block text-sm">{label}<input type="range" min={min} max={max} step={step} value={value}
      className="block w-full accent-brand-gold" onChange={(event) => { onCrop(null); set(Number(event.target.value)); }} /></label>;
  }
  return <div className="space-y-2 rounded border border-brand-gold p-3">
    <p className="text-sm">{ar ? "إطار القص الثابت" : "Fixed crop frame"} — {width} × {height}px</p>
    <canvas ref={canvas} width={width} height={height} aria-label={ar ? "معاينة القص" : "Crop preview"} className="w-full max-w-sm border border-brand-gold" />
    {slider(ar ? "التكبير" : "Zoom", zoom, 1, 3, 0.1, setZoom)}
    {slider(ar ? "أفقي" : "Horizontal", x, 0, 100, 1, setX)}
    {slider(ar ? "عمودي" : "Vertical", y, 0, 100, 1, setY)}
  </div>;
}
