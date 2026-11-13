package com.camera.server;

import com.camera.api.Sapls;
import com.camera.api.SaplClient;
import com.camera.db.Casas;
import com.camera.db.Seguidos;
import com.camera.model.Projeto;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * SYNC INCREMENTAL DO ESPELHO — a "timeline viva". Hoje o espelho só nasce
 * quando alguém segue (retrato do follow); esta thread daemon refaz o espelho
 * dos vereadores seguidos a cada INTERVALO_MS, então projeto novo do
 * vereador aparece no feed sozinho, na próxima carga da timeline.
 *
 * Escala (diretriz 10): o trabalho é POR CASA, não por usuário/vereador —
 * DISTINCT de casas com seguidos + UMA query incremental por casa por ciclo
 * (`data_apresentacao__gte`, filtro verificado), filtrada localmente contra
 * TODOS os parlamentares seguidos daquela casa. 10.000 contas em 40 cidades
 * = ~40 requisições por ciclo, não 10.000.
 *
 * Falha = a marca da casa NÃO avança: o ciclo seguinte tenta de novo com a
 * janela maior (autocura — um SAPL fora do ar não perde matéria nova).
 * Regravar matéria é idempotente (UPSERT por id_sapl), então a sobreposição
 * da janela é inofensiva.
 *
 * Limitação documentada: tramitação que muda SEM nova data de apresentação
 * não é captada (só o espelho completo do follow regravaria) — projeto novo
 * é o caso coberto com confiança.
 */
public class SincronizadorEspelho {

    private static final long INTERVALO_MS = 15 * 60 * 1000L; // 15 min
    /** Sobreposição da janela (dias): cobre defasagem de relógio/latência do SAPL. */
    private static final int SOBREPOSICAO_DIAS = 1;

    /** Sobe a daemon no boot do servidor. Erro numa rodada nunca derruba o app. */
    public static void iniciar() {
        Thread thread = new Thread(SincronizadorEspelho::rodar, "sync-espelho");
        thread.setDaemon(true);
        thread.start();
    }

    private static void rodar() {
        while (true) {
            try {
                sincronizar();
            } catch (Exception e) {
                System.out.println("Aviso: sync do espelho falhou nesta rodada: " + e.getMessage());
            }
            try {
                Thread.sleep(INTERVALO_MS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return; // servidor encerrando; espelho é cache — nada a limpar
            }
        }
    }

    /** Uma rodada completa: cada casa com seguidos, uma a uma. */
    private static void sincronizar() {
        for (Casas.CasaSync casa : Casas.casasComSeguidos()) {
            try {
                sincronizarCasa(casa);
            } catch (Exception e) {
                System.out.println("Aviso: sync da casa " + casa.id() + " falhou: " + e.getMessage());
            }
        }
    }

    private static void sincronizarCasa(Casas.CasaSync casa) throws SaplClient.SaplApiException {
        if (casa.ultimaSync() == null) {
            // Primeira marca: o follow já espelhou TUDO que existia até agora —
            // o sync só olha pra frente a partir deste instante; nada a buscar.
            Casas.marcarSync(casa.id());
            return;
        }
        // datetime('now') é "yyyy-MM-dd HH:mm:ss" (UTC); o filtro do SAPL leva
        // só a data, menos a sobreposição
        LocalDate desde = LocalDate.parse(casa.ultimaSync().substring(0, 10))
                .minusDays(SOBREPOSICAO_DIAS);
        List<Integer> seguidos = Seguidos.idsSeguidosDaCasa(casa.id());
        if (seguidos.isEmpty()) {
            return; // seguimento sumiu entre a listagem e a busca — nada a fazer
        }
        List<SaplClient.MateriaNova> novas =
                Sapls.cliente(casa.id()).buscarMateriasDesde(desde, seguidos);

        // agrupa por parlamentar p/ espelhar em lote (uma transação por autor)
        Map<Integer, List<Projeto>> porAutor = new HashMap<>();
        for (SaplClient.MateriaNova materia : novas) {
            porAutor.computeIfAbsent(materia.parlamentarId(), k -> new ArrayList<>())
                    .add(materia.projeto());
        }
        for (Map.Entry<Integer, List<Projeto>> entrada : porAutor.entrySet()) {
            Seguidos.espelharProjetosDoAutor(entrada.getKey(), entrada.getValue(), casa.id());
        }
        Casas.marcarSync(casa.id());
        if (!novas.isEmpty()) {
            System.out.println("Sync incremental da casa " + casa.id() + ": "
                    + novas.size() + " matéria(s) nova(s) espelhada(s).");
        }
    }
}
