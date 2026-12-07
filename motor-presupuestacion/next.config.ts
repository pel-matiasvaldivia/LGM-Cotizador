import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["@react-pdf/renderer", "pg"],

  // La memoria de cálculo abre las fuentes desde el disco, y el rastreo de
  // archivos del build no puede verlas porque la ruta se arma en tiempo de
  // ejecución. Sin esto, el .ttf no entra en la imagen y la memoria rompe
  // recién en producción, que es el peor momento para enterarse.
  outputFileTracingIncludes: {
    "/api/calculo/memoria": ["src/lib/fonts/**/*"],
  },
};

export default nextConfig;
