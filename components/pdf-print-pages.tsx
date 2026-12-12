"use client";

import { useEffect, useRef } from "react";

export function PdfPrintPages({ url, onResult }: { url: string; onResult: (url: string, success: boolean) => void }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | undefined;
    const target = container.current;
    async function render() {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      const task = pdfjs.getDocument({ url, withCredentials: true });
      loadingTask = task;
      const pdf = await task.promise;
      for (let index = 1; index <= pdf.numPages; index++) {
        if (cancelled || !target) return;
        const page = await pdf.getPage(index);
        const natural = page.getViewport({ scale: 1 });
        const scale = Math.min(1.5, 1400 / natural.width, 2000 / natural.height);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        canvas.className = "mx-auto block max-h-[250mm] max-w-full break-before-page break-inside-avoid";
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas is unavailable.");
        await page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" }).promise;
        if (cancelled) return;
        target.appendChild(canvas);
        page.cleanup();
      }
      if (!cancelled) onResult(url, true);
    }
    render().catch((error: unknown) => {
      if (!cancelled) { console.error("Could not prepare PDF for printing:", error); onResult(url, false); }
    });
    return () => {
      cancelled = true;
      target?.replaceChildren();
      if (loadingTask) void loadingTask.destroy().catch((error: unknown) => console.error("Could not close PDF renderer:", error));
    };
  }, [url, onResult]);
  return <div ref={container} />;
}
