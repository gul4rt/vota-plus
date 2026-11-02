package com.camera.api;

import com.camera.db.Casas;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Um SaplClient por casa legislativa, criado sob demanda ("cache segue o
 * seguimento"): a casa padrão é aquecida no boot; as outras só ganham cliente
 * (e cache de matérias) quando alguém segue um vereador dali. Consultas
 * avulsas de casas sem seguidor usam o cliente no caminho lento, sem virar
 * cache permanente — não pagamos infraestrutura por clique curioso.
 *
 * Teto de memória: LRU com limite de CASAS_VIVAS clientes simultâneos; a casa
 * padrão nunca é evitada. Evictar um cliente não perde dado nenhum (o espelho
 * dos seguidos está no SQLite — só a consulta avulsa volta ao caminho lento).
 */
public class Sapls {

    private static final int CASAS_VIVAS = 3;

    /** accessOrder=true: o LinkedHashMap move o acessado para o fim (LRU). */
    private static final Map<Integer, SaplClient> VIVOS =
            new LinkedHashMap<>(16, 0.75f, true);

    /** Cliente da casa padrão (criado na primeira chamada, aquecido no boot). */
    public static synchronized SaplClient padrao() {
        return cliente(Casas.idPadrao());
    }

    /** Cliente da casa; cria e aplica o teto LRU se for uma casa nova. */
    public static synchronized SaplClient cliente(int casaId) {
        SaplClient cliente = VIVOS.get(casaId);
        if (cliente != null) {
            return cliente;
        }
        String url = Casas.urlPorId(casaId);
        if (url == null) {
            return padrao(); // casa desconhecida (apagada?): cai no padrão
        }
        cliente = new SaplClient(url);
        VIVOS.put(casaId, cliente);
        aplicarTeto(casaId);
        return cliente;
    }

    /** Evicta as casas menos recentemente usadas até respeitar o teto. */
    private static void aplicarTeto(int casaPadrao) {
        int padrao = Casas.idPadrao();
        Iterator<Map.Entry<Integer, SaplClient>> it = VIVOS.entrySet().iterator();
        while (VIVOS.size() > CASAS_VIVAS && it.hasNext()) {
            Integer chave = it.next().getKey();
            if (chave != padrao) {
                it.remove(); // o espelho dos seguidos segue no SQLite; nada se perde
            }
        }
    }

    public static synchronized int quantasVivas() {
        return VIVOS.size();
    }
}
