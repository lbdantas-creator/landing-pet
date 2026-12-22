// Modalidade e grade de horários de cada veterinário.
//
// Regras definidas pela dona:
// - cada veterinário atende presencial, por teleconsulta ou nos
//   dois formatos (modalidade: 'presencial', 'teleconsulta' ou
//   'ambos'); quem atende nos dois, o cliente escolhe o formato ao
//   agendar (modalidade_consulta: 'presencial' ou 'teleconsulta');
// - cada veterinário tem a própria grade de horários da consulta,
//   guardada em horarios (JSONB) como objeto dia -> lista de horas
//   cheias de início: {"1":[8,9,10],"2":[...]} com 1 = segunda e
//   6 = sábado (domingo não tem atendimento);
// - grade vazia ({}) significa a grade padrão da loja, de segunda
//   a sábado das 08:00 às 17:00 — é o caso da veterinária que já
//   estava cadastrada antes desta entrega, que continua atendendo
//   como sempre, sem a dona precisar preencher nada;
// - grade preenchida vale só para os dias/horas listados: dia que
//   não aparece (ou aparece com lista vazia) é dia sem atendimento
//   daquele veterinário;
// - o próprio veterinário (e a proprietária) também pode ajustar
//   datas específicas em disponibilidade_datas (JSONB, migração
//   021): {"2026-12-24":{"horarios":[8,9],
//   "modalidade":"teleconsulta"}}. A data específica prevalece
//   sobre a grade semanal; horarios [] significa não atender
//   naquela data. Modalidade da data é opcional e, quando vem,
//   prevalece sobre a modalidade geral só naquele dia.
//
// As horas são sempre horas cheias de início entre 8 e 17, no fuso
// de Salvador (America/Bahia), como o resto do agendamento.

const MODALIDADES_VETERINARIO = ['presencial', 'teleconsulta', 'ambos'];
const MODALIDADES_CONSULTA = ['presencial', 'teleconsulta'];

// Grade padrão (horarios = {}): segunda a sábado, 08:00 às 17:00.
const HORAS_GRADE_PADRAO = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

const HORA_MINIMA = 8;
const HORA_MAXIMA = 17;

// Valida e normaliza a grade enviada pela dona. Devolve { valor }
// com o objeto pronto para gravar (dias "1" a "6", horas inteiras
// de 8 a 17, sem repetir e em ordem crescente) ou { erro } com a
// mensagem para a tela. Lista vazia num dia é aceita e mantida:
// é o jeito explícito de dizer "neste dia ele não atende".
function validarHorariosVeterinario(horarios) {
    if (!horarios || typeof horarios !== 'object' ||
        Array.isArray(horarios)) {
        return {
            erro: 'Informe os horários do veterinário como objeto ' +
                'dia -> lista de horas (ex.: {"1":[8,9,10]}, com ' +
                '1 = segunda e 6 = sábado), ou {} para a grade ' +
                'padrão de segunda a sábado, das 08:00 às 17:00.'
        };
    }

    const valor = {};

    for (const [dia, horas] of Object.entries(horarios)) {
        if (!/^[1-6]$/.test(dia)) {
            return {
                erro: 'Os dias dos horários vão de 1 (segunda) a ' +
                    '6 (sábado); domingo não tem atendimento.'
            };
        }

        if (!Array.isArray(horas) ||
            horas.some(hora => !Number.isInteger(hora) ||
                hora < HORA_MINIMA || hora > HORA_MAXIMA)) {
            return {
                erro: 'As horas de atendimento são horas cheias ' +
                    'de início, inteiras de 8 a 17 (ex.: [8, 9, 10] ' +
                    'para 08:00, 09:00 e 10:00).'
            };
        }

        valor[dia] = [...new Set(horas)].sort((a, b) => a - b);
    }

    return { valor };
}

// Horas de início em que o veterinário atende num dia da semana
// (0 = domingo ... 6 = sábado). Grade vazia/ausente é a grade
// padrão de segunda a sábado; grade preenchida vale só para os
// dias listados. Domingo nunca tem atendimento.
function horasDoVeterinarioNoDia(horarios, diaSemana) {
    if (diaSemana === 0) {
        return [];
    }

    const grade = horarios && typeof horarios === 'object' &&
        !Array.isArray(horarios)
        ? horarios
        : {};

    if (Object.keys(grade).length === 0) {
        return [...HORAS_GRADE_PADRAO];
    }

    const horas = grade[String(diaSemana)];

    if (!Array.isArray(horas)) {
        return [];
    }

    return horas
        .filter(hora => Number.isInteger(hora) &&
            hora >= HORA_MINIMA && hora <= HORA_MAXIMA)
        .sort((a, b) => a - b);
}

// Dia da semana (0 = domingo) de uma data "AAAA-MM-DD", sem
// depender do fuso do servidor: a data do calendário tem o mesmo
// dia da semana em qualquer fuso.
function diaSemanaDaData(dataTexto) {
    const [ano, mes, dia] = dataTexto.trim().split('-').map(Number);
    return new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
}

