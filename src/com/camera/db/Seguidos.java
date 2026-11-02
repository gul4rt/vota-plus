package com.camera.db;

import com.camera.api.SaplClient;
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
 * aqui, via sync do SAPL — não editar à mão.
 */
public class Seguidos {

    /** Linha de "quem eu sigo", com dados do espelho do vereador. */
    public record Seguido(int vereadorId, String nome, String foto, String partido, String desde) {
    }

    // === Seguir / deixar de seguir ===

    /**
     * Segue o vereador: espelha o vereador em vereador_local e registra o
     * seguimento (PK composta — seguir de novo não duplica). Devolve false
     * se já seguia.
     */
    public static synchronized boolean seguir(int usuarioId, Vereador vereador) {
        Connection c = Banco.conexao();
        try {
            upsertVereadorLocal(c, vereador);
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

    public static synchronized boolean estaSeguindo(int usuarioId, int vereadorSaplId) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "SELECT 1 FROM seguimento WHERE usuario_id = ? AND vereador_sapl_id = ?")) {
            ps.setInt(1, usuarioId);
            ps.setInt(2, vereadorSaplId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao verificar seguimento: " + e.getMessage(), e);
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

    /**
     * Espelha os projetos do vereador em projeto_local. Roda async, depois
     * que a resposta do POST /api/seguidos já voltou (a busca no SAPL é lenta:
     * percorre até 100 páginas de matérias). Upsert por id_sapl; a PK natural
     * (tipo, numero, ano, casa) é UNIQUE e protege contra duplicidade.
     */
    public static synchronized void espelharProjetos(Vereador vereador, List<Projeto> projetos) {
        Connection c = Banco.conexao();
        int casaId = casaAtualId(c);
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
                    ps.setInt(8, vereador.getId());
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

    private static void upsertVereadorLocal(Connection c, Vereador vereador) throws SQLException {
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
            ps.setInt(2, casaAtualId(c));
            ps.setString(3, vereador.getNome());
            ps.setString(4, vereador.getNomeCompleto() != null ? vereador.getNomeCompleto() : "");
            ps.setString(5, vereador.getPartido());
            ps.setString(6, vereador.getFoto());
            ps.executeUpdate();
        }
    }

    /**
     * Casa do SAPL que este servidor consulta, achada casando a URL base
     * (ex.: https://sapl.novafriburgo.rj.leg.br) com a coluna url_sapl do CSV.
     * Se nenhuma casar (CSV desatualizado), usa a primeira casa e avisa —
     * quando o Goal 5 parametrizar por casa, isso vira busca por casa ativa.
     */
    private static int casaAtualId(Connection c) {
        String base = SaplClient.BASE_URL;
        if (base.endsWith("/api")) {
            base = base.substring(0, base.length() - 4);
        }
        try (PreparedStatement ps = c.prepareStatement(
                "SELECT id FROM casa_legislativa WHERE ? LIKE url_sapl || '%' "
                        + "OR url_sapl LIKE ? || '%' ORDER BY id LIMIT 1")) {
            ps.setString(1, base);
            ps.setString(2, base);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return rs.getInt(1);
                }
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao buscar casa atual: " + e.getMessage(), e);
        }
        System.out.println("Aviso: casa do SAPL (" + base + ") não está no CSV; usando casa id 1");
        return 1;
    }
}
