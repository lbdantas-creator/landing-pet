// Área do veterinário, ficha clínica do tutor e clínica/alertas/
// WhatsApp da Central (migração 016).
//
// Permissões decididas no backend, nunca no front:
// - /api/veterinario: só role 'veterinario' vinculado a um
//   cadastro em veterinarians; ele só enxerga a própria agenda,
//   os próprios pacientes e os próprios documentos. Acesso
//   cruzado responde 404 (não confirma que existe), papel errado
//   403, sem login 401;
// - /api/clinico: só o tutor dono do pet (funcionário, dono e
//   veterinário recebem 403 nesta rota); prontuário sai SEM a
//   observação interna;
// - /api/admin/clinico: só a dona, com observação interna.
//   Funcionário não vê prontuário, receita nem arquivo;
// - alertas internos: equipe/dona em /api/admin/alertas (o
//   funcionário não vê os alertas só da dona), veterinário em
//   /api/veterinario/alertas;
// - status do WhatsApp para a equipe (números mascarados, sem
//   segredo) e lista de mensagens só para a dona.

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { verificarOrigem } = require('../middleware/origem');
const { exigirPapel, PAPEIS_EQUIPE } = require('../middleware/papel');
const {
    whatsappValido,
    textoObrigatorio,
    textoOpcional,
    idValido,
    corpoValido
} = require('../utils/validacao');
const {
    STATUS_AGENDAMENTO,
    limitesDoDia
} = require('../utils/agendamento');
const {
    idTexto,
    validarLinkTeleconsulta,
    linkTeleconsultaEfetivo,
    validarArquivoClinico,
    nomeArquivoSeguro,
    validarCamposProntuario,
    validarItensReceita,
    serializarProntuario,
    serializarReceita,
    serializarArquivo,
    CATEGORIAS_ARQUIVO_CLINICO,
    validarDataDocumento,
    montarLinhaTempo,
    agruparLinhaTempo
} = require('../utils/clinico');
const {
    criarAlertaInterno,
    listarAlertas,
    gerarAvisosAutomaticos,
    marcarAlertaLida
} = require('../utils/alertas-internos');
const {
    statusWhatsapp,
    listarMensagensWhatsapp
} = require('../utils/whatsapp');
const {
    mudarStatusAgendamento
} = require('../utils/agendamento-status');
const {
    notificacaoClinicoDisponivel,
    notificarCliente
} = require('../utils/notificacoes');
const { registrarAuditoria } = require('../utils/auditoria');
const { validarDataUrlImagem } = require('../utils/imagem');
const { obterIdentidade } = require('./loja');
const {
    MODALIDADES_VETERINARIO,
    validarHorariosVeterinario,
    validarDisponibilidadeDatas,
    buscarConflitosDisponibilidade,
    mensagemConflitosDisponibilidade,
    objetoJson
} = require('../utils/veterinarios');

function serializarPerfilVeterinario(linha) {
    if (!linha) {
        return null;
    }
    return {
        id: idTexto(linha.id),
        nome: linha.nome,
        especialidade: linha.especialidade,
        valor_consulta_centavos: linha.valor_consulta_centavos,
        ativo: linha.ativo !== false,
        ordem: linha.ordem ?? 0,
        modalidade: linha.modalidade,
        horarios: objetoJson(linha.horarios),
        disponibilidade_datas: objetoJson(linha.disponibilidade_datas),
        whatsapp: linha.whatsapp ?? null,
        crmv: linha.crmv ?? null,
        link_teleconsulta_padrao:
            linha.link_teleconsulta_padrao ?? null,
        // Prévia da assinatura: só nesta rota autenticada do
        // próprio veterinário (nunca na vitrine/funcionário).
        assinatura_url: linha.assinatura_url ?? null,
        assinatura_disponivel: Boolean(linha.assinatura_url)
    };
}

const COLUNAS_AGENDA_VET = `
    a.id AS agenda_id,
    a.servico, a.data_hora, a.status, a.observacoes,
    a.modalidade_consulta, a.valor_consulta_centavos,
    a.link_teleconsulta, a.presenca_confirmada_em,
    a.presenca_confirmada_via,
    a.lembretes_whatsapp_consentidos,
    a.pet_id, a.customer_id, a.veterinario_id,
    p.nome AS pet_nome, p.especie AS pet_especie,
    p.raca AS pet_raca, p.foto_url AS pet_foto_url,
    p.avatar_modelo AS pet_avatar_modelo,
    c.full_name AS cliente_nome,
    c.whatsapp AS cliente_whatsapp,
    c.email AS cliente_email,
    v.link_teleconsulta_padrao AS veterinario_link_padrao
`;

function serializarAgendaVet(linha) {
    return {
        id: idTexto(linha.agenda_id ?? linha.id),
        servico: linha.servico,
        data_hora: linha.data_hora,
        status: linha.status,
        observacoes: linha.observacoes ?? null,
        modalidade_consulta: linha.modalidade_consulta ?? null,
        valor_consulta_centavos:
            linha.valor_consulta_centavos ?? null,
        link_teleconsulta: linha.link_teleconsulta ?? null,
        link_teleconsulta_efetivo: linkTeleconsultaEfetivo(
            linha, linha.veterinario_link_padrao
        ),
        presenca_confirmada_em:
            linha.presenca_confirmada_em ?? null,
        presenca_confirmada_via:
            linha.presenca_confirmada_via ?? null,
        lembretes_whatsapp_consentidos:
            linha.lembretes_whatsapp_consentidos === true,
        pet: {
            id: idTexto(linha.pet_id),
            nome: linha.pet_nome,
            especie: linha.pet_especie,
            raca: linha.pet_raca ?? null,
            foto_url: linha.pet_foto_url ?? null,
            avatar_modelo: linha.pet_avatar_modelo ?? null
        },
        cliente: {
            id: idTexto(linha.customer_id),
            full_name: linha.cliente_nome,
            whatsapp: linha.cliente_whatsapp,
            email: linha.cliente_email
        }
    };
}

async function buscarAgendaVet(pool, {
    veterinarioId,
    petId = null,
    status = null,
    inicio = null,
    fim = null
}) {
    const resultado = await pool.query(
        `SELECT ${COLUNAS_AGENDA_VET}
         FROM appointments a
         INNER JOIN pets p ON p.id = a.pet_id
         INNER JOIN customers c ON c.id = a.customer_id
         LEFT JOIN veterinarians v ON v.id = a.veterinario_id
         WHERE a.veterinario_id = $1
           AND ($2::bigint IS NULL OR a.pet_id = $2)
           AND ($3::text IS NULL OR a.status = $3)
           AND ($4::timestamptz IS NULL OR a.data_hora >= $4)
           AND ($5::timestamptz IS NULL OR a.data_hora < $5)
         ORDER BY a.data_hora ASC, a.id ASC
         LIMIT 500`,
        [veterinarioId, petId, status, inicio, fim]
    );
    return resultado.rows;
}

async function buscarPetComTutor(pool, petId) {
    const resultado = await pool.query(
        `SELECT p.id AS ficha_pet_id, p.customer_id, p.nome,
                p.especie, p.raca, p.sexo, p.data_nascimento,
                p.peso_kg, p.informacoes_saude, p.foto_url,
                p.avatar_modelo, p.ativo,
                c.full_name AS tutor_nome,
                c.whatsapp AS tutor_whatsapp,
                c.email AS tutor_email
         FROM pets p
         INNER JOIN customers c ON c.id = p.customer_id
         WHERE p.id = $1`,
        [petId]
    );
    return resultado.rows[0] || null;
}

function serializarPetFicha(linha) {
    return {
        id: idTexto(linha.ficha_pet_id ?? linha.id),
        customer_id: idTexto(linha.customer_id),
        nome: linha.nome,
        especie: linha.especie,
        raca: linha.raca ?? null,
        sexo: linha.sexo ?? null,
        data_nascimento: linha.data_nascimento ?? null,
        peso_kg: linha.peso_kg === null ||
            linha.peso_kg === undefined
            ? null
            : Number(linha.peso_kg),
        informacoes_saude: linha.informacoes_saude ?? null,
        foto_url: linha.foto_url ?? null,
        avatar_modelo: linha.avatar_modelo ?? null,
        ativo: linha.ativo !== false,
        tutor: {
            id: idTexto(linha.customer_id),
            full_name: linha.tutor_nome,
            whatsapp: linha.tutor_whatsapp,
            email: linha.tutor_email
        }
    };
}

async function buscarProntuarios(pool, petId, veterinarioId) {
    const resultado = await pool.query(
        `SELECT pr.id, pr.pet_id, pr.appointment_id,
                pr.veterinario_id, pr.motivo,
                pr.observacoes_exame, pr.diagnostico, pr.conduta,
                pr.retorno_recomendado, pr.observacao_interna,
                pr.versao, pr.criado_por, pr.atualizado_por,
                pr.created_at, pr.updated_at,
                v.nome AS veterinario_nome
         FROM prontuarios pr
         LEFT JOIN veterinarians v ON v.id = pr.veterinario_id
         WHERE pr.pet_id = $1
           AND ($2::bigint IS NULL OR pr.veterinario_id = $2)
         ORDER BY pr.created_at DESC, pr.id DESC`,
        [petId, veterinarioId]
    );
    return resultado.rows;
}

async function buscarReceitas(pool, petId, veterinarioId) {
    const resultado = await pool.query(
        `SELECT r.id, r.pet_id, r.appointment_id,
                r.veterinario_id, r.orientacoes_gerais, r.itens,
                r.versao, r.criado_por, r.atualizado_por,
                r.created_at, r.updated_at,
                v.nome AS veterinario_nome,
                v.especialidade AS veterinario_especialidade,
                v.crmv AS crmv,
                v.assinatura_url AS assinatura_url
         FROM receitas r
         LEFT JOIN veterinarians v ON v.id = r.veterinario_id
         WHERE r.pet_id = $1
           AND ($2::bigint IS NULL OR r.veterinario_id = $2)
         ORDER BY r.created_at DESC, r.id DESC`,
        [petId, veterinarioId]
    );
    return resultado.rows;
}

async function buscarArquivos(pool, petId, veterinarioId) {
    const resultado = await pool.query(
        `SELECT ar.id, ar.pet_id, ar.appointment_id,
                ar.prontuario_id, ar.veterinario_id, ar.titulo,
                ar.nome_original, ar.mime_type, ar.tamanho_bytes,
                ar.categoria, ar.receita_id, ar.data_documento,
                ar.created_at,
                v.nome AS veterinario_nome
         FROM arquivos_clinicos ar
         LEFT JOIN veterinarians v ON v.id = ar.veterinario_id
         WHERE ar.pet_id = $1
           AND ($2::bigint IS NULL OR ar.veterinario_id = $2)
         ORDER BY ar.created_at DESC, ar.id DESC`,
        [petId, veterinarioId]
    );
    return resultado.rows;
}

