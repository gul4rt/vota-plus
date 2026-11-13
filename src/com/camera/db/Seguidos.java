package com.camera.db;

import com.camera.model.Projeto;
import com.camera.model.Vereador;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

/**
 * Preferência persistida do usuário (dado do app) + espelhos da API do SAPL
 * (`vereador_local` e `projeto_local`), que são cache regenerável: só mudam
 * aqui, via sync do SAPL — não editar à mão. A casa do vereador vem sempre
 * explícita (a casa do usuário que está seguindo — Goal 5).
 */
public class Seguidos {

    /** Linha de "quem eu sigo", com dados do espelho do vereador. */
    public record Seguido(int vereadorId, String nome, String foto, String partido, String desde) {
    }

    // === Seguir / deixar de seguir ===

    /**
     * Segue o vereador: espelha o vereador em vereador_local e registra o
     * seguimento (PK composta — seguir de novo não duplica). casaId é a casa
     * do usuário (e do vereador). Devolve false se já seguia.
     */
    public static synchronized boolean seguir(int usuarioId, Vereador vereador, int casaId) {
        Connection c = Banco.conexao();
        try {
            upsertVereadorLocal(c, vereador, casaId);
            try (PreparedStatement ps = c.prepareStatement(
                    "INSERT OR IGNORE INTO seguimento (usuario_id, vereador_sapl_id) VALUES (?, ?)")) {
                ps.setInt(1, usuarioId);
                ps.setInt(2, vereador.getId());
                return ps.executeUpdate() > 0;
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao seguir vereador: " + e.getMessage(), e);
        }
    }

    /** Deixa de seguir. O espelho de projetos fica no banco (cache inofensivo). */
    public static synchronized void deixarDeSeguir(int usuarioId, int vereadorSaplId) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "DELETE FROM seguimento WHERE usuario_id = ? AND vereador_sapl_id = ?")) {
            ps.setInt(1, usuarioId);
            ps.setInt(2, vereadorSaplId);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao deixar de seguir: " + e.getMessage(), e);
        }
    }

    /** Deixa de seguir todos — usado quando a conta troca de cidade. */
    public static synchronized int limparSeguidos(int usuarioId) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "DELETE FROM seguimento WHERE usuario_id = ?")) {
            ps.setInt(1, usuarioId);
            return ps.executeUpdate();
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao limpar seguidos: " + e.getMessage(), e);
        }
    }

    /**
     * Ids de parlamentar seguidos por alguém NA casa dada (autor_id do espelho
     * = id do parlamentar, simplificação documentada). Alimenta o filtro local
     * do sync incremental — uma query serve todos os usuários da casa.
     */
    public static synchronized List<Integer> idsSeguidosDaCasa(int casaId) {
        String sql = """
                SELECT DISTINCT s.vereador_sapl_id
                FROM seguimento s
                JOIN vereador_local v ON v.id_sapl = s.vereador_sapl_id
                WHERE v.casa_id = ?
                """;
        try (PreparedStatement ps = Banco.conexao().prepareStatement(sql)) {
            ps.setInt(1, casaId);
            try (ResultSet rs = ps.executeQuery()) {
                List<Integer> ids = new ArrayList<>();
                while (rs.next()) {
                    ids.add(rs.getInt(1));
                }
                return ids;
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao listar seguidos da casa: " + e.getMessage(), e);
        }
    }

    public static synchronized List<Seguido> listarSeguidos(int usuarioId) {
        String sql = "SELECT s.vereador_sapl_id, v.nome, v.foto, v.partido, s.criado_em "
                + "FROM seguimento s LEFT JOIN vereador_local v ON v.id_sapl = s.vereador_sapl_id "
                + "WHERE s.usuario_id = ? ORDER BY s.criado_em DESC";
        try (PreparedStatement ps = Banco.conexao().prepareStatement(sql)) {
            ps.setInt(1, usuarioId);
            try (ResultSet rs = ps.executeQuery()) {
                List<Seguido> lista = new ArrayList<>();
                while (rs.next()) {
                    lista.add(new Seguido(rs.getInt(1), rs.getString(2),
                            rs.getString(3), rs.getString(4), rs.getString(5)));
                }
                return lista;
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao listar seguidos: " + e.getMessage(), e);
        }
    }

    // === Espelho (cache) ===

    /** Autor (id do parlamentar) e casa de um projeto espelhado. */
    public record ProjetoEspelho(int autorId, int casaId) {
    }

    /**
     * Onde um projeto mora no espelho — alimenta o link compartilhável
     * (consulta.html?projeto=<idSapl>). Só cobre projetos já espelhados
     * (vereador seguido por alguém em algum momento); o que falta cai no
     * fallback do SAPL na rota.
     */
    public static synchronized ProjetoEspelho projetoNoEspelho(int idSapl) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "SELECT autor_id, casa_id FROM projeto_local WHERE id_sapl = ?")) {
            ps.setInt(1, idSapl);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return null;
                }
                int autor = rs.getInt(1);
                boolean autorNulo = rs.wasNull();
                return autorNulo ? null : new ProjetoEspelho(autor, rs.getInt(2));
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao buscar projeto no espelho: " + e.getMessage(), e);
        }
    }

    /**
     * Espelha os projetos do vereador em projeto_local. Roda async, depois
     * que a resposta do POST /api/seguidos já voltou (a busca no SAPL é lenta:
     * percorre até 100 páginas de matérias). Upsert por id_sapl; a PK natural
     * (tipo, numero, ano, casa) é UNIQUE e protege contra duplicidade.
     */
    public static synchronized void espelharProjetos(Vereador vereador,
                                                     List<Projeto> projetos, int casaId) {
        espelharProjetosDoAutor(vereador.getId(), projetos, casaId);
    }

    /**
     * Mesmo espelho, mas com o autor explícito (id do PARLAMENTAR — convenção
     * do autor_id). Usado pelo sync incremental, que parte das matérias novas
     * da casa e só depois descobre de quem elas são — não tem objeto Vereador.
     */
    public static synchronized void espelharProjetosDoAutor(int autorId,
                                                            List<Projeto> projetos, int casaId) {
        Connection c = Banco.conexao();
        try {
            c.setAutoCommit(false);
            try (PreparedStatement ps = c.prepareStatement(
                    """
                    INSERT INTO projeto_local
                        (id_sapl, tipo_sigla, numero, ano, data, ementa, em_tramitacao, autor_id, casa_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id_sapl) DO UPDATE SET
                        tipo_sigla = excluded.tipo_sigla,
                        numero = excluded.numero,
                        ano = excluded.ano,
                        data = excluded.data,
                        ementa = excluded.ementa,
                        em_tramitacao = excluded.em_tramitacao,
                        atualizado_em = datetime('now')
                    """)) {
                for (Projeto p : projetos) {
                    ps.setInt(1, p.getId());
                    ps.setString(2, p.getTipo().getSigla());
                    ps.setInt(3, p.getNumero());
                    ps.setInt(4, p.getAno());
                    ps.setString(5, p.getData() != null ? p.getData().toString() : null);
                    ps.setString(6, p.getDescricao());
                    ps.setInt(7, p.isEmTramitacao() ? 1 : 0);
                    ps.setInt(8, autorId);
                    ps.setInt(9, casaId);
                    ps.addBatch();
                }
                ps.executeBatch();
            }
            c.commit();
        } catch (SQLException e) {
            try {
                c.rollback();
            } catch (SQLException ignorada) {
                // rollback já falhou; o erro original importa mais
            }
            throw new IllegalStateException("Falha ao espelhar projetos: " + e.getMessage(), e);
        } finally {
            try {
                c.setAutoCommit(true);
            } catch (SQLException ignorada) {
                // conexão segue em uso; autocommit volta no próximo uso com falha visível
            }
        }
    }

    // === Internos ===

    private static void upsertVereadorLocal(Connection c, Vereador vereador, int casaId)
            throws SQLException {
        try (PreparedStatement ps = c.prepareStatement(
                """
                INSERT INTO vereador_local (id_sapl, casa_id, nome, nome_completo, partido, foto)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(id_sapl) DO UPDATE SET
                    casa_id = excluded.casa_id,
                    nome = excluded.nome,
                    nome_completo = excluded.nome_completo,
                    partido = excluded.partido,
                    foto = excluded.foto
                """)) {
            ps.setInt(1, vereador.getId());
            ps.setInt(2, casaId);
            ps.setString(3, vereador.getNome());
            ps.setString(4, vereador.getNomeCompleto() != null ? vereador.getNomeCompleto() : "");
            ps.setString(5, vereador.getPartido());
            ps.setString(6, vereador.getFoto());
            ps.executeUpdate();
        }
    }
}
