import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Shehry_Biz",
    short_name: "Shehry_Biz",
    start_url: "/",
    display: "standalone",
    theme_color: "#0B1F3A",
    background_color: "#0B1F3A",
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