// Ficha clínica completa de um pet. veterinarioId filtra os
// documentos para os daquele veterinário (área dele); null traz
// todos (tutor e dona). A observação interna só entra com a flag.
async function montarFicha(pool, pet, {
    veterinarioId = null,
    incluirObservacaoInterna = false,
    downloadBase
}) {
    const petId = pet.ficha_pet_id ?? pet.id;
    const [prontuarios, receitas, arquivos] = await Promise.all([
        buscarProntuarios(pool, petId, veterinarioId),
        buscarReceitas(pool, petId, veterinarioId),
        buscarArquivos(pool, petId, veterinarioId)
    ]);

    return {
        pet: serializarPetFicha(pet),
        prontuarios: prontuarios.map(linha =>
            serializarProntuario(linha, {
                incluirObservacaoInterna
            })),
        receitas: receitas.map(serializarReceita),
        arquivos: arquivos.map(linha =>
            serializarArquivo(
                linha,
                `${downloadBase}/${linha.id}/download`
            ))
    };
}


// ---------- linha do tempo única do prontuário (018) ----------
// Pet da linha do tempo: sem contato do tutor (PII desnecessária
// nesta resposta; a ficha completa continua nas rotas antigas).
function serializarPetLinhaTempo(linha) {
    return {
        id: idTexto(linha.ficha_pet_id ?? linha.id),
        nome: linha.nome,
        especie: linha.especie,
        raca: linha.raca ?? null,
        sexo: linha.sexo ?? null,
        data_nascimento: linha.data_nascimento ?? null,
        peso_kg: linha.peso_kg === null ||
            linha.peso_kg === undefined
            ? null
            : Number(linha.peso_kg),
        foto_url: linha.foto_url ?? null,
        avatar_modelo: linha.avatar_modelo ?? null,
        ativo: linha.ativo !== false
    };
}

// Agendamentos do pet para a linha do tempo: na rota do
// veterinário só os dele; na do Clube só os do tutor dono do pet.
async function buscarAgendamentosLinhaTempo(pool, petId, {
    veterinarioId = null,
    tutorId = null
} = {}) {
    const resultado = await pool.query(
        `SELECT a.id AS linha_tempo_agendamento_id,
                a.pet_id, a.customer_id, a.veterinario_id,
                a.servico, a.data_hora, a.status,
                a.modalidade_consulta,
                v.nome AS veterinario_nome
         FROM appointments a
         LEFT JOIN veterinarians v ON v.id = a.veterinario_id
         WHERE a.pet_id = $1
           AND ($2::bigint IS NULL OR a.veterinario_id = $2)
           AND ($3::bigint IS NULL OR a.customer_id = $3)
         ORDER BY a.data_hora DESC, a.id DESC`,
        [petId, veterinarioId, tutorId]
    );
    return resultado.rows.map(linha => ({
        ...linha,
        id: linha.linha_tempo_agendamento_id
    }));
}

// Revisões (foto anterior de prontuário/receita editados): só a
// rota do veterinário inclui; o snapshot nunca sai inteiro.
async function buscarRevisoesLinhaTempo(pool, petId, veterinarioId) {
    const [prontuario, receita] = await Promise.all([
        pool.query(
            `SELECT rv.id AS linha_tempo_revisao_id,
                    rv.prontuario_id, rv.versao, rv.snapshot,
                    rv.created_at,
                    pr.appointment_id, pr.veterinario_id,
                    v.nome AS veterinario_nome
             FROM prontuario_revisoes rv
             INNER JOIN prontuarios pr
                ON pr.id = rv.prontuario_id
             LEFT JOIN veterinarians v
                ON v.id = pr.veterinario_id
             WHERE pr.pet_id = $1
               AND ($2::bigint IS NULL OR
                    pr.veterinario_id = $2)
             ORDER BY rv.created_at DESC, rv.id DESC`,
            [petId, veterinarioId]
        ),
        pool.query(
            `SELECT rv.id AS linha_tempo_revisao_id,
                    rv.receita_id, rv.versao, rv.snapshot,
                    rv.created_at,
                    r.appointment_id, r.veterinario_id,
                    v.nome AS veterinario_nome
             FROM receita_revisoes rv
             INNER JOIN receitas r ON r.id = rv.receita_id
             LEFT JOIN veterinarians v
                ON v.id = r.veterinario_id
             WHERE r.pet_id = $1
               AND ($2::bigint IS NULL OR
                    r.veterinario_id = $2)
             ORDER BY rv.created_at DESC, rv.id DESC`,
            [petId, veterinarioId]
        )
    ]);
    return [
        ...prontuario.rows.map(linha => ({
            ...linha,
            id: linha.linha_tempo_revisao_id,
            documento: 'prontuario'
        })),
        ...receita.rows.map(linha => ({
            ...linha,
            id: linha.linha_tempo_revisao_id,
            documento: 'receita'
        }))
    ];
}

// Resposta da linha do tempo: itens planos ordenados (data desc)
// e grupos prontos por atendimento/consulta (bloco único com
// prontuário, receita, arquivo de receita e exames/fotos
// vinculados; item sem vínculo aparece avulso).
async function montarProntuarioLinhaTempo(pool, pet, {
    veterinarioId = null,
    tutorId = null,
    incluirObservacaoInterna = false,
    incluirRevisoes = false,
    downloadBase
}) {
    const petId = pet.ficha_pet_id ?? pet.id;
    const [agendamentos, prontuarios, receitas, arquivos, revisoes] =
        await Promise.all([
            buscarAgendamentosLinhaTempo(pool, petId, {
                veterinarioId,
                tutorId
            }),
            buscarProntuarios(pool, petId, veterinarioId),
            buscarReceitas(pool, petId, veterinarioId),
            buscarArquivos(pool, petId, veterinarioId),
            incluirRevisoes
                ? buscarRevisoesLinhaTempo(
                    pool, petId, veterinarioId
                )
                : Promise.resolve([])
        ]);

    let loja = null;
    try {
        const identidade = await obterIdentidade(pool);
        loja = {
            nome: identidade.nome,
            whatsapp: identidade.whatsapp
        };
    } catch {
        // Identidade da loja é complemento da impressão; sem ela
        // a linha do tempo continua valendo.
        loja = null;
    }

    const itens = montarLinhaTempo({
        agendamentos,
        prontuarios,
        receitas,
        arquivos,
        revisoes,
        incluirObservacaoInterna,
        downloadBase,
        impressao: {
            paciente: serializarPetLinhaTempo(pet),
            tutor: { nome: pet.tutor_nome ?? null },
            loja
        }
    });

    return {
        pet: serializarPetLinhaTempo(pet),
        itens,
        grupos: agruparLinhaTempo(itens)
    };
}

async function buscarArquivoParaDownload(pool, arquivoId) {
    const resultado = await pool.query(
        `SELECT ar.id, ar.pet_id, ar.veterinario_id,
                ar.nome_original, ar.mime_type, ar.tamanho_bytes,
                ar.conteudo, p.customer_id AS tutor_id
         FROM arquivos_clinicos ar
         INNER JOIN pets p ON p.id = ar.pet_id
         WHERE ar.id = $1`,
        [arquivoId]
    );
    return resultado.rows[0] || null;
}

function responderDownload(res, arquivo) {
    const conteudo = Buffer.isBuffer(arquivo.conteudo)
        ? arquivo.conteudo
        : Buffer.from(arquivo.conteudo);
    res.set('Content-Type', arquivo.mime_type);
    res.set(
        'Content-Disposition',
        'attachment; filename="' +
            nomeArquivoSeguro(
                arquivo.nome_original, arquivo.mime_type
            ) + '"'
    );
    res.set('Content-Length', String(conteudo.length));
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(conteudo);
}


function rotuloModalidadeDisponibilidade(valor) {
    return valor === 'ambos' ? 'presencial e teleconsulta'
        : valor === 'teleconsulta' ? 'teleconsulta' : 'presencial';
}
function resumoGradeDisponibilidade(horarios) {
    const dias = { 1: 'segunda', 2: 'terça', 3: 'quarta',
        4: 'quinta', 5: 'sexta', 6: 'sábado' };
    const partes = Object.entries(objetoJson(horarios))
        .filter(([, horas]) => Array.isArray(horas) && horas.length)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([dia, horas]) => dias[dia] + ' ' + horas.map(hora =>
            String(hora).padStart(2, '0') + ':00').join(', '));
    return partes.length ? partes.join('; ') : 'nenhum dia da semana';
}
function resumoDatasDisponibilidade(datas) {
    const partes = Object.entries(objetoJson(datas)).sort()
        .map(([data, ajuste]) => {
            const [ano, mes, dia] = data.split('-');
            const horarios = ajuste && Array.isArray(ajuste.horarios)
                ? ajuste.horarios : [];
            return `${dia}/${mes}/${ano}: ` + (horarios.length
                ? horarios.map(hora =>
                    String(hora).padStart(2, '0') + ':00').join(', ')
                : 'não atende') + (ajuste && ajuste.modalidade
                    ? ` (${rotuloModalidadeDisponibilidade(
                        ajuste.modalidade)})` : '');
        });
    return partes.length ? partes.join('; ') : 'nenhuma data específica';
}
function resumirAlteracaoDisponibilidade(antes, depois) {
    const partes = [];
    if (antes.modalidade !== depois.modalidade) {
        partes.push('modalidade de ' +
            rotuloModalidadeDisponibilidade(antes.modalidade) +
            ' para ' + rotuloModalidadeDisponibilidade(depois.modalidade));
    }
    if (JSON.stringify(antes.horarios) !==
        JSON.stringify(depois.horarios)) {
        partes.push('dias e horários: ' +
            resumoGradeDisponibilidade(depois.horarios));
    }
    if (JSON.stringify(antes.disponibilidade_datas) !==
        JSON.stringify(depois.disponibilidade_datas)) {
        partes.push('datas específicas: ' +
            resumoDatasDisponibilidade(depois.disponibilidade_datas));
    }
    return partes;
}

