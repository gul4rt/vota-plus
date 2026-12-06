package com.camera.db;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;

/**
 * Único lugar do projeto que fala SQL (mesmo isolamento do SaplClient com HTTP).
 *
 * Abre a conexão com o SQLite (arquivo votaplus.db na raiz, caminho relativo —
 * rodar sempre da raiz, como o web/), cria as tabelas no boot e popula a
 * tabela de casas a partir de casas_legislativas.csv.
 *
 * Uma única conexão compartilhada: o driver do SQLite serializa o acesso
 * internamente e o volume de escritas do app é baixo, então não há pool.
 */
public class Banco {

    /** Caminho do arquivo do banco; trocável p/ Docker via variável de ambiente. */
    private static final String CAMINHO_PADRAO = "votaplus.db";
    private static final Path CSV_CASAS = Paths.get("casas_legislativas.csv");

    private static Connection conexao;

    /** Abre o banco e prepara o schema. Chamar uma vez, no boot do servidor. */
    public static synchronized void abrir() {
        String caminho = System.getenv().getOrDefault("VOTAPLUS_DB", CAMINHO_PADRAO);
        try {
            conexao = DriverManager.getConnection("jdbc:sqlite:" + caminho);
            try (Statement st = conexao.createStatement()) {
                st.execute("PRAGMA foreign_keys = ON");
            }
            criarTabelas();
            popularCasas();
            System.out.println("Banco aberto em " + caminho);
        } catch (SQLException | IOException e) {
            throw new IllegalStateException("Falha ao abrir o banco: " + e.getMessage(), e);
        }
    }

    /** Conexão compartilhada para as consultas das rotas (tabelas de Goal 2+). */
    public static Connection conexao() {
        if (conexao == null) {
            throw new IllegalStateException("Banco.abrir() não foi chamado");
        }
        return conexao;
    }

    // === Schema ===

    private static void criarTabelas() throws SQLException {
        String[] ddls = {
            """
            CREATE TABLE IF NOT EXISTS usuario (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                nome       TEXT NOT NULL UNIQUE,
                senha_hash TEXT NOT NULL,
                salt       TEXT NOT NULL,
                casa_id    INTEGER REFERENCES casa_legislativa(id),
                criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS sessao (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                token      TEXT NOT NULL UNIQUE,
                usuario_id INTEGER NOT NULL REFERENCES usuario(id),
                criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS casa_legislativa (
                id       INTEGER PRIMARY KEY AUTOINCREMENT,
                nome     TEXT NOT NULL,
                uf       TEXT NOT NULL,
                url_sapl TEXT NOT NULL,
                ativa    INTEGER NOT NULL DEFAULT 0,
                UNIQUE (nome, uf)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS vereador_local (
                id_sapl       INTEGER PRIMARY KEY,
                casa_id       INTEGER NOT NULL REFERENCES casa_legislativa(id),
                nome          TEXT NOT NULL,
                nome_completo TEXT NOT NULL,
                partido       TEXT,
                foto          TEXT
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS seguimento (
                usuario_id       INTEGER NOT NULL REFERENCES usuario(id),
                vereador_sapl_id INTEGER NOT NULL,
                criado_em        TEXT NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (usuario_id, vereador_sapl_id)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS projeto_local (
                id_sapl        INTEGER PRIMARY KEY,
                tipo_sigla     TEXT NOT NULL,
                numero         INTEGER NOT NULL,
                ano            INTEGER NOT NULL,
                data           TEXT,
                ementa         TEXT,
                em_tramitacao  INTEGER NOT NULL DEFAULT 1,
                autor_id       INTEGER,
                casa_id        INTEGER NOT NULL REFERENCES casa_legislativa(id),
                atualizado_em  TEXT NOT NULL DEFAULT (datetime('now')),
                UNIQUE (tipo_sigla, numero, ano, casa_id)
            )
            """
        };
        try (Statement st = conexao.createStatement()) {
            for (String ddl : ddls) {
                st.execute(ddl);
            }
        }
        // Índice da timeline: o feed casa projeto_local.autor_id com os
        // seguidos — sem isso, cada página varre o espelho inteiro (SCAN),
        // e o espelho é a tabela que cresce sem limite no projeto.
        try (Statement st = conexao.createStatement()) {
            st.execute("CREATE INDEX IF NOT EXISTS idx_projeto_autor ON projeto_local(autor_id)");
        }
        // Migration leve para bancos criados antes do Goal 5 (CREATE TABLE IF
        // NOT EXISTS não acrescenta coluna em tabela existente). Falhar com
        // "duplicate column" é o caso normal de banco novo/atualizado.
        try (Statement st = conexao.createStatement()) {
            st.execute("ALTER TABLE usuario ADD COLUMN casa_id INTEGER REFERENCES casa_legislativa(id)");
        } catch (SQLException jaExiste) {
            // coluna já existe: nada a fazer
        }
        // Recuperação de senha sem e-mail: hash do código de recuperação
        // (formato "salt:hash", PBKDF2 como a senha). Ver Usuarios.
        try (Statement st = conexao.createStatement()) {
            st.execute("ALTER TABLE usuario ADD COLUMN codigo_recuperacao_hash TEXT");
        } catch (SQLException jaExiste) {
            // coluna já existe: nada a fazer
        }
        try (Statement st = conexao.createStatement()) {
            st.execute("ALTER TABLE casa_legislativa ADD COLUMN ativa INTEGER NOT NULL DEFAULT 0");
        } catch (SQLException jaExiste) {
            // coluna já existe: nada a fazer
        }
        // Marca temporal do sync incremental do espelho (por casa — a query
        // data_apresentacao__gte é da casa inteira, não do vereador). Ver
        // SincronizadorEspelho.
        try (Statement st = conexao.createStatement()) {
            st.execute("ALTER TABLE casa_legislativa ADD COLUMN ultima_sync TEXT");
        } catch (SQLException jaExiste) {
            // coluna já existe: nada a fazer
        }
    }

