// Gera os ícones do aplicativo KBLO360 (aba do navegador, tela do celular, iPhone) a partir do desenho do "K".
// Uso: node scripts/gerar-icones.mjs   (rodar de novo só se o desenho mudar)
import sharp from "sharp";
import { writeFileSync } from "node:fs";

const k = (fundo) => `
  <rect width="64" height="64" rx="${fundo}" fill="#2563EB"/>
  <rect x="17" y="13" width="9" height="38" rx="2.5" fill="#fff"/>
  <path d="M27 35 C35 31 41 23 47 13" stroke="#fff" stroke-width="8" stroke-linecap="round" fill="none"/>
  <path d="M31 34 L47 51" stroke="#fff" stroke-width="8" stroke-linecap="round"/>`;

// Ícone normal (cantos arredondados)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${k(15)}</svg>`;
// "Maskable" (Android recorta em círculo): fundo cheio e o K menor no centro, com margem de segurança.
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="#2563EB"/>
  <g transform="translate(12.8 12.8) scale(0.6)">${k(0)}</g></svg>`;

writeFileSync("src/app/icon.svg", svg);
await sharp(Buffer.from(svg)).resize(192, 192).png().toFile("public/icones/icone-192.png");
await sharp(Buffer.from(svg)).resize(512, 512).png().toFile("public/icones/icone-512.png");
await sharp(Buffer.from(maskable)).resize(512, 512).png().toFile("public/icones/icone-maskable-512.png");
// iPhone: sem transparência e sem cantos (o iPhone arredonda sozinho)
const iphone = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${k(0)}</svg>`;
await sharp(Buffer.from(iphone)).resize(180, 180).png().toFile("src/app/apple-icon.png");
console.log("ícones gerados");
