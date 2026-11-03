package com.camera.db;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

/**
 * Consultas sobre casa_legislativa (referência externa, do CSV).
 * A casa padrão é a que a instalação do Vota+ serve — hoje Nova Friburgo,
 * definida pela URL abaixo e usada quando o usuário não escolhe outra.
 */
public class Casas {

    public static final String URL_CASA_PADRAO = "https://sapl.novafriburgo.rj.leg.br";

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

    /** Id da casa padrão (pela URL da instalação); fallback: primeira casa do banco. */
    public static synchronized int idPadrao() {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "SELECT id FROM casa_legislativa WHERE ? LIKE url_sapl || '%' "
                        + "OR url_sapl LIKE ? || '%' ORDER BY id LIMIT 1")) {
            ps.setString(1, URL_CASA_PADRAO);
            ps.setString(2, URL_CASA_PADRAO);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return rs.getInt(1);
                }
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao buscar casa padrão: " + e.getMessage(), e);
        }
        System.out.println("Aviso: casa padrão (" + URL_CASA_PADRAO + ") não está no CSV; usando casa id 1");
        return 1;
    }
}
