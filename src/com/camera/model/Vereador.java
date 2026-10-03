package com.camera.model;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Representa um vereador com seus dados básicos e lista de projetos apresentados.
 * A lista de projetos é carregada sob demanda pelo SaplClient.
 */
public class Vereador {

    private final int id;
    private final String nome;
    private final String nomeCompleto;
    private String partido; // preenchido sob demanda por SaplClient.preencherDetalhes()
    private final boolean ativo;
    private final List<Projeto> projetos;

    // Dados extras preenchidos sob demanda por SaplClient.preencherDetalhes()
    private String foto;
    private String email;
    private String telefone;
    private String biografia;
    private String mandato;

    public Vereador(int id, String nome, String nomeCompleto, String partido, boolean ativo) {
        if (id <= 0) {
            throw new IllegalArgumentException("ID do vereador deve ser positivo: " + id);
        }
        if (nome == null || nome.isBlank()) {
            throw new IllegalArgumentException("Nome do vereador não pode ser vazio");
        }
        this.id = id;
        this.nome = nome;
        this.nomeCompleto = nomeCompleto != null ? nomeCompleto : nome;
        this.partido = partido;
        this.ativo = ativo;
        this.projetos = new ArrayList<>();
    }

    public int getId() { return id; }
    public String getNome() { return nome; }
    public String getNomeCompleto() { return nomeCompleto; }
    public String getPartido() { return partido; }
    public boolean isAtivo() { return ativo; }

    public String getFoto() { return foto; }
    public String getEmail() { return email; }
    public String getTelefone() { return telefone; }
    public String getBiografia() { return biografia; }
    public String getMandato() { return mandato; }

    public void setFoto(String foto) { this.foto = foto; }
    public void setEmail(String email) { this.email = email; }
    public void setTelefone(String telefone) { this.telefone = telefone; }
    public void setBiografia(String biografia) { this.biografia = biografia; }
    public void setMandato(String mandato) { this.mandato = mandato; }
    public void setPartido(String partido) { this.partido = partido; }

    public List<Projeto> getProjetos() {
        return Collections.unmodifiableList(projetos);
    }

    public void adicionarProjeto(Projeto projeto) {
        if (projeto == null) {
            throw new IllegalArgumentException("Projeto não pode ser nulo");
        }
        if (!projetos.contains(projeto)) {
            projetos.add(projeto);
        }
    }

    @Override
    public String toString() {
        return nome + (partido != null && !partido.isBlank() ? " (" + partido + ")" : "");
    }
}