    // === Carga de casas (referência externa, do CSV da raiz) ===

    /**
     * Carrega casa_legislativa a partir do CSV (colunas Casa,Estado,URL,Ativa —
     * lista Interlegis com a sondagem de SAPLs vivos). Roda TODO boot numa
     * única transação: INSERT OR IGNORE mantém as casas, e o UPDATE sincroniza
     * a coluna ativa com o CSV (uma re-sondagem atualiza o menu sem apagar o
     * banco). Linhas malformadas são puladas com aviso.
     */
    private static void popularCasas() throws SQLException, IOException {
        if (!Files.isRegularFile(CSV_CASAS)) {
            System.out.println("Aviso: " + CSV_CASAS + " não encontrado; casa_legislativa fica vazia");
            return;
        }
        List<String> linhas = Files.readAllLines(CSV_CASAS, StandardCharsets.UTF_8);
        int carregadas = 0;
        // Uma única transação: sem isso, cada INSERT/UPDATE faz fsync e o boot
        // do container chegou a demorar dezenas de segundos
        conexao.setAutoCommit(false);
        try {
            for (int i = 1; i < linhas.size(); i++) { // linha 0 = cabeçalho
                String linha = linhas.get(i).trim();
                if (linha.isEmpty()) {
                    continue;
                }
                String[] partes = separarDaDireita(linha);
                if (partes == null) {
                    System.out.println("Aviso: linha " + (i + 1) + " do CSV malformada, pulada: " + linha);
                    continue;
                }
                inserirCasa(partes[0], partes[1], partes[2], partes[3].equals("1"));
                carregadas++;
            }
            conexao.commit();
        } catch (SQLException e) {
            conexao.rollback();
            throw e;
        } finally {
            conexao.setAutoCommit(true);
        }
        System.out.println("Casas no CSV: " + carregadas);
    }

    /**
     * Divide "nome,uf,url,ativa" de trás pra frente, porque o nome da casa
     * pode ter vírgula. Devolve null se não der pra extrair os quatro campos
     * válidos.
     */
    private static String[] separarDaDireita(String linha) {
        int iAtiva = linha.lastIndexOf(',');
        if (iAtiva < 0) {
            return null;
        }
        int iUrl = linha.lastIndexOf(',', iAtiva - 1);
        if (iUrl < 0) {
            return null;
        }
        int iUf = linha.lastIndexOf(',', iUrl - 1);
        if (iUf < 0) {
            return null;
        }
        String nome = linha.substring(0, iUf).trim();
        String uf = linha.substring(iUf + 1, iUrl).trim();
        String url = linha.substring(iUrl + 1, iAtiva).trim();
        String ativa = linha.substring(iAtiva + 1).trim();
        if (nome.isEmpty() || uf.length() != 2 || !url.startsWith("http")
                || (!ativa.equals("0") && !ativa.equals("1"))) {
            return null;
        }
        return new String[] { nome, uf, url, ativa };
    }

    /** Insere a casa (se nova) e mantém a coluna ativa sincronizada com o CSV. */
    private static void inserirCasa(String nome, String uf, String url, boolean ativa)
            throws SQLException {
        try (var ps = conexao.prepareStatement(
                "INSERT OR IGNORE INTO casa_legislativa (nome, uf, url_sapl) VALUES (?, ?, ?)")) {
            ps.setString(1, nome);
            ps.setString(2, uf);
            ps.setString(3, url);
            ps.executeUpdate();
        }
        try (var ps = conexao.prepareStatement(
                "UPDATE casa_legislativa SET ativa = ? "
                        + "WHERE REPLACE(RTRIM(url_sapl, '/'), 'https://', '') = ? "
                        + "OR REPLACE(RTRIM(url_sapl, '/'), 'http://', '') = ?")) {
            ps.setInt(1, ativa ? 1 : 0);
            // sem barra final, igual ao RTRIM do WHERE (o CSV mistura as duas formas)
            String limpa = url.replace("https://", "").replace("http://", "")
                    .replaceAll("/+$", "");
            ps.setString(2, limpa);
            ps.setString(3, limpa);
            ps.executeUpdate();
        }
    }
}
