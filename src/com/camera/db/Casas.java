package com.camera.db;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

/**
 * Consultas sobre casa_legislativa (referência externa, do CSV).
 * Não existe casa padrão: cada conta nasce com a cidade que o usuário
 * escolheu no cadastro, e é o SAPL dela que as consultas usam.
 */
public class Casas {

    public record Casa(int id, String nome, String uf, String url) {
    }

    /**
     * Casas com SAPL confirmado (ativa = 1), pelo nome/UF — alimenta o menu
     * do cadastro. Casas sem SAPL no ar não aparecem (não adianta cadastrar
     * numa casa que não responde).
     */
    public static synchronized List<Casa> buscar(String termo, int limite) {
        String like = "%" + termo.toLowerCase() + "%";
        String sql = "SELECT id, nome, uf, url_sapl FROM casa_legislativa "
                + "WHERE ativa = 1 AND (LOWER(nome) LIKE ? OR LOWER(uf) LIKE ?) "
                + "ORDER BY nome LIMIT ?";
        try (PreparedStatement ps = Banco.conexao().prepareStatement(sql)) {
            ps.setString(1, like);
            ps.setString(2, like);
            ps.setInt(3, limite);
            try (ResultSet rs = ps.executeQuery()) {
                List<Casa> casas = new ArrayList<>();
                while (rs.next()) {
                    casas.add(new Casa(rs.getInt(1), rs.getString(2),
                            rs.getString(3), rs.getString(4)));
                }
                return casas;
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao buscar casas: " + e.getMessage(), e);
        }
    }

    public static synchronized boolean existe(int id) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "SELECT 1 FROM casa_legislativa WHERE id = ?")) {
            ps.setInt(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao verificar casa: " + e.getMessage(), e);
        }
    }

    /** URL do SAPL da casa, ou null se o id não existe. */
    public static synchronized String urlPorId(int id) {
        Casa casa = porId(id);
        return casa != null ? casa.url() : null;
    }

    /** A casa completa pelo id, ou null. */
    public static synchronized Casa porId(int id) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "SELECT id, nome, uf, url_sapl FROM casa_legislativa WHERE id = ?")) {
            ps.setInt(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? new Casa(rs.getInt(1), rs.getString(2),
                        rs.getString(3), rs.getString(4)) : null;
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao buscar casa: " + e.getMessage(), e);
        }
    }

    // === Sync incremental do espelho (ver SincronizadorEspelho) ===

    /** Casa com alguém seguindo vereador, com a marca da última sync (pode ser null). */
    public record CasaSync(int id, String url, String ultimaSync) {
    }

    /**
     * Casas que têm ao menos um vereador seguido por alguém — o alvo do sync
     * incremental. DISTINCT no SQL: o trabalho é POR CASA, não por usuário
     * (diretriz de escala — N contas na mesma cidade = 1 sync).
     */
    public static synchronized List<CasaSync> casasComSeguidos() {
        String sql = """
                SELECT DISTINCT c.id, c.url_sapl, c.ultima_sync
                FROM casa_legislativa c
                JOIN vereador_local v ON v.casa_id = c.id
                JOIN seguimento s ON s.vereador_sapl_id = v.id_sapl
                """;
        try (PreparedStatement ps = Banco.conexao().prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            List<CasaSync> casas = new ArrayList<>();
            while (rs.next()) {
                casas.add(new CasaSync(rs.getInt(1), rs.getString(2), rs.getString(3)));
            }
            return casas;
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao listar casas com seguidos: " + e.getMessage(), e);
        }
    }

    /** Avança a marca de sync da casa (UTC, igual aos demais datetime do banco). */
    public static synchronized void marcarSync(int casaId) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "UPDATE casa_legislativa SET ultima_sync = datetime('now') WHERE id = ?")) {
            ps.setInt(1, casaId);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao marcar sync da casa: " + e.getMessage(), e);
        }
    }
}
