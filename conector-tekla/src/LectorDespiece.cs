using System.Collections.Generic;
using Tekla.Structures.Model;

namespace ConectorTekla
{
    /// <summary>
    /// Lee todas las piezas del modelo, con los valores que calcula Tekla
    /// (perfil, material, largo y peso reales). Incluye lo que oficina técnica
    /// agregó: chapas, rigidizadores, conexiones.
    /// </summary>
    public static class LectorDespiece
    {
        public static List<PiezaDeTekla> Leer(Model modelo, Configuracion c)
        {
            var piezas = new List<PiezaDeTekla>();
            var e = modelo.GetModelObjectSelector().GetAllObjects();
            e.AutoFetch = true;
            while (e.MoveNext())
            {
                if (!(e.Current is Part parte)) continue;
                string perfil = "", material = "", conjunto = "", clave = "";
                double largo = 0, peso = 0;
                parte.GetReportProperty("PROFILE", ref perfil);
                parte.GetReportProperty("MATERIAL", ref material);
                parte.GetReportProperty("LENGTH", ref largo);
                parte.GetReportProperty("WEIGHT", ref peso);
                parte.GetReportProperty("ASSEMBLY_POS", ref conjunto);
                parte.GetUserProperty(c.AtributoClave, ref clave);
                piezas.Add(new PiezaDeTekla
                {
                    clave = string.IsNullOrEmpty(clave) ? null : clave,
                    guid = parte.Identifier.GUID.ToString(),
                    nombre = parte.Name,
                    perfil = string.IsNullOrEmpty(perfil) ? parte.Profile.ProfileString : perfil,
                    material = string.IsNullOrEmpty(material) ? parte.Material.MaterialString : material,
                    largoMm = largo,
                    pesoKg = peso,
                    conjunto = conjunto,
                });
            }
            return piezas;
        }
    }
}
