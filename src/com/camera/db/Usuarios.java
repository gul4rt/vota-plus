package com.camera.db;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;

/**
 * Dados do app (fonte da verdade): contas de usuário e sessões.
 * Todo SQL de conta/sessão vive aqui; hashing com PBKDF2 do JDK puro.
 */
public class Usuarios {

    private static final int ITERACOES_PBKDF2 = 100_000;
    private static final int TAM_SALT = 16;    // bytes
    private static final int TAM_HASH = 32;    // bytes
    private static final int TAM_TOKEN = 32;   // bytes

    private static final SecureRandom ALEATORIO = new SecureRandom();

    /** Dados da sessão ativa, resolvidos por token. */
    public record Sessao(int usuarioId, String nome, Integer casaId) {
    }

    // === Contas ===

    /**
     * Cria a conta e devolve o id. casaId pode ser null (fica com a casa
     * padrão da instalação). Validação de formato fica na rota (ServidorWeb);
     * aqui só a regra de integridade (nome único). Devolve null se o nome
     * já existir.
     */
    public static synchronized Integer registrar(String nome, String senha, Integer casaId) {
        try {
            if (buscarPorNome(nome) != null) {
                return null;
            }
            byte[] salt = novoSalt();
            byte[] hash = gerarHash(senha, salt);
            try (PreparedStatement ps = Banco.conexao().prepareStatement(
                    "INSERT INTO usuario (nome, senha_hash, salt, casa_id) VALUES (?, ?, ?, ?)",
                    PreparedStatement.RETURN_GENERATED_KEYS)) {
                ps.setString(1, nome);
                ps.setString(2, hex(hash));
                ps.setString(3, hex(salt));
                if (casaId == null) {
                    ps.setNull(4, java.sql.Types.INTEGER);
                } else {
                    ps.setInt(4, casaId);
                }
                ps.executeUpdate();
                try (ResultSet chaves = ps.getGeneratedKeys()) {
                    chaves.next();
                    return chaves.getInt(1);
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException("Falha ao registrar usuário: " + e.getMessage(), e);
        }
    }

    /** Autentica; devolve o id do usuário ou null se nome/senha não casarem. */
    public static synchronized Integer autenticar(String nome, String senha) {
        try {
            String[] registro = buscarPorNome(nome);
            if (registro == null) {
                return null;
            }
            byte[] hashTentativa = gerarHash(senha, hexParaBytes(registro[1]));
            byte[] hashSalvo = hexParaBytes(registro[0]);
            // MessageDigest.isEqual: comparação em tempo constante
            if (MessageDigest.isEqual(hashTentativa, hashSalvo)) {
                return Integer.valueOf(registro[2]);
            }
            return null;
        } catch (Exception e) {
            throw new IllegalStateException("Falha ao autenticar: " + e.getMessage(), e);
        }
    }

    // === Conta: senha e cidade ===

    /**
     * Troca a senha: confere a atual em tempo constante e grava hash+salt novos
     * (PBKDF2 com salt fresco, mesma política do cadastro). false = senha atual errada.
     */
    public static synchronized boolean trocarSenha(int usuarioId, String senhaAtual, String novaSenha) {
        try {
            String[] registro;
            try (PreparedStatement ps = Banco.conexao().prepareStatement(
                    "SELECT senha_hash, salt FROM usuario WHERE id = ?")) {
                ps.setInt(1, usuarioId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (!rs.next()) {
                        return false;
                    }
                    registro = new String[] { rs.getString(1), rs.getString(2) };
                }
            }
            byte[] hashAtual = gerarHash(senhaAtual, hexParaBytes(registro[1]));
            byte[] hashSalvo = hexParaBytes(registro[0]);
            // MessageDigest.isEqual: comparação em tempo constante
            if (!MessageDigest.isEqual(hashAtual, hashSalvo)) {
                return false;
            }
            byte[] salt = novoSalt();
            byte[] hash = gerarHash(novaSenha, salt);
            try (PreparedStatement up = Banco.conexao().prepareStatement(
                    "UPDATE usuario SET senha_hash = ?, salt = ? WHERE id = ?")) {
                up.setString(1, hex(hash));
                up.setString(2, hex(salt));
                up.setInt(3, usuarioId);
                return up.executeUpdate() == 1;
            }
        } catch (Exception e) {
            throw new IllegalStateException("Falha ao trocar senha: " + e.getMessage(), e);
        }
    }

    /** Atualiza a cidade (casa) da conta — mudança de cidade, correção, contas antigas. */
    public static synchronized boolean trocarCidade(int usuarioId, int casaId) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "UPDATE usuario SET casa_id = ? WHERE id = ?")) {
            ps.setInt(1, casaId);
            ps.setInt(2, usuarioId);
            return ps.executeUpdate() == 1;
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao trocar cidade: " + e.getMessage(), e);
        }
    }

    // === Recuperação de senha (sem e-mail) ===

    /**
     * Sem e-mail coletado, a única volta de quem esquece a senha é o CÓDIGO DE
     * RECUPERAÇÃO: ÚNICO, gerado só no cadastro (mostrado uma vez; decisão do
     * usuário — não há regeneração). 20 caracteres de alfabeto sem I/O/0/1
     * (100 bits de entropia — força bruta online é impraticável mesmo sem
     * rate-limit fino; o PBKDF2 abaixo custa ~100ms por tentativa, que é o
     * throttle embutido). No banco só o HASH (formato "salt:hash"), como a
     * senha — o código em claro nunca existe persistido. Uso único: o reset
     * consome o código (conta fica sem recuperação até decisão em contrário).
     */
    private static final String ALFABETO_CODIGO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final int TAM_CODIGO = 20; // 5 grupos de 5

    /** Código novo no formato XXXXX-XXXXX-XXXXX-XXXXX (exibição com traços). */
    public static synchronized String gerarCodigoRecuperacao(int usuarioId) {
        StringBuilder sb = new StringBuilder(TAM_CODIGO + 3);
        for (int i = 0; i < TAM_CODIGO; i++) {
            if (i > 0 && i % 5 == 0) {
                sb.append('-');
            }
            sb.append(ALFABETO_CODIGO.charAt(ALEATORIO.nextInt(ALFABETO_CODIGO.length())));
        }
        String codigo = sb.toString();
        byte[] salt = novoSalt();
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "UPDATE usuario SET codigo_recuperacao_hash = ? WHERE id = ?")) {
            // guardamos o CANÔNICO (sem traços) — o usuário pode digitar com ou sem
            byte[] hash = gerarHash(canonicoDeCodigo(codigo), salt);
            ps.setString(1, hex(salt) + ":" + hex(hash));
            ps.setInt(2, usuarioId);
            ps.executeUpdate();
        } catch (Exception e) {
            throw new IllegalStateException("Falha ao gerar código de recuperação: " + e.getMessage(), e);
        }
        return codigo;
    }

    /**
     * Redefine a senha com nome + código de recuperação + senha nova. null =
     * nome/código não conferem (mensagem genérica na rota — nunca revelar se o
     * nome existe). O código usado morre e um NOVO nasce no mesmo UPDATE —
     * devolvido ao chamador para ser mostrado UMA vez: quem acabou de
     * redefinir sai com recuperação ativa, e a conta nunca fica órfã. TODAS
     * as sessões da conta caem: se a senha vazou, o invasor é expulso junto.
     */
    public static synchronized String resetarSenhaComCodigo(String nome, String codigo,
                                                            String novaSenha) {
        try {
            String canonico = canonicoDeCodigo(codigo);
            String[] registro;
            try (PreparedStatement ps = Banco.conexao().prepareStatement(
                    "SELECT codigo_recuperacao_hash, id FROM usuario WHERE nome = ?")) {
                ps.setString(1, nome);
                try (ResultSet rs = ps.executeQuery()) {
                    if (!rs.next()) {
                        registro = null;
                    } else {
                        registro = new String[] { rs.getString(1), rs.getString(2) };
                    }
                }
            }
            if (registro == null || registro[0] == null) {
                // conta sem código (ou nome inexistente): PBKDF2 igualmente, para o
                // tempo de resposta não revelar qual dos dois faltou
                gerarHash(canonico, novoSalt());
                return null;
            }
            String[] partes = registro[0].split(":", 2);
            byte[] hashTentativa = gerarHash(canonico, hexParaBytes(partes[0]));
            byte[] hashSalvo = hexParaBytes(partes[1]);
            // MessageDigest.isEqual: comparação em tempo constante
            if (!MessageDigest.isEqual(hashTentativa, hashSalvo)) {
                return null;
            }
            int usuarioId = Integer.parseInt(registro[1]);
            byte[] salt = novoSalt();
            byte[] hash = gerarHash(novaSenha, salt);
            // código novo já no mesmo UPDATE (atômico: ou troca senha+código ou nada)
            StringBuilder sb = new StringBuilder(TAM_CODIGO + 3);
            for (int i = 0; i < TAM_CODIGO; i++) {
                if (i > 0 && i % 5 == 0) sb.append('-');
                sb.append(ALFABETO_CODIGO.charAt(ALEATORIO.nextInt(ALFABETO_CODIGO.length())));
            }
            String novoCodigo = sb.toString();
            byte[] saltCodigo = novoSalt();
            byte[] hashCodigo = gerarHash(canonicoDeCodigo(novoCodigo), saltCodigo);
            try (PreparedStatement ps = Banco.conexao().prepareStatement(
                    "UPDATE usuario SET senha_hash = ?, salt = ?, "
                            + "codigo_recuperacao_hash = ? WHERE id = ?")) {
                ps.setString(1, hex(hash));
                ps.setString(2, hex(salt));
                ps.setString(3, hex(saltCodigo) + ":" + hex(hashCodigo));
                ps.setInt(4, usuarioId);
                ps.executeUpdate();
            }
            try (PreparedStatement ps = Banco.conexao().prepareStatement(
                    "DELETE FROM sessao WHERE usuario_id = ?")) {
                ps.setInt(1, usuarioId);
                ps.executeUpdate();
            }
            return novoCodigo;
        } catch (Exception e) {
            throw new IllegalStateException("Falha ao redefinir senha: " + e.getMessage(), e);
        }
    }

    /** Forma canônica do código: sem traços/espaços, maiúsculas. */
    private static String canonicoDeCodigo(String codigo) {
        return codigo == null ? "" : codigo.trim().replace("-", "").replace(" ", "")
                .toUpperCase();
    }

    // === Sessões ===

    /** Cria uma sessão nova e devolve o token (vai pro cookie HttpOnly). */
    public static synchronized String criarSessao(int usuarioId) {
        byte[] token = new byte[TAM_TOKEN];
        ALEATORIO.nextBytes(token);
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "INSERT INTO sessao (token, usuario_id) VALUES (?, ?)")) {
            ps.setString(1, hex(token));
            ps.setInt(2, usuarioId);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao criar sessão: " + e.getMessage(), e);
        }
        return hex(token);
    }

    /**
     * Sessão não é histórico: apaga no boot as mais velhas que 30 dias. É a
     * única tabela do app que só cresce — sem isso ela vive para sempre.
     * Falha de higiene não pode impedir o servidor de subir: loga e segue.
     */
    public static synchronized void limparSessoesAntigas() {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "DELETE FROM sessao WHERE criado_em < datetime('now', '-30 days')")) {
            int removidas = ps.executeUpdate();
            if (removidas > 0) {
                System.out.println("Sessões antigas (> 30 dias) removidas: " + removidas);
            }
        } catch (SQLException e) {
            System.out.println("Aviso: falha ao limpar sessões antigas: " + e.getMessage());
        }
    }

    /** Sessão (id, nome, casa) dona do token, ou null se não existe. */
    public static synchronized Sessao sessaoPorToken(String token) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "SELECT s.usuario_id, u.nome, u.casa_id FROM sessao s "
                        + "JOIN usuario u ON u.id = s.usuario_id WHERE s.token = ?")) {
            ps.setString(1, token);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return null;
                }
                int casaId = rs.getInt(3);
                boolean casaNula = rs.wasNull();
                return new Sessao(rs.getInt(1), rs.getString(2),
                        casaNula ? null : Integer.valueOf(casaId));
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao buscar sessão: " + e.getMessage(), e);
        }
    }

    public static synchronized void encerrarSessao(String token) {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "DELETE FROM sessao WHERE token = ?")) {
            ps.setString(1, token);
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new IllegalStateException("Falha ao encerrar sessão: " + e.getMessage(), e);
        }
    }

    // === Internos ===

    /** [senha_hash, salt, id] do usuário, ou null se não existe. */
    private static String[] buscarPorNome(String nome) throws SQLException {
        try (PreparedStatement ps = Banco.conexao().prepareStatement(
                "SELECT senha_hash, salt, id FROM usuario WHERE nome = ?")) {
            ps.setString(1, nome);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return null;
                }
                return new String[] { rs.getString(1), rs.getString(2), rs.getString(3) };
            }
        }
    }

    private static byte[] novoSalt() {
        byte[] salt = new byte[TAM_SALT];
        ALEATORIO.nextBytes(salt);
        return salt;
    }

    private static byte[] gerarHash(String senha, byte[] salt) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(senha.toCharArray(), salt, ITERACOES_PBKDF2, TAM_HASH * 8);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                    .generateSecret(spec).getEncoded();
        } finally {
            spec.clearPassword();
        }
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    private static byte[] hexParaBytes(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    }
}