// Dia da semana e hora de um instante, vistos de Salvador — é
// assim que a grade do veterinário é conferida ao agendar.
function diaSemanaEHoraEmSalvador(data) {
    const partes = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Bahia',
        weekday: 'short',
        hour: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(data);

    const valor = {};
    for (const parte of partes) {
        valor[parte.type] = parte.value;
    }

    const diasSemana = {
        Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6
    };

    return {
        diaSemana: diasSemana[valor.weekday],
        hora: Number(valor.hour)
    };
}


function objetoJson(valor) {
    if (!valor) return {};
    if (typeof valor === 'string') {
        try { return JSON.parse(valor) || {}; } catch { return {}; }
    }
    return typeof valor === 'object' && !Array.isArray(valor)
        ? valor : {};
}

function dataTextoValida(dataTexto) {
    if (typeof dataTexto !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dataTexto)) return false;
    const [ano, mes, dia] = dataTexto.split('-').map(Number);
    const data = new Date(Date.UTC(ano, mes - 1, dia));
    return data.getUTCFullYear() === ano &&
        data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
}

function hojeEmSalvador(agora = new Date()) {
    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bahia', year: 'numeric',
        month: '2-digit', day: '2-digit'
    }).formatToParts(agora);
    const valor = Object.fromEntries(
        partes.map(parte => [parte.type, parte.value]));
    return `${valor.year}-${valor.month}-${valor.day}`;
}

function dataEmSalvador(data) {
    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bahia', year: 'numeric',
        month: '2-digit', day: '2-digit'
    }).formatToParts(data);
    const valor = Object.fromEntries(
        partes.map(parte => [parte.type, parte.value]));
    return `${valor.year}-${valor.month}-${valor.day}`;
}

// Valida exceções por data específica. Datas passadas são
// recusadas para não guardar ajuste que nunca terá efeito; o teto
// de dois anos evita disponibilidade esquecida sem fim.
function validarDisponibilidadeDatas(datas, agora = new Date()) {
    if (!datas || typeof datas !== 'object' || Array.isArray(datas)) {
        return { erro: 'Informe as datas específicas como objeto ' +
            'data -> horários/modalidade, ou {} para nenhuma.' };
    }
    const entradas = Object.entries(datas);
    if (entradas.length > 366) {
        return { erro: 'Informe no máximo 366 datas específicas.' };
    }
    const hoje = hojeEmSalvador(agora);
    const limite = new Date(agora.getTime() + 2 * 366 * 86400000);
    const limiteTexto = dataEmSalvador(limite);
    const valor = {};
    for (const [data, ajuste] of entradas.sort()) {
        if (!dataTextoValida(data)) {
            return { erro: 'Informe datas válidas no formato AAAA-MM-DD.' };
        }
        if (data < hoje) {
            return { erro: 'Não é possível ajustar uma data que já passou.' };
        }
        if (data > limiteTexto) {
            return { erro: 'Ajuste datas de até dois anos à frente.' };
        }
        if (diaSemanaDaData(data) === 0) {
            return { erro: 'Domingo não tem atendimento na Dengo de Pata.' };
        }
        if (!ajuste || typeof ajuste !== 'object' ||
            Array.isArray(ajuste)) {
            return { erro: 'Cada data específica precisa informar ' +
                'os horários daquele dia.' };
        }
        const campos = Object.keys(ajuste);
        if (campos.some(campo =>
            !['horarios', 'modalidade'].includes(campo))) {
            return { erro: 'Na data específica, informe somente ' +
                'horarios e, se quiser, modalidade.' };
        }
        if (!Array.isArray(ajuste.horarios) ||
            ajuste.horarios.some(hora => !Number.isInteger(hora) ||
                hora < HORA_MINIMA || hora > HORA_MAXIMA)) {
            return { erro: 'Os horários da data são horas cheias ' +
                'de início, inteiras de 8 a 17; use [] para não ' +
                'atender naquela data.' };
        }
        const item = {
            horarios: [...new Set(ajuste.horarios)]
                .sort((a, b) => a - b)
        };
        if (ajuste.modalidade !== undefined &&
            ajuste.modalidade !== null && ajuste.modalidade !== '') {
            if (!MODALIDADES_VETERINARIO.includes(ajuste.modalidade)) {
                return { erro: 'A modalidade da data deve ser ' +
                    'presencial, teleconsulta ou ambos.' };
            }
            item.modalidade = ajuste.modalidade;
        }
        valor[data] = item;
    }
    return { valor };
}

// Disponibilidade efetiva numa data: exceção específica vence a
// grade semanal e a modalidade geral.
function disponibilidadeNaData(veterinario, dataTexto) {
    const datas = objetoJson(veterinario?.disponibilidade_datas);
    const ajuste = datas[dataTexto];
    if (ajuste && typeof ajuste === 'object' &&
        Array.isArray(ajuste.horarios)) {
        return {
            horarios: ajuste.horarios.filter(hora =>
                Number.isInteger(hora) && hora >= HORA_MINIMA &&
                hora <= HORA_MAXIMA).sort((a, b) => a - b),
            modalidade: MODALIDADES_VETERINARIO.includes(
                ajuste.modalidade)
                ? ajuste.modalidade
                : veterinario.modalidade,
            dataEspecifica: true
        };
    }
    return {
        horarios: horasDoVeterinarioNoDia(
            veterinario?.horarios, diaSemanaDaData(dataTexto)),
        modalidade: veterinario?.modalidade,
        dataEspecifica: false
    };
}

