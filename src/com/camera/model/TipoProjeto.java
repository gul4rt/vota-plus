package com.camera.model;

/**
 * Representa o tipo de matéria legislativa (ex: Projeto de Lei, Requerimento).
 */
public class TipoProjeto {

    private final int id;
    private final String sigla;
    private final String descricao;

    public TipoProjeto(int id, String sigla, String descricao) {
        if (id <= 0) {
            throw new IllegalArgumentException("ID do tipo deve ser positivo: " + id);
        }
        this.id = id;
        this.sigla = sigla != null ? sigla : "";
        this.descricao = descricao != null ? descricao : "";
    }

    public int getId() { return id; }
    public String getSigla() { return sigla; }
    public String getDescricao() { return descricao; }

    @Override
    public String toString() {
        return sigla.isEmpty() ? descricao : sigla + " - " + descricao;
    }
}