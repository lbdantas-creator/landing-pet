// Adaptador Request/Response (fetch) -> Express, sem servidor HTTP.
// Constrói um IncomingMessage/ServerResponse do node:http sobre
// streams em memória e entrega ao app Express existente, sem
// reescrever nenhuma rota. Funciona no Worker (nodejs_compat) e
// em Node comum (é assim que o teste local exercita este código).
'use strict';
const { IncomingMessage, ServerResponse } = require('node:http');
const { Readable, Writable } = require('node:stream');

async function despachar(app, request) {
    const url = new URL(request.url);
    const corpo = ['GET', 'HEAD'].includes(request.method)
        ? null
        : Buffer.from(await request.arrayBuffer());

    const req = new IncomingMessage();
    // O Express lê o corpo como stream; sem isto o IncomingMessage
    // nasce "encerrado" e o corpo some.
    req.complete = false;
    req.readable = true;
    req.method = request.method;
    req.url = url.pathname + url.search;
    req.httpVersion = '1.1';
    req.headers = {};
    request.headers.forEach((valor, nome) => {
        req.headers[nome.toLowerCase()] = valor;
    });
    // Atrás do proxy da Cloudflare: IP real e protocolo original,
    // para rate-limit e cookie secure se comportarem como no Render.
    const ip = request.headers.get('cf-connecting-ip') || '127.0.0.1';
    req.headers['x-forwarded-for'] = ip;
    req.headers['x-forwarded-proto'] = url.protocol.replace(':', '');
    req.headers.host = url.host;
    const socket = new Writable({ write(c, e, cb) { cb(); } });
    socket.remoteAddress = ip;
    socket.encrypted = url.protocol === 'https:';
    req.socket = socket;
    req.connection = socket;
    if (corpo) req.headers['content-length'] = String(corpo.length);
    // O leitor de JSON do Express não enxerga corpo empurrado num
    // IncomingMessage sintético; entregamos já lido, como o
    // body-parser faria, e marcamos para ele não reler.
    const tipo = String(req.headers['content-type'] || '');
    if (corpo && corpo.length && tipo.includes('application/json')) {
        try { req.body = JSON.parse(corpo.toString('utf8')); }
        catch { req.body = {}; }
        req._body = true;
    } else if (corpo && corpo.length) {
        req.rawBody = corpo;
    }
    if (corpo && corpo.length) req.push(corpo);
    req.push(null);

    const res = new ServerResponse(req);
    const pedacos = [];
    const destino = new Writable({
        write(c, e, cb) { pedacos.push(Buffer.from(c)); cb(); }
    });
    destino.remoteAddress = ip;
    destino.encrypted = socket.encrypted;
    res.assignSocket(destino);

    await new Promise((resolve, reject) => {
        res.on('finish', resolve);
        res.on('error', reject);
        try { app.handle(req, res); } catch (erro) { reject(erro); }
    });

    // O ServerResponse escreve a linha de status e os cabeçalhos no
    // socket; separamos o corpo depois do \r\n\r\n.
    const bruto = Buffer.concat(pedacos);
    const corte = bruto.indexOf('\r\n\r\n');
    const corpoResposta = corte >= 0 ? bruto.subarray(corte + 4) : bruto;

    const headers = new Headers();
    for (const [nome, valor] of Object.entries(res.getHeaders())) {
        if (Array.isArray(valor)) {
            valor.forEach(v => headers.append(nome, String(v)));
        } else if (valor !== undefined) {
            headers.set(nome, String(valor));
        }
    }
    // Corpo pode vir em chunked quando o Express usa write() solto;
    // nesse caso o enquadramento HTTP vazaria para o cliente.
    // res.send/json define content-length, então chunked aqui é
    // sinal de rota nova usando stream — falhar alto é melhor.
    if (String(headers.get('transfer-encoding') || '')
        .includes('chunked')) {
        throw new Error('Resposta em stream (chunked) não suportada ' +
            'pelo adaptador; rota precisa responder com send/json.');
    }
    headers.delete('transfer-encoding');
    headers.delete('connection');
    headers.delete('keep-alive');
    if (!headers.has('content-length')) {
        headers.set('content-length', String(corpoResposta.length));
    }
    return new Response(
        request.method === 'HEAD' ? null : corpoResposta,
        { status: res.statusCode, headers });
}

module.exports = { despachar };
