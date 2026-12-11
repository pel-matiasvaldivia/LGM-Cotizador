using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;

namespace ConectorTekla
{
    /// <summary>appsettings.json, al lado del ejecutable.</summary>
    public class Configuracion
    {
        public string Url { get; set; }
        public string Token { get; set; }
        public int IntervaloSegundos { get; set; } = 30;

        /// <summary>Atributo de usuario con la llave estable de la pieza en el cotizador.</summary>
        public string AtributoClave { get; set; } = "LGM_CLAVE";
        /// <summary>Atributo de usuario con el id del proyecto del cotizador.</summary>
        public string AtributoProyecto { get; set; } = "LGM_PROYECTO";
        /// <summary>Si una pieza tiene este atributo en 1, el conector no la toca: la ajustó oficina técnica.</summary>
        public string AtributoFija { get; set; } = "LGM_FIJA";

        /// <summary>
        /// Hacia dónde apunta, sin rotación, la altura del perfil de una pieza
        /// vertical (columna) en este entorno: "X" o "Y". Se verifica con la
        /// primera obra: si las columnas quedan giradas 90°, se cambia.
        /// </summary>
        public string ReferenciaColumnas { get; set; } = "Y";

        /// <summary>
        /// Plantillas de perfil paramétrico para cuando Tekla no reconoce el
        /// nombre del perfil. {h} altura, {b} ancho, {tw} alma, {tf} ala,
        /// {t} espesor, {c} pestaña, {d} diámetro (mm).
        /// </summary>
        public Dictionary<string, string> PerfilesParametricos { get; set; } = new Dictionary<string, string>();

        /// <summary>Acero del cotizador → material del catálogo de Tekla.</summary>
        public Dictionary<string, string> Materiales { get; set; } = new Dictionary<string, string>();

        public static Configuracion Leer()
        {
            var ruta = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "appsettings.json");
            if (!File.Exists(ruta))
                throw new InvalidOperationException(
                    "Falta appsettings.json al lado del ejecutable. Copiá appsettings.ejemplo.json y completá la dirección y el token.");
            var c = JsonConvert.DeserializeObject<Configuracion>(File.ReadAllText(ruta));
            if (string.IsNullOrWhiteSpace(c.Url) || string.IsNullOrWhiteSpace(c.Token))
                throw new InvalidOperationException("appsettings.json: faltan Url o Token.");
            c.Url = c.Url.TrimEnd('/');
            if (c.IntervaloSegundos < 5) c.IntervaloSegundos = 5;
            return c;
        }
    }
}
