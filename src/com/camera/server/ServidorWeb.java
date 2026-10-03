package com.camera.server;

import com.camera.api.SaplClient;
import com.camera.model.Projeto;
import com.camera.model.Vereador;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;

/**
 * Servidor web simples: serve os arquivos da pasta web/ e expõe duas
 * rotas de API que a página usa para consultar o SAPL.
 *
 * Rotas:
 *   GET /api/vereadores?nome=...  -> lista de vereadores que casam com o nome
 *   GET /api/projetos?id=...      -> projetos do vereador com esse id
 */
public class ServidorWeb {

    private static final int PORTA = 8080;
    private static final Path PASTA_WEB = Paths.get("web");

    private final SaplClient saplClient = new SaplClient();
    private final Gson gson = new Gson();

    public static void main(String[] args) throws IOException {
        HttpServer servidor = HttpServer.create(new InetSocketAddress(PORTA), 0);
        ServidorWeb app = new ServidorWeb();
        servidor.createContext("/", app::responderArquivoEstatico);
        servidor.createContext("/api/vereadores", app::responderVereadores);
        servidor.createContext("/api/vereador", app::responderVereador);
        servidor.createContext("/api/projetos", app::responderProjetos);
        // Pool de threads: a busca de projetos pode demorar (várias páginas da API)
        servidor.setExecutor(Executors.newFixedThreadPool(4));
        servidor.start();
        System.out.println("Servidor rodando em http://localhost:" + PORTA);
    }

    // === Rotas da API ===

    private void responderVereadores(HttpExchange troca) throws IOException {
        Map<String, String> params = parametros(troca);
        String nome = params.getOrDefault("nome", "").trim();
        if (nome.isEmpty()) {
            responderErro(troca, 400, "Informe o parâmetro nome");
            return;
        }
        try {
            List<Vereador> vereadores = saplClient.buscarVereadoresPorNome(nome);
            JsonArray array = new JsonArray();
            for (Vereador v : vereadores) {
                JsonObject obj = new JsonObject();
                obj.addProperty("id", v.getId());
                obj.addProperty("nome", v.getNome());
                obj.addProperty("nomeCompleto", v.getNomeCompleto());
                obj.addProperty("foto", v.getFoto() != null ? v.getFoto() : "");
                obj.addProperty("ativo", v.isAtivo());
                array.add(obj);
            }
            responderJson(troca, 200, gson.toJson(array));
        } catch (SaplClient.SaplApiException e) {
            responderErro(troca, 502, "Falha ao consultar o SAPL: " + e.getMessage());
        }
    }

    /** Cartão do vereador: dados extras preenchidos só para o vereador escolhido. */
    private void responderVereador(HttpExchange troca) throws IOException {
        Map<String, String> params = parametros(troca);
        int id;
        try {
            id = Integer.parseInt(params.getOrDefault("id", "").trim());
        } catch (NumberFormatException e) {
            responderErro(troca, 400, "Informe o parâmetro id (numérico) do vereador");
            return;
        }
        try {
            Vereador vereador = encontrarVereadorPorId(id);
            if (vereador == null) {
                responderErro(troca, 404, "Vereador não encontrado");
                return;
            }
            saplClient.preencherDetalhes(vereador);

            JsonObject obj = new JsonObject();
            obj.addProperty("id", vereador.getId());
            obj.addProperty("nome", vereador.getNome());
            obj.addProperty("nomeCompleto", vereador.getNomeCompleto());
            obj.addProperty("partido", vereador.getPartido() != null ? vereador.getPartido() : "");
            obj.addProperty("ativo", vereador.isAtivo());
            obj.addProperty("foto", vereador.getFoto() != null ? vereador.getFoto() : "");
            obj.addProperty("email", vereador.getEmail() != null ? vereador.getEmail() : "");
            obj.addProperty("telefone", vereador.getTelefone() != null ? vereador.getTelefone() : "");
            obj.addProperty("biografia", vereador.getBiografia() != null ? vereador.getBiografia() : "");
            obj.addProperty("mandato", vereador.getMandato() != null ? vereador.getMandato() : "");
            responderJson(troca, 200, gson.toJson(obj));
        } catch (SaplClient.SaplApiException e) {
            responderErro(troca, 502, "Falha ao consultar o SAPL: " + e.getMessage());
        }
    }

