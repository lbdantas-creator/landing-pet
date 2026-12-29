// Alertas internos (migração 016): avisos para a equipe, para a
// dona e para o veterinário dentro do próprio site (presença
// confirmada, teleconsulta sem link, WhatsApp que não pôde sair).
//
// Destinatários:
// - 'equipe': dono e funcionário veem em GET /api/admin/alertas;
// - 'dono': só a dona vê (o funcionário não);
// - 'veterinario': só o veterinário do alerta, em
//   GET /api/veterinario/alertas.
//
// Cada alerta nasce com chave_idempotencia única: repetir o evento
// (confirmar presença duas vezes, scheduler rodando de novo) não
// duplica o aviso. Gravar é melhor esforço, como notificação e
// auditoria: falha aqui nunca derruba o evento principal.

const { idTexto } = require('./clinico');

async function criarAlertaInterno(executor, {
    tipo,
    titulo,
    mensagem,
    destinatarioTipo,
    veterinarioId = null,
    appointmentId = null,
    petId = null,
    chaveIdempotencia
}) {
    try {
        const resultado = await executor.query(
            `INSERT INTO alertas_internos
                (tipo, titulo, mensagem, destinatario_tipo,
                 veterinario_id, appointment_id, pet_id,
                 chave_idempotencia)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (chave_idempotencia) DO NOTHING
             RETURNING id`,
            [
                tipo,
                titulo,
                mensagem,
                destinatarioTipo,
                veterinarioId,
                appointmentId,
                petId,
                chaveIdempotencia
            ]
        );
        return resultado.rows.length > 0;
    } catch (erro) {
        console.error(
            'Não foi possível gravar o alerta interno:', erro.message
        );
        return false;
    }
}

function serializarAlerta(linha) {
    return {
        id: idTexto(linha.id),
        tipo: linha.tipo,
        titulo: linha.titulo,
        mensagem: linha.mensagem,
        destinatario_tipo: linha.destinatario_tipo,
        veterinario_id: idTexto(linha.veterinario_id),
        appointment_id: idTexto(linha.appointment_id),
        pet_id: idTexto(linha.pet_id),
        lida: linha.lida === true,
        lida_em: linha.lida_em ?? null,
        created_at: linha.created_at
    };
}

// Lista os alertas visíveis para o papel. `papeis` são os
// destinatario_tipo que quem pede pode ver; veterinário filtra
// também pelo próprio id.
async function listarAlertas(pool, {
    destinatarios,
    veterinarioId = null,
    somenteNaoLidas = false
}) {
    const resultado = await pool.query(
        `SELECT id, tipo, titulo, mensagem, destinatario_tipo,
                veterinario_id, appointment_id, pet_id, lida,
                lida_em, created_at
         FROM alertas_internos
         WHERE destinatario_tipo = ANY($1)
           AND ($2::bigint IS NULL OR veterinario_id = $2)
           AND ($3::boolean = FALSE OR lida = FALSE)
         ORDER BY created_at DESC, id DESC
         LIMIT 100`,
        [destinatarios, veterinarioId, somenteNaoLidas]
    );
    return resultado.rows.map(serializarAlerta);
}

// Marca como lida só se o alerta é visível para quem pede;
// devolve o alerta ou null (404 na rota, sem vazar existência).
async function marcarAlertaLida(pool, {
    id,
    destinatarios,
    veterinarioId = null,
    lidaPor
}) {
    const resultado = await pool.query(
        `UPDATE alertas_internos
         SET lida = TRUE, lida_por = $4, lida_em = NOW()
         WHERE id = $1
           AND destinatario_tipo = ANY($2)
           AND ($3::bigint IS NULL OR veterinario_id = $3)
         RETURNING id, tipo, titulo, mensagem, destinatario_tipo,
                   veterinario_id, appointment_id, pet_id, lida,
                   lida_em, created_at`,
        [id, destinatarios, veterinarioId, lidaPor]
    );
    return resultado.rows.length
        ? serializarAlerta(resultado.rows[0])
        : null;
}


