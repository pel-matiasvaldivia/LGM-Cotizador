using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Tekla.Structures;
using Tekla.Structures.Model;

namespace ConectorTekla
{
    /// <summary>
    /// Corre en la PC de oficina técnica, con Tekla abierto. Cada tantos
    /// segundos pregunta al cotizador si hay pedidos de dibujo; toma el de la
    /// obra cuyo modelo está abierto, lo dibuja y devuelve el despiece.
    ///
    ///   ConectorTekla.exe              queda escuchando
    ///   ConectorTekla.exe --una-vez    procesa lo pendiente y termina
    ///   ConectorTekla.exe --probar     sólo verifica la conexión con el cotizador y con Tekla
    /// </summary>
    internal static class Program
    {
        private static int Main(string[] args)
        {
            try { return Correr(args).GetAwaiter().GetResult(); }
            catch (Exception ex)
            {
                Escribir(ConsoleColor.Red, ex.Message);
                return 1;
            }
        }

        private static async Task<int> Correr(string[] args)
        {
            var c = Configuracion.Leer();
            using (var api = new ApiCotizador(c))
            {
                var ping = await api.Ping();
                if ((int)ping.version != Contrato.Version)
                    throw new InvalidOperationException($"El cotizador usa el contrato v{ping.version} y este conector el v{Contrato.Version}: actualizá el conector.");
                Escribir(ConsoleColor.Green, $"Conectado al cotizador de {ping.empresa} ({c.Url}).");

                var modelo = new Model();
                if (!modelo.GetConnectionStatus())
                    throw new InvalidOperationException("No hay conexión con Tekla Structures: abrí Tekla y un modelo antes de correr el conector.");
                Escribir(ConsoleColor.Green, $"Tekla {TeklaStructuresInfo.GetCurrentProgramVersion()} · modelo \"{modelo.GetInfo().ModelName}\".");
                if (args.Contains("--probar")) return 0;

                var unaVez = args.Contains("--una-vez");
                do
                {
                    try { await Procesar(api, modelo, c); }
                    catch (Exception ex) { Escribir(ConsoleColor.Red, ex.Message); }
                    if (!unaVez) Thread.Sleep(TimeSpan.FromSeconds(c.IntervaloSegundos));
                } while (!unaVez);
            }
            return 0;
        }

        /// <summary>
        /// El modelo sirve para la obra si es suyo (número de proyecto igual al
        /// código) o si está vacío: en ese caso queda marcado como de esa obra.
        /// </summary>
        private static bool EsDeLaObra(Model modelo, string codigo)
        {
            var info = modelo.GetProjectInfo();
            if (string.Equals(info.ProjectNumber?.Trim(), codigo, StringComparison.OrdinalIgnoreCase)) return true;
            if (!string.IsNullOrWhiteSpace(info.ProjectNumber)) return false;
            var e = modelo.GetModelObjectSelector().GetAllObjectsWithType(ModelObject.ModelObjectEnum.BEAM);
            if (e.GetSize() > 0) return false;
            info.ProjectNumber = codigo;
            info.Modify();
            return true;
        }

        private static async Task Procesar(ApiCotizador api, Model modelo, Configuracion c)
        {
            var lista = await api.Pendientes();
            foreach (var resumen in lista.trabajos)
            {
                if (!EsDeLaObra(modelo, resumen.proyecto))
                {
                    Escribir(ConsoleColor.Yellow,
                        $"Pedido de {resumen.proyecto} esperando: el modelo abierto es de otra obra (número de proyecto \"{modelo.GetProjectInfo().ProjectNumber}\").");
                    continue;
                }

                Escribir(ConsoleColor.Cyan, $"Dibujando {resumen.proyecto} · {resumen.cliente} (cálculo v{resumen.calculo_version})…");
                var trabajo = await api.Tomar(resumen.id);
                var info = new InfoTekla
                {
                    version = TeklaStructuresInfo.GetCurrentProgramVersion(),
                    modelo = modelo.GetInfo().ModelName,
                };
                try
                {
                    if (trabajo.version != Contrato.Version)
                        throw new InvalidOperationException($"El trabajo viene con el contrato v{trabajo.version}.");
                    var dibujante = new Dibujante(modelo, c);
                    dibujante.Dibujar(trabajo);
                    info.creadas = dibujante.Creadas;
                    info.actualizadas = dibujante.Actualizadas;
                    info.borradas = dibujante.Borradas;
                    info.avisos = dibujante.Avisos.Distinct().ToList();

                    var piezas = LectorDespiece.Leer(modelo, c);
                    await api.Devolver(trabajo.trabajoId, new Resultado { tekla = info, piezas = piezas });
                    Escribir(ConsoleColor.Green,
                        $"Listo: {info.creadas} creadas, {info.actualizadas} actualizadas, {info.borradas} borradas; despiece de {piezas.Count} piezas enviado.");
                    foreach (var a in info.avisos) Escribir(ConsoleColor.Yellow, "  " + a);
                }
                catch (Exception ex)
                {
                    await api.Devolver(trabajo.trabajoId, new Resultado { tekla = info, error = ex.Message });
                    Escribir(ConsoleColor.Red, $"Error en {resumen.proyecto}: {ex.Message}");
                }
            }
        }

        private static void Escribir(ConsoleColor color, string texto)
        {
            var antes = Console.ForegroundColor;
            Console.ForegroundColor = color;
            Console.WriteLine($"[{DateTime.Now:HH:mm:ss}] {texto}");
            Console.ForegroundColor = antes;
        }
    }
}
