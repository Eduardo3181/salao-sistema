import type { MetadataRoute } from "next";

/** Dados para instalar o KBLO360 no celular ou no computador (PWA). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "KBLO360 — Gestão Inteligente",
    short_name: "KBLO360",
    description: "Gestão inteligente para quem vive de beleza: agenda, comanda, comissão e caixa.",
    lang: "pt-BR",
    start_url: "/painel",
    display: "standalone",
    background_color: "#F8F9FA",
    theme_color: "#2563EB",
    icons: [
      { src: "/icones/icone-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icones/icone-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icones/icone-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
