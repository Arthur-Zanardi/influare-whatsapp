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

    if (msg.type !== 'chat') {
        console.log(`🚫 [Ignorado] Recebido arquivo de mídia do tipo: ${msg.type}`);
        return;
    }
    // if (msg.from.endsWith('@g.us')) return;
    const contact = await msg.getContact();
    
    
    // Tenta pegar o nome da agenda, se não tiver, pega o nome do perfil do WhatsApp. Se falhar, usa o número.
    const contactName = contact.name || contact.pushname || msg.from;

    console.log(`[Nova Mensagem] De: ${contactName} | Corpo: ${msg.body}`);

    try {
        const response = await fetch('http://127.0.0.1:3000/api/whatsapp', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': 'senha-secreta-whatsapp-123'
            },
            body: JSON.stringify({
                from: contactName, // Agora mandamos o nome limpo para o banco de dados do Influare!
                text: msg.body,
                timestamp: msg.timestamp
            })
        });

        if (response.ok) {
            console.log(`✅ Mensagem de ${contactName} enviada com sucesso!`);
        } else {
            console.log('⚠️ Falha ao enviar. Status do Next.js:', response.status);
        }
    } catch (error) {
        console.error('❌ Erro de conexão:', error.message);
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