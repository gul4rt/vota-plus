package com.camera.api; // package matches src/com/camera/api

import com.camera.model.Projeto;
import com.camera.model.TipoProjeto;
import com.camera.model.Vereador;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Cliente para a API do SAPL de UMA casa legislativa (Goal 5: multi-casa).
 * É a única classe do projeto que conversa com HTTP e converte JSON
 * em objetos de domínio. Um SaplClient por casa — os caches são da instância.
 *
 * IMPORTANTE: as instâncias do SAPL não respeitam filtro por autor
 * (testado autor=, nome_parlamentar=). Portanto, este cliente busca os
 * dados completos e filtra localmente.
 */
public class SaplClient {

    private final String baseUrl;
    private static final int TIMEOUT_SEGUNDOS = 30;
    /**
     * Teto de páginas da cadeia única de matérias. Com tipo__in + page_size=100
     * (teto da API; valores maiores são reduzidos a 100), os 5 tipos somam 60
     * páginas — 100 cobre até ~10 mil matérias com folga.
     */
    private static final int MAX_PAGINAS_MATERIAS = 100; // limite para não travar

    /**
     * Siglas de matéria exibidas na consulta. Para ampliar, basta
     * acrescentar outra sigla aqui (ver endpoint tipomaterialegislativa).
     */
    public static final List<String> SIGLAS_CONSULTA =
            List.of("PLO", "PLC", "PDL", "PRL", "PEMLO");

    private final HttpClient httpClient;
    private final Gson gson;

    // Caches para evitar requisições repetidas
    private List<Vereador> cacheParlamentares;
    private Map<Integer, JsonObject> cacheParlamentaresJson; // id parlamentar -> JSON bruto
    private Map<Integer, Integer> cacheParlamentarParaAutor; // id parlamentar -> id autor
    private Map<Integer, TipoProjeto> cacheTiposProjeto;
    /**
     * Partido/mandato por parlamentar: vem de filiacao/mandato (2 requisições
     * por vereador). Sem cache, cada visita ao MESMO vereador pagava de novo —
     * e o espelho de "seguir" também consulta. Mudam raramente: cache pela
     * vida do servidor, igual ao de parlamentares (decisão 4).
     */
    private final Map<Integer, String[]> cachePartidoMandato = new HashMap<>();

    /**
     * Cache de matérias legislativas: a API não filtra por autor, então a
     * consulta baixa TODAS as páginas (lento). Sem este cache, cada consulta
     * e cada espelho refaziam o download inteiro. Vence após 30 min para os
     * projetos novos da Câmara entrarem (ver CLAUDE.md, decisão 4).
     */
    private List<JsonObject> cacheMaterias;
    private long cacheMateriasEm = 0; // momento do último carregamento (ms)
    private static final long TTL_MATERIAS_MS = 30 * 60 * 1000L;
    /** Protege só a CARGA; leitores usam a referência trocada atomicamente. */
    private final Object LOCK_MATERIAS = new Object();
    private static final java.util.concurrent.atomic.AtomicBoolean RECARGA_EM_ANDAMENTO =
            new java.util.concurrent.atomic.AtomicBoolean(false);