    private void responderProjetos(HttpExchange troca) throws IOException {
        Map<String, String> params = parametros(troca);
        int id;
        try {
            id = Integer.parseInt(params.getOrDefault("id", "").trim());
        } catch (NumberFormatException e) {
            responderErro(troca, 400, "Informe o parâmetro id (numérico) do vereador");
            return;
        }

        // Para achar o vereador pelo id, busca por um termo genérico e filtra.
        // (o cliente não expõe busca por id; mantemos simples)
        try {
            Vereador alvo = encontrarVereadorPorId(id);
            if (alvo == null) {
                responderErro(troca, 404, "Vereador não encontrado");
                return;
            }
            List<Projeto> projetos = saplClient.buscarProjetosDoVereador(alvo);
            JsonArray array = new JsonArray();
            for (Projeto p : projetos) {
                JsonObject obj = new JsonObject();
                obj.addProperty("tipo", p.getTipo().getSigla());
                obj.addProperty("numero", p.getNumero());
                obj.addProperty("ano", p.getAno());
                obj.addProperty("data", p.getData() != null ? p.getData().toString() : null);
                obj.addProperty("ementa", p.getDescricao());
                obj.addProperty("emTramitacao", p.isEmTramitacao());
                array.add(obj);
            }
            JsonObject resposta = new JsonObject();
            resposta.addProperty("vereador", alvo.getNome());
            resposta.addProperty("total", array.size());
            resposta.add("projetos", array);
            responderJson(troca, 200, gson.toJson(resposta));
        } catch (SaplClient.SaplApiException e) {
            responderErro(troca, 502, "Falha ao consultar o SAPL: " + e.getMessage());
        }
    }

    /** Busca o vereador pelo id usando o cache já carregado (busca vazia = todos). */
    private Vereador encontrarVereadorPorId(int id) throws SaplClient.SaplApiException {
        // nome "" casa com todos porque contains("") é true
        for (Vereador v : saplClient.buscarVereadoresPorNome("")) {
            if (v.getId() == id) {
                return v;
            }
        }
        return null;
    }

    // === Arquivos estáticos ===

    private void responderArquivoEstatico(HttpExchange troca) throws IOException {
        String caminho = troca.getRequestURI().getPath();
        if (caminho.equals("/")) {
            caminho = "/index.html";
        }
        Path arquivo = PASTA_WEB.resolve(caminho.substring(1)).normalize();
        if (!arquivo.startsWith(PASTA_WEB) || !Files.isRegularFile(arquivo)) {
            responderErro(troca, 404, "Arquivo não encontrado");
            return;
        }
        byte[] conteudo = Files.readAllBytes(arquivo);
        troca.getResponseHeaders().set("Content-Type", tipoMime(arquivo.getFileName().toString()));
        troca.sendResponseHeaders(200, conteudo.length);
        try (OutputStream out = troca.getResponseBody()) {
            out.write(conteudo);
        }
    }

    private String tipoMime(String nome) {
        if (nome.endsWith(".html")) return "text/html; charset=utf-8";
        if (nome.endsWith(".css")) return "text/css; charset=utf-8";
        if (nome.endsWith(".js")) return "application/javascript; charset=utf-8";
        return "application/octet-stream";
    }

    // === Auxiliares ===

    private Map<String, String> parametros(HttpExchange troca) {
        Map<String, String> params = new HashMap<>();
        String query = troca.getRequestURI().getRawQuery();
        if (query == null) {
            return params;
        }
        for (String par : query.split("&")) {
            int i = par.indexOf('=');
            if (i > 0) {
                params.put(URLDecoder.decode(par.substring(0, i), StandardCharsets.UTF_8),
                        URLDecoder.decode(par.substring(i + 1), StandardCharsets.UTF_8));
            }
        }
        return params;
    }

    private void responderJson(HttpExchange troca, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        troca.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        troca.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = troca.getResponseBody()) {
            out.write(bytes);
        }
    }

    private void responderErro(HttpExchange troca, int status, String mensagem) throws IOException {
        JsonObject obj = new JsonObject();
        obj.addProperty("erro", mensagem);
        responderJson(troca, status, gson.toJson(obj));
    }
}
