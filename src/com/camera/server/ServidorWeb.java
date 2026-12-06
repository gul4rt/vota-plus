package com.camera.server;

import com.camera.api.SaplClient;
import com.camera.model.Projeto;
import com.camera.model.Vereador;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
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
 * Servidor web simples: serve os arquivos da pasta web/ e expõe
 * rotas de API que as páginas usam para consultar o SAPL e gerenciar
 * a conta do usuário.
 *
 * Rotas:
 *   GET  /api/vereadores?nome=...  -> lista de vereadores que casam com o nome
 *   GET  /api/vereador?id=...      -> cartão do vereador com esse id
 *   GET  /api/projetos?id=...      -> projetos do vereador com esse id
 *   POST /api/registrar            -> cria conta {nome, senha} (cookie de sessão)
 *   POST /api/login                -> entra {nome, senha} (cookie de sessão)
 *   POST /api/logout               -> sai (apaga o cookie e a sessão)
 *   GET  /api/eu                   -> quem está logado {nome} (401 se ninguém)
 */
public class ServidorWeb {

    private static final int PORTA = 8080;
    private static final Path PASTA_WEB = pastaFrontend();

    /**
     * Migração para React (branch react): o build do Vite (front/dist) tem
     * precedência; sem build, cai no web/ legado — as duas frentes convivem
     * durante a migração gradual, e a master segue intocada com web/.
     */
    private static Path pastaFrontend() {
        Path dist = Paths.get("front", "dist");
        return Files.isDirectory(dist) ? dist : Paths.get("web");
    }
    private static final String COOKIE_SESSAO = "sessao";

    private final Gson gson = new Gson();
    /** Fila única p/ espelhar projetos no banco (busca lenta no SAPL roda fora da resposta). */
    private final java.util.concurrent.ExecutorService executorEspelho =
            java.util.concurrent.Executors.newSingleThreadExecutor();

    public static void main(String[] args) throws IOException {
        com.camera.db.Banco.abrir();
        // higiene de boot: sessão não é histórico (ver Usuarios.limparSessoesAntigas)
        com.camera.db.Usuarios.limparSessoesAntigas();
        HttpServer servidor = HttpServer.create(new InetSocketAddress(PORTA), 0);
        ServidorWeb app = new ServidorWeb();
        // Estáticos com pool PRÓPRIO (HttpContext não tem executor por contexto
        // neste JDK — o handler despacha async e libera a thread do servidor na
        // hora): uma consulta fria (~60s de download do SAPL) não pode congelar
        // o CSS/JS de quem só está lendo a home.
        java.util.concurrent.ExecutorService poolEstaticos = Executors.newFixedThreadPool(8);
        servidor.createContext("/", troca -> poolEstaticos.submit(() -> {
            try {
                app.responderArquivoEstatico(troca);
            } catch (IOException e) {
                System.out.println("Aviso: falha ao servir estático " + troca.getRequestURI() + ": " + e.getMessage());
            }
        }));
        servidor.createContext("/api/vereadores", app::responderVereadores);
        servidor.createContext("/api/vereador", app::responderVereador);
        servidor.createContext("/api/projetos", app::responderProjetos);
        servidor.createContext("/api/casas", app::responderCasas);
        servidor.createContext("/api/registrar", app::responderRegistrar);
        servidor.createContext("/api/recuperar", app::responderRecuperar);
        servidor.createContext("/api/login", app::responderLogin);
        servidor.createContext("/api/logout", app::responderLogout);
        servidor.createContext("/api/eu", app::responderEu);
        servidor.createContext("/api/seguidos", app::responderSeguidos);
        servidor.createContext("/api/cidade", app::responderCidade);
        servidor.createContext("/api/projeto", app::responderProjeto);
        servidor.createContext("/api/timeline", app::responderTimeline);
        servidor.createContext("/api/eu/senha", app::responderTrocarSenha);
        servidor.createContext("/api/eu/cidade", app::responderTrocarCidade);
        // Pool de threads da API: a busca de projetos pode demorar (várias
        // páginas da API) — 4 threads bastam porque o SAPL é o gargalo real.
        servidor.setExecutor(Executors.newFixedThreadPool(4));
        servidor.start();
        System.out.println("Servidor rodando em http://localhost:" + PORTA);
        // Sem casa padrão: nada a aquecer no boot — o cadastro de cada conta
        // aquece o cache da cidade escolhida (e o SWR cuida do resto do dia).
        // Timeline viva: daemon que refaz o espelho dos seguidos por casa,
        // a cada 15 min, via filtro incremental data_apresentacao__gte.
        SincronizadorEspelho.iniciar();
    }