function criarRotasVeterinario({ pool, exigirAutenticacao }) {
    const router = express.Router();

    router.use(
        exigirAutenticacao,
        exigirPapel('veterinario'),
        (req, res, next) => {
            // Role veterinario sem vínculo não acessa nada
            // (fail-closed; o banco também impede pela constraint).
            if (!req.cliente.veterinario_id) {
                return res.status(403).json({
                    mensagem: 'Sua conta não está vinculada a ' +
                        'um veterinário. Fale com a Dengo de Pata.'
                });
            }
            return next();
        }
    );

    const limitarEscrita = rateLimit({
        windowMs: 60 * 60 * 1000,
        limit: 120,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: {
            mensagem: 'Muitas alterações em pouco tempo. ' +
                'Aguarde um pouco.'
        }
    });

    const limitarArquivo = rateLimit({
        windowMs: 60 * 60 * 1000,
        limit: 30,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: {
            mensagem: 'Muitos arquivos em pouco tempo. ' +
                'Aguarde um pouco.'
        }
    });

    async function buscarPerfil(veterinarioId) {
        const resultado = await pool.query(
            `SELECT id, nome, especialidade,
                    valor_consulta_centavos, ativo, ordem,
                    modalidade, horarios, disponibilidade_datas, whatsapp, crmv,
                    link_teleconsulta_padrao, assinatura_url
             FROM veterinarians
             WHERE id = $1`,
            [veterinarioId]
        );
        return resultado.rows[0] || null;
    }

    async function petEhPaciente(petId, veterinarioId) {
        const resultado = await pool.query(
            `SELECT id AS paciente_vinculo_id
             FROM appointments
             WHERE veterinario_id = $1 AND pet_id = $2
             LIMIT 1`,
            [veterinarioId, petId]
        );
        return resultado.rows.length > 0;
    }

    async function consultaDoVet(consultaId, veterinarioId, petId) {
        const resultado = await pool.query(
            `SELECT id AS consulta_vinculo_id, customer_id, pet_id,
                    veterinario_id, status, data_hora, servico,
                    modalidade_consulta, link_teleconsulta
             FROM appointments
             WHERE id = $1 AND veterinario_id = $2
               AND ($3::bigint IS NULL OR pet_id = $3)`,
            [consultaId, veterinarioId, petId ?? null]
        );
        return resultado.rows[0] || null;
    }


    // Vínculos clínicos aceitos na criação de receita/arquivo:
    // appointment_id ou agendamento_id (a consulta),
    // prontuario_id ou atendimento_id (o prontuário/atendimento
    // daquela consulta) e receita_id (a receita estruturada).
    // Tudo opcional aqui; cada rota decide o que é obrigatório.
    // Vínculo de outro pet ou de outro veterinário responde 404
    // (não confirma que existe); vínculo contraditório (ex.:
    // atendimento de outra consulta) responde 400. Quando só o
    // atendimento/receita vem, a consulta é derivada dele — é o
    // vínculo real guardado, nada é inventado.
    async function resolverVinculosClinicos(petId, corpo, veterinarioId) {
        const lerId = (...campos) => {
            for (const campo of campos) {
                if (corpo[campo] !== undefined &&
                    corpo[campo] !== null) {
                    const id = idValido(corpo[campo]);
                    return id
                        ? { id }
                        : { erro: 'Vínculo inválido.' };
                }
            }
            return { id: null };
        };

        const agendamento = lerId('appointment_id', 'agendamento_id');
        const atendimento = lerId('prontuario_id', 'atendimento_id');
        const receita = lerId('receita_id');
        for (const vinculo of [agendamento, atendimento, receita]) {
            if (vinculo.erro) {
                return { status: 400, mensagem: vinculo.erro };
            }
        }

        let appointmentId = agendamento.id;
        let tutorId = null;

        if (appointmentId) {
            const consulta = await consultaDoVet(
                appointmentId, veterinarioId, petId
            );
            if (!consulta) {
                return {
                    status: 404,
                    mensagem: 'Consulta não encontrada para ' +
                        'este paciente.'
                };
            }
            tutorId = consulta.customer_id;
        }

        if (atendimento.id) {
            const prontuario = await pool.query(
                `SELECT id AS prontuario_vinculo_id, appointment_id
                 FROM prontuarios
                 WHERE id = $1 AND veterinario_id = $2
                   AND pet_id = $3`,
                [atendimento.id, veterinarioId, petId]
            );
            if (prontuario.rows.length === 0) {
                return {
                    status: 404,
                    mensagem: 'Atendimento não encontrado para ' +
                        'este paciente.'
                };
            }
            const consultaDoAtendimento =
                prontuario.rows[0].appointment_id;
            if (appointmentId && consultaDoAtendimento &&
                String(appointmentId) !==
                    String(consultaDoAtendimento)) {
                return {
                    status: 400,
                    mensagem: 'O atendimento não é desta consulta.'
                };
            }
            appointmentId = appointmentId || consultaDoAtendimento;
        }

        if (receita.id) {
            const receitaLinha = await pool.query(
                `SELECT id AS receita_vinculo_id, appointment_id
                 FROM receitas
                 WHERE id = $1 AND veterinario_id = $2
                   AND pet_id = $3`,
                [receita.id, veterinarioId, petId]
            );
            if (receitaLinha.rows.length === 0) {
                return {
                    status: 404,
                    mensagem: 'Receita não encontrada para ' +
                        'este paciente.'
                };
            }
            const consultaDaReceita =
                receitaLinha.rows[0].appointment_id;
            if (appointmentId && consultaDaReceita &&
                String(appointmentId) !== String(consultaDaReceita)) {
                return {
                    status: 400,
                    mensagem: 'A receita não é desta consulta.'
                };
            }
            appointmentId = appointmentId || consultaDaReceita;
        }

        if (appointmentId && !tutorId) {
            const consulta = await consultaDoVet(
                appointmentId, veterinarioId, petId
            );
            if (!consulta) {
                return {
                    status: 404,
                    mensagem: 'Consulta não encontrada para ' +
                        'este paciente.'
                };
            }
            tutorId = consulta.customer_id;
        }

        return {
            appointmentId: appointmentId || null,
            prontuarioId: atendimento.id,
            receitaId: receita.id,
            tutorId
        };
    }


    // ---------- perfil ----------
    router.get('/perfil', async (req, res) => {
        try {
            const perfil = await buscarPerfil(
                req.cliente.veterinario_id
            );
            if (!perfil) {
                return res.status(404).json({
                    mensagem: 'Veterinário não encontrado.'
                });
            }
            return res.status(200).json({
                veterinario: serializarPerfilVeterinario(perfil)
            });
        } catch (erro) {
            console.error('Erro ao buscar perfil do veterinário:',
                erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível carregar seu perfil.'
            });
        }
    });

    router.patch(
        '/perfil',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            if (!corpoValido(req.body)) {
                return res.status(400).json({
                    mensagem: 'Os dados enviados são inválidos.'
                });
            }

            const dados = {};

            if (req.body.link_teleconsulta_padrao !== undefined) {
                const link = validarLinkTeleconsulta(
                    req.body.link_teleconsulta_padrao
                );
                if (!link.ok) {
                    return res.status(400).json({
                        mensagem: 'Informe um link de teleconsulta ' +
                            'em https, ou deixe vazio para limpar.'
                    });
                }
                dados.link_teleconsulta_padrao = link.valor;
            }

            if (req.body.whatsapp !== undefined) {
                const whatsapp = typeof req.body.whatsapp ===
                    'string'
                    ? req.body.whatsapp.trim()
                    : '';
                if (!whatsappValido(whatsapp)) {
                    return res.status(400).json({
                        mensagem: 'Informe um WhatsApp válido com ' +
                            'DDD; ele recebe os avisos de presença.'
                    });
                }
                dados.whatsapp = whatsapp;
            }

            // Assinatura para a receita impressa: só o próprio
            // veterinário envia/troca/remove a dele, aqui no Meu
            // perfil. PNG/JPEG/WebP de até cerca de 300 KB,
            // conferida por magic bytes e dimensões; null ou
            // vazio remove. Nenhuma assinatura é inventada.
            const assinatura = req.body.assinatura_url !== undefined
                ? req.body.assinatura_url
                : req.body.assinatura;
            if (assinatura !== undefined) {
                if (assinatura === null ||
                    (typeof assinatura === 'string' &&
                        !assinatura.trim())) {
                    dados.assinatura_url = null;
                } else if (typeof assinatura !== 'string' ||
                    assinatura.length > 450000 ||
                    /\s/.test(assinatura) ||
                    !validarDataUrlImagem(assinatura).ok) {
                    return res.status(400).json({
                        mensagem: 'Envie a assinatura como imagem ' +
                            'PNG, JPG ou WebP de até cerca de ' +
                            '300 KB, ou deixe vazio para remover.'
                    });
                } else {
                    dados.assinatura_url = assinatura;
                }
            }

            const campos = Object.keys(dados);
            if (campos.length === 0) {
                return res.status(400).json({
                    mensagem: 'Nenhum campo para atualizar.'
                });
            }

            try {
                const atribuicoes = campos
                    .map((campo, indice) =>
                        `${campo} = $${indice + 2}`)
                    .join(', ');
                const resultado = await pool.query(
                    `UPDATE veterinarians
                     SET ${atribuicoes}, updated_at = NOW()
                     WHERE id = $1
                     RETURNING id, nome, especialidade,
                               valor_consulta_centavos, ativo,
                               ordem, modalidade, horarios, disponibilidade_datas,
                               whatsapp, crmv,
                               link_teleconsulta_padrao,
                               assinatura_url`,
                    [
                        req.cliente.veterinario_id,
                        ...campos.map(campo => dados[campo])
                    ]
                );

                if (resultado.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Veterinário não encontrado.'
                    });
                }

                // O WhatsApp da conta acompanha o do cadastro.
                if (dados.whatsapp) {
                    await pool.query(
                        `UPDATE customers
                         SET whatsapp = $2
                         WHERE id = $1`,
                        [req.cliente.id, dados.whatsapp]
                    );
                }

                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: 'veterinario_perfil_editado',
                    entidade: 'veterinario',
                    entidadeId: req.cliente.veterinario_id,
                    detalhes: { campos }
                });

                return res.status(200).json({
                    veterinario: serializarPerfilVeterinario(
                        resultado.rows[0]
                    )
                });
            } catch (erro) {
                console.error(
                    'Erro ao atualizar perfil do veterinário:',
                    erro.message
                );
                return res.status(500).json({
                    mensagem: 'Não foi possível atualizar seu perfil.'
                });
            }
        }
    );

    // Remover a própria assinatura (mesmo efeito de PATCH
    // /perfil { assinatura_url: null }).
    router.delete(
        '/perfil/assinatura',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            try {
                const resultado = await pool.query(
                    `UPDATE veterinarians
                     SET assinatura_url = $2, updated_at = NOW()
                     WHERE id = $1
                     RETURNING id, nome, especialidade,
                               valor_consulta_centavos, ativo,
                               ordem, modalidade, horarios, disponibilidade_datas,
                               whatsapp, crmv,
                               link_teleconsulta_padrao,
                               assinatura_url`,
                    [req.cliente.veterinario_id, null]
                );
                if (resultado.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Veterinário não encontrado.'
                    });
                }
                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: 'veterinario_perfil_editado',
                    entidade: 'veterinario',
                    entidadeId: req.cliente.veterinario_id,
                    detalhes: { campos: ['assinatura_url'] }
                });
                return res.status(200).json({
                    mensagem: 'Assinatura removida.',
                    veterinario: serializarPerfilVeterinario(
                        resultado.rows[0]
                    )
                });
            } catch (erro) {
                console.error('Erro ao remover assinatura:',
                    erro.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível remover a assinatura.'
                });
            }
        }
    );


    // Disponibilidade própria: grade semanal, datas específicas
    // e modalidade. O id nunca vem do corpo: é sempre o vínculo
    // da sessão, então outro veterinário não altera este cadastro.
    router.get('/disponibilidade', async (req, res) => {
        try {
            const perfil = await buscarPerfil(req.cliente.veterinario_id);
            if (!perfil) {
                return res.status(404).json({
                    mensagem: 'Veterinário não encontrado.'
                });
            }
            const serializado = serializarPerfilVeterinario(perfil);
            return res.status(200).json({
                disponibilidade: {
                    modalidade: serializado.modalidade,
                    horarios: serializado.horarios,
                    disponibilidade_datas:
                        serializado.disponibilidade_datas
                },
                veterinario: serializado
            });
        } catch (erro) {
            console.error('Erro ao buscar disponibilidade:', erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível carregar sua disponibilidade.'
            });
        }
    });

    router.patch(
        '/disponibilidade',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            if (!corpoValido(req.body)) {
                return res.status(400).json({
                    mensagem: 'Os dados enviados são inválidos.'
                });
            }
            const permitidos = ['modalidade', 'horarios',
                'disponibilidade_datas', 'justificativa'];
            if (Object.keys(req.body).some(campo =>
                !permitidos.includes(campo))) {
                return res.status(400).json({
                    mensagem: 'Informe somente modalidade, horarios, ' +
                        'disponibilidade_datas e justificativa.'
                });
            }
            const dados = {};
            if (req.body.modalidade !== undefined) {
                if (!MODALIDADES_VETERINARIO.includes(
                    req.body.modalidade)) {
                    return res.status(400).json({
                        mensagem: 'Informe a modalidade: presencial, ' +
                            'teleconsulta ou ambos.'
                    });
                }
                dados.modalidade = req.body.modalidade;
            }
            if (req.body.horarios !== undefined) {
                const grade = validarHorariosVeterinario(
                    req.body.horarios);
                if (grade.erro) {
                    return res.status(400).json({ mensagem: grade.erro });
                }
                dados.horarios = grade.valor;
            }
            if (req.body.disponibilidade_datas !== undefined) {
                const datas = validarDisponibilidadeDatas(
                    req.body.disponibilidade_datas);
                if (datas.erro) {
                    return res.status(400).json({ mensagem: datas.erro });
                }
                dados.disponibilidade_datas = datas.valor;
            }
            const justificativa = typeof req.body.justificativa ===
                'string' ? req.body.justificativa.trim() : '';
            if (justificativa.length < 5 ||
                justificativa.length > 500) {
                return res.status(400).json({
                    mensagem: 'Escreva uma justificativa de 5 a 500 ' +
                        'caracteres para a proprietária saber o motivo ' +
                        'da alteração.'
                });
            }
            const campos = Object.keys(dados);
            if (!campos.length) {
                return res.status(400).json({
                    mensagem: 'Nenhuma alteração de disponibilidade ' +
                        'para salvar.'
                });
            }
            try {
                const atual = await buscarPerfil(
                    req.cliente.veterinario_id);
                if (!atual) {
                    return res.status(404).json({
                        mensagem: 'Veterinário não encontrado.'
                    });
                }
                const proposta = {
                    modalidade: dados.modalidade ?? atual.modalidade,
                    horarios: dados.horarios ?? objetoJson(atual.horarios),
                    disponibilidade_datas:
                        dados.disponibilidade_datas ??
                        objetoJson(atual.disponibilidade_datas)
                };
                const conflitos =
                    await buscarConflitosDisponibilidade(
                        pool, req.cliente.veterinario_id, proposta);
                if (conflitos.length) {
                    return res.status(409).json({
                        mensagem: mensagemConflitosDisponibilidade(
                            conflitos),
                        conflitos
                    });
                }
                const antes = {
                    modalidade: atual.modalidade,
                    horarios: objetoJson(atual.horarios),
                    disponibilidade_datas:
                        objetoJson(atual.disponibilidade_datas)
                };
                const alteracoes = resumirAlteracaoDisponibilidade(
                    antes, proposta);
                if (!alteracoes.length) {
                    return res.status(400).json({
                        mensagem: 'Nenhuma alteração de disponibilidade ' +
                            'para salvar.'
                    });
                }
                const valores = campos.map(campo =>
                    campo === 'modalidade'
                        ? dados[campo] : JSON.stringify(dados[campo]));
                const atribuicoes = campos.map((campo, indice) =>
                    `${campo} = $${indice + 2}`).join(', ');
                const resultado = await pool.query(
                    `UPDATE veterinarians
                     SET ${atribuicoes}, updated_at = NOW()
                     WHERE id = $1
                     RETURNING id, nome, especialidade,
                               valor_consulta_centavos, ativo, ordem,
                               modalidade, horarios,
                               disponibilidade_datas, whatsapp, crmv,
                               link_teleconsulta_padrao, assinatura_url`,
                    [req.cliente.veterinario_id, ...valores]
                );
                if (!resultado.rows.length) {
                    return res.status(404).json({
                        mensagem: 'Veterinário não encontrado.'
                    });
                }
                const historico = await pool.query(
                    `INSERT INTO veterinario_disponibilidade_alteracoes
                        (veterinario_id, alterado_por, justificativa,
                         antes, depois)
                     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
                     RETURNING id, justificativa, created_at`,
                    [
                        req.cliente.veterinario_id,
                        req.cliente.id,
                        justificativa,
                        JSON.stringify(antes),
                        JSON.stringify(proposta)
                    ]
                );
                const alteracao = historico.rows[0] || {};
                const quando = new Intl.DateTimeFormat('pt-BR', {
                    timeZone: 'America/Bahia', day: '2-digit',
                    month: '2-digit', year: 'numeric', hour: '2-digit',
                    minute: '2-digit'
                }).format(alteracao.created_at
                    ? new Date(alteracao.created_at) : new Date());
                let resumo = alteracoes.join('. ');
                if (resumo.length > 380) {
                    resumo = resumo.slice(0, 377) + '...';
                }
                const notificacaoProprietaria = await criarAlertaInterno(
                    pool, {
                        tipo: 'veterinario_disponibilidade_alterada',
                        titulo: 'Disponibilidade do veterinário alterada',
                        mensagem: `${resultado.rows[0].nome} alterou a ` +
                            `disponibilidade em ${quando}. O que mudou: ` +
                            `${resumo}. Justificativa: ${justificativa}`,
                        destinatarioTipo: 'dono',
                        veterinarioId: req.cliente.veterinario_id,
                        chaveIdempotencia:
                            'veterinario-disponibilidade:' +
                            String(alteracao.id || Date.now())
                    });
                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: 'veterinario_disponibilidade_editada',
                    entidade: 'veterinario',
                    entidadeId: req.cliente.veterinario_id,
                    detalhes: {
                        campos,
                        justificativa,
                        resumo_alteracao: resumo,
                        notificacao_proprietaria:
                            notificacaoProprietaria
                    }
                });
                const veterinario = serializarPerfilVeterinario(
                    resultado.rows[0]);
                return res.status(200).json({
                    mensagem: 'Disponibilidade atualizada e ' +
                        'proprietária notificada na Central.',
                    justificativa,
                    alteracao_id: alteracao.id != null
                        ? String(alteracao.id) : null,
                    notificacao_proprietaria:
                        notificacaoProprietaria,
                    disponibilidade: {
                        modalidade: veterinario.modalidade,
                        horarios: veterinario.horarios,
                        disponibilidade_datas:
                            veterinario.disponibilidade_datas
                    },
                    veterinario
                });
            } catch (erro) {
                console.error(
                    'Erro ao atualizar disponibilidade:', erro.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível atualizar sua ' +
                        'disponibilidade.'
                });
            }
        }
    );

    // ---------- agenda ----------
    router.get('/agenda', async (req, res) => {
        const { status, de, ate } = req.query;

        if (status !== undefined &&
            !STATUS_AGENDAMENTO.includes(status)) {
            return res.status(400).json({
                mensagem: 'Status de agendamento inválido.'
            });
        }

        let inicio = null;
        let fim = null;
        if (de !== undefined) {
            const limites = limitesDoDia(de);
            if (!limites) {
                return res.status(400).json({
                    mensagem: 'Informe a data inicial como AAAA-MM-DD.'
                });
            }
            inicio = limites.inicio;
        }
        if (ate !== undefined) {
            const limites = limitesDoDia(ate);
            if (!limites) {
                return res.status(400).json({
                    mensagem: 'Informe a data final como AAAA-MM-DD.'
                });
            }
            fim = limites.fim;
        }

        try {
            const linhas = await buscarAgendaVet(pool, {
                veterinarioId: req.cliente.veterinario_id,
                status: status || null,
                inicio,
                fim
            });
            return res.status(200).json({
                agendamentos: linhas.map(serializarAgendaVet)
            });
        } catch (erro) {
            console.error('Erro ao listar agenda do veterinário:',
                erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível listar sua agenda.'
            });
        }
    });

    router.patch(
        '/agenda/:id/status',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id) {
                return res.status(404).json({
                    mensagem: 'Consulta não encontrada.'
                });
            }

            const novoStatus = corpoValido(req.body)
                ? req.body.status
                : null;
            if (!STATUS_AGENDAMENTO.includes(novoStatus)) {
                return res.status(400).json({
                    mensagem: 'Informe um status válido: ' +
                        STATUS_AGENDAMENTO.join(', ') + '.'
                });
            }

            try {
                const resultado = await mudarStatusAgendamento(
                    pool,
                    {
                        id,
                        novoStatus,
                        ator: req.cliente,
                        veterinarioId: req.cliente.veterinario_id
                    }
                );

                if (resultado.estado === 'nao_encontrado') {
                    return res.status(404).json({
                        mensagem: 'Consulta não encontrada.'
                    });
                }
                if (resultado.estado === 'mesmo_status') {
                    return res.status(409).json({
                        mensagem: 'A consulta já está neste status.'
                    });
                }
                if (resultado.estado === 'transicao_invalida') {
                    return res.status(409).json({
                        mensagem: 'Não é possível mudar uma ' +
                            `consulta "${resultado.statusAtual}" ` +
                            `para "${novoStatus}".`
                    });
                }
                if (resultado.estado === 'conflito') {
                    return res.status(409).json({
                        mensagem: 'O status mudou agora há pouco. ' +
                            'Atualize a agenda e tente de novo.'
                    });
                }

                const agendamento = resultado.agendamento;
                return res.status(200).json({
                    mensagem: 'Status da consulta atualizado.',
                    agendamento: {
                        id: idTexto(agendamento.id),
                        pet_id: idTexto(agendamento.pet_id),
                        servico: agendamento.servico,
                        data_hora: agendamento.data_hora,
                        status: agendamento.status,
                        modalidade_consulta:
                            agendamento.modalidade_consulta ?? null,
                        valor_consulta_centavos:
                            agendamento.valor_consulta_centavos ??
                            null,
                        link_teleconsulta:
                            agendamento.link_teleconsulta ?? null,
                        link_teleconsulta_efetivo:
                            linkTeleconsultaEfetivo(
                                agendamento,
                                req.cliente.veterinario &&
                                    req.cliente.veterinario
                                        .link_teleconsulta_padrao
                            ),
                        presenca_confirmada_em:
                            agendamento.presenca_confirmada_em ??
                            null,
                        presenca_confirmada_via:
                            agendamento.presenca_confirmada_via ??
                            null,
                        lembretes_whatsapp_consentidos:
                            agendamento
                                .lembretes_whatsapp_consentidos ===
                                true
                    }
                });
            } catch (erro) {
                console.error(
                    'Erro ao mudar status da consulta:',
                    erro.message
                );
                return res.status(500).json({
                    mensagem: 'Não foi possível atualizar a consulta.'
                });
            }
        }
    );

    router.patch(
        '/agenda/:id/link-teleconsulta',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id || !corpoValido(req.body) ||
                !('link_teleconsulta' in req.body)) {
                return res.status(404).json({
                    mensagem: 'Consulta não encontrada.'
                });
            }

            const link = validarLinkTeleconsulta(
                req.body.link_teleconsulta
            );
            if (!link.ok) {
                return res.status(400).json({
                    mensagem: 'Informe um link de teleconsulta ' +
                        'em https, ou null para limpar.'
                });
            }

            try {
                const consulta = await consultaDoVet(
                    id, req.cliente.veterinario_id, null
                );
                if (!consulta) {
                    return res.status(404).json({
                        mensagem: 'Consulta não encontrada.'
                    });
                }
                if (consulta.modalidade_consulta !==
                    'teleconsulta') {
                    return res.status(400).json({
                        mensagem: 'Esta consulta é presencial e ' +
                            'não tem link de teleconsulta.'
                    });
                }

                const resultado = await pool.query(
                    `UPDATE appointments
                     SET link_teleconsulta = $2, updated_at = NOW()
                     WHERE id = $1 AND veterinario_id = $3
                     RETURNING id, modalidade_consulta,
                               link_teleconsulta`,
                    [id, link.valor, req.cliente.veterinario_id]
                );
                const linha = resultado.rows[0];

                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: 'link_teleconsulta_editado',
                    entidade: 'agendamento',
                    entidadeId: id,
                    detalhes: { definido: Boolean(link.valor) }
                });

                return res.status(200).json({
                    mensagem: 'Link da teleconsulta atualizado.',
                    agendamento: {
                        id: idTexto(linha.id),
                        modalidade_consulta:
                            linha.modalidade_consulta,
                        link_teleconsulta:
                            linha.link_teleconsulta ?? null,
                        link_teleconsulta_efetivo:
                            linkTeleconsultaEfetivo(
                                linha,
                                req.cliente.veterinario &&
                                    req.cliente.veterinario
                                        .link_teleconsulta_padrao
                            )
                    }
                });
            } catch (erro) {
                console.error(
                    'Erro ao atualizar link da teleconsulta:',
                    erro.message
                );
                return res.status(500).json({
                    mensagem: 'Não foi possível atualizar o link.'
                });
            }
        }
    );


    // ---------- painel do dia: consultas, prontuários, vacinas e retornos ----------
    router.get('/painel', async (req, res) => {
        try {
            const vetId = req.cliente.veterinario_id;
            const hoje = new Date();
            const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
            const fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
            const consultasHoje = await buscarAgendaVet(pool, {
                veterinarioId: vetId, inicio: inicio.toISOString(), fim: fim.toISOString()
            });
            const prontuarios = await pool.query(
                `SELECT pr.id, pr.pet_id, pr.motivo, pr.diagnostico, pr.conduta,
                        pr.retorno_recomendado, pr.retorno_confirmado_em, pr.created_at,
                        p.nome AS pet_nome, p.especie, p.raca, p.data_nascimento, p.peso_kg,
                        c.full_name AS tutor_nome, c.whatsapp AS tutor_whatsapp
                   FROM prontuarios pr
                   INNER JOIN pets p ON p.id = pr.pet_id
                   INNER JOIN customers c ON c.id = p.customer_id
                  WHERE pr.veterinario_id = $1
                  ORDER BY pr.created_at DESC LIMIT 30`, [vetId]);
            const vacinas = await pool.query(
                `SELECT v.id, v.pet_id, v.nome, v.aplicada_em, v.vence_em,
                        v.lembrete_enviado_em, p.nome AS pet_nome,
                        c.full_name AS tutor_nome, c.whatsapp AS tutor_whatsapp
                   FROM vacinas v
                   INNER JOIN pets p ON p.id = v.pet_id
                   INNER JOIN customers c ON c.id = p.customer_id
                  WHERE (v.veterinario_id = $1 OR v.veterinario_id IS NULL)
                    AND v.vence_em <= (CURRENT_DATE + INTERVAL '30 days')
                  ORDER BY v.vence_em ASC LIMIT 30`, [vetId]);
            const retornos = prontuarios.rows
                .filter((r) => r.retorno_recomendado && !r.retorno_confirmado_em)
                .map((r) => {
                    const m = String(r.retorno_recomendado).match(/(\d+)\s*dias?/i);
                    const dias = m ? Number(m[1]) : null;
                    const previsto = dias
                        ? new Date(new Date(r.created_at).getTime() + dias * 86400000)
                        : null;
                    return {
                        prontuario_id: idTexto(r.id), pet_id: idTexto(r.pet_id),
                        pet_nome: r.pet_nome, tutor_nome: r.tutor_nome,
                        tutor_whatsapp: r.tutor_whatsapp,
                        retorno_recomendado: r.retorno_recomendado,
                        previsto_para: previsto ? previsto.toISOString() : null,
                        em_dias: previsto
                            ? Math.ceil((previsto - new Date()) / 86400000) : null
                    };
                })
                .sort((a, b) => String(a.previsto_para || '9999')
                    .localeCompare(String(b.previsto_para || '9999')))
                .slice(0, 10);
            return res.status(200).json({
                consultas_hoje: consultasHoje.map(serializarAgendaVet),
                prontuarios_resumidos: prontuarios.rows.slice(0, 10).map((r) => ({
                    id: idTexto(r.id), pet_id: idTexto(r.pet_id),
                    pet_nome: r.pet_nome, especie: r.especie, raca: r.raca,
                    data_nascimento: r.data_nascimento,
                    peso_kg: r.peso_kg === null ? null : Number(r.peso_kg),
                    tutor_nome: r.tutor_nome, motivo: r.motivo,
                    diagnostico: r.diagnostico, conduta: r.conduta,
                    created_at: r.created_at
                })),
                vacinas_vencendo: vacinas.rows.map((v) => ({
                    id: idTexto(v.id), pet_id: idTexto(v.pet_id),
                    pet_nome: v.pet_nome, tutor_nome: v.tutor_nome,
                    tutor_whatsapp: v.tutor_whatsapp, nome: v.nome,
                    aplicada_em: v.aplicada_em, vence_em: v.vence_em,
                    lembrete_enviado_em: v.lembrete_enviado_em
                })),
                retornos
            });
        } catch (erro) {
            console.error('Erro no painel do veterinário:', erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível carregar seu painel do dia.'
            });
        }
    });

    router.post('/vacinas', verificarOrigem, limitarEscrita, async (req, res) => {
        const corpo = corpoValido(req.body) ? req.body : {};
        const petId = idValido(corpo.pet_id);
        const nome = typeof corpo.nome === 'string' ? corpo.nome.trim() : '';
        const vence = typeof corpo.vence_em === 'string' ? corpo.vence_em : '';
        if (!petId || !nome || !/^\d{4}-\d{2}-\d{2}$/.test(vence)) {
            return res.status(400).json({
                mensagem: 'Informe paciente, nome da vacina e data de vencimento.'
            });
        }
        try {
            const paciente = await pool.query(
                `SELECT 1 FROM appointments
                  WHERE pet_id = $1 AND veterinario_id = $2 LIMIT 1`,
                [petId, req.cliente.veterinario_id]);
            if (!paciente.rows.length) {
                return res.status(404).json({ mensagem: 'Paciente não encontrado.' });
            }
            const resultado = await pool.query(
                `INSERT INTO vacinas (pet_id, veterinario_id, nome, aplicada_em, vence_em)
                 VALUES ($1, $2, $3, $4, $5) RETURNING id`,
                [petId, req.cliente.veterinario_id, nome.slice(0, 120),
                 /^\d{4}-\d{2}-\d{2}$/.test(corpo.aplicada_em || '')
                     ? corpo.aplicada_em : null, vence]);
            return res.status(201).json({
                mensagem: 'Vacina registrada.',
                vacina: { id: idTexto(resultado.rows[0].id) }
            });
        } catch (erro) {
            console.error('Erro ao registrar vacina:', erro.message);
            return res.status(500).json({ mensagem: 'Não foi possível registrar a vacina.' });
        }
    });

    router.patch('/vacinas/:id/lembrete', verificarOrigem, limitarEscrita, async (req, res) => {
        const id = idValido(req.params.id);
        if (!id) return res.status(404).json({ mensagem: 'Vacina não encontrada.' });
        try {
            const resultado = await pool.query(
                `UPDATE vacinas SET lembrete_enviado_em = NOW(), updated_at = NOW()
                  WHERE id = $1 AND (veterinario_id = $2 OR veterinario_id IS NULL)
                  RETURNING id`, [id, req.cliente.veterinario_id]);
            if (!resultado.rows.length) {
                return res.status(404).json({ mensagem: 'Vacina não encontrada.' });
            }
            return res.status(200).json({ mensagem: 'Lembrete registrado.' });
        } catch (erro) {
            return res.status(500).json({ mensagem: 'Não foi possível registrar o lembrete.' });
        }
    });

    router.patch('/prontuarios/:id/retorno-confirmado', verificarOrigem, limitarEscrita, async (req, res) => {
        const id = idValido(req.params.id);
        if (!id) return res.status(404).json({ mensagem: 'Prontuário não encontrado.' });
        try {
            const resultado = await pool.query(
                `UPDATE prontuarios SET retorno_confirmado_em = NOW(), updated_at = NOW()
                  WHERE id = $1 AND veterinario_id = $2 RETURNING id`,
                [id, req.cliente.veterinario_id]);
            if (!resultado.rows.length) {
                return res.status(404).json({ mensagem: 'Prontuário não encontrado.' });
            }
            return res.status(200).json({ mensagem: 'Retorno confirmado.' });
        } catch (erro) {
            return res.status(500).json({ mensagem: 'Não foi possível confirmar o retorno.' });
        }
    });

    // ---------- pacientes ----------
    router.get('/pacientes', async (req, res) => {
        try {
            const resultado = await pool.query(
                `SELECT a.id AS paciente_consulta_id,
                        a.pet_id, a.data_hora, a.status,
                        p.nome AS pet_nome,
                        p.especie AS pet_especie,
                        p.raca AS pet_raca,
                        p.foto_url AS pet_foto_url,
                        p.avatar_modelo AS pet_avatar_modelo,
                        p.customer_id,
                        c.full_name AS tutor_nome,
                        c.whatsapp AS tutor_whatsapp,
                        c.email AS tutor_email
                 FROM appointments a
                 INNER JOIN pets p ON p.id = a.pet_id
                 INNER JOIN customers c ON c.id = a.customer_id
                 WHERE a.veterinario_id = $1
                 ORDER BY a.data_hora ASC, a.id ASC`,
                [req.cliente.veterinario_id]
            );

            const agora = Date.now();
            const porPet = new Map();
            for (const linha of resultado.rows) {
                const chave = String(linha.pet_id);
                if (!porPet.has(chave)) {
                    porPet.set(chave, {
                        id: chave,
                        nome: linha.pet_nome,
                        especie: linha.pet_especie,
                        raca: linha.pet_raca ?? null,
                        foto_url: linha.pet_foto_url ?? null,
                        avatar_modelo:
                            linha.pet_avatar_modelo ?? null,
                        tutor: {
                            id: idTexto(linha.customer_id),
                            full_name: linha.tutor_nome,
                            whatsapp: linha.tutor_whatsapp,
                            email: linha.tutor_email
                        },
                        total_consultas: 0,
                        ultima_consulta_em: null,
                        proxima_consulta_em: null
                    });
                }
                const paciente = porPet.get(chave);
                paciente.total_consultas += 1;
                const instante = new Date(linha.data_hora);
                if (linha.status === 'concluido' ||
                    instante.getTime() <= agora) {
                    if (!paciente.ultima_consulta_em ||
                        instante >
                            new Date(paciente.ultima_consulta_em)) {
                        paciente.ultima_consulta_em =
                            linha.data_hora;
                    }
                }
                if (['aguardando_confirmacao', 'confirmado']
                    .includes(linha.status) &&
                    instante.getTime() > agora) {
                    if (!paciente.proxima_consulta_em ||
                        instante <
                            new Date(paciente.proxima_consulta_em)) {
                        paciente.proxima_consulta_em =
                            linha.data_hora;
                    }
                }
            }

            const pacientes = [...porPet.values()].sort((a, b) => {
                const proximaA = a.proxima_consulta_em
                    ? new Date(a.proxima_consulta_em).getTime()
                    : Infinity;
                const proximaB = b.proxima_consulta_em
                    ? new Date(b.proxima_consulta_em).getTime()
                    : Infinity;
                return proximaA - proximaB ||
                    a.nome.localeCompare(b.nome);
            });

            return res.status(200).json({ pacientes });
        } catch (erro) {
            console.error('Erro ao listar pacientes:', erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível listar seus pacientes.'
            });
        }
    });

    router.get('/pacientes/:petId', async (req, res) => {
        const petId = idValido(req.params.petId);
        if (!petId) {
            return res.status(404).json({
                mensagem: 'Paciente não encontrado.'
            });
        }

        try {
            const paciente = await petEhPaciente(
                petId, req.cliente.veterinario_id
            );
            if (!paciente) {
                return res.status(404).json({
                    mensagem: 'Paciente não encontrado.'
                });
            }

            const pet = await buscarPetComTutor(pool, petId);
            if (!pet) {
                return res.status(404).json({
                    mensagem: 'Paciente não encontrado.'
                });
            }

            const consultas = await buscarAgendaVet(pool, {
                veterinarioId: req.cliente.veterinario_id,
                petId
            });
            const ficha = await montarFicha(pool, pet, {
                veterinarioId: req.cliente.veterinario_id,
                incluirObservacaoInterna: true,
                downloadBase: '/api/veterinario/arquivos'
            });

            return res.status(200).json({
                paciente: ficha.pet,
                consultas: consultas.map(serializarAgendaVet),
                prontuarios: ficha.prontuarios,
                receitas: ficha.receitas,
                arquivos: ficha.arquivos
            });
        } catch (erro) {
            console.error('Erro ao buscar paciente:', erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível carregar o paciente.'
            });
        }
    });

    // ---------- prontuário ----------
    router.post(
        '/pacientes/:petId/prontuarios',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            const petId = idValido(req.params.petId);
            if (!petId || !corpoValido(req.body)) {
                return res.status(404).json({
                    mensagem: 'Paciente não encontrado.'
                });
            }

            const appointmentId = idValido(req.body.appointment_id);
            if (!appointmentId) {
                return res.status(400).json({
                    mensagem: 'Informe a consulta do prontuário.'
                });
            }

            const { dados, erro } = validarCamposProntuario(
                req.body, { criacao: true }
            );
            if (erro) {
                return res.status(400).json({ mensagem: erro });
            }

            try {
                const consulta = await consultaDoVet(
                    appointmentId,
                    req.cliente.veterinario_id,
                    petId
                );
                if (!consulta) {
                    return res.status(404).json({
                        mensagem: 'Consulta não encontrada para ' +
                            'este paciente.'
                    });
                }

                const resultado = await pool.query(
                    `INSERT INTO prontuarios
                        (pet_id, appointment_id, veterinario_id,
                         criado_por, atualizado_por, motivo,
                         observacoes_exame, diagnostico, conduta,
                         retorno_recomendado, observacao_interna)
                     VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $8,
                             $9, $10)
                     RETURNING id, pet_id, appointment_id,
                               veterinario_id, motivo,
                               observacoes_exame, diagnostico,
                               conduta, retorno_recomendado,
                               observacao_interna, versao,
                               criado_por, atualizado_por,
                               created_at, updated_at`,
                    [
                        petId,
                        appointmentId,
                        req.cliente.veterinario_id,
                        req.cliente.id,
                        dados.motivo,
                        dados.observacoes_exame,
                        dados.diagnostico,
                        dados.conduta,
                        dados.retorno_recomendado,
                        dados.observacao_interna
                    ]
                );

                const pet = await buscarPetComTutor(pool, petId);
                await notificarCliente(
                    pool,
                    consulta.customer_id,
                    notificacaoClinicoDisponivel({
                        tipo: 'prontuario_disponivel',
                        petNome: pet ? pet.nome : 'seu pet'
                    })
                );
                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: 'prontuario_criado',
                    entidade: 'prontuario',
                    entidadeId: resultado.rows[0].id,
                    detalhes: { appointment_id: appointmentId }
                });

                return res.status(201).json({
                    prontuario: serializarProntuario(
                        resultado.rows[0],
                        { incluirObservacaoInterna: true }
                    )
                });
            } catch (erroBanco) {
                if (erroBanco.code === '23505') {
                    return res.status(409).json({
                        mensagem: 'Esta consulta já tem um ' +
                            'prontuário. Edite o prontuário ' +
                            'existente.'
                    });
                }
                console.error('Erro ao criar prontuário:',
                    erroBanco.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível salvar o prontuário.'
                });
            }
        }
    );

    router.patch(
        '/prontuarios/:id',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id || !corpoValido(req.body)) {
                return res.status(404).json({
                    mensagem: 'Prontuário não encontrado.'
                });
            }

            const { dados, erro } = validarCamposProntuario(
                req.body
            );
            if (erro) {
                return res.status(400).json({ mensagem: erro });
            }
            const campos = Object.keys(dados);
            if (campos.length === 0) {
                return res.status(400).json({
                    mensagem: 'Nenhum campo para atualizar.'
                });
            }

            let client;
            let transacaoIniciada = false;
            try {
                const atual = await pool.query(
                    `SELECT pr.id, pr.pet_id, pr.appointment_id,
                            pr.veterinario_id, pr.motivo,
                            pr.observacoes_exame, pr.diagnostico,
                            pr.conduta, pr.retorno_recomendado,
                            pr.observacao_interna, pr.versao,
                            pr.criado_por, pr.atualizado_por,
                            pr.created_at, pr.updated_at,
                            v.nome AS veterinario_nome
                     FROM prontuarios pr
                     LEFT JOIN veterinarians v
                        ON v.id = pr.veterinario_id
                     WHERE pr.id = $1 AND pr.veterinario_id = $2`,
                    [id, req.cliente.veterinario_id]
                );
                if (atual.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Prontuário não encontrado.'
                    });
                }
                const anterior = atual.rows[0];

                client = await pool.connect();
                await client.query('BEGIN');
                transacaoIniciada = true;

                // Revisão com a foto anterior antes de editar:
                // nada do prontuário se perde em edição.
                await client.query(
                    `INSERT INTO prontuario_revisoes
                        (prontuario_id, versao, snapshot,
                         alterado_por)
                     VALUES ($1, $2, $3::jsonb, $4)`,
                    [
                        id,
                        anterior.versao,
                        JSON.stringify(serializarProntuario(
                            anterior,
                            { incluirObservacaoInterna: true }
                        )),
                        req.cliente.id
                    ]
                );

                const atribuicoes = campos
                    .map((campo, indice) =>
                        `${campo} = $${indice + 2}`)
                    .join(', ');
                const resultado = await client.query(
                    `UPDATE prontuarios
                     SET ${atribuicoes},
                         versao = versao + 1,
                         atualizado_por = $${campos.length + 2},
                         updated_at = NOW()
                     WHERE id = $1
                     RETURNING id, pet_id, appointment_id,
                               veterinario_id, motivo,
                               observacoes_exame, diagnostico,
                               conduta, retorno_recomendado,
                               observacao_interna, versao,
                               criado_por, atualizado_por,
                               created_at, updated_at`,
                    [
                        id,
                        ...campos.map(campo => dados[campo]),
                        req.cliente.id
                    ]
                );

                await client.query('COMMIT');
                transacaoIniciada = false;

                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: 'prontuario_editado',
                    entidade: 'prontuario',
                    entidadeId: id,
                    detalhes: {
                        campos,
                        versao: resultado.rows[0].versao
                    }
                });

                return res.status(200).json({
                    prontuario: serializarProntuario(
                        resultado.rows[0],
                        { incluirObservacaoInterna: true }
                    )
                });
            } catch (erroBanco) {
                if (client && transacaoIniciada) {
                    try {
                        await client.query('ROLLBACK');
                    } catch {
                        // O erro principal já vai para o log.
                    }
                }
                console.error('Erro ao editar prontuário:',
                    erroBanco.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível editar o prontuário.'
                });
            } finally {
                if (client) {
                    client.release();
                }
            }
        }
    );

    // ---------- receita ----------
    router.post(
        '/pacientes/:petId/receitas',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            const petId = idValido(req.params.petId);
            if (!petId || !corpoValido(req.body)) {
                return res.status(404).json({
                    mensagem: 'Paciente não encontrado.'
                });
            }

            const orientacoes = textoOpcional(
                req.body.orientacoes_gerais, 3000
            );
            if (!orientacoes.ok) {
                return res.status(400).json({
                    mensagem: 'As orientações gerais são inválidas.'
                });
            }

            const validacaoItens = validarItensReceita(
                req.body.itens
            );
            if (validacaoItens.erro) {
                return res.status(400).json({
                    mensagem: validacaoItens.erro
                });
            }

            try {
                // Consulta direta (appointment_id/agendamento_id)
                // ou pelo atendimento (atendimento_id/
                // prontuario_id), que deriva a consulta real.
                const vinculos = await resolverVinculosClinicos(
                    petId, req.body, req.cliente.veterinario_id
                );
                if (vinculos.status) {
                    return res.status(vinculos.status).json({
                        mensagem: vinculos.mensagem
                    });
                }
                const appointmentId = vinculos.appointmentId;
                if (!appointmentId) {
                    return res.status(400).json({
                        mensagem: 'Informe a consulta ou o ' +
                            'atendimento da receita.'
                    });
                }

                const resultado = await pool.query(
                    `INSERT INTO receitas
                        (pet_id, appointment_id, veterinario_id,
                         criado_por, atualizado_por,
                         orientacoes_gerais, itens)
                     VALUES ($1, $2, $3, $4, $4, $5, $6::jsonb)
                     RETURNING id, pet_id, appointment_id,
                               veterinario_id, orientacoes_gerais,
                               itens, versao, criado_por,
                               atualizado_por, created_at,
                               updated_at`,
                    [
                        petId,
                        appointmentId,
                        req.cliente.veterinario_id,
                        req.cliente.id,
                        orientacoes.valor,
                        JSON.stringify(validacaoItens.itens)
                    ]
                );

                const pet = await buscarPetComTutor(pool, petId);
                await notificarCliente(
                    pool,
                    vinculos.tutorId,
                    notificacaoClinicoDisponivel({
                        tipo: 'receita_disponivel',
                        petNome: pet ? pet.nome : 'seu pet'
                    })
                );
                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: 'receita_criada',
                    entidade: 'receita',
                    entidadeId: resultado.rows[0].id,
                    detalhes: {
                        appointment_id: appointmentId,
                        itens: validacaoItens.itens.length
                    }
                });

                return res.status(201).json({
                    receita: serializarReceita({
                        ...resultado.rows[0],
                        atendimento_id: vinculos.prontuarioId
                    })
                });
            } catch (erroBanco) {
                console.error('Erro ao criar receita:',
                    erroBanco.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível salvar a receita.'
                });
            }
        }
    );

    router.patch(
        '/receitas/:id',
        verificarOrigem,
        limitarEscrita,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id || !corpoValido(req.body)) {
                return res.status(404).json({
                    mensagem: 'Receita não encontrada.'
                });
            }

            const dados = {};
            if (req.body.orientacoes_gerais !== undefined) {
                const orientacoes = textoOpcional(
                    req.body.orientacoes_gerais, 3000
                );
                if (!orientacoes.ok) {
                    return res.status(400).json({
                        mensagem: 'As orientações gerais são ' +
                            'inválidas.'
                    });
                }
                dados.orientacoes_gerais = orientacoes.valor;
            }
            if (req.body.itens !== undefined) {
                const validacaoItens = validarItensReceita(
                    req.body.itens
                );
                if (validacaoItens.erro) {
                    return res.status(400).json({
                        mensagem: validacaoItens.erro
                    });
                }
                dados.itens = JSON.stringify(validacaoItens.itens);
            }

            const campos = Object.keys(dados);
            if (campos.length === 0) {
                return res.status(400).json({
                    mensagem: 'Nenhum campo para atualizar.'
                });
            }

            let client;
            let transacaoIniciada = false;
            try {
                const atual = await pool.query(
                    `SELECT r.id, r.pet_id, r.appointment_id,
                            r.veterinario_id,
                            r.orientacoes_gerais, r.itens,
                            r.versao, r.criado_por,
                            r.atualizado_por, r.created_at,
                            r.updated_at,
                            v.nome AS veterinario_nome
                     FROM receitas r
                     LEFT JOIN veterinarians v
                        ON v.id = r.veterinario_id
                     WHERE r.id = $1 AND r.veterinario_id = $2`,
                    [id, req.cliente.veterinario_id]
                );
                if (atual.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Receita não encontrada.'
                    });
                }
                const anterior = atual.rows[0];

                client = await pool.connect();
                await client.query('BEGIN');
                transacaoIniciada = true;

                await client.query(
                    `INSERT INTO receita_revisoes
                        (receita_id, versao, snapshot, alterado_por)
                     VALUES ($1, $2, $3::jsonb, $4)`,
                    [
                        id,
                        anterior.versao,
                        JSON.stringify(
                            serializarReceita(anterior)
                        ),
                        req.cliente.id
                    ]
                );

                const atribuicoes = campos
                    .map((campo, indice) => campo === 'itens'
                        ? `itens = $${indice + 2}::jsonb`
                        : `${campo} = $${indice + 2}`)
                    .join(', ');
                const resultado = await client.query(
                    `UPDATE receitas
                     SET ${atribuicoes},
                         versao = versao + 1,
                         atualizado_por = $${campos.length + 2},
                         updated_at = NOW()
                     WHERE id = $1
                     RETURNING id, pet_id, appointment_id,
                               veterinario_id, orientacoes_gerais,
                               itens, versao, criado_por,
                               atualizado_por, created_at,
                               updated_at`,
                    [
                        id,
                        ...campos.map(campo => dados[campo]),
                        req.cliente.id
                    ]
                );

                await client.query('COMMIT');
                transacaoIniciada = false;

                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: 'receita_editada',
                    entidade: 'receita',
                    entidadeId: id,
                    detalhes: {
                        campos,
                        versao: resultado.rows[0].versao
                    }
                });

                return res.status(200).json({
                    receita: serializarReceita(resultado.rows[0])
                });
            } catch (erroBanco) {
                if (client && transacaoIniciada) {
                    try {
                        await client.query('ROLLBACK');
                    } catch {
                        // O erro principal já vai para o log.
                    }
                }
                console.error('Erro ao editar receita:',
                    erroBanco.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível editar a receita.'
                });
            } finally {
                if (client) {
                    client.release();
                }
            }
        }
    );

    // ---------- arquivos e receita em arquivo ----------
    // Mesmo armazenamento/limites/tipos dos arquivos clínicos
    // (migração 016): JPEG/PNG/WebP/PDF por magic bytes, até
    // 5 MiB. A receita em arquivo é o mesmo arquivo com
    // categoria 'receita' (migração 018), com data do documento e
    // vínculos opcionais validados (consulta/agendamento,
    // atendimento/prontuário e receita estruturada). Sem vínculo,
    // o arquivo fica avulso na linha do tempo.
    function criarArquivoClinico(categoriaForcada) {
        return async (req, res) => {
            const petId = idValido(req.params.petId);
            if (!petId || !corpoValido(req.body)) {
                return res.status(404).json({
                    mensagem: 'Paciente não encontrado.'
                });
            }

            const categoria = categoriaForcada ||
                req.body.categoria || 'arquivo';
            if (!CATEGORIAS_ARQUIVO_CLINICO.includes(categoria)) {
                return res.status(400).json({
                    mensagem: 'Categoria de arquivo inválida.'
                });
            }

            const tituloInformado = req.body.titulo !== undefined &&
                req.body.titulo !== null &&
                !(typeof req.body.titulo === 'string' &&
                    !req.body.titulo.trim());
            const titulo = tituloInformado
                ? textoObrigatorio(req.body.titulo, 160)
                : categoria === 'receita'
                    ? 'Receita'
                    : null;
            if (!titulo) {
                return res.status(400).json({
                    mensagem: 'Informe o título do arquivo.'
                });
            }

            const nomeOriginal = textoOpcional(
                req.body.arquivo_nome ?? req.body.nome_original,
                255
            );
            if (!nomeOriginal.ok) {
                return res.status(400).json({
                    mensagem: 'O nome do arquivo é inválido.'
                });
            }

            const dataDocumento = validarDataDocumento(
                req.body.data_documento ?? req.body.data
            );
            if (!dataDocumento.ok) {
                return res.status(400).json({
                    mensagem: 'Informe uma data válida ' +
                        '(AAAA-MM-DD) ou deixe a data vazia.'
                });
            }

            const arquivo = validarArquivoClinico({
                mimeType: req.body.mime_tipo ?? req.body.mime_type,
                conteudoBase64: req.body.conteudo_base64
            });
            if (arquivo.erro) {
                return res.status(400).json({
                    mensagem: arquivo.erro
                });
            }

            try {
                const paciente = await petEhPaciente(
                    petId, req.cliente.veterinario_id
                );
                if (!paciente) {
                    return res.status(404).json({
                        mensagem: 'Paciente não encontrado.'
                    });
                }

                const vinculos = await resolverVinculosClinicos(
                    petId, req.body, req.cliente.veterinario_id
                );
                if (vinculos.status) {
                    return res.status(vinculos.status).json({
                        mensagem: vinculos.mensagem
                    });
                }

                const pet = await buscarPetComTutor(pool, petId);
                const tutorId = vinculos.tutorId ||
                    (pet ? pet.customer_id : null);

                const resultado = await pool.query(
                    `INSERT INTO arquivos_clinicos
                        (pet_id, appointment_id, prontuario_id,
                         veterinario_id, criado_por, titulo,
                         nome_original, mime_type, tamanho_bytes,
                         conteudo, categoria, receita_id,
                         data_documento)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
                             $10, $11, $12, $13)
                     RETURNING id, pet_id, appointment_id,
                               prontuario_id, veterinario_id,
                               titulo, nome_original, mime_type,
                               tamanho_bytes, categoria, receita_id,
                               data_documento, created_at`,
                    [
                        petId,
                        vinculos.appointmentId,
                        vinculos.prontuarioId,
                        req.cliente.veterinario_id,
                        req.cliente.id,
                        titulo,
                        nomeOriginal.valor ||
                            nomeArquivoSeguro(
                                null, arquivo.mimeType
                            ),
                        arquivo.mimeType,
                        arquivo.tamanhoBytes,
                        arquivo.buffer,
                        categoria,
                        vinculos.receitaId,
                        dataDocumento.valor
                    ]
                );

                await notificarCliente(
                    pool,
                    tutorId,
                    notificacaoClinicoDisponivel({
                        tipo: categoria === 'receita'
                            ? 'receita_disponivel'
                            : 'arquivo_clinico_disponivel',
                        petNome: pet ? pet.nome : 'seu pet'
                    })
                );
                await registrarAuditoria(pool, {
                    ator: req.cliente,
                    acao: categoria === 'receita'
                        ? 'receita_arquivo_criado'
                        : 'arquivo_clinico_criado',
                    entidade: 'arquivo_clinico',
                    entidadeId: resultado.rows[0].id,
                    detalhes: {
                        mime_type: arquivo.mimeType,
                        tamanho_bytes: arquivo.tamanhoBytes,
                        categoria
                    }
                });

                const arquivoResposta = serializarArquivo(
                    resultado.rows[0],
                    '/api/veterinario/arquivos/' +
                        `${resultado.rows[0].id}/download`
                );
                return res.status(201).json({
                    arquivo: arquivoResposta,
                    ...(categoria === 'receita'
                        ? { receita_arquivo: arquivoResposta }
                        : {})
                });
            } catch (erroBanco) {
                console.error('Erro ao enviar arquivo clínico:',
                    erroBanco.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível enviar o arquivo.'
                });
            }
        };
    }

    router.post(
        '/pacientes/:petId/arquivos',
        verificarOrigem,
        limitarArquivo,
        criarArquivoClinico(null)
    );

    // Receita enviada como arquivo (PDF/foto da receita).
    router.post(
        '/pets/:petId/receitas-arquivo',
        verificarOrigem,
        limitarArquivo,
        criarArquivoClinico('receita')
    );
    router.post(
        '/pacientes/:petId/receitas-arquivo',
        verificarOrigem,
        limitarArquivo,
        criarArquivoClinico('receita')
    );

    // Linha do tempo única do prontuário do meu paciente, com
    // agrupamento por atendimento/consulta.
    async function responderLinhaTempoVet(req, res) {
        const petId = idValido(req.params.petId);
        if (!petId) {
            return res.status(404).json({
                mensagem: 'Paciente não encontrado.'
            });
        }
        try {
            const paciente = await petEhPaciente(
                petId, req.cliente.veterinario_id
            );
            if (!paciente) {
                return res.status(404).json({
                    mensagem: 'Paciente não encontrado.'
                });
            }
            const pet = await buscarPetComTutor(pool, petId);
            if (!pet) {
                return res.status(404).json({
                    mensagem: 'Paciente não encontrado.'
                });
            }
            const prontuario = await montarProntuarioLinhaTempo(
                pool, pet, {
                    veterinarioId: req.cliente.veterinario_id,
                    incluirObservacaoInterna: true,
                    incluirRevisoes: true,
                    downloadBase: '/api/veterinario/arquivos'
                }
            );
            return res.status(200).json(prontuario);
        } catch (erro) {
            console.error('Erro ao montar prontuário:',
                erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível carregar o prontuário.'
            });
        }
    }

    router.get('/pets/:petId/prontuario', responderLinhaTempoVet);
    router.get(
        '/pacientes/:petId/prontuario', responderLinhaTempoVet
    );

    router.get('/arquivos/:id/download', async (req, res) => {
        const id = idValido(req.params.id);
        if (!id) {
            return res.status(404).json({
                mensagem: 'Arquivo não encontrado.'
            });
        }
        try {
            const arquivo = await buscarArquivoParaDownload(
                pool, id
            );
            if (!arquivo ||
                String(arquivo.veterinario_id) !==
                    String(req.cliente.veterinario_id)) {
                return res.status(404).json({
                    mensagem: 'Arquivo não encontrado.'
                });
            }
            return responderDownload(res, arquivo);
        } catch (erro) {
            console.error('Erro ao baixar arquivo clínico:',
                erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível baixar o arquivo.'
            });
        }
    });

    // ---------- alertas do veterinário ----------
    router.get('/alertas', async (req, res) => {
        try {
            await gerarAvisosAutomaticos(pool);
            const alertas = await listarAlertas(pool, {
                destinatarios: ['veterinario'],
                veterinarioId: req.cliente.veterinario_id,
                somenteNaoLidas:
                    req.query.nao_lidas === 'true'
            });
            return res.status(200).json({ alertas });
        } catch (erro) {
            console.error('Erro ao listar alertas:', erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível listar os alertas.'
            });
        }
    });

    router.patch(
        '/alertas/:id/lida',
        verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id) {
                return res.status(404).json({
                    mensagem: 'Alerta não encontrado.'
                });
            }
            try {
                const alerta = await marcarAlertaLida(pool, {
                    id,
                    destinatarios: ['veterinario'],
                    veterinarioId: req.cliente.veterinario_id,
                    lidaPor: req.cliente.id
                });
                if (!alerta) {
                    return res.status(404).json({
                        mensagem: 'Alerta não encontrado.'
                    });
                }
                return res.status(200).json({ alerta });
            } catch (erro) {
                console.error('Erro ao marcar alerta como lido:',
                    erro.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível atualizar o alerta.'
                });
            }
        }
    );

    return router;
}

