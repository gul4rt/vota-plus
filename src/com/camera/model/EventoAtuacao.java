package com.camera.model;

import java.time.LocalDate;
import java.util.Objects;

/**
 * Classe abstrata que representa qualquer evento de atuação parlamentar
 * com identificação, data e descrição.
 */
public abstract class EventoAtuacao {

    private final int id;
    private final LocalDate data;
    private final String titulo;
    private final String descricao;

    protected EventoAtuacao(int id, LocalDate data, String titulo, String descricao) {
        if (id <= 0) {
            throw new IllegalArgumentException("ID deve ser positivo: " + id);
        }
        if (titulo == null || titulo.isBlank()) {
            throw new IllegalArgumentException("Título não pode ser vazio");
        }
        this.id = id;
        this.data = data;
        this.titulo = titulo;
        this.descricao = descricao != null ? descricao : "";
    }

    public int getId() { return id; }
    public LocalDate getData() { return data; }
    public String getTitulo() { return titulo; }
    public String getDescricao() { return descricao; }

    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (o == null || getClass() != o.getClass()) return false;
        EventoAtuacao that = (EventoAtuacao) o;
        return id == that.id;
    }

    @Override
    public int hashCode() {
        return Objects.hash(id);
    }
}