// Consultas futuras que deixariam de caber na disponibilidade
// proposta. Quem chama bloqueia a alteração e nada é cancelado.
function conflitosDisponibilidade(consultas, proposta) {
    const conflitos = [];
    for (const consulta of consultas || []) {
        const instante = new Date(consulta.data_hora);
        if (Number.isNaN(instante.getTime())) continue;
        const data = dataEmSalvador(instante);
        const { hora } = diaSemanaEHoraEmSalvador(instante);
        const efetiva = disponibilidadeNaData(proposta, data);
        const modalidadeOk = !consulta.modalidade_consulta ||
            efetiva.modalidade === 'ambos' ||
            efetiva.modalidade === consulta.modalidade_consulta;
        if (!efetiva.horarios.includes(hora) || !modalidadeOk) {
            conflitos.push({
                id: consulta.id != null ? String(consulta.id) : null,
                data,
                horario: `${String(hora).padStart(2, '0')}:00`,
                modalidade_consulta:
                    consulta.modalidade_consulta ?? null,
                status: consulta.status ?? null
            });
        }
    }
    return conflitos;
}

async function buscarConflitosDisponibilidade(pool, veterinarioId, proposta) {
    const resultado = await pool.query(
        `SELECT id, data_hora, status, modalidade_consulta
         FROM appointments
         WHERE veterinario_id = $1
           AND data_hora >= NOW()
           AND status IN ('aguardando_confirmacao', 'confirmado')
         ORDER BY data_hora ASC`,
        [veterinarioId]
    );
    return conflitosDisponibilidade(resultado.rows, proposta);
}

function mensagemConflitosDisponibilidade(conflitos) {
    const exemplos = conflitos.slice(0, 5).map(item => {
        const [ano, mes, dia] = item.data.split('-');
        const modalidade = item.modalidade_consulta ===
            'teleconsulta' ? 'teleconsulta' : 'presencial';
        return `${dia}/${mes}/${ano} às ${item.horario} (${modalidade})`;
    }).join(', ');
    const resto = conflitos.length > 5
        ? ` e mais ${conflitos.length - 5}` : '';
    return 'Essa alteração deixaria consulta já marcada fora da ' +
        `disponibilidade: ${exemplos}${resto}. Nada foi alterado ` +
        'nem cancelado. Mantenha esse dia, horário e modalidade ' +
        'ou remarque a consulta antes de salvar.';
}

// Confere a modalidade escolhida pelo cliente contra a do
// veterinário. Devolve { valor } com a modalidade_consulta para
// gravar ou { erro }:
// - veterinário 'ambos': o cliente precisa escolher 'presencial'
//   ou 'teleconsulta';
// - veterinário de modalidade fixa: a escolha pode vir omitida
//   (grava a dele) ou igual à dele; diferente é recusada.
function validarModalidadeConsulta(modalidadeVeterinario, escolhida) {
    const informou = escolhida !== undefined && escolhida !== null &&
        escolhida !== '';

    if (informou && !MODALIDADES_CONSULTA.includes(escolhida)) {
        return {
            erro: 'Escolha a modalidade da consulta: presencial ' +
                'ou teleconsulta.'
        };
    }

    if (modalidadeVeterinario === 'ambos') {
        if (!informou) {
            return {
                erro: 'Este veterinário atende presencial e por ' +
                    'teleconsulta. Escolha a modalidade da consulta.'
            };
        }

        return { valor: escolhida };
    }

    const fixa = MODALIDADES_CONSULTA.includes(modalidadeVeterinario)
        ? modalidadeVeterinario
        : 'presencial';

    if (informou && escolhida !== fixa) {
        return {
            erro: fixa === 'presencial'
                ? 'Este veterinário atende só presencial. ' +
                    'Escolha outro veterinário para teleconsulta.'
                : 'Este veterinário atende só por teleconsulta. ' +
                    'Escolha outro veterinário para atendimento ' +
                    'presencial.'
        };
    }

    return { valor: fixa };
}

module.exports = {
    MODALIDADES_VETERINARIO,
    MODALIDADES_CONSULTA,
    HORAS_GRADE_PADRAO,
    validarHorariosVeterinario,
    horasDoVeterinarioNoDia,
    diaSemanaDaData,
    diaSemanaEHoraEmSalvador,
    validarModalidadeConsulta,
    validarDisponibilidadeDatas,
    disponibilidadeNaData,
    conflitosDisponibilidade,
    buscarConflitosDisponibilidade,
    mensagemConflitosDisponibilidade,
    dataEmSalvador,
    objetoJson
};