// Ficha clínica do tutor (Clube): só cliente dono do pet, sem
// observação interna.
function criarRotasClinico({ pool, exigirAutenticacao }) {
    const router = express.Router();

    router.use(exigirAutenticacao, exigirPapel('cliente'));

    router.get('/pets/:petId', async (req, res) => {
        const petId = idValido(req.params.petId);
        if (!petId) {
            return res.status(404).json({
                mensagem: 'Pet não encontrado.'
            });
        }
        try {
            const pet = await buscarPetComTutor(pool, petId);
            if (!pet ||
                String(pet.customer_id) !== String(req.cliente.id)) {
                return res.status(404).json({
                    mensagem: 'Pet não encontrado.'
                });
            }
            const ficha = await montarFicha(pool, pet, {
                incluirObservacaoInterna: false,
                downloadBase: '/api/clinico/arquivos'
            });
            return res.status(200).json(ficha);
        } catch (erro) {
            console.error('Erro ao buscar ficha clínica:',
                erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível carregar a ficha ' +
                    'clínica.'
            });
        }
    });

    // Linha do tempo única do prontuário do meu pet, agrupada
    // por atendimento/consulta. Montada em /api/clinico e também
    // em /api/clube (app.js): GET /api/clube/pets/:petId/prontuario.
    router.get('/pets/:petId/prontuario', async (req, res) => {
        const petId = idValido(req.params.petId);
        if (!petId) {
            return res.status(404).json({
                mensagem: 'Pet não encontrado.'
            });
        }
        try {
            const pet = await buscarPetComTutor(pool, petId);
            if (!pet ||
                String(pet.customer_id) !== String(req.cliente.id)) {
                return res.status(404).json({
                    mensagem: 'Pet não encontrado.'
                });
            }
            const prontuario = await montarProntuarioLinhaTempo(
                pool, pet, {
                    tutorId: req.cliente.id,
                    incluirObservacaoInterna: false,
                    incluirRevisoes: false,
                    downloadBase: '/api/clube/arquivos'
                }
            );
            return res.status(200).json(prontuario);
        } catch (erro) {
            console.error('Erro ao montar prontuário do Clube:',
                erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível carregar o prontuário.'
            });
        }
    });

    router.get('/arquivos/:id/download', async (req, res) => {
        const id = idValido(req.params.id);
        if (!id) {
            return res.status(404).json({
                mensagem: 'Arquivo não encontrado.'
            });
        }
        try {
            const arquivo = await buscarArquivoParaDownload(
                pool, id
            );
            if (!arquivo ||
                String(arquivo.tutor_id) !==
                    String(req.cliente.id)) {
                return res.status(404).json({
                    mensagem: 'Arquivo não encontrado.'
                });
            }
            return responderDownload(res, arquivo);
        } catch (erro) {
            console.error('Erro ao baixar arquivo clínico:',
                erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível baixar o arquivo.'
            });
        }
    });

    return router;
}

