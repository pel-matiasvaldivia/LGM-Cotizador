import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import BrandStyle from "@/components/branding/BrandStyle";
import { getBrandActual } from "@/lib/tenant";

// Noto Sans variable, servida desde el repo (ver fonts/README.md).
//
// Era `next/font/google`, que descarga la tipografía DURANTE EL BUILD. Eso
// hacía que armar la imagen de Docker dependiera de que fonts.gstatic.com
// contestara desde el runner, y cuando no contestaba el build fallaba con un
// error de módulo no encontrado que no menciona la red por ningún lado.
//
// El archivo es variable: cubre de 100 a 900 en un solo .woff2, así que pesa
// menos que los seis pesos estáticos que se bajaban antes.
const notoSans = localFont({
  src: "./fonts/NotoSans-Variable-latin.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-noto-sans",
  display: "swap",
  // Mantiene el ajuste de métricas contra la fuente de sistema, que es lo que
  // evita el salto de maquetado mientras carga.
  adjustFontFallback: "Arial",
});

// Título y descripción los define la empresa dueña del dominio. Resolverla lee
// el Host, y eso ya hace que cada ruta se renderice en runtime: la imagen de
// Docker es común a todos los tenants, así que nada puede quedar horneado en el
// build.
export async function generateMetadata(): Promise<Metadata> {
  const { meta } = await getBrandActual();
  return { title: meta.title, description: meta.description };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const brand = await getBrandActual();

  return (
    <html lang="es" className={`${notoSans.variable} h-full antialiased`}>
      <body className={`min-h-full flex flex-col font-[family-name:var(--font-noto-sans)]`}>
        {/* Paleta de la marca: alimenta todas las utilidades *-brand* */}
        <BrandStyle brand={brand} />
        {children}
      </body>
    </html>
  );
}