    /**
     * @param urlCasa URL da casa conforme o CSV (ex.: https://sapl.cidade.uf.leg.br/).
     *                A API fica em <url>/api; barra final é normalizada.
     */
    public SaplClient(String urlCasa) {
        String base = urlCasa != null ? urlCasa.trim() : "";
        while (base.endsWith("/")) {
            base = base.substring(0, base.length() - 1);
        }
        this.baseUrl = base + "/api";
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(TIMEOUT_SEGUNDOS))
                .build();
        this.gson = new Gson();
    }

    /**
     * Busca vereadores cujo nome parlamentar contenha o termo (case-insensitive).
     * Carrega todos os parlamentares em cache na primeira chamada.
     */
    public List<Vereador> buscarVereadoresPorNome(String termo) throws SaplApiException {
        if (cacheParlamentares == null) {
            garantirParlamentares();
        }
        List<Vereador> resultado = new ArrayList<>();
        String termoLower = termo.toLowerCase();
        for (Vereador v : cacheParlamentares) {
            if (v.getNome().toLowerCase().contains(termoLower)
                    || v.getNomeCompleto().toLowerCase().contains(termoLower)) {
                resultado.add(v);
            }
        }
        return resultado;
    }

    /**
     * Busca os projetos de um vereador específico.
     * Garante o cache de matérias (baixa uma vez, depois filtra localmente)
     * e filtra as matérias cujo autor corresponde ao vereador.
     */
    public List<Projeto> buscarProjetosDoVereador(Vereador vereador) throws SaplApiException {
        if (vereador == null) {
            throw new IllegalArgumentException("Vereador não pode ser nulo");
        }

        // Garante que os caches estão carregados
        if (cacheTiposProjeto == null) {
            garantirTiposProjeto();
        }
        if (cacheParlamentarParaAutor == null) {
            garantirAutores();
        }

        // Obtém o ID do autor correspondente a este parlamentar
        Integer autorId = cacheParlamentarParaAutor.get(vereador.getId());
        if (autorId == null) {
            return new ArrayList<>(); // vereador sem autor cadastrado = sem projetos
        }

        garantirMaterias();
        List<Projeto> projetos = new ArrayList<>();

        // Filtra as matérias do cache (sem nova requisição)
        for (JsonObject materia : cacheMaterias) {
            JsonArray autores = materia.getAsJsonArray("autores");
            if (autores == null) {
                continue;
            }
            for (JsonElement autorElem : autores) {
                if (autorElem.getAsInt() == autorId) {
                    // o cache só contém tipos de SIGLAS_CONSULTA (filtro do download)
                    TipoProjeto tipo = cacheTiposProjeto.get(materia.get("tipo").getAsInt());
                    if (tipo == null) {
                        break;
                    }
                    Projeto projeto = converterParaProjeto(materia);
                    if (projeto != null) {
                        projetos.add(projeto);
                    }
                    break;
                }
            }
        }

        return projetos;
    }

    /**
     * SYNC INCREMENTAL: matérias apresentadas DE UMA DATA pra cá, já casadas
     * com os parlamentares seguidos da casa. É o caminho barato da timeline
     * viva (ver SincronizadorEspelho): em vez de baixar todas as ~60 páginas
     * do cache, usa o filtro VERIFICADO data_apresentacao__gte e traz só o
     * que é novo — normalmente 0–2 páginas por ciclo. Não toca no cache de
     * matérias (a janela é pequena demais para valer cache).
     *
     * Devolve um registro por (matéria nova × parlamentar seguido autore);
     * coautoria entre dois seguidos rotula com o 1º autor que aparece no
     * JSON — mesma semântica de "o último espelho ganha" do caminho completo.
     */
    public record MateriaNova(Projeto projeto, int parlamentarId) {
    }

    /** Teto de páginas do sync: janela de minutos nunca gera 1000 matérias. */
    private static final int MAX_PAGINAS_SYNC = 10;

    public List<MateriaNova> buscarMateriasDesde(LocalDate desde,
                                                 List<Integer> parlamentaresSeguidos)
            throws SaplApiException {
        if (parlamentaresSeguidos.isEmpty()) {
            return new ArrayList<>();
        }
        if (cacheTiposProjeto == null) {
            garantirTiposProjeto();
        }
        if (cacheParlamentarParaAutor == null) {
            garantirAutores();
        }
        // parlamentar (o que está no banco) -> autor (o que vem no JSON)
        Map<Integer, Integer> autorParaParlamentar = new HashMap<>();
        for (int parlamentar : parlamentaresSeguidos) {
            Integer autor = cacheParlamentarParaAutor.get(parlamentar);
            if (autor != null) {
                autorParaParlamentar.put(autor, parlamentar);
            }
        }
        if (autorParaParlamentar.isEmpty()) {
            return new ArrayList<>(); // nenhum seguido tem autor cadastrado
        }
        List<Integer> tiposConsultados = idsTiposConsultados();
        if (tiposConsultados.isEmpty()) {
            return new ArrayList<>();
        }
        StringBuilder ids = new StringBuilder();
        for (int i = 0; i < tiposConsultados.size(); i++) {
            if (i > 0) ids.append(',');
            ids.append(tiposConsultados.get(i));
        }

        List<MateriaNova> novas = new ArrayList<>();
        int pagina = 1;
        while (pagina <= MAX_PAGINAS_SYNC) {
            String url = baseUrl + "/materia/materialegislativa/?tipo__in=" + ids
                    + "&data_apresentacao__gte=" + desde
                    + "&page_size=100&page=" + pagina;
            JsonObject resposta;
            try {
                resposta = fazerRequisicao(url);
            } catch (SaplApiException e) {
                // mesmo tratamento da carga completa: 404 além do fim é fim
                if (e.getMessage() != null && e.getMessage().contains("404")) {
                    break;
                }
                throw e;
            }
            JsonArray resultados = resposta.getAsJsonArray("results");
            if (resultados == null || resultados.size() == 0) {
                break;
            }
            for (JsonElement elem : resultados) {
                JsonObject materia = elem.getAsJsonObject();
                JsonArray autores = materia.getAsJsonArray("autores");
                if (autores == null) {
                    continue;
                }
                for (JsonElement autorElem : autores) {
                    Integer parlamentar = autorParaParlamentar.get(autorElem.getAsInt());
                    if (parlamentar == null) {
                        continue;
                    }
                    Projeto projeto = converterParaProjeto(materia);
                    if (projeto != null) {
                        novas.add(new MateriaNova(projeto, parlamentar));
                    }
                    break;
                }
            }
            JsonObject pagination = resposta.getAsJsonObject("pagination");
            if (pagination == null || pagination.get("next_page").isJsonNull()) {
                break;
            }
            pagina++;
        }
        return novas;
    }

    /**
     * Garante que o cache de matérias existe e não venceu (TTL de 30 min).
     * Descobertas testadas na API (nov/2026) que fazem o download caber em
     * ~60 requisições: `tipo__in=<ids>` filtra os tipos consultados numa
     * cadeia única e `page_size=100` entrega 100 matérias por página.
     * Os ids vêm do endpoint de tipos, nunca hardcoded. 404 além do fim é
     * tratado como encerramento (variação transitória da API).
     *
     * STALE-WHILE-REVALIDATE: cache vencido (TTL) responde NA HORA com os
     * dados que tem e recarrega em background — sem isso, a primeira consulta
     * depois de cada 30 min pagava a recarga inteira (~1 min). Só o arranque
     * a frio (cache nulo) bloqueia de verdade.
     */
    private void garantirMaterias() throws SaplApiException {
        boolean venceu = System.currentTimeMillis() - cacheMateriasEm > TTL_MATERIAS_MS;
        if (cacheMaterias != null && !venceu) {
            return;
        }
        if (cacheMaterias != null) {
            // venceu: devolve o cache velho imediatamente e agenda a recarga
            if (RECARGA_EM_ANDAMENTO.compareAndSet(false, true)) {
                Thread recarga = new Thread(() -> {
                    try {
                        carregarMaterias();
                    } catch (SaplApiException e) {
                        System.out.println("Aviso: recarga de matérias falhou (mantendo cache velho): "
                                + e.getMessage());
                    } finally {
                        RECARGA_EM_ANDAMENTO.set(false);
                    }
                }, "recarga-materias");
                recarga.setDaemon(true);
                recarga.start();
            }
            return;
        }
        // arranque a frio: aqui sim, esperar é inevitável (precisa dos dados)
        synchronized (LOCK_MATERIAS) {
            if (cacheMaterias == null) {
                carregarMaterias();
            }
        }
    }

    /**
     * Baixa TODAS as matérias dos tipos consultados e troca o cache de uma vez.
     * O lock só protege a carga em si; leitores usam a referência atual
     * (troca de referência é atômica), então recarga em background não trava
     * consulta nenhuma.
     *
     * CARGA PARALELA: a página 1 vai sozinha (é ela que diz, via
     * pagination.total_entries, quantas páginas existem); as demais disparam
     * simultâneas num pool de PARALELISMO_CARGA threads — os resultados são
     * coletados na ordem das páginas, qualquer que volte primeiro. Warmup de
     * casa caiu de ~57s para ~28s (Nova Friburgo, 60 páginas, nov/2026).
     * Medido também com 10 threads: 31s — o SAPL REGULA CONCORRÊNCIA (mais
     * paralelismo só engorda a latência por página), então 6 é o ponto ótimo
     * e o educado: é serviço público municipal.
     */
    private void carregarMaterias() throws SaplApiException {
        synchronized (LOCK_MATERIAS) {
            if (cacheTiposProjeto == null) {
                garantirTiposProjeto();
            }
            // ids dos tipos consultados nesta instalação do SAPL
            List<Integer> tiposConsultados = idsTiposConsultados();
            if (tiposConsultados.isEmpty()) {
                cacheMaterias = new ArrayList<>();
                cacheMateriasEm = System.currentTimeMillis();
                return;
            }
            String ids = String.join(",",
                    tiposConsultados.stream().map(String::valueOf).toList());

            long inicio = System.currentTimeMillis();
            // página 1 sequencial: traz as primeiras 100 matérias E o total
            JsonObject primeira = fazerRequisicao(urlMaterias(ids, 1));
            List<JsonObject> materias = new ArrayList<>(resultadosDe(primeira));
            int ultimaPagina = Math.min(
                    totalPaginasDe(primeira, MAX_PAGINAS_MATERIAS), MAX_PAGINAS_MATERIAS);
            if (ultimaPagina > 1) {
                materias.addAll(baixarPaginasParalelas(2, ultimaPagina, ids));
            }
            cacheMaterias = materias;
            cacheMateriasEm = System.currentTimeMillis();
            System.out.println("Cache de matérias carregado: " + materias.size()
                    + " matérias em " + tiposConsultados.size() + " tipos consultados, "
                    + ultimaPagina + " página(s), "
                    + (System.currentTimeMillis() - inicio) + " ms (paralelo "
                    + PARALELISMO_CARGA + ")");
        }
    }

    private String urlMaterias(String ids, int pagina) {
        return baseUrl + "/materia/materialegislativa/?tipo__in=" + ids
                + "&page_size=100&page=" + pagina;
    }

    /** Lista "results" da resposta (vazia se a chave faltar). */
    private List<JsonObject> resultadosDe(JsonObject resposta) {
        List<JsonObject> lista = new ArrayList<>();
        JsonArray resultados = resposta.getAsJsonArray("results");
        if (resultados != null) {
            for (JsonElement elem : resultados) {
                lista.add(elem.getAsJsonObject());
            }
        }
        return lista;
    }

    /**
     * Quantas páginas existem, pelo pagination.total_entries da página 1
     * (100 matérias por página, arredondado pra cima, limitado ao teto).
     */
    private int totalPaginasDe(JsonObject primeira, int teto) {
        JsonObject pagination = primeira.getAsJsonObject("pagination");
        if (pagination == null || pagination.get("total_entries").isJsonNull()) {
            return 1;
        }
        int totalEntries = pagination.get("total_entries").getAsInt();
        int paginas = (totalEntries + 99) / 100;
        return Math.max(1, Math.min(paginas, teto));
    }

    /** Requisições simultâneas ao SAPL na carga completa (educado, mas 8x mais rápido). */
    private static final int PARALELISMO_CARGA = 6;

    /**
     * Baixa as páginas [primeiraPagina..ultimaPagina] em paralelo e devolve
     * todas as matérias NA ORDEM das páginas (coleta por Future, qualquer que
     * volte primeiro). 404 numa página é variação transitória da API: a página
     * conta como vazia e as outras seguem; qualquer outro erro aborta a carga
     * inteira (o cache não é publicado e a próxima consulta tenta de novo —
     * mesmo contrato da carga sequencial antiga).
     */
    private List<JsonObject> baixarPaginasParalelas(int primeiraPagina, int ultimaPagina,
                                                    String ids) throws SaplApiException {
        java.util.concurrent.ExecutorService pool =
                java.util.concurrent.Executors.newFixedThreadPool(PARALELISMO_CARGA);
        try {
            List<java.util.concurrent.Future<List<JsonObject>>> futuros = new ArrayList<>();
            for (int pagina = primeiraPagina; pagina <= ultimaPagina; pagina++) {
                final int numero = pagina;
                futuros.add(pool.submit(() -> {
                    try {
                        return resultadosDe(fazerRequisicao(urlMaterias(ids, numero)));
                    } catch (SaplApiException e) {
                        if (e.getMessage() != null && e.getMessage().contains("404")) {
                            return new ArrayList<JsonObject>();
                        }
                        throw e;
                    }
                }));
            }
            List<JsonObject> todas = new ArrayList<>();
            for (java.util.concurrent.Future<List<JsonObject>> futuro : futuros) {
                try {
                    todas.addAll(futuro.get());
                } catch (java.util.concurrent.ExecutionException e) {
                    throw new SaplApiException(
                            "Falha ao baixar página de matérias: " + e.getCause().getMessage(),
                            e.getCause());
                }
            }
            return todas;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new SaplApiException("Carga de matérias interrompida", e);
        } finally {
            pool.shutdownNow(); // pool é da carga: morre com ela, sem thread solta
        }
    }

    /**
     * Carrega todos os caches de uma vez. Chamada em background no boot do
     * servidor para a primeira consulta do dia não esperar o download.
     */
    public void aquecerCache() throws SaplApiException {
        if (cacheParlamentares == null) {
            garantirParlamentares();
        }
        if (cacheTiposProjeto == null) {
            garantirTiposProjeto();
        }
        if (cacheParlamentarParaAutor == null) {
            garantirAutores();
        }
        garantirMaterias();
    }

    /**
     * Preenche no vereador os dados extras exibidos no cartão (foto, contato,
     * profissão, biografia, partido e mandato). Só preenche o que a API
     * realmente retorna; o que não existir fica nulo/vazio.
     */
    public void preencherDetalhes(Vereador vereador) throws SaplApiException {
        if (cacheParlamentares == null) {
            garantirParlamentares();
        }
        JsonObject p = cacheParlamentaresJson.get(vereador.getId());
        if (p == null) {
            return;
        }
        vereador.setFoto(textoOuNull(p, "fotografia"));
        vereador.setEmail(textoOuNull(p, "email"));
        String telefone = textoOuNull(p, "telefone");
        String celular = textoOuNull(p, "telefone_celular");
        if (telefone.isBlank()) {
            telefone = celular;
        } else if (!celular.isBlank()) {
            telefone = telefone + " / " + celular;
        }
        vereador.setTelefone(telefone.isBlank() ? null : telefone);
        // biografia vem em HTML; converte para texto simples
        String biografia = textoOuNull(p, "biografia");
        if (biografia != null) {
            biografia = biografia.replaceAll("<[^>]*>", " ").replaceAll("\\s+", " ").trim();
            biografia = decodificarEntidades(biografia);
            vereador.setBiografia(biografia.isBlank() ? null : biografia);
        }
        String[] partidoMandato = partidoMandatoDe(vereador.getId());
        vereador.setPartido(partidoMandato[0]);
        vereador.setMandato(partidoMandato[1]);
    }

    /** [partido, mandato] do cache; busca na API só na primeira vez. */
    private String[] partidoMandatoDe(int parlamentarId) throws SaplApiException {
        String[] emCache = cachePartidoMandato.get(parlamentarId);
        if (emCache != null) {
            return emCache;
        }
        String[] par = { buscarPartidoAtual(parlamentarId), buscarMandatoAtual(parlamentarId) };
        cachePartidoMandato.put(parlamentarId, par);
        return par;
    }

    /** Decodifica entidades HTML comuns (&aacute;, &#233;, ...) que vêm na biografia. */
    private static final Map<String, String> ENTIDADES_HTML = Map.ofEntries(
            Map.entry("aacute", "á"), Map.entry("eacute", "é"), Map.entry("iacute", "í"),
            Map.entry("oacute", "ó"), Map.entry("uacute", "ú"), Map.entry("agrave", "à"),
            Map.entry("egrave", "è"), Map.entry("igrave", "ì"), Map.entry("ograve", "ò"),
            Map.entry("ugrave", "ù"), Map.entry("acirc", "â"), Map.entry("ecirc", "ê"),
            Map.entry("ocirc", "ô"), Map.entry("otilde", "õ"),
            Map.entry("atilde", "ã"), Map.entry("ntilde", "ñ"), Map.entry("ccedil", "ç"),
            Map.entry("Aacute", "Á"), Map.entry("Eacute", "É"), Map.entry("Iacute", "Í"),
            Map.entry("Oacute", "Ó"), Map.entry("Uacute", "Ú"), Map.entry("Agrave", "À"),
            Map.entry("Acirc", "Â"), Map.entry("Ecirc", "Ê"), Map.entry("Ocirc", "Ô"),
            Map.entry("Otilde", "Õ"), Map.entry("Atilde", "Ã"), Map.entry("Ntilde", "Ñ"),
            Map.entry("Ccedil", "Ç"), Map.entry("amp", "&"), Map.entry("lt", "<"),
            Map.entry("gt", ">"), Map.entry("quot", "\""), Map.entry("nbsp", " "));

    private static String decodificarEntidades(String texto) {
        StringBuilder resultado = new StringBuilder(texto.length());
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("&(#x?[0-9a-fA-F]+|[a-zA-Z]+);").matcher(texto);
        while (m.find()) {
            String codigo = m.group(1);
            String substituto;
            try {
                if (codigo.startsWith("#x") || codigo.startsWith("#X")) {
                    substituto = String.valueOf((char) Integer.parseInt(codigo.substring(2), 16));
                } else if (codigo.startsWith("#")) {
                    substituto = String.valueOf((char) Integer.parseInt(codigo.substring(1)));
                } else {
                    substituto = ENTIDADES_HTML.getOrDefault(codigo, m.group(0));
                }
            } catch (NumberFormatException e) {
                substituto = m.group(0);
            }
            m.appendReplacement(resultado,
                    java.util.regex.Matcher.quoteReplacement(substituto));
        }
        m.appendTail(resultado);
        return resultado.toString();
    }

    private String textoOuNull(JsonObject obj, String campo) {
        if (obj.has(campo) && !obj.get(campo).isJsonNull()) {
            String valor = obj.get(campo).getAsString();
            return valor != null ? valor.trim() : "";
        }
        return "";
    }

    /** Partido atual: filiação sem data de desfiliacao; sigla vem da __str__ ("Nome - PL - Partido X"). */
    private String buscarPartidoAtual(int parlamentarId) throws SaplApiException {
        JsonObject resposta = fazerRequisicao(
                baseUrl + "/parlamentares/filiacao/?parlamentar=" + parlamentarId);
        JsonArray resultados = resposta.getAsJsonArray("results");
        if (resultados == null) {
            return null;
        }
        for (JsonElement elem : resultados) {
            JsonObject filiacao = elem.getAsJsonObject();
            boolean ativa = filiacao.has("data_desfiliacao")
                    && filiacao.get("data_desfiliacao").isJsonNull();
            if (ativa && filiacao.has("__str__") && !filiacao.get("__str__").isJsonNull()) {
                String[] partes = filiacao.get("__str__").getAsString().split(" - ");
                if (partes.length >= 2) {
                    return partes[1];
                }
            }
        }
        return null;
    }

    /** Mandato mais recente, formatado como "2025 - 2028". */
    private String buscarMandatoAtual(int parlamentarId) throws SaplApiException {
        JsonObject resposta = fazerRequisicao(
                baseUrl + "/parlamentares/mandato/?parlamentar=" + parlamentarId);
        JsonArray resultados = resposta.getAsJsonArray("results");
        if (resultados == null || resultados.size() == 0) {
            return null;
        }
        String inicio = null;
        String fim = null;
        String melhor = null;
        for (JsonElement elem : resultados) {
            JsonObject mandato = elem.getAsJsonObject();
            String ini = textoOuNull(mandato, "data_inicio_mandato");
            if (ini.length() < 10) {
                continue;
            }
            if (melhor == null || ini.compareTo(melhor) > 0) {
                melhor = ini;
                inicio = ini.substring(0, 4);
                String f = textoOuNull(mandato, "data_fim_mandato");
                fim = f.length() >= 10 ? f.substring(0, 4) : null;
            }
        }
        if (inicio == null) {
            return null;
        }
        return fim != null ? inicio + " - " + fim : inicio;
    }

    // === Métodos privados ===

    /**
     * Check-inside-lock: o aquecimento em background e a primeira requisição
     * podem chegar juntos — sem isso, uma thread itera a lista que a outra
     * está enchendo (race real: busca devolveu 0 vereadores com warmup ao
     * mesmo tempo). Depois de carregado, o cache nunca mais muda.
     */
    private synchronized void garantirParlamentares() {
        if (cacheParlamentares != null) return;
        try {
            carregarParlamentares();
        } catch (SaplApiException e) {
            throw new RuntimeException(e);
        }
    }

    private void carregarParlamentares() throws SaplApiException {
        // monta em variáveis LOCAIS e publica só no fim: um leitor que chega
        // no meio veria o campo não-nulo e iteraria a lista vazia (race real:
        // a primeira busca após o cadastro devolvia 0 vereadores)
        List<Vereador> parlamentares = new ArrayList<>();
        Map<Integer, JsonObject> jsonPorId = new HashMap<>();
        int pagina = 1;
        while (true) {
            String url = baseUrl + "/parlamentares/parlamentar/?page_size=100&page=" + pagina;
            JsonObject resposta = fazerRequisicao(url);
            JsonArray resultados = resposta.getAsJsonArray("results");

            if (resultados == null || resultados.size() == 0) {
                break;
            }

            for (JsonElement elem : resultados) {
                JsonObject p = elem.getAsJsonObject();
                try {
                    jsonPorId.put(p.get("id").getAsInt(), p);
                    Vereador vereador = new Vereador(
                            p.get("id").getAsInt(),
                            p.get("nome_parlamentar").getAsString(),
                            p.has("nome_completo") && !p.get("nome_completo").isJsonNull()
                                    ? p.get("nome_completo").getAsString() : null,
                            null, // partido não vem no endpoint de parlamentar
                            p.has("ativo") && !p.get("ativo").isJsonNull()
                                    && p.get("ativo").getAsBoolean()
                    );
                    parlamentares.add(vereador);
                } catch (Exception e) {
                    // pula registros malformados sem quebrar a carga
                }
            }

            // Verifica se há próxima página
            JsonObject pagination = resposta.getAsJsonObject("pagination");
            if (pagination == null || pagination.get("next_page").isJsonNull()) {
                break;
            }
            pagina++;
        }
        cacheParlamentares = parlamentares;
        cacheParlamentaresJson = jsonPorId;
    }

    private synchronized void garantirAutores() {
        if (cacheParlamentarParaAutor != null) return;
        try {
            carregarAutores();
        } catch (SaplApiException e) {
            throw new RuntimeException(e);
        }
    }

    private void carregarAutores() throws SaplApiException {
        Map<Integer, Integer> autorPorParlamentar = new HashMap<>();
        int pagina = 1;
        while (true) {
            String url = baseUrl + "/base/autor/?page_size=100&page=" + pagina;
            JsonObject resposta = fazerRequisicao(url);
            JsonArray resultados = resposta.getAsJsonArray("results");

            if (resultados == null || resultados.size() == 0) {
                break;
            }

            for (JsonElement elem : resultados) {
                JsonObject autor = elem.getAsJsonObject();
                try {
                    int tipo = autor.get("tipo").getAsInt();
                    // tipo=1 é parlamentar
                    if (tipo == 1 && autor.has("object_id") && !autor.get("object_id").isJsonNull()) {
                        int autorId = autor.get("id").getAsInt();
                        int parlamentarId = autor.get("object_id").getAsInt();
                        autorPorParlamentar.put(parlamentarId, autorId);
                    }
                } catch (Exception e) {
                    // pula registros malformados
                }
            }

            JsonObject pagination = resposta.getAsJsonObject("pagination");
            if (pagination == null || pagination.get("next_page").isJsonNull()) {
                break;
            }
            pagina++;
        }
        cacheParlamentarParaAutor = autorPorParlamentar;
    }

    private synchronized void garantirTiposProjeto() {
        if (cacheTiposProjeto != null) return;
        try {
            carregarTiposProjeto();
        } catch (SaplApiException e) {
            throw new RuntimeException(e);
        }
    }

    private void carregarTiposProjeto() throws SaplApiException {
        Map<Integer, TipoProjeto> tipos = new HashMap<>();
        int pagina = 1;
        while (true) {
            String url = baseUrl + "/materia/tipomaterialegislativa/?page_size=100&page=" + pagina;
            JsonObject resposta = fazerRequisicao(url);
            JsonArray resultados = resposta.getAsJsonArray("results");

            if (resultados == null || resultados.size() == 0) {
                break;
            }

            for (JsonElement elem : resultados) {
                JsonObject t = elem.getAsJsonObject();
                try {
                    TipoProjeto tipo = new TipoProjeto(
                            t.get("id").getAsInt(),
                            t.has("sigla") && !t.get("sigla").isJsonNull()
                                    ? t.get("sigla").getAsString() : "",
                            t.has("descricao") && !t.get("descricao").isJsonNull()
                                    ? t.get("descricao").getAsString() : ""
                    );
                    tipos.put(tipo.getId(), tipo);
                } catch (Exception e) {
                    // pula registros malformados
                }
            }

            JsonObject pagination = resposta.getAsJsonObject("pagination");
            if (pagination == null || pagination.get("next_page").isJsonNull()) {
                break;
            }
            pagina++;
        }
        cacheTiposProjeto = tipos;
    }

    /**
     * Fallback do link compartilhável: projeto fora do espelho resolve pela
     * API com UMA requisição (materialegislativa/<id>/ devolve a matéria com
     * autores). Devolve o id do 1º autor que for parlamentar, ou null.
     */
    public Integer buscarParlamentarDoProjeto(int idSapl) throws SaplApiException {
        if (cacheParlamentarParaAutor == null) {
            garantirAutores();
        }
        JsonObject materia;
        try {
            materia = fazerRequisicao(
                    baseUrl + "/materia/materialegislativa/" + idSapl + "/");
        } catch (SaplApiException e) {
            // matéria inexistente: 404 é "não encontrado", não falha de rede
            if (e.getMessage() != null && e.getMessage().contains("404")) {
                return null;
            }
            throw e;
        }
        JsonArray autores = materia.getAsJsonArray("autores");
        if (autores == null) {
            return null;
        }
        for (JsonElement autorElem : autores) {
            Integer parlamentar = parlamentarDoAutor(autorElem.getAsInt());
            if (parlamentar != null) {
                return parlamentar;
            }
        }
        return null;
    }

    /** Reverso pontual do cache parlamentar->autor (mapa pequeno, busca linear). */
    private Integer parlamentarDoAutor(int autorId) {
        for (Map.Entry<Integer, Integer> e : cacheParlamentarParaAutor.entrySet()) {
            if (e.getValue() == autorId) {
                return e.getKey();
            }
        }
        return null;
    }

    /**
     * PAINEL "SUA CIDADE": estatísticas agregadas da casa inteira a partir do
     * cache de matérias (SWR — casa fria paga a carga na 1ª abertura, depois é
     * instantâneo). Por vereador via autores das matérias: um projeto com 2
     * autores conta 1 no total e 1 para CADA autor (a coautoria é real, e o
     * ranking soma produção individual).
     */
    public record RankingVereador(int parlamentarId, String nome, int total) {
    }

    public record EstatisticasCasa(int totalProjetos, int parlamentaresComProjeto,
                                   Map<String, Integer> porTipo, Map<Integer, Integer> porAno,
                                   List<RankingVereador> ranking) {
    }

    public EstatisticasCasa estatisticasCasa() throws SaplApiException {
        if (cacheTiposProjeto == null) {
            garantirTiposProjeto();
        }
        if (cacheParlamentarParaAutor == null) {
            garantirAutores();
        }
        if (cacheParlamentares == null) {
            garantirParlamentares();
        }
        garantirMaterias();

        // autor -> parlamentar (o ranking fala o nome do parlamentar)
        Map<Integer, Integer> autorParaParlamentar = new HashMap<>();
        for (Map.Entry<Integer, Integer> e : cacheParlamentarParaAutor.entrySet()) {
            autorParaParlamentar.put(e.getValue(), e.getKey());
        }

        int total = 0;
        Map<String, Integer> porTipo = new HashMap<>();
        Map<Integer, Integer> porAno = new HashMap<>();
        Map<Integer, Integer> producaoPorParlamentar = new HashMap<>();
        for (JsonObject materia : cacheMaterias) {
            total++;
            TipoProjeto tipo = cacheTiposProjeto.get(materia.get("tipo").getAsInt());
            String sigla = tipo != null ? tipo.getSigla() : "—";
            porTipo.merge(sigla, 1, Integer::sum);
            try {
                porAno.merge(materia.get("ano").getAsInt(), 1, Integer::sum);
            } catch (Exception ignorada) {
                // ano malformado não derruba a agregação
            }
            JsonArray autores = materia.getAsJsonArray("autores");
            if (autores == null) {
                continue;
            }
            for (JsonElement autorElem : autores) {
                Integer parlamentar = autorParaParlamentar.get(autorElem.getAsInt());
                if (parlamentar != null) {
                    producaoPorParlamentar.merge(parlamentar, 1, Integer::sum);
                }
            }
        }

        Map<Integer, String> nomes = new HashMap<>();
        for (Vereador v : cacheParlamentares) {
            nomes.put(v.getId(), v.getNome());
        }
        List<RankingVereador> ranking = new ArrayList<>();
        for (Map.Entry<Integer, Integer> e : producaoPorParlamentar.entrySet()) {
            ranking.add(new RankingVereador(e.getKey(),
                    normalizarNomeExibicao(
                            nomes.getOrDefault(e.getKey(), "Parlamentar " + e.getKey())),
                    e.getValue()));
        }
        ranking.sort((a, b) -> b.total() - a.total());

        return new EstatisticasCasa(total, producaoPorParlamentar.size(),
                porTipo, porAno, ranking);
    }

    /**
     * Nomes de parlamentar chegam sujos do SAPL — e variam por instalação:
     * tudo em maiúsculas ("DUDU CANELLA"), o próprio nome repetido em
     * parêntese ("Samuel (Samuel)"), alcunha real ("Zé do Bar (José)").
     * Normaliza SÓ para exibição no ranking (o espelho no banco não é tocado,
     * e a consulta segue mostrando o nome como a casa cadastra).
     */
    static String normalizarNomeExibicao(String nome) {
        if (nome == null || nome.isBlank()) {
            return nome;
        }
        String limpo = nome.trim().replaceAll("\\s+", " ");
        // parêntese que repete o próprio nome é ruído do SAPL: some
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("^(.*?)\\s*\\((.+)\\)$").matcher(limpo);
        if (m.matches() && m.group(1).trim().equalsIgnoreCase(m.group(2).trim())) {
            limpo = m.group(1).trim();
        }
        // TUDO EM MAIÚSCULAS vira Capitalizado (conectivos ficam minúsculos);
        // nomes já mistos passam intocados
        if (limpo.equals(limpo.toUpperCase()) && limpo.matches(".*\\p{L}.*")) {
            String[] partes = limpo.toLowerCase().split(" ");
            java.util.Set<String> conectivos = java.util.Set.of(
                    "de", "da", "do", "das", "dos", "e");
            StringBuilder sb = new StringBuilder(limpo.length());
            for (int i = 0; i < partes.length; i++) {
                if (i > 0) sb.append(' ');
                if (i > 0 && conectivos.contains(partes[i])) {
                    sb.append(partes[i]);
                } else {
                    sb.append(Character.toUpperCase(partes[i].charAt(0)))
                      .append(partes[i].substring(1));
                }
            }
            limpo = sb.toString();
        }
        return limpo;
    }

    /**
     * Ids dos tipos consultados nesta instalação (SIGLAS_CONSULTA). Os ids
     * variam por instalação — vêm SEMPRE do cache de tipos, nunca hardcoded.
     * Requer cacheTiposProjeto já carregado.
     */
    private List<Integer> idsTiposConsultados() {
        List<Integer> ids = new ArrayList<>();
        for (TipoProjeto tipo : cacheTiposProjeto.values()) {
            if (SIGLAS_CONSULTA.contains(tipo.getSigla())) {
                ids.add(tipo.getId());
            }
        }
        return ids;
    }

    private Projeto converterParaProjeto(JsonObject materia) {
        try {
            int id = materia.get("id").getAsInt();
            int numero = materia.get("numero").getAsInt();
            int ano = materia.get("ano").getAsInt();
            int tipoId = materia.get("tipo").getAsInt();
            String ementa = materia.has("ementa") && !materia.get("ementa").isJsonNull()
                    ? materia.get("ementa").getAsString() : "";
            boolean emTramitacao = materia.has("em_tramitacao")
                    && !materia.get("em_tramitacao").isJsonNull()
                    && materia.get("em_tramitacao").getAsBoolean();
            LocalDate dataApresentacao = null;
            if (materia.has("data_apresentacao") && !materia.get("data_apresentacao").isJsonNull()) {
                String dataStr = materia.get("data_apresentacao").getAsString();
                if (dataStr.length() >= 10) {
                    dataApresentacao = LocalDate.parse(dataStr.substring(0, 10));
                }
            }

            TipoProjeto tipo = cacheTiposProjeto.getOrDefault(tipoId,
                    new TipoProjeto(tipoId, "", "Tipo " + tipoId));

            return new Projeto(id, dataApresentacao, tipo, numero, ano, ementa, emTramitacao);
        } catch (Exception e) {
            return null; // matéria com dados insuficientes é ignorada
        }
    }

    private JsonObject fazerRequisicao(String url) throws SaplApiException {
        try {
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(TIMEOUT_SEGUNDOS))
                    .GET()
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());

            if (response.statusCode() != 200) {
                throw new SaplApiException("API retornou código " + response.statusCode());
            }

            return gson.fromJson(response.body(), JsonObject.class);
        } catch (IOException e) {
            throw new SaplApiException("Falha de rede: " + e.getMessage(), e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new SaplApiException("Requisição interrompida", e);
        } catch (Exception e) {
            throw new SaplApiException("Resposta inesperada da API: " + e.getMessage(), e);
        }
    }

    /**
     * Exceção específica para falhas na comunicação com a API.
     */
    public static class SaplApiException extends Exception {
        public SaplApiException(String message) {
            super(message);
        }
        public SaplApiException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}