// Central: clínica só da dona, alertas da equipe e status/lista
// do WhatsApp (números sempre mascarados, nenhum segredo).
function criarRotasAdminClinico({
    pool,
    exigirAutenticacao,
    whatsappEnv = process.env
}) {
    const router = express.Router();
    const somenteDono = exigirPapel('dono');
    const somenteEquipe = exigirPapel(...PAPEIS_EQUIPE);

    router.use(exigirAutenticacao);

    router.get(
        '/clinico/pets/:petId',
        somenteDono,
        async (req, res) => {
            const petId = idValido(req.params.petId);
            if (!petId) {
                return res.status(404).json({
                    mensagem: 'Pet não encontrado.'
                });
            }
            try {
                const pet = await buscarPetComTutor(pool, petId);
                if (!pet) {
                    return res.status(404).json({
                        mensagem: 'Pet não encontrado.'
                    });
                }
                const ficha = await montarFicha(pool, pet, {
                    incluirObservacaoInterna: true,
                    downloadBase: '/api/admin/clinico/arquivos'
                });
                return res.status(200).json(ficha);
            } catch (erro) {
                console.error(
                    'Erro ao buscar ficha clínica da Central:',
                    erro.message
                );
                return res.status(500).json({
                    mensagem: 'Não foi possível carregar a ficha ' +
                        'clínica.'
                });
            }
        }
    );

    router.get(
        '/clinico/arquivos/:id/download',
        somenteDono,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id) {
                return res.status(404).json({
                    mensagem: 'Arquivo não encontrado.'
                });
            }
            try {
                const arquivo = await buscarArquivoParaDownload(
                    pool, id
                );
                if (!arquivo) {
                    return res.status(404).json({
                        mensagem: 'Arquivo não encontrado.'
                    });
                }
                return responderDownload(res, arquivo);
            } catch (erro) {
                console.error('Erro ao baixar arquivo clínico:',
                    erro.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível baixar o arquivo.'
                });
            }
        }
    );

    router.get('/alertas', somenteEquipe, async (req, res) => {
        try {
            // Funcionário vê os alertas da equipe; a dona vê
            // também os dela.
            const destinatarios = req.cliente.role === 'dono'
                ? ['equipe', 'dono']
                : ['equipe'];
            await gerarAvisosAutomaticos(pool);
            const alertas = await listarAlertas(pool, {
                destinatarios,
                somenteNaoLidas:
                    req.query.nao_lidas === 'true'
            });
            return res.status(200).json({ alertas });
        } catch (erro) {
            console.error('Erro ao listar alertas da Central:',
                erro.message);
            return res.status(500).json({
                mensagem: 'Não foi possível listar os alertas.'
            });
        }
    });

    router.patch(
        '/alertas/:id/lida',
        verificarOrigem,
        somenteEquipe,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id) {
                return res.status(404).json({
                    mensagem: 'Alerta não encontrado.'
                });
            }
            try {
                const destinatarios = req.cliente.role === 'dono'
                    ? ['equipe', 'dono']
                    : ['equipe'];
                const alerta = await marcarAlertaLida(pool, {
                    id,
                    destinatarios,
                    lidaPor: req.cliente.id
                });
                if (!alerta) {
                    return res.status(404).json({
                        mensagem: 'Alerta não encontrado.'
                    });
                }
                return res.status(200).json({ alerta });
            } catch (erro) {
                console.error('Erro ao marcar alerta como lido:',
                    erro.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível atualizar o alerta.'
                });
            }
        }
    );

    router.get(
        '/whatsapp/status',
        somenteEquipe,
        async (req, res) => {
            try {
                const status = await statusWhatsapp(
                    pool, whatsappEnv
                );
                return res.status(200).json(status);
            } catch (erro) {
                console.error('Erro ao buscar status do WhatsApp:',
                    erro.message);
                return res.status(500).json({
                    mensagem: 'Não foi possível carregar o status ' +
                        'do WhatsApp.'
                });
            }
        }
    );

    router.get(
        '/whatsapp/mensagens',
        somenteDono,
        async (req, res) => {
            try {
                const mensagens = await listarMensagensWhatsapp(
                    pool, 100
                );
                return res.status(200).json({ mensagens });
            } catch (erro) {
                console.error(
                    'Erro ao listar mensagens do WhatsApp:',
                    erro.message
                );
                return res.status(500).json({
                    mensagem: 'Não foi possível listar as ' +
                        'mensagens.'
                });
            }
        }
    );

    return router;
}

module.exports = {
    criarRotasVeterinario,
    criarRotasClinico,
    criarRotasAdminClinico,
    serializarPerfilVeterinario
};
