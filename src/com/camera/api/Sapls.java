package com.camera.api;

import com.camera.db.Casas;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Um SaplClient por casa legislativa, criado sob demanda ("cache segue o
 * seguimento"): as casas só ganham cliente (e cache de matérias) quando há
 * uso delas — o cadastro de uma conta e o primeiro seguimento aquecem o que
 * interessa. Consultas avulsas de casas sem seguidor usam o cliente no
 * caminho lento, sem virar cache permanente — não pagamos infraestrutura
 * por clique curioso.
 *
 * Teto de memória: LRU com limite de CASAS_VIVAS clientes simultâneos.
 * Evictar um cliente não perde dado nenhum (o espelho dos seguidos está
 * no SQLite — só a consulta avulsa volta ao caminho lento).
 */
public class Sapls {

    private static final int CASAS_VIVAS = 3;

    /** accessOrder=true: o LinkedHashMap move o acessado para o fim (LRU). */
    private static final Map<Integer, SaplClient> VIVOS =
            new LinkedHashMap<>(16, 0.75f, true);

    /** Cliente da casa; cria e aplica o teto LRU se for uma casa nova. */
    public static synchronized SaplClient cliente(int casaId) {
        SaplClient cliente = VIVOS.get(casaId);
        if (cliente != null) {
            return cliente;
        }
        String url = Casas.urlPorId(casaId);
        if (url == null) {
            throw new IllegalStateException("Casa legislativa inexistente: " + casaId);
        }
        cliente = new SaplClient(url);
        VIVOS.put(casaId, cliente);
        aplicarTeto();
        return cliente;
    }

    /** Evicta as casas menos recentemente usadas até respeitar o teto. */
    private static void aplicarTeto() {
        Iterator<Map.Entry<Integer, SaplClient>> it = VIVOS.entrySet().iterator();
        while (VIVOS.size() > CASAS_VIVAS && it.hasNext()) {
            it.next();
            it.remove(); // o espelho dos seguidos segue no SQLite; nada se perde
        }
    }
}
