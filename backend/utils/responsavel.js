// Distribuição equilibrada de serviços entre funcionários.
// Consulta veterinária fica com o veterinário: sem responsável.
function ehConsultaVeterinaria(servico) {
    return /consulta|vacina/i.test(String(servico || ''));
}

// Escolhe, entre quem faz o serviço, quem tem menos
// agendamentos naquele dia (rodízio equilibrado).
async function escolherResponsavel(pool, servico, dataHora) {
    if (!servico || ehConsultaVeterinaria(servico)) return null;
    const candidatos = await pool.query(
        `SELECT funcionario_id FROM servico_responsaveis
          WHERE servico_nome = $1 ORDER BY funcionario_id ASC`,
        [servico]
    );
    if (!candidatos.rows.length) return null;
    const dia = new Date(dataHora).toISOString().slice(0, 10);
    const contagens = await pool.query(
        `SELECT responsavel_id, data_hora FROM appointments
          WHERE responsavel_id IS NOT NULL
            AND status <> 'cancelado'`
    );
    const carga = new Map(candidatos.rows.map(
        (linha) => [String(linha.funcionario_id), 0]));
    contagens.rows.forEach((linha) => {
        const chave = String(linha.responsavel_id);
        if (carga.has(chave) &&
            new Date(linha.data_hora).toISOString().slice(0, 10) === dia) {
            carga.set(chave, carga.get(chave) + 1);
        }
    });
    let escolhido = null;
    let menor = Infinity;
    carga.forEach((total, id) => {
        if (total < menor) { menor = total; escolhido = id; }
    });
    return escolhido ? Number(escolhido) : null;
}

module.exports = { escolherResponsavel, ehConsultaVeterinaria };