// Avisos automáticos: gerados ao abrir os alertas, com chave
// por semana para não repetir o mesmo aviso todo dia. Vacina
// vencendo/vencida, retorno chegando, pedido parado e produto
// esgotado na vitrine.
async function gerarAvisosAutomaticos(pool) {
    const semana = new Date().toISOString().slice(0, 10);
    try {
        const vacinas = await pool.query(
            `SELECT v.id, v.pet_id, v.veterinario_id, v.nome,
                    (v.vence_em - CURRENT_DATE) AS dias,
                    p.nome AS pet_nome, c.full_name AS tutor_nome
               FROM vacinas v
               INNER JOIN pets p ON p.id = v.pet_id
               INNER JOIN customers c ON c.id = p.customer_id
              WHERE v.vence_em <= CURRENT_DATE + INTERVAL '30 days'`
        );
        for (const vacina of vacinas.rows) {
            const dias = Number(vacina.dias);
            const quando = dias < 0
                ? 'venceu há ' + Math.abs(dias) + ' dia(s)'
                : dias === 0 ? 'vence hoje'
                    : 'vence em ' + dias + ' dia(s)';
            const titulo = 'Vacina do(a) ' + vacina.pet_nome + ' ' + quando;
            const mensagem = vacina.nome + ' · tutor(a): ' +
                (vacina.tutor_nome || 'cliente') +
                '. Avise o tutor para agendar a aplicação.';
            await criarAlertaInterno(pool, {
                tipo: 'vacina_vencendo', titulo, mensagem,
                destinatarioTipo: 'equipe', petId: vacina.pet_id,
                chaveIdempotencia: 'vacina:' + vacina.id + ':' + semana
            });
            if (vacina.veterinario_id) {
                await criarAlertaInterno(pool, {
                    tipo: 'vacina_vencendo', titulo, mensagem,
                    destinatarioTipo: 'veterinario',
                    veterinarioId: vacina.veterinario_id,
                    petId: vacina.pet_id,
                    chaveIdempotencia:
                        'vacina-vet:' + vacina.id + ':' + semana
                });
            }
        }

        const retornos = await pool.query(
            `SELECT pr.id, pr.pet_id, pr.veterinario_id,
                    pr.retorno_recomendado, pr.created_at,
                    p.nome AS pet_nome, c.full_name AS tutor_nome
               FROM prontuarios pr
               INNER JOIN pets p ON p.id = pr.pet_id
               INNER JOIN customers c ON c.id = p.customer_id
              WHERE pr.retorno_recomendado IS NOT NULL
                AND pr.retorno_confirmado_em IS NULL`
        );
        for (const retorno of retornos.rows) {
            const match = String(retorno.retorno_recomendado)
                .match(/(\d+)\s*dias?/i);
            if (!match) continue;
            const previsto = new Date(retorno.created_at).getTime() +
                Number(match[1]) * 86400000;
            const dias = Math.ceil((previsto - Date.now()) / 86400000);
            if (dias > 7) continue;
            const quando = dias < 0
                ? 'era para há ' + Math.abs(dias) + ' dia(s)'
                : dias === 0 ? 'é hoje' : 'é em ' + dias + ' dia(s)';
            const titulo = 'Retorno do(a) ' + retorno.pet_nome + ' ' + quando;
            const mensagem = retorno.retorno_recomendado +
                ' · tutor(a): ' + (retorno.tutor_nome || 'cliente') + '.';
            await criarAlertaInterno(pool, {
                tipo: 'retorno_proximo', titulo, mensagem,
                destinatarioTipo: 'equipe', petId: retorno.pet_id,
                chaveIdempotencia: 'retorno:' + retorno.id + ':' + semana
            });
            if (retorno.veterinario_id) {
                await criarAlertaInterno(pool, {
                    tipo: 'retorno_proximo', titulo, mensagem,
                    destinatarioTipo: 'veterinario',
                    veterinarioId: retorno.veterinario_id,
                    petId: retorno.pet_id,
                    chaveIdempotencia:
                        'retorno-vet:' + retorno.id + ':' + semana
                });
            }
        }

        const pedidos = await pool.query(
            `SELECT o.id, o.total_centavos, o.created_at,
                    c.full_name AS tutor_nome
               FROM orders o
               INNER JOIN customers c ON c.id = o.customer_id
              WHERE o.status = 'aguardando_confirmacao'
                AND o.created_at < NOW() - INTERVAL '2 hours'`
        );
        for (const pedido of pedidos.rows) {
            await criarAlertaInterno(pool, {
                tipo: 'pedido_aguardando',
                titulo: 'Pedido #' + pedido.id + ' aguardando a loja',
                mensagem: (pedido.tutor_nome || 'Cliente') +
                    ' fez o pedido há mais de 2 horas e ainda ' +
                    'não foi confirmado.',
                destinatarioTipo: 'equipe',
                chaveIdempotencia: 'pedido-parado:' + pedido.id + ':' + semana
            });
        }

        const esgotados = await pool.query(
            `SELECT id, nome FROM products
              WHERE publicado = TRUE AND estoque = 0
                AND excluido_em IS NULL`
        );
        for (const produto of esgotados.rows) {
            await criarAlertaInterno(pool, {
                tipo: 'produto_esgotado',
                titulo: 'Produto esgotado na vitrine',
                mensagem: produto.nome +
                    ' zerou o estoque e continua publicado.',
                destinatarioTipo: 'dono',
                chaveIdempotencia:
                    'esgotado:' + produto.id + ':' + semana
            });
        }
    } catch (erro) {
        console.error('Avisos automáticos:', erro.message);
    }
}

module.exports = {
    criarAlertaInterno,
    listarAlertas,
    marcarAlertaLida,
    serializarAlerta,
    gerarAvisosAutomaticos
};
