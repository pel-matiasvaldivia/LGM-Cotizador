using System;
using System.Collections.Generic;
using System.Globalization;

namespace ConectorTekla
{
    /// <summary>
    /// Cuentas que no dependen de Tekla: el giro del perfil alrededor de su eje
    /// y el perfil paramétrico de respaldo. Separadas para poder probarlas sin
    /// Tekla instalado.
    /// </summary>
    public static class Geometria
    {
        public static double[] Restar(double[] a, double[] b) => new[] { a[0] - b[0], a[1] - b[1], a[2] - b[2] };
        public static double Punto(double[] a, double[] b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        public static double[] Cruz(double[] a, double[] b) =>
            new[] { a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0] };
        public static double Norma(double[] a) => Math.Sqrt(Punto(a, a));
        public static double[] Unitario(double[] a) { var n = Norma(a); return n < 1e-9 ? new double[] { 0, 0, 0 } : new[] { a[0] / n, a[1] / n, a[2] / n }; }

        /// <summary>v sin su componente sobre el eje (unitario).</summary>
        public static double[] Proyectar(double[] v, double[] eje)
        {
            var d = Punto(v, eje);
            return Unitario(new[] { v[0] - d * eje[0], v[1] - d * eje[1], v[2] - d * eje[2] });
        }

        /// <summary>
        /// Giro (grados) que hay que darle al perfil alrededor de su eje para
        /// que su altura apunte hacia `canto`. Sin giro, Tekla orienta la altura
        /// hacia +Z en las piezas no verticales y hacia la referencia
        /// configurada (X o Y) en las verticales.
        /// </summary>
        public static double GiroDelPerfil(double[] inicio, double[] fin, double[] canto, string referenciaColumnas)
        {
            var eje = Unitario(Restar(fin, inicio));
            var vertical = Math.Abs(eje[2]) > 0.999;
            var referencia = vertical
                ? (referenciaColumnas == "X" ? new double[] { 1, 0, 0 } : new double[] { 0, 1, 0 })
                : new double[] { 0, 0, 1 };
            var sinGiro = Proyectar(referencia, eje);
            var deseado = Proyectar(canto, eje);
            if (Norma(sinGiro) < 1e-6 || Norma(deseado) < 1e-6) return 0;
            var angulo = Math.Atan2(Punto(Cruz(sinGiro, deseado), eje), Punto(sinGiro, deseado)) * 180 / Math.PI;
            return Math.Round(angulo, 3);
        }

        private static string Mm(double v) => Math.Round(v, 1).ToString("0.#", CultureInfo.InvariantCulture);

        /// <summary>El perfil paramétrico armado con las medidas, según la plantilla de su forma.</summary>
        public static string PerfilParametrico(string forma, Medidas m, IDictionary<string, string> plantillas)
        {
            if (m == null || plantillas == null || !plantillas.TryGetValue(forma ?? "", out var plantilla)) return null;
            var t = m.alma > 0 ? m.alma : m.ala;
            return plantilla
                .Replace("{h}", Mm(m.altura)).Replace("{b}", Mm(m.ancho))
                .Replace("{tw}", Mm(m.alma)).Replace("{tf}", Mm(m.ala))
                .Replace("{t}", Mm(t)).Replace("{c}", Mm(m.pestana)).Replace("{d}", Mm(m.diametro));
        }
    }
}
