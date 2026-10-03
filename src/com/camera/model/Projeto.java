package com.camera.model;

import java.time.LocalDate;

/**
 * Representa um projeto de lei, requerimento ou outra matéria legislativa
 * apresentada por um vereador.
 */
public class Projeto extends EventoAtuacao {

    private final TipoProjeto tipo;
    private final int numero;
    private final int ano;
    private final boolean emTramitacao;

    public Projeto(int id, LocalDate dataApresentacao, TipoProjeto tipo,
                   int numero, int ano, String ementa, boolean emTramitacao) {
        super(id, dataApresentacao,
              construirTitulo(tipo, numero, ano),
              ementa);
        if (tipo == null) {
            throw new IllegalArgumentException("Tipo do projeto é obrigatório");
        }
        if (numero <= 0) {
            throw new IllegalArgumentException("Número do projeto deve ser positivo: " + numero);
        }
        if (ano < 1980 || ano > 2100) {
            throw new IllegalArgumentException("Ano inválido: " + ano);
        }
        this.tipo = tipo;
        this.numero = numero;
        this.ano = ano;
        this.emTramitacao = emTramitacao;
    }

    private static String construirTitulo(TipoProjeto tipo, int numero, int ano) {
        String sigla = tipo.getSigla().isEmpty() ? tipo.getDescricao() : tipo.getSigla();
        return sigla + " nº " + numero + " de " + ano;
    }

    public TipoProjeto getTipo() { return tipo; }
    public int getNumero() { return numero; }
    public int getAno() { return ano; }
    public boolean isEmTramitacao() { return emTramitacao; }

    @Override
    public String toString() {
        return getTitulo() + " - " + (emTramitacao ? "Em tramitação" : "Finalizado");
    }
}