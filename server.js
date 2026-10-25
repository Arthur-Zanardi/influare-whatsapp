const express = require('express');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const cors = require('cors');

const app = express();
app.use(cors()); 

const client = new Client({
    // LocalAuth cria uma pasta oculta '.wwebjs_auth' para manter a sessão salva
    authStrategy: new LocalAuth(),
    puppeteer: { 
        headless: true,
        // Flags úteis para rodar o Chromium liso no Linux
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    } 
});

let qrCodeDataURL = null;
let isConnected = false;

// Gera o QR Code e guarda na memória
client.on('qr', async (qr) => {
    console.log('QR Code recebido do WhatsApp.');
    qrCodeDataURL = await qrcode.toDataURL(qr);
});

// Confirma a autenticação
client.on('ready', () => {
    console.log('WhatsApp conectado com sucesso!');
    isConnected = true;
    qrCodeDataURL = null; 
});

// Escuta todas as mensagens recebidas
client.on('message_create', async msg => {
    // 1. Ignora atualizações de status
    if (msg.isStatus || msg.from === 'status@broadcast') return;

    // 2. Ignora mídias (áudio, vídeo, etc)
    if (msg.type !== 'chat') {
        console.log(`🚫 [Ignorado] Recebido arquivo de mídia do tipo: ${msg.type}`);
        return;
    }

    let contactName = msg.from; // Fallback padrão

    // 3. Tenta buscar o nome do contato de forma segura
    try {
        const contact = await msg.getContact();
        contactName = contact.name || contact.pushname || msg.from;
    } catch (err) {
        console.log(`⚠️ [Aviso] Falha ao ler perfil de ${msg.from}. Usando ID bruto para não travar.`);
        // Ignoramos o erro do deviceWid (@lid) e deixamos o fluxo continuar
    }

    console.log(`[Nova Mensagem] De: ${contactName} | Corpo: ${msg.body}`);

    try {
        const response = await fetch('http://127.0.0.1:3000/api/whatsapp', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': 'senha-secreta-whatsapp-123'
            },
            body: JSON.stringify({
                from: contactName,
                text: msg.body,
                timestamp: msg.timestamp
            })
        });

        if (response.ok) {
            console.log(`✅ Mensagem de ${contactName} enviada com sucesso!`);
        } else {
            console.log(`⚠️ Falha ao enviar. Status do Next.js: ${response.status}`);
        }
    } catch (error) {
        console.error('❌ Erro de conexão ao tentar fazer o POST:', error.message);
    }
});

client.initialize();

// Rota que o seu front-end em Next.js vai chamar
app.get('/api/conectar-whatsapp', (req, res) => {
    if (isConnected) {
        return res.json({ sucesso: true, mensagem: 'Já autenticado!' });
    }
    if (qrCodeDataURL) {
        return res.json({ sucesso: true, qr: qrCodeDataURL });
    }
    res.json({ sucesso: false, status: 'loading', mensagem: 'Iniciando cliente, tente novamente em alguns segundos.' });
});

const PORT = 3001;
app.listen(PORT, () => {
    console.log(`Microsserviço do WhatsApp rodando na porta ${PORT}`);
});