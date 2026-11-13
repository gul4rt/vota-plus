package com.camera.db;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

/**
 * Timeline: projetos dos vereadores seguidos pelo usuário, direto do espelho
 * `projeto_local` (não fala com o SAPL — por isso é instantânea).
 */
public class Timeline {

    /** Uma linha do feed, já com o nome do autor (do espelho do vereador). */
    public record Item(int idSapl, String tipoSigla, int numero, int ano,
                       String data, String ementa, boolean emTramitacao,
                       int autorId, String autor, String autorFoto) {
    }

    public static final int TAMANHO_PAGINA = 20;

    /**
     * Página N (a partir de 1) dos projetos dos vereadores seguidos, na ordem
     * definida no projeto: data DESC (NULL por último), ano DESC, numero DESC.
     * autorFiltro (id do parlamentar) restringe o feed a um vereador seguido;
     * temaFiltro (texto) casa com a ementa — "só o que ele fez sobre X".
     * Tudo sai do espelho local: filtro não fala com o SAPL.
     * Busca TAMANHO_PAGINA + 1 para o front saber se há "carregar mais".
     */
    public static synchronized List<Item> projetosDosSeguidos(int usuarioId, int pagina,
                                                              Integer autorFiltro,
                                                              String temaFiltro) {
        StringBuilder sql = new StringBuilder("""
                SELECT p.id_sapl, p.tipo_sigla, p.numero, p.ano, p.data, p.ementa,
                       p.em_tramitacao, p.autor_id, v.nome, v.foto
                FROM projeto_local p
                JOIN seguimento s ON s.vereador_sapl_id = p.autor_id
                LEFT JOIN vereador_local v ON v.id_sapl = p.autor_id
                WHERE s.usuario_id = ?
                """);
        if (autorFiltro != null) {
            sql.append("AND p.autor_id = ?\n");
        }
        if (temaFiltro != null) {
            sql.append("AND LOWER(p.ementa) LIKE ?\n");
        }
        sql.append("ORDER BY p.data DESC NULLS LAST, p.ano DESC, p.numero DESC\n")
           .append("LIMIT ? OFFSET ?");
        try (PreparedStatement ps = Banco.conexao().prepareStatement(sql.toString())) {
            int i = 1;
            ps.setInt(i++, usuarioId);
            if (autorFiltro != null) {
                ps.setInt(i++, autorFiltro);
            }
            if (temaFiltro != null) {
                ps.setString(i++, "%" + temaFiltro.toLowerCase() + "%");
            }
            ps.setInt(i++, TAMANHO_PAGINA + 1);
            ps.setInt(i++, (pagina - 1) * TAMANHO_PAGINA);
            try (ResultSet rs = ps.executeQuery()) {
                List<Item> itens = new ArrayList<>();
                while (rs.next()) {
                    itens.add(new Item(
                            rs.getInt(1),
                            rs.getString(2),
                            rs.getInt(3),
                            rs.getInt(4),
                            rs.getString(5),
                            rs.getString(6),
                            rs.getInt(7) == 1,
                            rs.getInt(8),
                            rs.getString(9),
                            rs.getString(10)));
                }
                return itens;
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao buscar timeline: " + e.getMessage(), e);
        }
    }
}
