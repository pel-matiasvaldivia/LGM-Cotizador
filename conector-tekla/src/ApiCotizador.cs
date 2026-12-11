using System;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading.Tasks;
using Newtonsoft.Json;

namespace ConectorTekla
{
    /// <summary>Las llamadas al cotizador. Se identifica con el token de la empresa.</summary>
    public class ApiCotizador : IDisposable
    {
        private readonly HttpClient _http;

        public ApiCotizador(Configuracion c)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            _http = new HttpClient { BaseAddress = new Uri(c.Url + "/"), Timeout = TimeSpan.FromMinutes(5) };
            _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", c.Token);
            _http.DefaultRequestHeaders.UserAgent.ParseAdd("ConectorTekla/1.0");
        }

        private async Task<T> Enviar<T>(HttpMethod metodo, string ruta, object cuerpo = null)
        {
            var pedido = new HttpRequestMessage(metodo, ruta);
            if (cuerpo != null)
                pedido.Content = new StringContent(JsonConvert.SerializeObject(cuerpo), Encoding.UTF8, "application/json");
            var respuesta = await _http.SendAsync(pedido).ConfigureAwait(false);
            var texto = await respuesta.Content.ReadAsStringAsync().ConfigureAwait(false);
            if (!respuesta.IsSuccessStatusCode)
            {
                string mensaje = texto;
                try { mensaje = JsonConvert.DeserializeAnonymousType(texto, new { error = "" }).error ?? texto; } catch { }
                throw new InvalidOperationException($"El cotizador respondió {(int)respuesta.StatusCode}: {mensaje}");
            }
            return JsonConvert.DeserializeObject<T>(texto);
        }

        public Task<dynamic> Ping() => Enviar<dynamic>(HttpMethod.Get, "api/tekla/conector/ping");

        public Task<ListaTrabajos> Pendientes() => Enviar<ListaTrabajos>(HttpMethod.Get, "api/tekla/conector/trabajos");

        public Task<TrabajoParaTekla> Tomar(string id) =>
            Enviar<TrabajoParaTekla>(HttpMethod.Post, $"api/tekla/conector/trabajos/{id}/tomar", new { });

        public Task<dynamic> Devolver(string id, Resultado r) =>
            Enviar<dynamic>(HttpMethod.Post, $"api/tekla/conector/trabajos/{id}/resultado", r);

        public void Dispose() => _http.Dispose();
    }
}