    // === Rotas da API ===

    private void responderVereadores(HttpExchange troca) throws IOException {
        if (sessaoDaRequisicao(troca) == null) {
            // sem login não há casa definida — a busca depende da casa da conta
            responderErro(troca, 401, "Entre na sua conta para consultar vereadores");
            return;
        }
        Map<String, String> params = parametros(troca);
        String nome = params.getOrDefault("nome", "").trim();
        if (nome.isEmpty()) {
            responderErro(troca, 400, "Informe o parâmetro nome");
            return;
        }
        try {
            if (responderSemCasa(troca)) return;
            SaplClient cliente = com.camera.api.Sapls.cliente(casaDaSessao(troca));
            List<Vereador> vereadores = cliente.buscarVereadoresPorNome(nome);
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
        if (sessaoDaRequisicao(troca) == null) {
            responderErro(troca, 401, "Entre na sua conta para consultar vereadores");
            return;
        }
        Map<String, String> params = parametros(troca);
        int id;
        try {
            id = Integer.parseInt(params.getOrDefault("id", "").trim());
        } catch (NumberFormatException e) {
            responderErro(troca, 400, "Informe o parâmetro id (numérico) do vereador");
            return;
        }
        try {
            if (responderSemCasa(troca)) return;
            SaplClient cliente = com.camera.api.Sapls.cliente(casaDaSessao(troca));
            Vereador vereador = encontrarVereadorPorId(id, cliente);
            if (vereador == null) {
                responderErro(troca, 404, "Vereador não encontrado");
                return;
            }
            cliente.preencherDetalhes(vereador);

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
            // casa do vereador = casa da conta (as buscas sempre passam por ela)
            // — o front usa pra montar o meta do detalhe
            obj.add("casa", jsonCasa(casaDaSessao(troca)));
            responderJson(troca, 200, gson.toJson(obj));
        } catch (SaplClient.SaplApiException e) {
            responderErro(troca, 502, "Falha ao consultar o SAPL: " + e.getMessage());
        }
    }

    private void responderProjetos(HttpExchange troca) throws IOException {
        if (sessaoDaRequisicao(troca) == null) {
            responderErro(troca, 401, "Entre na sua conta para consultar vereadores");
            return;
        }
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
            if (responderSemCasa(troca)) return;
            SaplClient cliente = com.camera.api.Sapls.cliente(casaDaSessao(troca));
            Vereador alvo = encontrarVereadorPorId(id, cliente);
            if (alvo == null) {
                responderErro(troca, 404, "Vereador não encontrado");
                return;
            }
            List<Projeto> projetos = cliente.buscarProjetosDoVereador(alvo);
            JsonArray array = new JsonArray();
            for (Projeto p : projetos) {
                JsonObject obj = new JsonObject();
                obj.addProperty("idSapl", p.getId());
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

    /** Busca o vereador pelo id usando o cache do cliente da casa (busca vazia = todos). */
    private Vereador encontrarVereadorPorId(int id, SaplClient cliente) throws SaplClient.SaplApiException {
        // nome "" casa com todos porque contains("") é true
        for (Vereador v : cliente.buscarVereadoresPorNome("")) {
            if (v.getId() == id) {
                return v;
            }
        }
        return null;
    }

    // === Rotas de conta e sessão ===

    private void responderRegistrar(HttpExchange troca) throws IOException {
        JsonObject corpo = lerCorpoJson(troca);
        if (corpo == null) {
            return; // já respondeu com erro
        }
        String nome = corpo.has("nome") ? corpo.get("nome").getAsString().trim() : "";
        String senha = corpo.has("senha") ? corpo.get("senha").getAsString() : "";
        String erro = validarCredenciais(nome, senha);
        if (erro != null) {
            responderErro(troca, 400, erro);
            return;
        }
        // casaId é obrigatório: a conta nasce na cidade escolhida — não há
        // casa padrão (tratamento nacional desde nov/2026)
        if (!corpo.has("casaId") || corpo.get("casaId").isJsonNull()) {
            responderErro(troca, 400, "Escolha a sua cidade no cadastro");
            return;
        }
        Integer casaId;
        try {
            casaId = corpo.get("casaId").getAsInt();
        } catch (Exception e) {
            responderErro(troca, 400, "O campo casaId deve ser numérico");
            return;
        }
        if (!com.camera.db.Casas.existe(casaId)) {
            responderErro(troca, 400, "Casa legislativa não encontrada");
            return;
        }
        Integer id = com.camera.db.Usuarios.registrar(nome, senha, casaId);
        if (id == null) {
            responderErro(troca, 409, "Este nome de usuário já está em uso");
            return;
        }
        // Sem e-mail, o código de recuperação é a ÚNICA volta de quem esquece a
        // senha: nasce com a conta e o front mostra UMA VEZ com aviso pra guardar
        String codigoRecuperacao = com.camera.db.Usuarios.gerarCodigoRecuperacao(id);
        // A casa escolhida entra na fila de interesse: aquece em background
        // para a primeira busca do usuário não esperar o download completo
        if (casaId != null) {
            final int casaParaAquecer = casaId;
            Thread aquecerCasa = new Thread(() -> {
                try {
                    com.camera.api.Sapls.cliente(casaParaAquecer).aquecerCache();
                    System.out.println("Cache aquecido para a casa " + casaParaAquecer + " (novo usuário).");
                } catch (SaplClient.SaplApiException e) {
                    System.out.println("Aviso: falha ao aquecer casa " + casaParaAquecer + ": " + e.getMessage());
                }
            }, "aquecimento-casa-" + casaParaAquecer);
            aquecerCasa.setDaemon(true);
            aquecerCasa.start();
        }
        entrarCom(troca, id, nome, codigoRecuperacao);
    }

    private void responderLogin(HttpExchange troca) throws IOException {
        JsonObject corpo = lerCorpoJson(troca);
        if (corpo == null) {
            return;
        }
        String nome = corpo.has("nome") ? corpo.get("nome").getAsString().trim() : "";
        String senha = corpo.has("senha") ? corpo.get("senha").getAsString() : "";
        if (nome.isEmpty() || senha.isEmpty()) {
            responderErro(troca, 400, "Informe nome e senha");
            return;
        }
        Integer id = com.camera.db.Usuarios.autenticar(nome, senha);
        if (id == null) {
            responderErro(troca, 401, "Nome ou senha incorretos");
            return;
        }
        entrarCom(troca, id, nome);
    }

    private void responderLogout(HttpExchange troca) throws IOException {
        String token = tokenDaSessao(troca);
        if (token != null) {
            com.camera.db.Usuarios.encerrarSessao(token);
        }
        // Max-Age=0 apaga o cookie no navegador
        troca.getResponseHeaders().add("Set-Cookie",
                COOKIE_SESSAO + "=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
        responderJson(troca, 200, "{\"saiu\": true}");
    }

    private void responderEu(HttpExchange troca) throws IOException {
        com.camera.db.Usuarios.Sessao sessao = sessaoDaRequisicao(troca);
        if (sessao == null) {
            responderErro(troca, 401, "Não autenticado");
            return;
        }
        JsonObject obj = new JsonObject();
        obj.addProperty("nome", sessao.nome());
        Integer casaId = casaIdDoUsuario(sessao); // null = conta sem cidade
        obj.add("casa", casaId == null ? null : jsonCasa(casaId));
        responderJson(troca, 200, gson.toJson(obj));
    }

    /** POST /api/eu/senha {senhaAtual, novaSenha} — troca de senha do próprio usuário. */
    private void responderTrocarSenha(HttpExchange troca) throws IOException {
        if (!troca.getRequestMethod().equals("POST")) {
            responderErro(troca, 405, "Método não suportado (use POST)");
            return;
        }
        com.camera.db.Usuarios.Sessao sessao = sessaoDaRequisicao(troca);
        if (sessao == null) {
            responderErro(troca, 401, "Não autenticado");
            return;
        }
        JsonObject corpo;
        try {
            corpo = gson.fromJson(new String(troca.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8), JsonObject.class);
        } catch (Exception e) {
            responderErro(troca, 400, "Corpo inválido");
            return;
        }
        String senhaAtual = corpo.has("senhaAtual") ? corpo.get("senhaAtual").getAsString() : "";
        String novaSenha = corpo.has("novaSenha") ? corpo.get("novaSenha").getAsString() : "";
        if (senhaAtual.isEmpty() || novaSenha.length() < 6 || novaSenha.length() > 100) {
            responderErro(troca, 400, "A nova senha deve ter entre 6 e 100 caracteres");
            return;
        }
        boolean ok = com.camera.db.Usuarios.trocarSenha(sessao.usuarioId(), senhaAtual, novaSenha);
        if (!ok) {
            responderErro(troca, 401, "Senha atual incorreta");
            return;
        }
        responderJson(troca, 200, "{\"atualizada\": true}");
    }

    /**
     * POST /api/recuperar {nome, codigo, novaSenha} — rota PÚBLICA de quem
     * esqueceu a senha (sem sessão, sem senha atual: o código é a prova).
     * Mensagem genérica na falha — nunca revelar se o nome existe. O PBKDF2
     * (~100ms/tentativa) é o throttle embutido contra força bruta.
     */
    private void responderRecuperar(HttpExchange troca) throws IOException {
        if (!troca.getRequestMethod().equals("POST")) {
            responderErro(troca, 405, "Método não suportado (use POST)");
            return;
        }
        JsonObject corpo = lerCorpoJson(troca);
        if (corpo == null) {
            return;
        }
        String nome = corpo.has("nome") ? corpo.get("nome").getAsString().trim() : "";
        String codigo = corpo.has("codigo") ? corpo.get("codigo").getAsString() : "";
        String novaSenha = corpo.has("novaSenha") ? corpo.get("novaSenha").getAsString() : "";
        if (nome.length() < 3 || codigo.isBlank() || novaSenha.length() < 6
                || novaSenha.length() > 100) {
            responderErro(troca, 400,
                    "Informe o nome, o código de recuperação e a nova senha (6–100 caracteres)");
            return;
        }
        String novoCodigo =
                com.camera.db.Usuarios.resetarSenhaComCodigo(nome, codigo, novaSenha);
        if (novoCodigo == null) {
            responderErro(troca, 401, "Nome ou código de recuperação não conferem");
            return;
        }
        JsonObject resposta = new JsonObject();
        resposta.addProperty("redefinida", true);
        // o próximo código vem junto: quem resetou sai com recuperação ativa
        resposta.addProperty("codigoRecuperacao", novoCodigo);
        responderJson(troca, 200, gson.toJson(resposta));
    }

    /** POST /api/eu/cidade {casaId} — troca a cidade da conta (e aquece o cache dela). */
    private void responderTrocarCidade(HttpExchange troca) throws IOException {
        if (!troca.getRequestMethod().equals("POST")) {
            responderErro(troca, 405, "Método não suportado (use POST)");
            return;
        }
        com.camera.db.Usuarios.Sessao sessao = sessaoDaRequisicao(troca);
        if (sessao == null) {
            responderErro(troca, 401, "Não autenticado");
            return;
        }
        JsonObject corpo;
        try {
            corpo = gson.fromJson(new String(troca.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8), JsonObject.class);
        } catch (Exception e) {
            responderErro(troca, 400, "Corpo inválido");
            return;
        }
        if (!corpo.has("casaId") || corpo.get("casaId").isJsonNull()) {
            responderErro(troca, 400, "Escolha a nova cidade");
            return;
        }
        int casaId;
        try {
            casaId = corpo.get("casaId").getAsInt();
        } catch (Exception e) {
            responderErro(troca, 400, "O campo casaId deve ser numérico");
            return;
        }
        if (!com.camera.db.Casas.existe(casaId)) {
            responderErro(troca, 400, "Casa legislativa não encontrada");
            return;
        }
        if (!com.camera.db.Usuarios.trocarCidade(sessao.usuarioId(), casaId)) {
            responderErro(troca, 500, "Não foi possível atualizar a cidade");
            return;
        }
        // cidade nova = começo limpo: deixa de seguir os vereadores da cidade
        // anterior (o front avisa antes de aplicar)
        int seguidosRemovidos = com.camera.db.Seguidos.limparSeguidos(sessao.usuarioId());
        // a cidade nova entra no mesmo fluxo do cadastro: aquece em background
        final int casaParaAquecer = casaId;
        Thread aquecer = new Thread(() -> {
            try {
                com.camera.api.Sapls.cliente(casaParaAquecer).aquecerCache();
            } catch (Exception e) {
                System.out.println("Aviso: falha ao aquecer a casa " + casaParaAquecer);
            }
        }, "aquecimento-troca-cidade");
        aquecer.setDaemon(true);
        aquecer.start();
        JsonObject resposta = new JsonObject();
        resposta.addProperty("nome", sessao.nome());
        resposta.addProperty("seguidosRemovidos", seguidosRemovidos);
        resposta.add("casa", jsonCasa(casaId));
        responderJson(troca, 200, gson.toJson(resposta));
    }

    /** GET /api/casas?q= — para o seletor de casa do cadastro (Goal 5). */
    private void responderCasas(HttpExchange troca) throws IOException {
        if (!troca.getRequestMethod().equals("GET")) {
            responderErro(troca, 405, "Método não suportado (use GET)");
            return;
        }
        String termo = parametros(troca).getOrDefault("q", "").trim();
        JsonArray array = new JsonArray();
        // limite alto: o menu do cadastro carrega TODAS as casas com SAPL vivo (~978)
        for (com.camera.db.Casas.Casa casa : com.camera.db.Casas.buscar(termo, 2000)) {
            JsonObject obj = new JsonObject();
            obj.addProperty("id", casa.id());
            obj.addProperty("nome", casa.nome());
            obj.addProperty("uf", casa.uf());
            array.add(obj);
        }
        responderJson(troca, 200, gson.toJson(array));
    }

    /** JSON da casa p/ o front ({id, nome, uf, url}) ou null. */
    private JsonObject jsonCasa(int casaId) {
        com.camera.db.Casas.Casa casa = com.camera.db.Casas.porId(casaId);
        if (casa == null) {
            return null;
        }
        JsonObject obj = new JsonObject();
        obj.addProperty("id", casa.id());
        obj.addProperty("nome", casa.nome());
        obj.addProperty("uf", casa.uf());
        obj.addProperty("url", casa.url());
        return obj;
    }

    /** Comum a registrar/login: cria a sessão e manda o cookie HttpOnly. */
    private void entrarCom(HttpExchange troca, int id, String nome) throws IOException {
        entrarCom(troca, id, nome, null);
    }

    /**
     * Mesmo fluxo com payload extra: o cadastro devolve junto o código de
     * recuperação (mostrado uma vez no front — é a única volta de quem
     * esquece a senha, já que não coletamos e-mail).
     */
    private void entrarCom(HttpExchange troca, int id, String nome,
                           String codigoRecuperacao) throws IOException {
        String token = com.camera.db.Usuarios.criarSessao(id);
        troca.getResponseHeaders().add("Set-Cookie",
                COOKIE_SESSAO + "=" + token + "; Path=/; HttpOnly; SameSite=Strict");
        JsonObject obj = new JsonObject();
        obj.addProperty("nome", nome);
        Integer casaId = casaIdDoUsuario(com.camera.db.Usuarios.sessaoPorToken(token));
        obj.add("casa", casaId == null ? null : jsonCasa(casaId));
        if (codigoRecuperacao != null) {
            obj.addProperty("codigoRecuperacao", codigoRecuperacao);
        }
        responderJson(troca, 200, gson.toJson(obj));
    }

    /**
     * Validação de formato antes de gravar (regra KISS: 3–40 caracteres para o
     * nome, senha de no mínimo 6). Devolve a mensagem de erro ou null se ok.
     */
    private String validarCredenciais(String nome, String senha) {
        if (nome.length() < 3 || nome.length() > 40) {
            return "O nome deve ter entre 3 e 40 caracteres";
        }
        if (senha.length() < 6 || senha.length() > 100) {
            return "A senha deve ter entre 6 e 100 caracteres";
        }
        return null;
    }

    /** Lê o corpo da requisição como JSON; responde 400 e devolve null se inválido. */
    private JsonObject lerCorpoJson(HttpExchange troca) throws IOException {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader leitor = new BufferedReader(
                new InputStreamReader(troca.getRequestBody(), StandardCharsets.UTF_8))) {
            for (String linha; (linha = leitor.readLine()) != null; ) {
                sb.append(linha);
            }
        }
        try {
            return com.google.gson.JsonParser.parseString(sb.toString()).getAsJsonObject();
        } catch (Exception e) {
            responderErro(troca, 400, "Corpo da requisição deve ser um JSON válido");
            return null;
        }
    }

    /** Token do cookie de sessão, ou null se não veio/sessão inexistente. */
    private String tokenDaSessao(HttpExchange troca) {
        List<String> cookies = troca.getRequestHeaders().get("Cookie");
        if (cookies == null) {
            return null;
        }
        for (String cabecalho : cookies) {
            for (String parte : cabecalho.split(";")) {
                String[] par = parte.trim().split("=", 2);
                if (par.length == 2 && par[0].equals(COOKIE_SESSAO) && !par[1].isEmpty()) {
                    return par[1];
                }
            }
        }
        return null;
    }

    /** Sessão completa (id, nome, casa) da requisição, ou null se deslogado. */
    private com.camera.db.Usuarios.Sessao sessaoDaRequisicao(HttpExchange troca) {
        String token = tokenDaSessao(troca);
        return token == null ? null : com.camera.db.Usuarios.sessaoPorToken(token);
    }

    /** Casa da conta logada (null = conta sem cidade — cadastro antigo). */
    private Integer casaIdDoUsuario(com.camera.db.Usuarios.Sessao sessao) {
        return sessao == null ? null : sessao.casaId();
    }

    /**
     * Casa "ativa" da requisição: a do usuário logado, ou a padrão se
     * deslogado. Todas as consultas ao SAPL passam por aqui (Goal 5).
     */
    /** Casa da conta logada nesta requisição, ou null (conta sem cidade). */
    private Integer casaDaSessao(HttpExchange troca) {
        return casaIdDoUsuario(sessaoDaRequisicao(troca));
    }

    /** 409 quando a conta não tem cidade — sem fallback de casa padrão. */
    private boolean responderSemCasa(HttpExchange troca) throws IOException {
        Integer casaId = casaDaSessao(troca);
        if (casaId == null) {
            responderErro(troca, 409, "Escolha a sua cidade no cadastro para consultar");
            return true;
        }
        return false;
    }

    // === Rotas de "seguir vereador" ===

    /**
     * POST = seguir, DELETE = deixar de seguir (corpo {id} do vereador),
     * GET = lista do que este usuário segue. Seguir é rápido (só o registro +
     * espelho do vereador); o espelho dos PROJETOS roda async porque a busca
     * no SAPL percorre até 100 páginas de matérias.
     */
    private void responderSeguidos(HttpExchange troca) throws IOException {
        String metodo = troca.getRequestMethod();
        if (metodo.equals("GET")) {
            com.camera.db.Usuarios.Sessao sessao = sessaoDaRequisicao(troca);
            if (sessao == null) {
                responderErro(troca, 401, "Não autenticado");
                return;
            }
            JsonArray array = new JsonArray();
            for (com.camera.db.Seguidos.Seguido s : com.camera.db.Seguidos.listarSeguidos(sessao.usuarioId())) {
                JsonObject obj = new JsonObject();
                obj.addProperty("id", s.vereadorId());
                obj.addProperty("nome", s.nome() != null ? s.nome() : "");
                obj.addProperty("foto", s.foto() != null ? s.foto() : "");
                obj.addProperty("partido", s.partido() != null ? s.partido() : "");
                obj.addProperty("desde", s.desde() != null ? s.desde() : "");
                array.add(obj);
            }
            responderJson(troca, 200, gson.toJson(array));
            return;
        }
        if (!metodo.equals("POST") && !metodo.equals("DELETE")) {
            responderErro(troca, 405, "Método não suportado (use GET, POST ou DELETE)");
            return;
        }

        com.camera.db.Usuarios.Sessao sessao = sessaoDaRequisicao(troca);
        if (sessao == null) {
            responderErro(troca, 401, "Entre na sua conta para seguir vereadores");
            return;
        }
        Integer usuarioId = sessao.usuarioId();
        JsonObject corpo = lerCorpoJson(troca);
        if (corpo == null) {
            return;
        }
        int vereadorId;
        try {
            vereadorId = corpo.get("id").getAsInt();
        } catch (Exception e) {
            responderErro(troca, 400, "Informe o parâmetro id (numérico) do vereador");
            return;
        }

        if (metodo.equals("DELETE")) {
            com.camera.db.Seguidos.deixarDeSeguir(usuarioId, vereadorId);
            JsonObject resposta = new JsonObject();
            resposta.addProperty("seguindo", false);
            responderJson(troca, 200, gson.toJson(resposta));
            return;
        }

        try {
            if (responderSemCasa(troca)) return;
            int casaId = casaDaSessao(troca);
            SaplClient cliente = com.camera.api.Sapls.cliente(casaId);
            Vereador alvo = encontrarVereadorPorId(vereadorId, cliente);
            if (alvo == null) {
                responderErro(troca, 404, "Vereador não encontrado");
                return;
            }
            // Espelho do vereador precisa dos detalhes (partido/foto) — busca sob demanda
            cliente.preencherDetalhes(alvo);
            boolean novo = com.camera.db.Seguidos.seguir(usuarioId, alvo, casaId);

            // Espelho dos projetos em background; a resposta não espera isso
            executorEspelho.submit(() -> {
                try {
                    com.camera.db.Seguidos.espelharProjetos(alvo,
                            cliente.buscarProjetosDoVereador(alvo), casaId);
                    System.out.println("Espelho de projetos concluído para " + alvo.getNome());
                } catch (Exception e) {
                    System.out.println("Aviso: falha ao espelhar projetos de "
                            + alvo.getNome() + ": " + e.getMessage());
                }
            });

            JsonObject resposta = new JsonObject();
            resposta.addProperty("seguindo", true);
            resposta.addProperty("nome", alvo.getNome());
            resposta.addProperty("novo", novo);
            responderJson(troca, 200, gson.toJson(resposta));
        } catch (SaplClient.SaplApiException e) {
            responderErro(troca, 502, "Falha ao consultar o SAPL: " + e.getMessage());
        }
    }

    /**
     * GET /api/cidade — painel "Sua cidade": estatísticas agregadas da casa
     * da conta (total, por tipo, por ano, ranking de produção por vereador).
     * Exige login e cidade (401/409 como as consultas). Casa fria paga a
     * carga do cache na 1ª chamada (~1 min); depois SWR.
     */
    private void responderCidade(HttpExchange troca) throws IOException {
        if (!troca.getRequestMethod().equals("GET")) {
            responderErro(troca, 405, "Método não suportado (use GET)");
            return;
        }
        if (sessaoDaRequisicao(troca) == null) {
            responderErro(troca, 401, "Entre na sua conta para ver o panorama da cidade");
            return;
        }
        if (responderSemCasa(troca)) return;
        int casaId = casaDaSessao(troca);
        try {
            com.camera.api.SaplClient.EstatisticasCasa stats =
                    com.camera.api.Sapls.cliente(casaId).estatisticasCasa();

            JsonArray porTipo = new JsonArray();
            stats.porTipo().entrySet().stream()
                    .sorted((a, b) -> {
                        int porValor = b.getValue() - a.getValue();
                        return porValor != 0 ? porValor : a.getKey().compareTo(b.getKey());
                    })
                    .forEach(e -> {
                        JsonObject obj = new JsonObject();
                        obj.addProperty("sigla", e.getKey());
                        obj.addProperty("total", e.getValue());
                        porTipo.add(obj);
                    });
            JsonArray porAno = new JsonArray();
            stats.porAno().entrySet().stream()
                    .sorted(Map.Entry.comparingByKey())
                    .forEach(e -> {
                        JsonObject obj = new JsonObject();
                        obj.addProperty("ano", e.getKey());
                        obj.addProperty("total", e.getValue());
                        porAno.add(obj);
                    });
            JsonArray ranking = new JsonArray();
            int teto = 10; // o gráfico de barras lê melhor com um topo
            for (com.camera.api.SaplClient.RankingVereador r : stats.ranking()) {
                if (ranking.size() >= teto) break;
                JsonObject obj = new JsonObject();
                obj.addProperty("id", r.parlamentarId());
                obj.addProperty("nome", r.nome());
                obj.addProperty("total", r.total());
                ranking.add(obj);
            }
            JsonObject resposta = new JsonObject();
            resposta.add("casa", jsonCasa(casaId));
            resposta.addProperty("totalProjetos", stats.totalProjetos());
            resposta.addProperty("parlamentaresComProjeto", stats.parlamentaresComProjeto());
            resposta.add("porTipo", porTipo);
            resposta.add("porAno", porAno);
            resposta.add("ranking", ranking);
            responderJson(troca, 200, gson.toJson(resposta));
        } catch (SaplClient.SaplApiException e) {
            responderErro(troca, 502, "Falha ao consultar o SAPL: " + e.getMessage());
        }
    }

    /**
     * GET /api/projeto?idSapl=N&casa=C — resolve um link compartilhável
     * (consulta.html?projeto=N&casa=C) para o id do parlamentar autor. O
     * link carrega a casa de ORIGEM: se o visitante é de outra cidade,
     * recusa ANTES de qualquer lookup — ids colidem entre instalações do
     * SAPL, e abrir o "vereador 103" da cidade errada seria pior que erro.
     * Espelho primeiro (instantâneo); fora dele, fallback de UMA requisição
     * no SAPL da casa. Consulta é casa-local: outra cidade = 404 claro.
     */
    private void responderProjeto(HttpExchange troca) throws IOException {
        if (!troca.getRequestMethod().equals("GET")) {
            responderErro(troca, 405, "Método não suportado (use GET)");
            return;
        }
        if (sessaoDaRequisicao(troca) == null) {
            responderErro(troca, 401, "Entre na sua conta para abrir o projeto");
            return;
        }
        int idSapl;
        try {
            idSapl = Integer.parseInt(parametros(troca).getOrDefault("idSapl", "").trim());
        } catch (NumberFormatException e) {
            responderErro(troca, 400, "Informe o parâmetro idSapl (numérico)");
            return;
        }
        Integer casaLink = null;
        String casaParam = parametros(troca).getOrDefault("casa", "").trim();
        if (!casaParam.isEmpty()) {
            try {
                casaLink = Integer.valueOf(casaParam);
            } catch (NumberFormatException e) {
                responderErro(troca, 400, "O parâmetro casa deve ser numérico");
                return;
            }
        }
        Integer casaConta = casaDaSessao(troca);

        com.camera.db.Seguidos.ProjetoEspelho espelho =
                com.camera.db.Seguidos.projetoNoEspelho(idSapl);
        Integer autorId = null;
        if (espelho != null) {
            if (casaConta == null) {
                responderSemCasa(troca);
                return;
            }
            if (espelho.casaId() != casaConta
                    || (casaLink != null && casaLink.intValue() != casaConta.intValue())) {
                responderErro(troca, 404,
                        "Este projeto pertence a outra cidade — links funcionam para contas da mesma cidade");
                return;
            }
            autorId = espelho.autorId();
        } else {
            // fora do espelho: casa do link (se veio) tem de bater com a conta;
            // sem casa no link (formato antigo), resta a própria casa do visitante
            if (casaLink != null
                    && (casaConta == null || casaLink.intValue() != casaConta.intValue())) {
                responderErro(troca, 404,
                        "Este projeto pertence a outra cidade — links funcionam para contas da mesma cidade");
                return;
            }
            if (responderSemCasa(troca)) return;
            try {
                autorId = com.camera.api.Sapls.cliente(casaDaSessao(troca))
                        .buscarParlamentarDoProjeto(idSapl);
            } catch (SaplClient.SaplApiException e) {
                responderErro(troca, 502, "Falha ao consultar o SAPL: " + e.getMessage());
                return;
            }
        }
        if (autorId == null) {
            responderErro(troca, 404, "Projeto não encontrado");
            return;
        }
        JsonObject resposta = new JsonObject();
        resposta.addProperty("autorId", autorId);
        responderJson(troca, 200, gson.toJson(resposta));
    }

    /** GET /api/timeline?pagina=N — feed dos vereadores seguidos (do espelho, é rápido). */
    private void responderTimeline(HttpExchange troca) throws IOException {
        if (!troca.getRequestMethod().equals("GET")) {
            responderErro(troca, 405, "Método não suportado (use GET)");
            return;
        }
        com.camera.db.Usuarios.Sessao sessao = sessaoDaRequisicao(troca);
        if (sessao == null) {
            responderErro(troca, 401, "Entre na sua conta para ver a timeline");
            return;
        }
        Integer usuarioId = sessao.usuarioId();
        int pagina;
        try {
            pagina = Integer.parseInt(parametros(troca).getOrDefault("pagina", "1").trim());
        } catch (NumberFormatException e) {
            responderErro(troca, 400, "O parâmetro pagina deve ser numérico");
            return;
        }
        if (pagina < 1) {
            pagina = 1;
        }
        // Filtro opcional por vereador seguido (?autor=<id do parlamentar>)
        Integer autorFiltro = null;
        String autorParam = parametros(troca).getOrDefault("autor", "").trim();
        if (!autorParam.isEmpty()) {
            try {
                autorFiltro = Integer.valueOf(autorParam);
            } catch (NumberFormatException e) {
                responderErro(troca, 400, "O parâmetro autor deve ser numérico");
                return;
            }
        }
        // Filtro opcional por tema (?tema=<texto da ementa>) — sai do espelho,
        // sem tocar no SAPL. Combina com ?autor= (ambos aplicam).
        String temaParam = parametros(troca).getOrDefault("tema", "").trim();
        String temaFiltro = temaParam.isEmpty() ? null : temaParam;
        List<com.camera.db.Timeline.Item> itens = com.camera.db.Timeline
                .projetosDosSeguidos(usuarioId, pagina, autorFiltro, temaFiltro);

        // O último item, quando presente, indica que existe página seguinte
        boolean temMais = itens.size() > com.camera.db.Timeline.TAMANHO_PAGINA;
        if (temMais) {
            itens = itens.subList(0, com.camera.db.Timeline.TAMANHO_PAGINA);
        }

        JsonArray array = new JsonArray();
        for (com.camera.db.Timeline.Item item : itens) {
            JsonObject obj = new JsonObject();
            obj.addProperty("idSapl", item.idSapl());
            obj.addProperty("tipo", item.tipoSigla());
            obj.addProperty("numero", item.numero());
            obj.addProperty("ano", item.ano());
            obj.addProperty("data", item.data() != null ? item.data() : "");
            obj.addProperty("ementa", item.ementa() != null ? item.ementa() : "");
            obj.addProperty("emTramitacao", item.emTramitacao());
            obj.addProperty("autorId", item.autorId());
            obj.addProperty("autor", item.autor() != null ? item.autor() : "");
            obj.addProperty("autorFoto", item.autorFoto() != null ? item.autorFoto() : "");
            array.add(obj);
        }
        JsonObject resposta = new JsonObject();
        resposta.addProperty("pagina", pagina);
        resposta.addProperty("temMais", temMais);
        resposta.add("projetos", array);
        responderJson(troca, 200, gson.toJson(resposta));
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
        // Sem versionamento de assets, manda revalidar sempre — evita o navegador
        // rodar JS/CSS velho depois de uma atualização (bug do modal "Enviando...")
        troca.getResponseHeaders().set("Cache-Control", "no-cache");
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
