using System;
using System.Collections.Generic;
using System.Linq;
using Tekla.Structures.Catalogs;
using Tekla.Structures.Geometry3d;
using Tekla.Structures.Model;

namespace ConectorTekla
{
    /// <summary>
    /// Dibuja (o actualiza) en el modelo abierto las piezas que manda el
    /// cotizador. Cada pieza lleva su llave en un atributo de usuario: al
    /// volver a mandar el mismo proyecto se actualizan las mismas piezas en vez
    /// de duplicarlas, y las que oficina técnica agregó a mano no se tocan.
    /// </summary>
    public class Dibujante
    {
        private readonly Model _modelo;
        private readonly Configuracion _c;
        public List<string> Avisos { get; } = new List<string>();
        public int Creadas, Actualizadas, Borradas, Fijas;

        public Dibujante(Model modelo, Configuracion c)
        {
            _modelo = modelo;
            _c = c;
        }

        /// <summary>Las vigas de este proyecto que ya están en el modelo, por llave.</summary>
        private Dictionary<string, Beam> Existentes(string proyectoId)
        {
            var piezas = new Dictionary<string, Beam>();
            var e = _modelo.GetModelObjectSelector().GetAllObjectsWithType(ModelObject.ModelObjectEnum.BEAM);
            e.AutoFetch = true;
            while (e.MoveNext())
            {
                if (!(e.Current is Beam viga)) continue;
                string proyecto = "", clave = "";
                viga.GetUserProperty(_c.AtributoProyecto, ref proyecto);
                viga.GetUserProperty(_c.AtributoClave, ref clave);
                if (proyecto == proyectoId && !string.IsNullOrEmpty(clave)) piezas[clave] = viga;
            }
            return piezas;
        }

        private bool EsFija(Beam viga)
        {
            string fija = "";
            viga.GetUserProperty(_c.AtributoFija, ref fija);
            return fija == "1";
        }

        private readonly Dictionary<string, string> _perfilResuelto = new Dictionary<string, string>();

        /// <summary>
        /// El nombre con el que Tekla va a reconocer el perfil: el del catálogo
        /// si existe; si no, el paramétrico armado con las medidas.
        /// </summary>
        private string Perfil(PiezaParaTekla p)
        {
            if (_perfilResuelto.TryGetValue(p.perfil, out var ya)) return ya;
            string resultado = p.perfil;
            var catalogo = new LibraryProfileItem();
            if (!catalogo.Select(p.perfil))
            {
                var parametrico = Geometria.PerfilParametrico(p.forma, p.medidas, _c.PerfilesParametricos);
                if (parametrico != null)
                {
                    resultado = parametrico;
                    Avisos.Add($"{p.perfil}: no está en el catálogo de perfiles; se dibujó como paramétrico {parametrico}.");
                }
                else
                {
                    Avisos.Add($"{p.perfil}: no está en el catálogo y no hay plantilla paramétrica para la forma '{p.forma}'.");
                }
            }
            _perfilResuelto[p.perfil] = resultado;
            return resultado;
        }

        private string Material(PiezaParaTekla p) =>
            _c.Materiales != null && _c.Materiales.TryGetValue(p.material ?? "", out var m) ? m : p.material;

        private void Aplicar(Beam viga, PiezaParaTekla p)
        {
            viga.StartPoint = new Point(p.inicio[0], p.inicio[1], p.inicio[2]);
            viga.EndPoint = new Point(p.fin[0], p.fin[1], p.fin[2]);
            viga.Profile.ProfileString = Perfil(p);
            viga.Material.MaterialString = Material(p);
            viga.Class = p.clase;
            viga.Name = p.nombre;
            // Los extremos son el eje baricéntrico de la pieza.
            viga.Position.Depth = Position.DepthEnum.MIDDLE;
            viga.Position.Plane = Position.PlaneEnum.MIDDLE;
            viga.Position.Rotation = Position.RotationEnum.FRONT;
            viga.Position.RotationOffset = Geometria.GiroDelPerfil(p.inicio, p.fin, p.canto, _c.ReferenciaColumnas);
        }

        public void Dibujar(TrabajoParaTekla t)
        {
            var existentes = Existentes(t.proyecto.id);
            var enviadas = new HashSet<string>(t.piezas.Select(p => p.clave));

            foreach (var p in t.piezas)
            {
                if (existentes.TryGetValue(p.clave, out var viga))
                {
                    if (EsFija(viga)) { Fijas++; continue; }
                    Aplicar(viga, p);
                    if (viga.Modify()) Actualizadas++;
                    else Avisos.Add($"No se pudo actualizar {p.clave} ({p.ubicacion}).");
                }
                else
                {
                    var nueva = new Beam(Beam.BeamTypeEnum.BEAM);
                    Aplicar(nueva, p);
                    if (nueva.Insert())
                    {
                        nueva.SetUserProperty(_c.AtributoClave, p.clave);
                        nueva.SetUserProperty(_c.AtributoProyecto, t.proyecto.id);
                        Creadas++;
                    }
                    else Avisos.Add($"No se pudo crear {p.clave} ({p.ubicacion}).");
                }
            }

            // Lo que el cálculo ya no tiene, se saca (salvo lo que oficina técnica fijó).
            foreach (var par in existentes)
            {
                if (enviadas.Contains(par.Key)) continue;
                if (EsFija(par.Value)) { Fijas++; continue; }
                if (par.Value.Delete()) Borradas++;
            }

            if (Fijas > 0) Avisos.Add($"{Fijas} pieza(s) marcadas con {_c.AtributoFija}=1 no se tocaron.");
            _modelo.CommitChanges();
        }
    }
}
