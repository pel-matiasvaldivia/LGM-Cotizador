// El contrato con el cotizador (ver motor-presupuestacion/src/lib/tekla/trabajo.ts).
// Si se cambia allá, se cambia acá: VERSION_CONTRATO tiene que coincidir.

using System.Collections.Generic;

namespace ConectorTekla
{
    public static class Contrato
    {
        public const int Version = 1;
    }

    public class TrabajoResumen
    {
        public string id { get; set; }
        public string estado { get; set; }
        public string proyecto { get; set; }
        public string cliente { get; set; }
        public int? calculo_version { get; set; }
        public string creado { get; set; }
    }

    public class ListaTrabajos
    {
        public List<TrabajoResumen> trabajos { get; set; } = new List<TrabajoResumen>();
    }

    public class Medidas
    {
        public double altura { get; set; }
        public double ancho { get; set; }
        public double alma { get; set; }
        public double ala { get; set; }
        public double pestana { get; set; }
        public double diametro { get; set; }
    }

    public class PiezaParaTekla
    {
        public string clave { get; set; }
        public string nombre { get; set; }
        public string subconjunto { get; set; }
        public string ubicacion { get; set; }
        public string perfil { get; set; }
        public string perfilCotizador { get; set; }
        public bool perfilDeCatalogo { get; set; }
        public string forma { get; set; }
        public Medidas medidas { get; set; }
        public double kgM { get; set; }
        public string material { get; set; }
        public string clase { get; set; }
        public double[] inicio { get; set; }
        public double[] fin { get; set; }
        public double[] canto { get; set; }
        public double largoMm { get; set; }
    }

    public class ProyectoDelTrabajo
    {
        public string id { get; set; }
        public string codigo { get; set; }
        public string cliente { get; set; }
    }

    public class TrabajoParaTekla
    {
        public int version { get; set; }
        public string trabajoId { get; set; }
        public ProyectoDelTrabajo proyecto { get; set; }
        public List<PiezaParaTekla> piezas { get; set; } = new List<PiezaParaTekla>();
        public List<string> avisos { get; set; } = new List<string>();
    }

    /// <summary>Una pieza del modelo de Tekla, tal como vuelve al cotizador.</summary>
    public class PiezaDeTekla
    {
        public string clave { get; set; }
        public string guid { get; set; }
        public string nombre { get; set; }
        public string perfil { get; set; }
        public string material { get; set; }
        public double largoMm { get; set; }
        public double pesoKg { get; set; }
        public string conjunto { get; set; }
    }

    public class InfoTekla
    {
        public string version { get; set; }
        public string modelo { get; set; }
        public int creadas { get; set; }
        public int actualizadas { get; set; }
        public int borradas { get; set; }
        public List<string> avisos { get; set; } = new List<string>();
    }

    public class Resultado
    {
        public InfoTekla tekla { get; set; }
        public List<PiezaDeTekla> piezas { get; set; }
        public string error { get; set; }
    }
}
